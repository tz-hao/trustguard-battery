import type { PublicIdentity } from '../types';
import { workspaceRoster } from '../permissions';
import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import path from 'node:path';
import { callBackendApi, getRuntimeDir, listPublicIdentities, type ApiResponse } from './api-client';
import { reviewerEnabled } from './management-login';
import { DemoSessions, SESSION_COOKIE } from './demo-sessions';

let sessions: DemoSessions | undefined;
export function sessionStore() {
  return sessions ??= new DemoSessions(path.join(getRuntimeDir(), 'demo-sessions.sqlite'));
}

export function sessionIdentity(token?: string) {
  if (!token) return undefined;
  const session = sessionStore().read(token);
  if (!session || session.taskAsset?.startsWith('@lab:')) return undefined;
  const identities = listPublicIdentities();
  const task = session.taskAsset && identities.find(i=>i.name===session.actor && i.mspId===session.organization);
  if (task && session.workspace === 'business') return {...task, workspace: session.workspace, taskAsset: session.taskAsset!};
  const currentRole=identities.find(i=>i.name===session.actor && i.mspId===session.organization)?.role;
  const identity=workspaceRoster(identities, session.workspace, session.organization,currentRole).find(i=>i.name===session.actor);
  if (identity?.workspace === 'management' && identity.role === 'auditor' && !reviewerEnabled(identity.mspId)) return undefined;
  return identity;
}

// A tab may return to the same role after logging in again. This is a
// namespace for public references, never a grant or a session identifier.
export function receiptScope(actor: PublicIdentity) {
  return createHash('sha256').update(JSON.stringify([
    actor.mspId, actor.name, actor.role, actor.fingerprintPrefix, actor.workspace, actor.taskAsset,
  ])).digest('hex');
}

export async function getSessionActor() {
  const cookieStore = await cookies();
  const identity = sessionIdentity(cookieStore.get(SESSION_COOKIE)?.value);
  if (!identity) throw new Error('SESSION_REQUIRED');
  return { name: identity.name, identity };
}

// Resolve the original request cookie again at each mTLS boundary. This also
// protects later steps in a multi-request operation after a switch or logout.
export async function callSessionApi<T = unknown>(
  actorName: string, method: 'GET' | 'POST', route: string, body?: unknown,
): Promise<ApiResponse<T>> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const current = () => sessionIdentity(token)?.name === actorName;
  if (!current()) throw new Error('SESSION_CHANGED');
  const result = await callBackendApi<T>(actorName, method, route, body, createHash('sha256').update(token!).digest('hex'));
  if (!current()) throw new Error('SESSION_CHANGED');
  return result;
}

export function jsonRelay<T>(res: ApiResponse<T>) {
  return NextResponse.json(res.data, { status: res.status });
}

export function verifyCsrf(request: Request): NextResponse | null {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const contentType = request.headers.get('content-type') ?? '';

  if (!contentType.toLowerCase().includes('application/json')) {
    return NextResponse.json({ code: 'CSRF_CONTENT_TYPE_REQUIRED' }, { status: 403 });
  }

  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (host && originHost !== host) {
        return NextResponse.json({ code: 'CSRF_ORIGIN_MISMATCH', originHost, expectedHost: host }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ code: 'CSRF_INVALID_ORIGIN' }, { status: 403 });
    }
  } else if (referer) {
    try {
      const refHost = new URL(referer).host;
      if (host && refHost !== host) {
        return NextResponse.json({ code: 'CSRF_ORIGIN_MISMATCH', originHost: refHost, expectedHost: host }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ code: 'CSRF_INVALID_ORIGIN' }, { status: 403 });
    }
  }

  return null;
}
