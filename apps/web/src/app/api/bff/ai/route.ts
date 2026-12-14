import { NextRequest, NextResponse } from 'next/server';
import { callSessionApi, getSessionActor, jsonRelay } from '@/lib/server/session';

const validId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
const error = (code: string, status: number) => NextResponse.json({ code }, { status });

export async function GET(req: NextRequest) {
  const asset = req.nextUrl.searchParams.get('assetId');
  const id = req.nextUrl.searchParams.get('requestId');
  if ((asset !== null && !validId.test(asset)) || (id !== null && !validId.test(id)) || (asset && id))
    return error('INVALID_INPUT', 400);
  const path = id ? '/ai/analyses/' + id : asset ? '/ai/assets/' + asset + '/latest' : '/ai/status';
  try {
    const { name } = await getSessionActor();
    const response = jsonRelay(await callSessionApi(name, 'GET', path));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch { return error('AI_DEPENDENCY_UNAVAILABLE', 503); }
}
