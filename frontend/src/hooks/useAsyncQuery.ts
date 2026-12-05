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
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const execute = useCallback(
    async (isInitial: boolean) => {
      if (!enabled) return;
      if (!isInitial) {
        setLoading(true);
      }
      setError(null);
      try {
        const result = await fetcherRef.current();
        setData(result);
      } catch (err) {
        setError(extractApiError(err).message);
      } finally {
        setLoading(false);
      }
    },
    [enabled],
  );

  useEffect(() => {
    let active = true;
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
        if (active && result !== null) {
          setData(result);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(extractApiError(err).message);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);

  const reload = useCallback(() => execute(false), [execute]);

  return { data, loading, error, reload };
}
