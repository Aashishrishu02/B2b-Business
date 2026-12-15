import { useCallback, useEffect, useRef, useState } from 'react';
import { extractApiError } from '../api/errors';
import {
  buildSwrKey,
  isSwrFresh,
  readSwrCache,
  revalidateSwr,
  subscribeSwrInvalidation,
  writeSwrCache,
} from '../lib/query-cache';

export interface AsyncQueryState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export interface AsyncQueryOptions {
  enabled?: boolean;
  cacheKey?: string | readonly unknown[];
  staleTimeMs?: number;
}

export function useAsyncQuery<T>(
  fetcher: () => Promise<T>,
  deps: readonly unknown[],
  options?: AsyncQueryOptions,
): AsyncQueryState<T> {
  const enabled = options?.enabled ?? true;
  const staleTimeMs = options?.staleTimeMs ?? 20_000;
  const swrKey = enabled && options?.cacheKey ? buildSwrKey(options.cacheKey, deps) : null;
  const cached = swrKey ? readSwrCache<T>(swrKey) : null;

  // Never expose a result from a different workspace/filter key, including during render.
  const [result, setResult] = useState<{ value: T; key: readonly unknown[] } | null>(null);
  const key = [enabled, ...deps];
  const keyRef = useRef(key);
  const matchesKey = (candidate: readonly unknown[]) =>
    candidate.length === key.length &&
    candidate.every((value, index) => Object.is(value, key[index]));

  const data = enabled
    ? result && matchesKey(result.key)
      ? result.value
      : cached
        ? cached.data
        : null
    : null;

  // The latest reload/effect owns the result; late responses cannot restore stale data.
  const generation = useRef(0);
  const [loading, setLoading] = useState<boolean>(enabled && data === null);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);
  const hasDataRef = useRef(data !== null);

  useEffect(() => {
    fetcherRef.current = fetcher;
    keyRef.current = key;
    hasDataRef.current = data !== null;
  });

  const execute = useCallback(
    async (isInitial: boolean) => {
      if (!enabled) return;
      if (!isInitial && !hasDataRef.current) {
        setLoading(true);
      }
      const request = ++generation.current;
      const requestKey = keyRef.current;
      setError(null);
      try {
        const fetched = swrKey
          ? await revalidateSwr(swrKey, () => fetcherRef.current(), {
              force: true,
              staleTimeMs,
            })
          : await fetcherRef.current();
        if (request === generation.current) {
          if (swrKey) writeSwrCache(swrKey, fetched);
          setResult({ value: fetched, key: requestKey });
        }
      } catch (err) {
        if (request === generation.current) {
          if (!hasDataRef.current && (!swrKey || !readSwrCache(swrKey))) {
            setResult(null);
          }
          setError(extractApiError(err).message);
        }
      } finally {
        if (request === generation.current) setLoading(false);
      }
    },
    [enabled, swrKey, staleTimeMs],
  );

  useEffect(() => {
    if (!enabled || !swrKey) return;
    return subscribeSwrInvalidation((fragment) => {
      if (swrKey.includes(fragment)) {
        void execute(true);
      }
    });
  }, [enabled, swrKey, execute]);

  useEffect(() => {
    let active = true;
    const request = ++generation.current;
    const requestKey = keyRef.current;
    if (!enabled) {
      return;
    }

    const currentCached = swrKey ? readSwrCache<T>(swrKey) : null;
    const background = Boolean(currentCached);

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        if (currentCached) {
          setResult({ value: currentCached.data, key: requestKey });
          setLoading(false);
          setError(null);
          if (isSwrFresh(currentCached, staleTimeMs)) {
            return null;
          }
        } else {
          setLoading(true);
          setError(null);
        }
        return swrKey
          ? revalidateSwr(swrKey, () => fetcherRef.current(), {
              staleTimeMs,
            })
          : fetcherRef.current();
      })
      .then((fetched) => {
        if (active && request === generation.current && fetched !== null) {
          setResult({ value: fetched, key: requestKey });
        }
      })
      .catch((err: unknown) => {
        if (active && request === generation.current) {
          if (!background) {
            setResult(null);
            setError(extractApiError(err).message);
          }
        }
      })
      .finally(() => {
        if (active && request === generation.current) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, swrKey, ...deps]);

  const reload = useCallback(() => execute(false), [execute]);

  // Existing/cached data for this exact dependency key remains visible during background refresh.
  return { data, loading: loading && data === null, error, reload };
}
