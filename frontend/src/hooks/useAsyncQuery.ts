import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { extractApiError } from '../api/errors';
import {
  buildSwrKey,
  isCurrentSwrKey,
  isSwrFresh,
  matchesSwrPrefix,
  readSwrCache,
  revalidateSwr,
  subscribeSwrInvalidation,
} from '../lib/query-cache';

export interface AsyncQueryState<T> {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export interface AsyncQueryOptions {
  enabled?: boolean;
  cacheKey?: string | readonly unknown[];
  staleTimeMs?: number;
  /** Recheck sensitive controls on resume, without serving an old decision. */
  live?: boolean;
}

interface QueryResult<T> {
  key: string;
  data: T | null;
  pending: boolean;
  error: string | null;
}

export function useAsyncQuery<T>(
  fetcher: (force: boolean) => Promise<T>,
  deps: readonly unknown[],
  options?: AsyncQueryOptions,
): AsyncQueryState<T> {
  const {
    enabled = true,
    staleTimeMs = 20_000,
    cacheKey,
    live = false,
  } = options ?? {};
  const swrKey =
    enabled && !live && cacheKey ? buildSwrKey(cacheKey, deps) : null;
  // Uncached reads (including live publishing controls) still need an identity.
  const key = swrKey ?? JSON.stringify([enabled, deps]);
  const [result, setResult] = useState<QueryResult<T> | null>(null);
  const current = result?.key === key ? result : null;
  if (result && !current) setResult(null);
  const cached = current ? null : readSwrCache<T>(swrKey);
  const data = enabled ? (current?.data ?? cached?.data ?? null) : null;
  const latest = useRef({ key, fetcher, data });
  const sequence = useRef(0);

  useLayoutEffect(() => {
    latest.current = { key, fetcher, data };
  });
  useLayoutEffect(
    () => () => {
      sequence.current++;
      latest.current.key = '';
    },
    [key],
  );

  const execute = useCallback(
    async (force: boolean) => {
      if (
        !enabled ||
        latest.current.key !== key ||
        (swrKey && !isCurrentSwrKey(swrKey))
      )
        return;
      const hit = readSwrCache<T>(swrKey);
      if (!force && hit && isSwrFresh(hit, staleTimeMs)) {
        // Another subscriber may have finished between render and this effect.
        if (latest.current.data !== hit.data) {
          setResult({ key, data: hit.data, pending: false, error: null });
        }
        return;
      }
      const request = ++sequence.current;
      const previous = live ? null : (latest.current.data ?? hit?.data ?? null);
      const run = latest.current.fetcher;
      const valid = () =>
        sequence.current === request && (!swrKey || isCurrentSwrKey(swrKey));
      if (
        force ||
        previous !== null ||
        (live && latest.current.data !== null)
      ) {
        setResult({ key, data: previous, pending: true, error: null });
      }
      try {
        const value = await revalidateSwr(swrKey, () => run(force), {
          force,
          staleTimeMs,
        });
        if (valid())
          setResult({ key, data: value, pending: false, error: null });
      } catch (err) {
        if (!valid()) return;
        const error = extractApiError(err);
        const denied = error.isForbidden || error.isUnauthorized;
        setResult({
          key,
          data: denied ? null : previous,
          pending: false,
          error: error.message,
        });
      }
    },
    [enabled, key, live, staleTimeMs, swrKey, setResult],
  );

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    // Skip the discarded StrictMode mount and reuse pending requests across remounts.
    queueMicrotask(() => {
      if (active) void execute(false);
    });
    const resume = () => {
      if (active && (swrKey || live) && !document.hidden) void execute(false);
    };
    const unsubscribe =
      swrKey &&
      subscribeSwrInvalidation((fragment) => {
        if (matchesSwrPrefix(swrKey, fragment)) void execute(true);
      });
    if (swrKey || live) {
      document.addEventListener('visibilitychange', resume);
      window.addEventListener('online', resume);
    }
    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [enabled, execute, live, swrKey]);

  const reload = useCallback(() => execute(true), [execute]);
  const pending = enabled && (current?.pending ?? !cached);
  return {
    data,
    loading: pending && data === null,
    refreshing: pending && data !== null,
    error: current?.error ?? null,
    reload,
  };
}
