'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PublicIdentity } from '@/lib/types';
import { canAccessRoute, getCapabilities, getDefaultRouteForActor, type RoleCapabilities } from '@/lib/permissions';

interface IdentityContextValue {
  actor: PublicIdentity | null;
  identities: PublicIdentity[];
  capabilities: RoleCapabilities;
  authenticated: boolean;
  loading: boolean;
  switching: boolean;
  roleScoped: boolean;
  switchActor: (actorName: string, options?: {management?:boolean;password?:string;assetId?:string;transferId?:string}) => Promise<void>;
  logout: () => Promise<void>;
}

const IdentityContext = createContext<IdentityContextValue>({
  actor: null,
  identities: [],
  capabilities: getCapabilities(null),
  authenticated: false,
  loading: true,
  switching: false,
  roleScoped: true,
  switchActor: async () => {},
  logout: async () => {},
});

export function IdentityProvider({ children }: { children: React.ReactNode }) {
  const [actor, setActor] = useState<PublicIdentity | null>(null);
  const [identities, setIdentities] = useState<PublicIdentity[]>([]);
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const readVersion = useRef(0);
  const sessionChanged = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const version = ++readVersion.current;
    try {
      const res = await fetch('/api/bff/session', { cache: 'no-store', signal });
      if (res.ok) {
        const data = (await res.json()) as {
          actor: PublicIdentity | null;
          identities: PublicIdentity[];
          authenticated?: boolean;
        };
        if (signal?.aborted || version !== readVersion.current) return;
        if (sessionChanged.current && window.location.pathname !== '/login') {
          // A changed role may no longer have access to the previous tab's URL.
          if (!data.actor) window.location.replace('/login');
          else if (!canAccessRoute(data.actor, window.location.pathname)) {
            window.location.replace(getDefaultRouteForActor(data.actor));
          } else {
            // Re-evaluate server components and cached data under the new identity.
            window.location.reload();
          }
          return;
        }
        sessionChanged.current = false;
        setActor(data.actor);
        setIdentities(data.identities);
        setAuthenticated(typeof data.authenticated === 'boolean' ? data.authenticated : true);
      } else throw new Error('SESSION_READ_FAILED');
    } catch {
      if (!signal?.aborted && version === readVersion.current) {
        sessionChanged.current = false;
        setActor(null);
        setIdentities([]);
        setAuthenticated(false);
      }
    } finally {
      if (!signal?.aborted && version === readVersion.current && !sessionChanged.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const lifetime = new AbortController();
    const refresh = () => {
      if (!lifetime.signal.aborted) void load(lifetime.signal);
    };
    const bus = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('tg-session-change');
    channel.current = bus;
    if (bus) bus.onmessage = () => {
      setLoading(true);
      sessionChanged.current = true;
      refresh();
    };
    window.addEventListener('focus', refresh);
    queueMicrotask(refresh);
    return () => {
      lifetime.abort();
      window.removeEventListener('focus', refresh);
      channel.current = null;
      bus?.close();
    };
  }, [load]);

  const switchActor = useCallback(
    async (actorName: string, options?: {management?:boolean;password?:string;assetId?:string;transferId?:string}) => {
      setSwitching(true);
      try {
        const manage=options?.management ?? (actor?.workspace === 'management');
        const res = await fetch(manage ? '/api/bff/management-session' : '/api/bff/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ actorName, password:options?.password, assetId:options?.assetId, transferId:options?.transferId, intent: options?.assetId ? 'task' : authenticated ? 'switch' : 'login' }),
        });
        if (res.ok) {
          const data = (await res.json()) as { actor: PublicIdentity; identities: PublicIdentity[] };
          readVersion.current++;
          setLoading(false);
          setActor(data.actor);
          setIdentities(data.identities);
          setAuthenticated(true);
          channel.current?.postMessage('changed');
        } else {
          if (res.status === 401 && !authenticated) {
            await fetch('/api/bff/session', { method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ clearExpired: true }) });
          }
          await load();
          throw new Error('岗位切换未获授权，请重新选择本企业岗位');
        }
      } finally {
        setSwitching(false);
      }
    },
    [actor?.workspace, authenticated, load],
  );

  const logout = useCallback(async () => {
    setSwitching(true);
    try {
      const res = await fetch('/api/bff/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ logout: true }),
      });
      if (!res.ok) throw new Error('退出未完成，请重试');
      const data = await res.json() as { identities: PublicIdentity[] };
      readVersion.current++;
      setLoading(false);
      setActor(null);
      setIdentities(data.identities);
      setAuthenticated(false);
      channel.current?.postMessage('changed');
    } finally {
      setSwitching(false);
    }
  }, []);

  const capabilities = useMemo(() => getCapabilities(actor), [actor]);

  return (
    <IdentityContext.Provider
      value={{
        actor,
        identities,
        capabilities,
        authenticated,
        loading,
        switching,
        roleScoped: true,
        switchActor,
        logout,
      }}
    >
      {children}
    </IdentityContext.Provider>
  );
}

export function useIdentity() {
  return useContext(IdentityContext);
}
