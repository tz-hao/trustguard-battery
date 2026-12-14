import {cookies} from 'next/headers';
import {NextResponse} from 'next/server';
import {SESSION_COOKIE} from '@/lib/server/demo-sessions';
import {sessionIdentity,sessionStore,verifyCsrf} from '@/lib/server/session';
import {listPublicIdentities} from '@/lib/server/api-client';
import {workspaceRoster} from '@/lib/permissions';
import {archivedEvent,linkedPacks,managementFile,withArchive} from '@/lib/server/platform-archive';
import {advanceCase,casePackLinks,CaseError,listCases,readCase,withCases,type CaseCommand} from '@/lib/server/event-case-store';
import {caseActions,permittedCaseActions,type CaseActor,type CaseDetail,type CaseRecord,type EvidenceRef} from '@/lib/event-cases';
import type {PlatformEvent} from '@/lib/platform-events';

export const runtime='nodejs';
const validId=(id:unknown):id is string=>typeof id==='string' && /^[a-f0-9]{64}$/.test(id);
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
function failure(error:unknown) {
  return error instanceof CaseError ? json({code:error.message},error.status) : json({code:'CASE_STORE_UNAVAILABLE'},503);
}
async function currentActor():Promise<CaseActor> {
  const token=(await cookies()).get(SESSION_COOKIE)?.value;
  const session=sessionStore().read(token);
  if(!session) throw new CaseError(401,'SESSION_REQUIRED');
  const identity=sessionIdentity(token);
  if(session.taskAsset || identity?.workspace!=='management' || identity.role!=='admin') throw new CaseError(403,'FORBIDDEN');
  return {name:identity.name,org:identity.mspId};
}
function availableOrgs() {
  return [...new Set(workspaceRoster(listPublicIdentities(),'management').map(i=>i.mspId))];
}
function references(event:PlatformEvent):EvidenceRef[] {
  const items:EvidenceRef[]=[];
  const add=(key:string,label:string,reference:string|null|undefined)=>{
    if(reference && !items.some(item=>item.key===key)) items.push({key,label,reference});
  };
  add('digest','签发时的证据摘要',event.evidenceHash);
  add('source',{risk:'风险凭证编号',transaction:'交易请求编号',investigation:'调查任务编号'}[event.kind],event.ref);
  add('tx','关联交易编号',event.tx);
  for(const step of event.steps) add('step:'+step.ref,step.label,step.ref);
  return items;
}
function detail(id:string,actor:CaseActor,record:CaseRecord|null):CaseDetail {
  let source=record?.event;
  let links:CaseDetail['links']=[];
  if(record) links=withCases(managementFile('cases'),db=>casePackLinks(db,id));
  if(!record) {
    try {
      const indexed=withArchive(db=>({event:archivedEvent(db,id),links:linkedPacks(db,id)}));
      source??=indexed.event??undefined;
      links=indexed.links;
    } catch {throw new CaseError(503,'ARCHIVE_UNAVAILABLE');}
  }
  if(!source || (!record && source.org && source.org!==actor.org)) throw new CaseError(404,'CASE_NOT_VISIBLE');
  return {record,references:record?.references??references(source),actions:permittedCaseActions(record,actor),
    owner:record?.owner??actor.org,orgs:!record?availableOrgs():[],links};
}
export async function GET(request:Request) {
  try {
    const actor=await currentActor();
    const id=new URL(request.url).searchParams.get('event');
    if(id===null) return json({items:withCases(managementFile('cases'),db=>listCases(db,actor))});
    if(!validId(id)) throw new CaseError(400,'INVALID_EVENT');
    return json(detail(id,actor,withCases(managementFile('cases'),db=>readCase(db,id,actor))));
  } catch(error) {return failure(error);}
}
export async function POST(request:Request) {
  const denied=verifyCsrf(request);
  if(denied) return denied;
  try {
    const body=await request.json().catch(()=>null) as (CaseCommand & {event?:unknown})|null;
    const actor=await currentActor();
    if(!body || !validId(body.event) || typeof body.action!=='string' || !Object.hasOwn(caseActions,body.action) ||
      !Number.isSafeInteger(body.revision)) throw new CaseError(400,'INVALID_COMMAND');
    const id=body.event;
    const record=withCases(managementFile('cases'),db=>advanceCase(db,id,actor,body,availableOrgs(),()=>{
      return withArchive(archive=>{
        const event=archivedEvent(archive,id);
        return event?{event,references:references(event),packs:linkedPacks(archive,id)}:null;
      });
    }));
    return json(detail(id,actor,record));
  } catch(error) {return failure(error);}
}
