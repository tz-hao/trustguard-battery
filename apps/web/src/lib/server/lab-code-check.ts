import type { PublicIdentity, HandoffObjectDigests } from '../types';
import path from 'node:path';
import {verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {cookies} from 'next/headers';
import {sessionIdentity,sessionStore} from './session';
import {CODE_LAB_SCOPE,SESSION_COOKIE} from './demo-sessions';
import {callBackendApi,canonicalJson,getRuntimeDir,listPublicIdentities,sha256Hex} from './api-client';

export function platformCodeLabEnabled() {
  const endpoint=new URL(process.env.TRUSTGUARD_API_BASE_URL ?? 'https://localhost:13000/api/v1');
  return process.env.TRUSTGUARD_LOCAL_LAB_A7==='1' && endpoint.protocol==='https:' && ['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname);
}

export function platformFixturesEnabled(){
  return platformCodeLabEnabled() && process.env.TRUSTGUARD_LOCAL_LAB_FIXTURES==='1';
}
const fixtureRoles={
  a1:{name:'pack-manufacturer',org:'PackOrgMSP',role:'manufacturer'},
  a4:{name:'pack-custodian',org:'PackOrgMSP',role:'custodian'},
  a8:{name:'cell-manufacturer',org:'CellOrgMSP',role:'manufacturer'},
  a2:{name:'pack-release',org:'PackOrgMSP',role:'release'},
  a3:{name:'lab-inspector',org:'LabOrgMSP',role:'inspector'},
  a5:{name:'recycle-custodian',org:'RecycleOrgMSP',role:'custodian'},
  a6:{name:'cell-admin',org:'CellOrgMSP',role:'admin'}
} as const;
type Fixture=keyof typeof fixtureRoles;
const codeLabIdentity = {name:'pack-admin',org:'PackOrgMSP',role:'admin'};
export function labOrganization(id:string) {
  if(id==='A7') return codeLabIdentity.org;
  const key=id.toLowerCase();
  return Object.hasOwn(fixtureRoles,key)?fixtureRoles[key as Fixture].org:undefined;
}
export function visiblePlatformLabs(host: string, localFixture: boolean, identities: PublicIdentity[]) {
  if (!localFixture || !platformCodeLabEnabled() || !['localhost','127.0.0.1','[::1]'].includes(host)) return [];
  const targets = platformFixturesEnabled() ? {a7:codeLabIdentity,...fixtureRoles} : {a7:codeLabIdentity};
  return Object.entries(targets).filter(([,target]) => identities.some(i =>
    i.name === target.name && i.role === target.role && i.mspId === target.org)).map(([id]) => id.toUpperCase());
}
async function withPlatformFixture<T>(scenario:'a7'|Fixture,run:(identity:PublicIdentity,read:<D>(method:'GET'|'POST',route:string)=>Promise<{status:number;data:D}>)=>Promise<T>){
  if(!platformCodeLabEnabled()) throw new Error('LAB_NOT_ENABLED');
  const api=new URL(process.env.TRUSTGUARD_API_BASE_URL??'https://localhost:13000/api/v1');
  const filename=path.join(getRuntimeDir(),'platform-summary-'+(api.port||'443')+'.json');
  const proof=JSON.parse(await readFile(/*turbopackIgnore: true*/ filename,'utf8'));
  const age=Date.now()-Date.parse(proof.updatedAt);
  if(proof.localFixture!==true || !(age>=0 && age<90000)) throw new Error('LAB_NOT_ENABLED');
  const token=(await cookies()).get(SESSION_COOKIE)?.value;
  if(scenario!=='a7' && !platformFixturesEnabled()) throw new Error('LAB_NOT_ENABLED');
  const target=scenario==='a7'?codeLabIdentity:fixtureRoles[scenario];
  const identity=listPublicIdentities().find(i=>i.name===target.name && i.mspId===target.org && i.role===target.role);
  if(!identity)throw new Error('LAB_SAMPLE_UNAVAILABLE');
  const store=sessionStore();
  const authorized=()=>{
    const admin=sessionIdentity(token);
    return admin?.workspace==='management' && admin.role==='admin' && !admin.taskAsset && admin.mspId===target.org;
  };
  if(!authorized()) throw new Error('SESSION_CHANGED');
  const scope=scenario==='a7'?CODE_LAB_SCOPE:'@lab:fixture:'+scenario;
  const ticket=store.select(undefined,identity.mspId,identity.name,'management',scope);
  if(!ticket) throw new Error('LAB_NOT_ENABLED');
  try{
    return await run(identity,async <D>(method:'GET'|'POST',route:string)=>{
      if(!authorized()) throw new Error('SESSION_CHANGED');
      const response=await callBackendApi<D>(identity.name,method,route,method==='POST'?{}:undefined,sha256Hex(ticket));
      if(!authorized()) throw new Error('SESSION_CHANGED');
      return response;
    });
  }finally{store.revoke(ticket);}

}

type HandoffDecision = {
  method?:string; code?:string; decision?:string; roleDecisionReached?:boolean; businessData?:string;
  targetMSP?:string; fromMSP?:string; toMSP?:string; transfer?:string; transferState?:string;
  submittedToOrderer?:boolean; objectDigests?:HandoffObjectDigests; peerRespondedAt?:string; expiresAt?:string;
};

function confirmedHandoff(d:HandoffDecision) {
  const pairs=[d.objectDigests?.transfer,d.objectDigests?.pack];
  return d.method==='fabric-evaluate-a4-sender' && d.roleDecisionReached===true &&
    d.code==='FORBIDDEN' && d.decision==='FORBIDDEN: receiving custodian required' &&
    d.businessData==='transfer-id-only' && d.submittedToOrderer===false &&
    d.targetMSP===fixtureRoles.a4.org && d.fromMSP===d.targetMSP && d.toMSP==='CellOrgMSP' &&
    !!d.transfer && d.transferState==='SENT' && Date.parse(d.peerRespondedAt??'')<Date.parse(d.expiresAt??'') &&
    pairs.every(pair=>typeof pair?.before==='string' && /^[0-9a-f]{64}$/.test(pair.before) && pair.before===pair.after);
}

export async function latestLabDecisions(source:'rules'|'peer'='rules'){
  const dir=getRuntimeDir(),port=new URL(process.env.TRUSTGUARD_API_BASE_URL ?? 'https://localhost:13000/api/v1').port;
  const key=await readFile(/*turbopackIgnore: true*/ path.join(dir,'services','audit-signing.pub')).catch(()=>undefined);
  if(!key)return [];
  const ids=['a1','a2','a4','a5','a6','a8'] as const;
  const files=source==='peer' ? [
    {id:'a1',prefix:'lab-empty-peer-',method:'fabric-evaluate-empty'},
    {id:'a4',prefix:'lab-peer-a4-',method:'fabric-evaluate-a4-sender'},
    {id:'a8',prefix:'lab-peer-simulation-',method:'fabric-evaluate-a8-simulation'},
    {id:'a8',prefix:'lab-empty-peer-',method:'fabric-evaluate-empty'}
  ] as const : ids.map(id=>({id,prefix:'lab-decision-',method:null}));
  const rows=await Promise.all(files.map(async ({id,prefix,method})=>{
    try{
      const {decision:d,audit:a}=JSON.parse(await readFile(/*turbopackIgnore: true*/ path.join(dir,prefix+port+'-'+id+'.json'),'utf8'));
      if(method && d.method!==method)return [];
      if(source==='peer' && id==='a4' && !confirmedHandoff(d))return [];
      const outcome=sha256Hex(canonicalJson(d));
      if(d.id!==id || d.actor!==fixtureRoles[id].name || outcome!==a.digest || a.action!=='LAB_DECISION:'+id.toUpperCase())return [];
      const hash=sha256Hex(canonicalJson({actorHash:a.actorHash,requestId:d.runId,action:a.action,outcome,issuedAt:a.issuedAt}));
      if(hash!==a.hash || !verify(null,Buffer.from(hash,'hex'),key,Buffer.from(a.signature,'base64')))return [];
      return [{id:id.toUpperCase(),at:String(a.issuedAt),actor:String(d.actor),layer:String(d.layer),code:String(d.code),
        row:String(a.row),reference:String(d.reference),digest:outcome,method:String(d.method),before:String(d.beforeDigest),after:String(d.afterDigest),
        reason:d.decision?String(d.decision):null,asset:d.asset?String(d.asset):null,transfer:d.transfer?String(d.transfer):null,
        objectDigests:id==='a4' && method==='fabric-evaluate-a4-sender'?d.objectDigests as HandoffObjectDigests:null,
        transferState:d.transferState?String(d.transferState):null,
        testEvent:d.testEvent?.simulation===true?{id:String(d.testEvent.id),at:String(d.testEvent.at),digest:String(d.evidenceHash)}:null,
        holder:d.holder?String(d.holder):null,assetState:d.state?String(d.state):null,preview:d.testsHash?String(d.testsHash):null,caseCount:Number(d.caseCount??0)}];
    }catch{return [];}
  }));
  const verified=rows.flat();
  return verified.filter((r,i)=>verified.findIndex(other=>other.id===r.id)===i);
}

export async function checkPlatformCode(){
  return withPlatformFixture('a7',(identity,read)=>checkLabCode(identity,<D>(path:string)=>read<D>('GET',path)));
}

export async function checkPlatformFixture(id:Fixture){
  return withPlatformFixture(id,async(identity,read)=>{
    if(id!=='a3'){
      type Decision=HandoffDecision & {id:string;runId:string;definition:{version:string;sequence:string};method:string;layer:string;reference:string;decision?:string;roleDecisionReached?:boolean;
        code:string;observation:string;asset?:string;transfer?:string;holder?:string;state?:string;targetMSP?:string;
        testEvent?:{id:string;simulation:boolean;scenario:string;assetId:string;at:string};evidenceHash?:string;submittedToOrderer?:boolean;
        beforeDigest:string;afterDigest:string;testsHash?:string;caseCount?:number;ruleHash?:string;observedAt?:string;status?:number};
      const response=await read<Decision>('POST','/lab/decision/'+id);
      if(response.status!==200 && response.status!==201){
        if(['LAB_SAMPLE_UNAVAILABLE','LAB_TRANSFER_EXPIRED','LAB_NOT_ENABLED','LAB_PREVIEW_NOT_VERIFIED','LAB_SAMPLE_CHANGED'].includes(response.data.code))throw new Error(response.data.code);
        throw new Error('LAB_DECISION_UNCONFIRMED');
      }
      const d=response.data;
      if(d.id!==id || !/^lab-a[124568]-[a-f0-9-]{36}$/.test(d.runId) || !/^[0-9a-f]{64}$/.test(d.beforeDigest) ||
         d.beforeDigest!==d.afterDigest || !d.reference || !d.method) throw new Error('LAB_DECISION_UNCONFIRMED');
      if(id==='a1' && (d.method!=='fabric-evaluate-empty' || typeof d.roleDecisionReached!=='boolean'))
        throw new Error('LAB_DECISION_UNCONFIRMED');
      if(id==='a4' && !confirmedHandoff(d))throw new Error('LAB_DECISION_UNCONFIRMED');
      if(id==='a8' && (d.method!=='fabric-evaluate-a8-simulation' || typeof d.roleDecisionReached!=='boolean' ||
         d.testEvent?.simulation!==true || d.testEvent.scenario!=='A8' || d.testEvent.assetId!==d.asset ||
         d.evidenceHash!==sha256Hex(canonicalJson(d.testEvent)) || d.submittedToOrderer!==false ||
         d.targetMSP!==identity.mspId || (d.roleDecisionReached && (d.code!=='FORBIDDEN' || d.decision!=='FORBIDDEN: certificate role not permitted'))))
        throw new Error('LAB_DECISION_UNCONFIRMED');
      return {id:id.toUpperCase(),actorUsed:{name:identity.name},blocked:true,
        checkPassed:id==='a1'||id==='a4'||id==='a8'?d.roleDecisionReached===true:true,stateUnchanged:true,
        beforeDigest:d.beforeDigest,afterDigest:d.afterDigest,checkedAt:new Date().toISOString(),
        observation:d.observation,proof:d,responseSummary:{rawBody:[{label:d.layer,status:d.status,result:d.code}]}};
    }
    type Observation={digest:string;observation:string;code?:string};
    const observe=async()=>{
      const {status,data}=await read<Observation>('GET','/lab/fixtures/'+id);
      if(status===404) throw new Error('LAB_SAMPLE_UNAVAILABLE');
      if(status!==200 || !/^[a-f0-9]{64}$/.test(data.digest) || !data.observation) throw new Error('LAB_READ_FAILED');
      return data;
    };
    const before=await observe();
    const check=await read<{code?:string}>('POST','/reports');
    const after=await observe();
    const passed=check.status===400 && check.data.code==='REPORT_HASH_MISMATCH';
    return {id:'A3',actorUsed:{name:identity.name},blocked:passed,checkPassed:passed && before.digest===after.digest,
      stateUnchanged:before.digest===after.digest,beforeDigest:before.digest,afterDigest:after.digest,
      checkedAt:new Date().toISOString(),observation:before.observation,
      responseSummary:{rawBody:[{label:'报告上传服务',status:check.status,result:check.data?.code??'UNEXPECTED'}]}};

  });
}

type Sample = {id:string; code:string; holderMSP:string; digest:string};

async function checkLabCode(identity:PublicIdentity,read:<T>(route:string)=>Promise<{status:number;data:T}>) {
  async function snapshot(id?:string) {
    const path='/overview/lab-code-sample'+(id?'?id='+encodeURIComponent(id):'');
    const res=await read<Sample>(path);
    if(res.status===404) throw new Error('LAB_SAMPLE_UNAVAILABLE');
    if(res.status===403 || res.status===401) throw new Error('SESSION_CHANGED');
    const sample=res.data;
    if(res.status!==200 || sample?.holderMSP!==identity.mspId || (id && sample.id!==id) ||
       !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(sample.id) || !/^[A-Z0-9]{24}$/.test(sample.code) ||
       !/^[0-9a-f]{64}$/.test(sample.digest)) throw new Error('LAB_SAMPLE_READ_FAILED');
    return sample;
  }

  const before=await snapshot();
  const inputs=[
    {label:'有效原码',value:before.code,http:200,expected:before.code},
    {label:'23 位',value:before.code.slice(1),http:400,expected:'CODE_FORMAT'},
    {label:'25 位',value:before.code+'0',http:400,expected:'CODE_FORMAT'},
    {label:'字典外材料码',value:before.code.slice(0,4)+'I'+before.code.slice(5),http:400,expected:'CODE_CHEMISTRY'}
  ];
  const checks=[];
  for(const input of inputs) {
    const res=await read<{code?:string}>('/codes/'+encodeURIComponent(input.value));
    if(res.status===401 || res.status===403) throw new Error('SESSION_CHANGED');
    if(res.status!==200 && res.status!==400) throw new Error('LAB_PARSER_UNAVAILABLE');
    const code=res.data?.code;
    const passed=res.status===input.http && code===input.expected;
    checks.push({label:input.label,status:res.status,result:code===input.value?'VALID':
      ['CODE_FORMAT','CODE_CHEMISTRY'].includes(code??'')?code:'UNEXPECTED',passed});
  }
  const after=await snapshot(before.id);
  const failed=checks.find(check=>!check.passed);
  return {
    id:'A7',title:'A7 · 编码格式与材料字典',targetDescription:'核对本机构仿真资产的编码边界和查询前后的资产摘要。',
    actorUsed:{name:identity.name,mspId:identity.mspId,role:identity.role,fingerprintPrefix:identity.fingerprintPrefix},
    requestSummary:{method:'GET',route:'/codes',payloadPreview:{asset:before.id}},
    responseSummary:{httpStatus:failed?.status??checks[1].status,stage:failed?'unexpected':'rejected',
      errorCode:failed?'CODE_CHECK_UNEXPECTED':'CODE_FORMAT / CODE_CHEMISTRY',rawBody:checks},
    blocked:!failed,stateUnchanged:before.digest===after.digest,beforeDigest:before.digest,afterDigest:after.digest,
    checkedAt:new Date().toISOString(),notes:'本次查询使用当前管理会话绑定的 mTLS 身份。',
    telemetry:{interceptionLayer:'CHAINCODE_QUERY_REJECTED',interceptionLabel:'链码编码查询',attackEntry:'当前管理岗位 · 只读编码核验',
      reachedFabric:true,endorsed:false,submitted:false,writtenToBlock:false,
      timeline:checks.map(c=>({step:c.label,status:c.passed?(c.status===400?'blocked':'pass'):'skipped',detail:'HTTP '+c.status+' · '+c.result}))}
  };
}
