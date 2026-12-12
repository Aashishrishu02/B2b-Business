import { useCallback, useEffect, useRef, useState } from 'react';
import { extractApiError } from '../api/errors';

export interface AsyncQueryState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export function useAsyncQuery<T>(
  fetcher: () => Promise<T>,
  deps: readonly unknown[],
  options?: { enabled?: boolean },
): AsyncQueryState<T> {
  const enabled = options?.enabled ?? true;
  // Never expose a result from a different workspace/filter key, including during render.
  const [result, setResult] = useState<{ value: T; key: readonly unknown[] } | null>(null);
  const key = [enabled, ...deps];
  const keyRef = useRef(key);
  const matchesKey = (candidate: readonly unknown[]) => candidate.length === key.length && candidate.every((value, index) => Object.is(value, key[index]));
  const data = enabled && result && matchesKey(result.key) ? result.value : null;
  // The latest reload/effect owns the result; late responses cannot restore stale data.
  const generation = useRef(0);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);

  useEffect(() => {
    fetcherRef.current = fetcher;
    keyRef.current = key;
  });

  const execute = useCallback(
    async (isInitial: boolean) => {
      if (!enabled) return;
      if (!isInitial) {
        setLoading(true);
      }
      const request = ++generation.current;
      const requestKey = keyRef.current;
      setError(null);
      try {
        const result = await fetcherRef.current();
        if (request === generation.current) setResult({ value: result, key: requestKey });
      } catch (err) {
        if (request === generation.current) { setResult(null); setError(extractApiError(err).message); }
      } finally {
        if (request === generation.current) setLoading(false);
      }
    },
    [enabled],
  );

  useEffect(() => {
    let active = true;
    const request = ++generation.current;
    const requestKey = keyRef.current;
    if (!enabled) {
      return;
    }

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setLoading(true);
        setError(null);
        return fetcherRef.current();
      })
      .then((result) => {
        if (active && request === generation.current && result !== null) {
          setResult({ value: result, key: requestKey });
        }
      })
      .catch((err: unknown) => {
        if (active && request === generation.current) {
          setResult(null);
          setError(extractApiError(err).message);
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
  }, [enabled, ...deps]);

  const reload = useCallback(() => execute(false), [execute]);

  // Existing data for this exact dependency key remains visible during refresh.
  return { data, loading: loading && data === null, error, reload };
}
