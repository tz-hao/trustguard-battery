import { NextResponse } from 'next/server';
import { callSessionApi, getSessionActor } from '@/lib/server/session';

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const headers = { 'Cache-Control': 'private, no-store' };
  const { name, identity } = await getSessionActor();
  const res = await callSessionApi(name, 'GET', `/reports/${encodeURIComponent(id)}/content`);
  if (res.status !== 200) {
    return NextResponse.json({ allowed: false, status: res.status, actor: identity, error: res.data }, { status: res.status, headers });
  }
  const text = res.rawBuffer ? res.rawBuffer.toString('utf8') : '';
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // plain text fallback
  }
  return NextResponse.json({ allowed: true, actor: identity, reportId: id, content: parsed }, {headers});
}
