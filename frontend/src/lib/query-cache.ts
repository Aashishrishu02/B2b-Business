export interface SwrCacheEntry<T> {
  data: T;
  updatedAt: number;
  epoch: number;
}

const DEFAULT_STALE_TIME_MS = 20_000;
const MAX_CACHE_ENTRIES = 250;

let activeScopePrefix = '';
let activeEpoch = 0;

const entries = new Map<string, SwrCacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();
const imageUrlCache = new Map<string, string>();
const externalClearers = new Set<() => void>();
const invalidationListeners = new Set<(prefixFragment: string) => void>();

function normalizeScopePart(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(normalizeScopePart);
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      sorted[k] = normalizeScopePart(obj[k]);
    }
    return sorted;
  }
  return String(value);
}

export function buildSwrKey(
  cacheKey: string | readonly unknown[],
  deps: readonly unknown[] = [],
): string | null {
  if (!activeScopePrefix) return null;
  return JSON.stringify([
    activeScopePrefix,
    normalizeScopePart(cacheKey),
    normalizeScopePart(deps),
  ]);
}

export function setAuthorizedCacheScope(scopePrefix: string): void {
  const normalized = scopePrefix.trim();
  if (normalized === activeScopePrefix) return;
  activeScopePrefix = normalized;
  clearPrivateQueryCache();
}

export function registerSwrCacheClearer(fn: () => void): () => void {
  externalClearers.add(fn);
  return () => {
    externalClearers.delete(fn);
  };
}

export function clearPrivateQueryCache(): void {
  activeEpoch += 1;
  entries.clear();
  inFlight.clear();
  for (const url of imageUrlCache.values()) {
    if (url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  }
  imageUrlCache.clear();
  externalClearers.forEach((fn) => fn());
}

export function getCachedImageUrl(assetKey: string): string | null {
  if (!activeScopePrefix || !assetKey) return null;
  return imageUrlCache.get(`${activeScopePrefix}:${assetKey}`) ?? null;
}

export function setCachedImageUrl(assetKey: string, url: string): void {
  if (!activeScopePrefix || !assetKey || !url) return;
  const scoped = `${activeScopePrefix}:${assetKey}`;
  const prev = imageUrlCache.get(scoped);
  if (prev && prev !== url && prev.startsWith('blob:')) {
    URL.revokeObjectURL(prev);
  }
  imageUrlCache.set(scoped, url);
}

export function subscribeSwrInvalidation(
  listener: (prefixFragment: string) => void,
): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

export function invalidateSwrPrefix(prefixFragment: string): void {
  if (!prefixFragment) {
    clearPrivateQueryCache();
    return;
  }
  activeEpoch += 1;
  for (const key of entries.keys()) {
    if (key.includes(prefixFragment)) {
      entries.delete(key);
    }
  }
  for (const key of inFlight.keys()) {
    if (key.includes(prefixFragment)) {
      inFlight.delete(key);
    }
  }
  invalidationListeners.forEach((listener) => listener(prefixFragment));
}

export function readSwrCache<T>(key: string | null): SwrCacheEntry<T> | null {
  if (!key || !activeScopePrefix) return null;
  const hit = entries.get(key);
  if (!hit) return null;
  // Touch LRU order
  entries.delete(key);
  entries.set(key, hit);
  return hit as SwrCacheEntry<T>;
}

export function writeSwrCache<T>(key: string | null, data: T): void {
  if (!key || !activeScopePrefix) return;
  if (entries.has(key)) {
    entries.delete(key);
  } else if (entries.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = entries.keys().next().value;
    if (oldestKey !== undefined) entries.delete(oldestKey);
  }
  entries.set(key, {
    data,
    updatedAt: Date.now(),
    epoch: activeEpoch,
  });
}

export function isSwrFresh(
  entry: SwrCacheEntry<unknown> | null,
  staleTimeMs = DEFAULT_STALE_TIME_MS,
): boolean {
  if (!entry) return false;
  return Date.now() - entry.updatedAt < staleTimeMs;
}

export async function revalidateSwr<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options?: { force?: boolean; staleTimeMs?: number },
): Promise<T> {
  if (!key || !activeScopePrefix) {
    return fetcher();
  }
  const staleTimeMs = options?.staleTimeMs ?? DEFAULT_STALE_TIME_MS;
  const cached = !options?.force ? readSwrCache<T>(key) : null;
  if (cached && isSwrFresh(cached, staleTimeMs)) {
    return cached.data;
  }

  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing && !options?.force) {
    return existing;
  }

  const requestEpoch = activeEpoch;
  const requestScope = activeScopePrefix;
  const promise = fetcher()
    .then((result) => {
      if (requestEpoch === activeEpoch && requestScope === activeScopePrefix) {
        writeSwrCache(key, result);
      }
      return result;
    })
    .finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    });

  inFlight.set(key, promise);
  return promise;
}
