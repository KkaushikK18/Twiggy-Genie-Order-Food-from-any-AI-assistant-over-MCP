import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiscoverResponse } from '@twiggy/contracts';
import { api, query } from '../services/api.js';
import { toSearchParams, type Filters } from '../state/discovery.js';

/** One request per filter change; stale responses are aborted and ignored. */
export function useDiscover(filters: Filters, enabled: boolean, reloadKey: unknown) {
  const [data, setData] = useState<DiscoverResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);
  const key = JSON.stringify([toSearchParams(filters), reloadKey, enabled, attempt]);
  const [resolved, setResolved] = useState('');

  useEffect(() => {
    if (!enabled) {
      setData(null);
      return;
    }
    const id = ++seq.current;
    const controller = new AbortController();
    setData(null);
    setLoading(true);
    setError('');
    api<DiscoverResponse>(
      'discover' + query(toSearchParams(filters) as Record<string, string | number | boolean | string[] | undefined>),
      {
        signal: controller.signal,
      },
    )
      .then((d) => {
        if (id === seq.current) {
          setData(d);
          setResolved(key);
        }
      })
      .catch((e) => {
        if ((e as Error).name !== 'AbortError' && id === seq.current) setError((e as Error).message);
      })
      .finally(() => id === seq.current && setLoading(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, attempt, reloadKey]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return {
    data: enabled && resolved === key && !error ? data : null,
    loading: loading || (enabled && !error && resolved !== key),
    error,
    retry,
  };
}
