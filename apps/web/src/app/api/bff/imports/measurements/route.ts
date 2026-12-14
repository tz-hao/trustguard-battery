import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import { measurementIssue, type MeasurementRow } from '@/lib/measurement';
import { NextResponse } from 'next/server';
import { getDemoSourceSigningKeyPem, sha256Hex } from '@/lib/server/api-client';
import { callSessionApi, getSessionActor, jsonRelay, verifyCsrf } from '@/lib/server/session';

export async function POST(request: Request) {
  const csrf = verifyCsrf(request);
  if (csrf) return csrf;

  const { name } = await getSessionActor();
  const body = (await request.json().catch(() => ({}))) as {
    requestId?: string;
    batchId?: string;
    rows?: MeasurementRow[];
  };

  const batchId = typeof body?.batchId === 'string' ? body.batchId.trim() : '';
  const rows = Array.isArray(body?.rows) ? body.rows : [];
  if (!batchId || rows.length === 0 || rows.length > 50) {
    return NextResponse.json({ code: 'INVALID_INPUT', message: '请提供有效的批次号与 1~50 条检测量测行' }, { status: 400 });
  }

  const header = 'asset_id,batch_id,chemistry,model,condition,capacity_mah,resistance_uohm,voltage_mv,temperature_c,simulation';
  const csvLines = [header];
  const seen = new Set<string>();
  for (const [index, r] of rows.entries()) {
    const issue = measurementIssue(r, batchId);
    if (issue || seen.has(r.asset_id.trim())) {
      return NextResponse.json({code: 'INVALID_INPUT', message: `第 ${index + 1} 行：${issue || '电芯重复。'}`}, {status: 400});
    }
    seen.add(r.asset_id.trim());
    csvLines.push([
      r.asset_id.trim(), batchId, r.chemistry, r.model.trim(), (r.condition ?? '25C-1C').trim(),
      r.capacity_mah, r.resistance_uohm, r.voltage_mv, r.temperature_c, 'true',
    ].map(value => typeof value === 'string' && /[,"\n\r]/.test(value)
      ? '"' + value.replaceAll('"', '""') + '"' : value).join(','));
  }
  const content = Buffer.from(`${csvLines.join('\n')}\n`, 'utf8');
  const issuedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const payloadHash = sha256Hex(content);
  const manifest = JSON.stringify({ sourceId: 'lab-source', batchId, payloadHash, issuedAt });
  const key = createPrivateKey(getDemoSourceSigningKeyPem());
  const signature = sign(null, Buffer.from(manifest, 'utf8'), key).toString('base64');

  const res = await callSessionApi(name, 'POST', '/imports/measurements', {
    requestId: body.requestId ?? `ui-csv-${randomUUID().slice(0, 8)}`,
    sourceId: 'lab-source',
    batchId,
    issuedAt,
    signature,
    contentBase64: content.toString('base64'),
  });
  return jsonRelay(res);
}
