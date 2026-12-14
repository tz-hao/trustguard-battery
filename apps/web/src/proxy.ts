import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/server/demo-sessions';
import { receiptScope, sessionIdentity } from '@/lib/server/session';
import { canAccessRoute, getAllowedRoutes, getDefaultRouteForActor } from '@/lib/permissions';

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname.replace(/\/$/,'') || '/';
  if (['/api/bff/session','/api/bff/management-session','/login','/manage/login'].includes(path)) return NextResponse.next();
  const token=request.cookies.get(SESSION_COOKIE)?.value;
  const actor=sessionIdentity(token);
  const api=path.startsWith('/api/');
  if(!actor){
    if(api) return NextResponse.json({code:'SESSION_REQUIRED'},{status:401});
    const login=new URL('/login',request.url);
    login.searchParams.set('redirect',path+request.nextUrl.search);
    return NextResponse.redirect(login);
  }
  if(path==='/') {
    return NextResponse.redirect(new URL(getDefaultRouteForActor(actor),request.url));
  }
  if(!api) return canAccessRoute(actor,path)?NextResponse.next():new NextResponse('当前岗位未获此页面授权',{status:403});
  const expected=request.headers.get('x-tg-receipt-scope');
  if(expected!==null && expected!==receiptScope(actor)) {
    return NextResponse.json({code:'SESSION_SCOPE_CHANGED'},{status:403});
  }
  const routes=getAllowedRoutes(actor);
  const management=actor.workspace==='management';
  const guards:Record<string,boolean>={
    '/api/bff/platform-events':management && actor.role==='admin' && request.method==='GET',
    '/api/bff/event-cases':management && actor.role==='admin' && !actor.taskAsset && ['GET','POST'].includes(request.method),
    '/api/bff/audit':management && routes.includes('/audit'),
    '/api/bff/dashboard':false, // Retired. Preserve 401/403 for legacy clients.
    '/api/bff/policy-preview':management && actor.role==='admin',
    '/api/bff/policies':management && routes.includes('/policies'),
    '/api/bff/risk':management && routes.includes('/risk'),
    '/api/bff/risk/operations':management && actor.role==='admin',
    '/api/bff/investigation-audit':management && routes.includes('/investigation-audit'),
    '/api/bff/investigations':!management && actor.mspId==='LabOrgMSP' && ['auditor','inspector'].includes(actor.role),
    '/api/bff/releases':routes.includes('/approvals'),
    '/api/bff/inspections':routes.includes('/inspections'),
  };
  const forbidden=guards[path]===false || (path.startsWith('/api/bff/lab/') && !(management && actor.role==='admin')) ||
    (actor.role==='approver' && path!=='/api/bff/releases' && path!=='/api/bff/commands/release-approvals' && !path.startsWith('/api/bff/transactions/'));
  return forbidden?NextResponse.json({code:'FORBIDDEN'},{status:403}):NextResponse.next();
}

export const config={matcher:['/api/bff/:path*','/','/enterprise','/events','/pack-journey','/policies','/risk','/lab','/audit','/organizations','/investigation-audit','/approvals','/transfers','/trace','/identity','/inspections']};
