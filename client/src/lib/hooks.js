import { useCallback, useEffect, useRef, useState } from 'react';
import { get } from './api.js';

/** Loads `path`, optionally polling every `interval` ms. Returns { data, error, loading, reload, setData }. */
export function useApi(path, { interval, skip } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!skip && !!path);
  const live = useRef(true);

  const reload = useCallback(async () => {
    if (!path || skip) return;
    try {
      const d = await get(path);
      if (live.current) { setData(d); setError(null); }
      return d;
    } catch (e) {
      if (live.current) setError(e);
    } finally {
      if (live.current) setLoading(false);
    }
  }, [path, skip]);

  useEffect(() => {
    live.current = true;
    setLoading(!skip && !!path);
    reload();
    let t;
    if (interval) t = setInterval(reload, interval);
    return () => { live.current = false; clearInterval(t); };
  }, [reload, interval, path, skip]);

  return { data, error, loading, reload, setData };
}

/** Wraps an async action with busy state and toast feedback. */
export function useAction(toast) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, okMessage) => {
    setBusy(true);
    try {
      const r = await fn();
      if (okMessage && toast) toast(typeof okMessage === 'function' ? okMessage(r) : okMessage);
      return r;
    } catch (e) {
      if (toast) toast(e.message, 'bad');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return [run, busy];
}
