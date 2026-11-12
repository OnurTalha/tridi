import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api.ts';

/** Fetches a GET endpoint, optionally re-polling it, and exposes reload(). */
export function useApi<T>(path: string | null, opts: { poll?: number } = {}) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const latest = useRef(path);
  latest.current = path;

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      if (latest.current === path) {
        setData(d);
        setError(null);
      }
    } catch (err) {
      if (latest.current === path) setError(errorMessage(err));
    } finally {
      if (latest.current === path) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    reload();
    if (!opts.poll) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, opts.poll);
    return () => clearInterval(t);
  }, [reload, opts.poll]);

  return { data, error, loading, reload, setData };
}

/** Re-renders every `ms` so relative times ("in 5m") stay fresh. */
export function useTick(ms = 30_000) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
