import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import type { BusinessIdentity } from './types.js';
import { requiredEnv } from './config.js';

export interface WorkspaceGrant { workspace:'business'|'management'; task_asset:string|null }
// Login, switching and logout briefly lock the same file used by concurrent reads.
// Release the connection before waiting. Every attempt checks the current grant and expiry.
const grantWaitMs = [5, 15, 40, 90];
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
export async function findGrant(identity:BusinessIdentity, digest:string):Promise<WorkspaceGrant|undefined> {
  if(!/^[0-9a-f]{64}$/.test(digest)) return;
  for (let attempt=0; ; attempt++) {
    try {
      return readGrant(identity,digest);
    } catch (error) {
      const sqlite = error as {code?:string;errcode?:number};
      const transient = sqlite?.code==='ERR_SQLITE_ERROR' && (sqlite.errcode===SQLITE_BUSY || sqlite.errcode===SQLITE_LOCKED);
      if (!transient || attempt>=grantWaitMs.length) throw error;
      await delay(grantWaitMs[attempt]);
    }
  }
}

function readGrant(identity:BusinessIdentity, digest:string):WorkspaceGrant|undefined {
  const db=new DatabaseSync(path.join(path.dirname(requiredEnv('TRUSTGUARD_IDENTITIES_FILE')),'demo-sessions.sqlite'),{readOnly:true});
  try {
    return db.prepare('SELECT workspace,task_asset FROM sessions JOIN session_scopes USING(digest) WHERE digest=? AND actor=? AND organization=? AND expires>?')
      .get(digest,identity.name,identity.mspId,Date.now()) as WorkspaceGrant|undefined;
  } finally {db.close();}
}

export function workspaceAllows(role:string, method:string, route:string, grant?:WorkspaceGrant) {
  const fixtureRoles:Record<string,string>={a1:'manufacturer',a2:'release',a3:'inspector',a4:'custodian',a5:'custodian',a6:'admin',a8:'manufacturer'};
  if(grant?.task_asset?.startsWith('@lab:fixture:')) {
    const id=grant.task_asset.slice('@lab:fixture:'.length);
    if(grant.workspace!=='management' || fixtureRoles[id]!==role) return false;
    if(id==='a3') return (method==='GET' && route==='/lab/fixtures/a3') || (method==='POST' && route==='/reports');
    return method==='POST' && route==='/lab/decision/'+id;
  }
  if(route.startsWith('/lab/fixtures/') || route.startsWith('/lab/decision/') || route==='/lab/policy-admission') return false;
  if(grant?.task_asset==='@lab:A7:read') {
    return grant.workspace==='management' && role==='admin' && method==='GET' &&
      (route==='/overview/lab-code-sample' || /^\/codes\/[a-z0-9]{23,25}$/.test(route));
  }
  const admin=role==='admin', auditor=role==='auditor', management=grant?.workspace==='management';
  const governanceReads:Record<string,boolean>={
    '/overview/lab-code-sample':admin, '/overview/dashboard':admin, '/overview/audit':admin||auditor, '/overview/investigation-audit':admin||auditor
  };
  const governanceWrites:Record<string,boolean>={
    '/commands/policy-candidates':admin,'/commands/policy-activations':admin,'/policies/previews':admin,
    '/commands/policy-approvals':auditor,'/commands/audit-anchors':auditor,
    '/commands/lifecycle-correction-approvals':auditor
  };
  if(Object.hasOwn(governanceReads,route)) return management && method==='GET' && governanceReads[route];
  if(Object.hasOwn(governanceWrites,route)) return management && method==='POST' && governanceWrites[route];
  if(grant && route==='/commands/retest-proposals') return !management && role==='auditor';
  if(route==='/overview/policies') return management && (admin||auditor);
  if(route==='/overview/releases') return management ? admin : role==='release'||role==='approver';
  if(route==='/overview/inspections') return management ? admin : role==='auditor'||role==='inspector';
  if(management && method!=='GET') return false;
  if(management && role==='viewer') return route==='/health';
  if(management && role==='auditor') return route==='/health' || route==='/policies/current' || route.startsWith('/transactions/');
  if(grant?.task_asset && method!=='GET') return role==='operator' ?
    ['/commands/retirements','/commands/lifecycle-corrections','/commands/lifecycle-correction-applications'].includes(route) :
    /^\/commands\/transfer-(drafts|dispatches|acceptances|commits|cancellations)$/.test(route);
  return true;
}
