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
const scopeListeners = new Set<() => void>();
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

export function getAuthorizedCacheScope() {
  return activeScopePrefix;
}

export function subscribeCacheScope(listener: () => void) {
  scopeListeners.add(listener);
  return () => {
    scopeListeners.delete(listener);
  };
}

export function buildSwrKey(
  cacheKey: string | readonly unknown[],
  deps: readonly unknown[] = [],
): string | null {
  if (!activeScopePrefix) return null;
  // A new epoch also protects A → B → A and sign-out followed by the same login.
  return JSON.stringify([
    activeEpoch,
    normalizeScopePart(cacheKey),
    normalizeScopePart(deps),
  ]);
}

export function isCurrentSwrKey(key: string | null): key is string {
  return Boolean(activeScopePrefix && key?.startsWith(`[${activeEpoch},`));
}

export function matchesSwrPrefix(key: string, fragment: string): boolean {
  // Match only the query name, never a user-supplied filter or search term.
  const [, name] = JSON.parse(key);
  return String(Array.isArray(name) ? name[0] : name).includes(fragment);
}

export function setAuthorizedCacheScope(scopePrefix: string): void {
  const normalized = scopePrefix.trim();
  if (normalized === activeScopePrefix) return;
  activeScopePrefix = normalized;
  clearPrivateQueryCache();
  scopeListeners.forEach((listener) => listener());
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

export function getCachedImageUrl(
  scope: string | null,
  assetKey: string,
): string | null {
  if (!isCurrentSwrKey(scope) || !assetKey) return null;
  return imageUrlCache.get(`${scope}:${assetKey}`) ?? null;
}

export function setCachedImageUrl(
  scope: string | null,
  assetKey: string,
  url: string,
): void {
  if (!isCurrentSwrKey(scope) || !assetKey || !url) {
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    return;
  }
  const scoped = `${scope}:${assetKey}`;
  const prev = imageUrlCache.get(scoped);
  if (prev && prev !== url && prev.startsWith('blob:'))
    URL.revokeObjectURL(prev);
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

// A write can change several views of the same data. Keep their snapshots for
// display, but require a new read on the next visit or explicit reload.
export function markQueriesStale(): void {
  for (const entry of entries.values()) entry.updatedAt = -Infinity;
  inFlight.clear();
}

export function invalidateSwrPrefix(prefixFragment: string): void {
  if (!prefixFragment) {
    clearPrivateQueryCache();
    return;
  }
  for (const key of entries.keys()) {
    if (matchesSwrPrefix(key, prefixFragment)) {
      entries.delete(key);
    }
  }
  for (const key of inFlight.keys()) {
    if (matchesSwrPrefix(key, prefixFragment)) {
      inFlight.delete(key);
    }
  }
  invalidationListeners.forEach((listener) => listener(prefixFragment));
}

export function readSwrCache<T>(key: string | null): SwrCacheEntry<T> | null {
  if (!isCurrentSwrKey(key)) return null;
  const hit = entries.get(key);
  if (!hit) return null;
  // Touch LRU order
  entries.delete(key);
  entries.set(key, hit);
  return hit as SwrCacheEntry<T>;
}

export function writeSwrCache<T>(key: string | null, data: T): void {
  if (!isCurrentSwrKey(key)) return;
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
  if (!key) return fetcher();
  if (!isCurrentSwrKey(key)) throw new Error('Workspace changed');
  // Force skips the freshness window, but concurrent consumers still share one read.
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const staleTimeMs = options?.staleTimeMs ?? DEFAULT_STALE_TIME_MS;
  const cached = !options?.force ? readSwrCache<T>(key) : null;
  if (cached && isSwrFresh(cached, staleTimeMs)) {
    return cached.data;
  }

  const promise = fetcher()
    .then((result) => {
      // Invalidations detach just the affected reads. Never repopulate a cleared cache.
      if (inFlight.get(key) === promise) writeSwrCache(key, result);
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
