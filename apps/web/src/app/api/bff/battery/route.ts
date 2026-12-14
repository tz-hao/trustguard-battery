import { NextRequest, NextResponse } from 'next/server';
import { checkIpRateLimit } from '@/lib/server/rate-limit';
import { callSessionApi, getSessionActor } from '@/lib/server/session';
import type { BatteryAssetView, ParsedCodeView } from '@/lib/types';
import { canRequestHealth, canRequestHolderReports } from '@/lib/permissions';
import { reviewerOrganizations } from '@/lib/server/management-login';

export async function GET(req: NextRequest) {
  try {
    return await lookupBattery(req);
  } catch (error) {
    // Session validity is rechecked after every protected read, including on logout.
    if (error instanceof Error && (error.message === 'SESSION_CHANGED' || error.message === 'SESSION_REQUIRED')) {
      return NextResponse.json({code:error.message}, {
        status:error.message === 'SESSION_REQUIRED' ? 401 : 409,
        headers:{'Cache-Control':'private, no-store'},
      });
    }
    throw error;
  }
}

async function lookupBattery(req: NextRequest) {
  const limited = checkIpRateLimit(req, 'battery-code', 60, 'TRUSTGUARD_BFF_CODE_RATE_LIMIT');
  if (limited) return limited;
  const rawCode = (req.nextUrl.searchParams.get('code') ?? '').trim().toUpperCase();
  if (!rawCode) {
    return NextResponse.json({ code: 'INVALID_INPUT', message: '请输入电池编码' }, { status: 400 });
  }
  const { name, identity } = await getSessionActor();
  const encoded = encodeURIComponent(rawCode);

  const parsedRes = await callSessionApi<ParsedCodeView & { code?: string }>(name, 'GET', `/codes/${encoded}`);
  if (parsedRes.status !== 200) {
    if ([401,403,429].includes(parsedRes.status) || parsedRes.status>=500)
      return NextResponse.json(parsedRes.data,{status:parsedRes.status});
    return NextResponse.json({
      codeValid: false,
      rawCode,
      parseError: parsedRes.data,
      battery: null,
    });
  }

  const batteryRes = await callSessionApi<BatteryAssetView & { code?: string }>(name, 'GET', `/batteries/${encoded}`);
  if (batteryRes.status !== 200) {
    if ([401,403,429].includes(batteryRes.status) || batteryRes.status>=500)
      return NextResponse.json(batteryRes.data,{status:batteryRes.status});
    // Structure is valid under GB/T 34014, but battery may not be registered on-chain yet (e.g., standard example 101PE052011A117AA0000100)
    const makerCode = parsedRes.data.makerCode;
    const makerRes = await callSessionApi(name, 'GET', `/makers/${encodeURIComponent(makerCode)}`);
    return NextResponse.json({
      codeValid: true,
      rawCode,
      parsed: parsedRes.data,
      registered: false,
      maker: makerRes.status === 200 ? makerRes.data : null,
      battery: null,
      unregisteredReason: (batteryRes.data as { code?: string })?.code ?? 'NOT_FOUND',
      actor: identity,
    });
  }

  const asset = batteryRes.data;
  if (identity.taskAsset && identity.taskAsset !== asset.id) {
    return NextResponse.json({ code: 'TASK_ASSET_MISMATCH' }, { status: 403 });
  }
  const view = req.headers.get('x-trustguard-view');
  const dossier = view === 'identity' || view === 'confirmed';
  // Only a pristine v1 asset cannot yet have edges or corrected dates. Never
  // infer an empty history from the absence of a *current* parent alone.
  const pristine = asset.state === 'REGISTERED' && asset.version === 1 &&
    !asset.parentId && !asset.children?.length && !asset.originAssetId &&
    !asset.installedAt && !asset.firstUseAt && !asset.retiredAt && !asset.scrappedAt;
  const empty = {status: 200, data: []};
  const accessView = asset.inspectionVersion > 0 && canRequestHolderReports(identity,asset) ? '?view=holder-access' : '';
  const [healthRes, historyRes, inspectionsRes, edgesRes, correctionsRes, snapshotRes] = await Promise.all([
    canRequestHealth(identity, asset) ? callSessionApi(name, 'GET', `/batteries/${encoded}/health`) : null,
    callSessionApi(name, 'GET', `/assets/${encodeURIComponent(asset.id)}/history`),
    dossier && pristine && asset.inspectionVersion === 0 ? empty :
      callSessionApi(name, 'GET', `/assets/${encodeURIComponent(asset.id)}/inspections${accessView}`),
    dossier && pristine ? empty : callSessionApi(name, 'GET', `/assets/${encodeURIComponent(asset.id)}/assembly-history`),
    dossier && pristine ? empty : callSessionApi<{state:string; proposerMSP:string; proposerRole:string}[]>(
      name, 'GET', `/assets/${encodeURIComponent(asset.id)}/corrections`),
    !dossier && asset.type === 'PACK'
      ? callSessionApi(name, 'GET', `/assets/${encodeURIComponent(asset.id)}/snapshot`)
      : Promise.resolve(null),
  ]);

  const corrections = correctionsRes.status === 200 && Array.isArray(correctionsRes.data) ? correctionsRes.data : [];
  // Only the originating operator needs to compare the pending proposal with the active policy.
  const checkPolicy = ['operator','recycler'].includes(identity.role) && corrections.some(row =>
    row.state === 'PENDING' && row.proposerMSP === identity.mspId && row.proposerRole === identity.role);
  const policy = checkPolicy ? await callSessionApi<{version:number}>(name, 'GET', '/policies/current') : null;
  if (view === 'confirmed' && [healthRes, historyRes, inspectionsRes, edgesRes, correctionsRes, policy]
    .some(result => result?.status === 429)) {
    return NextResponse.json({code:'RATE_LIMITED'}, {status:429, headers:{'Cache-Control':'private, no-store'}});
  }

  // Match the required signers in chaincode/domain/correction.go. The client
  // only needs to know whether a new proposal has a complete review path.
  let correctionReviewAvailable: boolean | undefined;
  if (dossier && asset.type === 'PACK' && ['operator','recycler'].includes(identity.role)
    && (asset.makerMSP === identity.mspId || asset.holderMSP === identity.mspId)) {
    const reviewers = new Set<string>(reviewerOrganizations());
    correctionReviewAvailable = [asset.makerMSP, asset.holderMSP, 'LabOrgMSP'].every(org => reviewers.has(org));
  }

  // The lifecycle endpoint projects these exact fields from the same asset.
  const {state, statusLabel, installedAt, firstUseAt, serviceAge, retiredAt, scrappedAt, scrapped, evidence, asOf} = asset;
  return NextResponse.json({
    codeValid: true,
    rawCode,
    parsed: parsedRes.data,
    registered: true,
    battery: asset,
    lifecycle: {state, statusLabel, installedAt, firstUseAt, serviceAge, retiredAt, scrappedAt, scrapped, evidence, asOf},
    health: !healthRes || healthRes.status === 403 ? { allowed: false, status: 403 }
      : healthRes.status === 200 ? { allowed: true, data: healthRes.data }
      : { allowed: false, status: healthRes.status },
    history: historyRes.status === 200 ? historyRes.data : [],
    inspections: inspectionsRes.status === 200 ? inspectionsRes.data : [],
    edges: edgesRes.status === 200 ? edgesRes.data : [],
    corrections,
    correctionReviewAvailable,
    correctionPolicyVersion: policy?.status === 200 ? policy.data?.version : checkPolicy ? null : undefined,
    // Keep the existing arrays for consumers, but never present a failed read as an empty ledger.
    evidenceReadErrors: {
      history: historyRes.status === 200 ? null : historyRes.status,
      inspections: inspectionsRes.status === 200 ? null : inspectionsRes.status,
      edges: edgesRes.status === 200 ? null : edgesRes.status,
      corrections: correctionsRes.status === 200 ? null : correctionsRes.status,
    },
    correctionReadError: correctionsRes.status === 200 ? null : correctionsRes.status,
    snapshot: snapshotRes && snapshotRes.status === 200 ? snapshotRes.data : null,
    actor: identity,
  }, {headers:{'Cache-Control':'private, no-store'}});
}
