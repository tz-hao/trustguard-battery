'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Source = { actor?: string; url: string };
interface Overview<T> {
  source: Source;
  data: T | null;
  error: number | null;
  loading: boolean;
}

export function useOverview<T>(url: string, actor: string | undefined) {
  // A refresh can retain this view's last good data. Switching the URL or
  // actor starts a new read, even when returning to an earlier selection.
  const source = useMemo(() => ({ actor, url }), [actor, url]);
  const [overview, setOverview] = useState<Overview<T> | null>(null);
  const active = useRef<Source | null>(null);
  const pending = useRef<AbortController | null>(null);

  const read = useCallback(() => {
    if (!source.actor || active.current !== source || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    const failed = (error: number) => {
      if (!request.signal.aborted) setOverview(prev => ({
        // A transient outage may keep a last good snapshot. A revoked session may not.
        source, data: error !== 401 && error !== 403 && prev?.source === source ? prev.data : null, error, loading:false,
      }));
    };
    return fetch(source.url, { cache:'no-store', signal:request.signal })
      .then(async response => {
        if (!response.ok) return failed(response.status);
        const data = await response.json() as T;
        if (!request.signal.aborted) setOverview({source, data, error:null, loading:false});
      })
      .catch(() => failed(0))
      .finally(() => { if (pending.current === request) pending.current = null; });
  }, [source]);

  useEffect(() => {
    active.current = source;
    let mounted = true;
    // Avoid starting a read for an instance that is already being replaced.
    queueMicrotask(() => { if (mounted) void read(); });
    return () => {
      mounted = false;
      active.current = null;
      pending.current?.abort();
      pending.current = null;
    };
  }, [source, read]);

  const current = overview?.source === source ? overview : null;
  function load() {
    const request = read();
    if (request) setOverview(prev => ({
      source, data: prev?.source === source ? prev.data : null, error:null, loading:true,
    }));
    return request;
  }
  return { data: current?.data ?? null, loading: current?.loading ?? true, error: current?.error ?? null, load };
}
