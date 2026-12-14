import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import { NextResponse } from 'next/server';
import { canonicalJson, getActorPrivateKeyPem, sha256Hex } from '@/lib/server/api-client';
import { callSessionApi, getSessionActor, jsonRelay, verifyCsrf } from '@/lib/server/session';
import { inspectionIssue, inspectionRequestId, inspectionResults, type InspectionResult, type InspectionState, type Retest } from '@/lib/inspection';

export async function GET(request: Request) {
  const { name } = await getSessionActor();
  const subject = new URL(request.url).searchParams.get('subject');
  const res = await callSessionApi(name, 'GET', subject ? `/quality/${encodeURIComponent(subject)}` : '/overview/inspections');
  return jsonRelay(res);
}

export async function POST(request: Request) {
  const csrf = verifyCsrf(request);
  if (csrf) return csrf;
  const { name, identity } = await getSessionActor();
  if (identity.workspace !== 'business' || identity.role !== 'inspector' || identity.mspId !== 'LabOrgMSP')
    return NextResponse.json({code:'FORBIDDEN'},{status:403});
  const body = (await request.json().catch(() => ({}))) as {
    assetId?: string;
    result?: InspectionResult;
    note?: string;
    retest?: boolean;
    expectedVersion?: number;
    expectedActor?: string;
    requestId?: string;
  };
  if (body?.expectedActor !== undefined && body.expectedActor !== name) {
    return NextResponse.json({code:'SESSION_SCOPE_CHANGED'},{status:403});
  }
  if (body?.requestId !== undefined && (body.expectedActor !== name || typeof body.requestId !== 'string' ||
      !inspectionRequestId.test(body.requestId))) {
    return NextResponse.json({code:'INVALID_REQUEST_ID'},{status:400});
  }
  if (typeof body?.assetId !== 'string' || !body.assetId || !body.result || !inspectionResults.includes(body.result) ||
      (body.retest !== undefined && typeof body.retest !== 'boolean')) {
    return NextResponse.json({ code: 'INVALID_INPUT' }, { status: 400 });
  }
  const batch = body.assetId.startsWith('batch:');
  // An uninspected asset cannot have a retest. Later versions need a live proposal check.
  const first = !batch && body.expectedVersion === 0 && !body.retest;
  const id = encodeURIComponent(body.assetId);
  const res = await callSessionApi<InspectionState | {state: InspectionState; proposal: Retest | null}>(
    name, 'GET', first ? '/assets/' + id : '/quality/' + id + '?view=current');
  if (res.status !== 200) return jsonRelay(res);
  const subject = res.data;
  if (!subject || typeof subject !== 'object' || (!first && !('proposal' in subject)))
    return NextResponse.json({code:'VERSION_CONFLICT'}, {status:409});
  const { state: current, proposal } = 'proposal' in subject ? subject : {state:subject, proposal:null};
  if (!current || (body.expectedVersion !== undefined && body.expectedVersion !== current.inspectionVersion))
    return NextResponse.json({code:'VERSION_CONFLICT'},{status:409});
  const issue = inspectionIssue(current, body.result, proposal, !!body.retest);
  if (issue) return NextResponse.json({code:issue.code}, {status:409});
  const nextVersion = current.inspectionVersion + 1;
  const reportId = `ui-ins-${randomUUID().slice(0, 8)}`;
  // Keep the signed report ID server-issued. Correlate the two operations without reusing an upload as a command.
  const reference = body.requestId?.slice('cmd-'.length) ?? reportId;
  const commandId = `cmd-${reference}`;
  const uploadId = `up-${reference}`;
  const plaintext = Buffer.from(
    JSON.stringify({
      simulation: true,
      assetId: body.assetId,
      result: body.result,
      version: nextVersion,
      note: body.note ?? 'Web 检测中心人工复核签发（模拟）',
      issuedBy: identity.name,
      issuedAt: new Date().toISOString(),
    }),
    'utf8',
  );
  const plaintextHash = sha256Hex(plaintext);
  const binding = { id: reportId, assetId: body.assetId, version: nextVersion, plaintextHash };
  const key = createPrivateKey(getActorPrivateKeyPem(name));
  const sourceSignature = sign('sha256', Buffer.from(canonicalJson(binding)), key).toString('base64');

  const uploadRes = await callSessionApi<{
    stored: boolean; requestId: string; id: string; assetId: string; version: number; hash: string; sourceHash: string;
  }>(name, 'POST', '/reports', {
    requestId: uploadId,
    ...binding,
    sourceSignature,
    contentBase64: plaintext.toString('base64'),
  });
  if (uploadRes.status !== 201) {
    return NextResponse.json({ stage: 'report-upload-rejected', httpStatus: uploadRes.status, error: uploadRes.data }, { status: uploadRes.status });
  }

  const saved = uploadRes.data;
  if (saved?.stored !== true || saved.requestId !== uploadId || saved.id !== reportId || saved.assetId !== body.assetId ||
      saved.version !== nextVersion || saved.hash !== plaintextHash || saved.sourceHash !== sha256Hex(canonicalJson(binding))) {
    return NextResponse.json({code:'REPORT_RECEIPT_MISMATCH'},{status:502});
  }

  const resource = body.retest ? 'retest-completions' : batch ? 'batch-inspections' : 'inspections';
  const cmdRes = await callSessionApi(name, 'POST', `/commands/${resource}`, {
    requestId: commandId,
    data: {
      id: reportId,
      assetId: body.assetId,
      version: nextVersion,
      result: body.result,
      reportHash: plaintextHash,
      sourceHash: uploadRes.data.sourceHash,
    },
  });
  return NextResponse.json({ reportUpload: uploadRes.data, command: cmdRes.data }, { status: cmdRes.status });
}
