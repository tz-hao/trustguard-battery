import { workspaceRoster } from '@/lib/permissions';
import type { PublicIdentity } from '@/lib/types';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { listPublicIdentities } from '@/lib/server/api-client';
import { verifyManagementLogin } from '@/lib/server/management-login';
import { checkIpRateLimit } from '@/lib/server/rate-limit';
import { SESSION_COOKIE } from '@/lib/server/demo-sessions';
import { callSessionApi, receiptScope, sessionIdentity, sessionStore, verifyCsrf } from '@/lib/server/session';

function taskAccess(actor: PublicIdentity, all: PublicIdentity[]): PublicIdentity['taskAccess'] {
  if (actor.workspace !== 'business' || actor.taskAsset || actor.role === 'approver') return;
  const prefix = actor.mspId === 'CellOrgMSP' ? 'cell' : actor.mspId === 'LabOrgMSP' ? 'lab' : null;
  if (!prefix) return;
  const configured = (role: 'custodian' | 'operator') =>
    all.find(i => i.mspId === actor.mspId && i.role === role && i.name === prefix + '-' + role)?.name;
  const custodian = configured('custodian');
  const operator = prefix === 'cell' ? configured('operator') : undefined;
  return custodian || operator ? { custodian, operator } : undefined;
}

function currentActor(actor: PublicIdentity, all: PublicIdentity[]) {
  return {...actor, receiptScope: receiptScope(actor), taskAccess: taskAccess(actor, all)};
}

function withSession(token:string, actor:PublicIdentity & {workspace:'business'|'management'}, all:PublicIdentity[], request:Request) {
  const response=NextResponse.json({
    actor: currentActor(actor, all), authenticated:true,
    identities: workspaceRoster(all, actor.workspace, actor.mspId, actor.role),
  },{headers:{'Cache-Control':'no-store'}});
  response.cookies.set(SESSION_COOKIE,token,{httpOnly:true,sameSite:'strict',path:'/',secure:new URL(request.url).protocol==='https:'});
  return response;
}
export async function GET() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const actor = sessionIdentity(token);
  const all = listPublicIdentities();
  const response = NextResponse.json({
    actor: actor ? currentActor(actor, all) : null, authenticated: Boolean(actor),
    identities: workspaceRoster(all, actor?.workspace ?? 'business', actor?.mspId, actor?.role),
  }, { headers: { 'Cache-Control': 'no-store' } });
  // A late GET must never clear the cookie of a more recent login or switch.
  return response;
}

export async function POST(request: NextRequest) {
  const csrf = verifyCsrf(request);
  if (csrf) return csrf;
  const body = await request.json().catch(() => null);
  let previous = (await cookies()).get(SESSION_COOKIE)?.value;
  if (body?.clearExpired === true) {
    if (sessionStore().read(previous)) return NextResponse.json({ code: 'SESSION_ACTIVE' }, { status: 409 });
    const response = NextResponse.json({ authenticated: false });
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }
  if (body?.logout === true) {
    sessionStore().revoke(previous);
    const response = NextResponse.json({ actor: null, authenticated: false, identities: workspaceRoster(listPublicIdentities(),'business') });
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }
  const all = listPublicIdentities();
  const active = sessionIdentity(previous);
  const workspace = new URL(request.url).pathname.endsWith('/management-session') ? 'management' : 'business';
  let prior = sessionStore().read(previous);
  // A disabled reviewer may still have an unexpired cookie. A fresh login retires
  // that unusable grant without allowing an active session to switch its scope.
  if (body?.intent === 'login' && !active && prior?.workspace === 'management' && !prior.taskAsset) {
    sessionStore().revoke(previous);
    previous = undefined;
    prior = undefined;
  }
  if (prior && prior.workspace !== workspace) return NextResponse.json({code:'SESSION_SCOPE_CHANGED'},{status:403});
  if (workspace === 'management' && !prior) {
    const requested = all.find(i => i.name === body?.actorName && i.mspId === body?.organization);
    const target = requested && workspaceRoster([requested], 'management', requested.mspId, requested.role)[0];
    if (!target || body?.intent !== 'login') {
      return NextResponse.json({code:'INVALID_MANAGEMENT_LOGIN'},{status:403});
    }
    if (target.role === 'auditor') {
      const limited = checkIpRateLimit(request, 'review-login-' + target.mspId, 15);
      if (limited) return limited;
    }
    const result = verifyManagementLogin(target, body.password);
    if (result === 'disabled') {
      return target.role === 'admin' ? NextResponse.json({code:'ADMIN_NOT_CONFIGURED'},{status:503})
        : NextResponse.json({code:'INVALID_MANAGEMENT_LOGIN'},{status:403});
    }
    if (result === 'invalid') {
      return NextResponse.json({code:target.role === 'admin' ? 'ADMIN_PASSWORD_REQUIRED' : 'REVIEW_PASSWORD_REQUIRED'},{status:401});
    }
    const token=sessionStore().select(undefined,target.mspId,target.name,'management');
    if (!token) return NextResponse.json({code:'SESSION_CHANGED'},{status:409});
    return withSession(token,target,all,request);
  }
  if (workspace === 'management' && (body?.intent!=='switch' || !active || active.workspace !== 'management' || active.name !== body?.actorName)) {
    return NextResponse.json({code:'IDENTITY_NOT_IN_WORKSPACE'},{status:403});
  }
  const roster = workspaceRoster(all, workspace, active?.mspId, active?.role);
  let actor = roster.find(i=>i.name===body?.actorName);
  let taskAsset: string | null = null;
  if (!actor && workspace === 'business' && active && active.role !== 'approver' && body?.intent==='task' &&
      typeof body.assetId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(body.assetId)) {
    const tasks = taskAccess(active, all);
    const target = tasks && all.find(i => i.name === body.actorName && i.mspId === active.mspId &&
      (i.name === tasks.custodian || i.name === tasks.operator));
    if (!target) return NextResponse.json({ code: 'IDENTITY_NOT_IN_WORKSPACE' }, { status: 403 });
    const asset = await callSessionApi<{type:string;holderMSP:string;state:string}>(active.name,'GET','/assets/'+body.assetId);
    let eligible = asset.status===200 && asset.data.type==='PACK' && asset.data.holderMSP===active.mspId &&
      (target?.role==='operator' ? ['RELEASED','INSTALLED','IN_USE','RETIRED'].includes(asset.data.state) : !['PROCESSED','RECEIVED_FOR_RECYCLING'].includes(asset.data.state));
    if (!eligible && target?.role==='custodian' && typeof body.transferId==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(body.transferId)) {
      const tr=await callSessionApi<{toMSP:string;packId:string;state:string}>(active.name,'GET','/transfers/'+body.transferId);
      eligible=tr.status===200 && tr.data.toMSP===active.mspId && tr.data.packId===body.assetId && ['SENT','ACCEPTED'].includes(tr.data.state);
    }
    if(eligible){taskAsset=body.assetId;actor={...target, workspace};}
  }
  if (!actor) return NextResponse.json({ code: 'IDENTITY_NOT_IN_WORKSPACE' }, { status: 403 });
  if (!previous && body?.intent === 'switch') {
    return NextResponse.json({ code: 'SESSION_REQUIRED' }, { status: 401 });
  }
  const token = sessionStore().select(previous, actor.mspId, actor.name, workspace, taskAsset);
  if (!token) {
    if (!sessionIdentity(previous)) return NextResponse.json({ code: 'SESSION_EXPIRED' }, { status: 401 });
    return NextResponse.json({ code: 'SESSION_SCOPE_CHANGED' }, { status: 403 });
  }
  return withSession(token,{...actor,taskAsset:taskAsset ?? undefined},all,request);
}
