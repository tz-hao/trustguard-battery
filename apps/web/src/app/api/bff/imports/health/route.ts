import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import { NextResponse } from 'next/server';
import { MAX_CYCLES, validHealthCount } from '@/lib/health-input';
import { getDemoSourceSigningKeyPem } from '@/lib/server/api-client';
import { callSessionApi, getSessionActor, jsonRelay, verifyCsrf } from '@/lib/server/session';

export async function POST(request: Request) {
  const csrf = verifyCsrf(request);
  if (csrf) return csrf;

  const { name } = await getSessionActor();
  const body = (await request.json().catch(() => ({}))) as {
    requestId?: string;
    expectedActor?: string;
    id?: string;
    assetId?: string;
    measuredAt?: string;
    sohBasisPoints?: number;
    cycleCount?: number;
  };

  if (body?.expectedActor !== undefined && body.expectedActor !== name) {
    return NextResponse.json({ code: 'SESSION_SCOPE_CHANGED' }, { status: 403 });
  }
  if (typeof body?.assetId !== 'string' || !body.assetId.trim() ||
      !validHealthCount(body.sohBasisPoints, 10000) || !validHealthCount(body.cycleCount, MAX_CYCLES) ||
      [body.id, body.measuredAt, body.requestId].some(value => value !== undefined && typeof value !== 'string')) {
    return NextResponse.json({ code: 'INVALID_INPUT', message: '请核对资产 ID、SOH 基点和循环次数的整数范围' }, { status: 400 });
  }

  const snapId = body.id?.trim() || `ui-health-${randomUUID().slice(0, 8)}`;
  const measuredAt = (body.measuredAt?.trim() || new Date().toISOString()).replace(/\.\d{3}Z$/, 'Z');
  const unsigned = {
    sourceId: 'lab-source',
    id: snapId,
    assetId: body.assetId.trim(),
    measuredAt,
    sohBasisPoints: body.sohBasisPoints,
    cycleCount: body.cycleCount,
    simulation: true,
  };
  const key = createPrivateKey(getDemoSourceSigningKeyPem());
  const signature = sign(null, Buffer.from(JSON.stringify(unsigned), 'utf8'), key).toString('base64');

  const res = await callSessionApi(name, 'POST', '/imports/health', {
    requestId: body.requestId ?? `ui-hp-${randomUUID().slice(0, 8)}`,
    ...unsigned,
    signature,
  });
  return jsonRelay(res);
}
