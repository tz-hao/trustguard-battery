import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { callSessionApi, getSessionActor, jsonRelay, verifyCsrf } from '@/lib/server/session';

export async function POST(request: Request) {
  const csrf = verifyCsrf(request);
  if (csrf) return csrf;
  const { name } = await getSessionActor();
  const body = (await request.json().catch(() => ({}))) as { requestId?: string; id?: string; packId?: string; expectedActor?: string };
  if (body?.expectedActor !== undefined && body.expectedActor !== name) {
    return NextResponse.json({ code: 'SESSION_SCOPE_CHANGED' }, { status: 403 });
  }
  if (typeof body?.packId !== 'string' || !body.packId.trim()) {
    return NextResponse.json({ code: 'INVALID_INPUT' }, { status: 400 });
  }
  const payload = {
    requestId: body.requestId ?? `relreq-${randomUUID().slice(0, 8)}`,
    id: body.id ?? `rel-${randomUUID().slice(0, 8)}`,
    packId: body.packId.trim(),
  };
  const res = await callSessionApi(name, 'POST', '/release/requests', payload);
  return jsonRelay(res);
}
