import { randomUUID } from 'node:crypto';
import { a4Handoff } from './lab-a4-fixture.js';
import { HttpException } from '@nestjs/common';
import { canonicalJson, sha256 } from './config.js';
import type { Asset, AuthenticatedActor } from './types.js';
import type { FabricService } from './gateway.js';
import type { PolicyService } from './policy.js';

const pack='demo-d3eeb754-normal-pack';
const cases={
  a1:{actor:'pack-manufacturer',org:'PackOrgMSP',role:'manufacturer',asset:'lab-a2-28841da8-cell'},
  a2:{actor:'pack-release',org:'PackOrgMSP',role:'release',asset:'lab-a2-28841da8-pack'},
  a4:{actor:a4Handoff.actor,org:a4Handoff.sender,role:'custodian',asset:a4Handoff.packId},
  a5:{actor:'recycle-custodian',org:'RecycleOrgMSP',role:'custodian',asset:'demo-550504d4-normal-pack'},
  a6:{actor:'cell-admin',org:'CellOrgMSP',role:'admin',asset:''},
  a8:{actor:'cell-manufacturer',org:'CellOrgMSP',role:'manufacturer',asset:pack}
} as const;
type Case=keyof typeof cases;
type Transfer={id:string;packId:string;fromMSP:string;toMSP:string;state:string;expiresAt:string;receiptHash:string;assetVersion:number;sentTx?:string;acceptedTx?:string;committedTx?:string};

function checkSample(ok:unknown):asserts ok {
  if(!ok)throw new HttpException({code:'LAB_SAMPLE_UNAVAILABLE'},409);
}

async function readState(fabric:FabricService,actor:AuthenticatedActor,id:Exclude<Case,'a6'>) {
  const target=cases[id];
  const asset=await fabric.query<Asset>(actor.identity,'asset',target.asset);
  checkSample(asset.simulation && asset.id===target.asset);
  let transfer:Transfer|undefined, snapshot:{hash:string;assets:Asset[]}|undefined;
  switch(id){
    case 'a1':checkSample(asset.type==='CELL'); break;
    case 'a2':
      snapshot=await fabric.query(actor.identity,'snapshot',asset.id);
      checkSample(asset.type==='PACK' && asset.holderMSP==='PackOrgMSP' && asset.state==='ASSEMBLED' && snapshot?.assets?.every(a=>a.simulation) &&
        snapshot.assets.some(a=>a.type==='CELL' && a.quality==='QC_REJECTED'));
      break;
    case 'a4':
      transfer=await fabric.query<Transfer>(actor.identity,'transfer',a4Handoff.transferId);
      checkSample(asset.type==='PACK' && asset.holderMSP===target.org && asset.version===a4Handoff.version &&
        transfer.id===a4Handoff.transferId && transfer.packId===asset.id && transfer.assetVersion===asset.version &&
        transfer.fromMSP===a4Handoff.sender && transfer.toMSP===a4Handoff.receiver && transfer.state==='SENT' &&
        transfer.sentTx===a4Handoff.sentTx && transfer.expiresAt===a4Handoff.expiresAt &&
        /^[a-f0-9]{64}$/.test(transfer.receiptHash) && !transfer.acceptedTx && !transfer.committedTx);
      if (Date.parse(transfer.expiresAt)<=Date.now()) throw new HttpException({code:'LAB_TRANSFER_EXPIRED'},409);
      break;
    case 'a5':
      checkSample(asset.type==='PACK' && asset.holderMSP===target.org && asset.state==='PROCESSED' && !!asset.scrappedAt);break;
    case 'a8':
      checkSample(asset.type==='PACK' && asset.state==='IN_USE' && asset.holderMSP===target.org && !asset.scrappedAt);break;
  }
  return {asset,transfer,digest:sha256(canonicalJson({asset,transfer:transfer??null,snapshot:snapshot??null}))};
}

export async function labDecision(rawId:string,actor:AuthenticatedActor,fabric:FabricService,policy:PolicyService) {
  if(process.env.TRUSTGUARD_LOCAL_LAB_PEER_CHECKS!=='1' || (process.env.TRUSTGUARD_CHANNEL??'batterybusiness')!=='batterybusiness' ||
    (process.env.TRUSTGUARD_CHAINCODE??'battery')!=='battery' || !/^(localhost|127\.0\.0\.1):\d+$/.test(actor.identity.gatewayEndpoint))
    throw new HttpException({code:'LAB_NOT_ENABLED'},403);
  if(!Object.hasOwn(cases,rawId))throw new HttpException({code:'LAB_UNKNOWN_CASE'},404);
  const id=rawId as Case, fixture=cases[id];
  if(actor.workspace!=='management' || actor.taskAsset!=='@lab:fixture:'+id ||
    actor.identity.name!==fixture.actor || actor.identity.role!==fixture.role || actor.identity.mspId!==fixture.org)
    throw new HttpException({code:'FORBIDDEN'},403);
  const runId='lab-'+id+'-'+randomUUID();
  const definition=await fabric.definition(actor.identity);
  if((id==='a4' || id==='a8') && (definition.name!=='battery' || definition.version!=='1.5' || definition.sequence!=='1'))
    throw new HttpException({code:'LAB_SAMPLE_UNAVAILABLE'},409);
  if(id==='a6')return {id,runId,definition,...await policy.runLabAdmission(actor,runId)};
  const before=await readState(fabric,actor,id);
  let decision;
  if(id==='a2' || id==='a5'){
    const quality=id==='a2';
    const expected=quality?'QUALITY_GATE: all components require latest independent passing inspection':'FORBIDDEN: custody or lifecycle forbids transfer';
    // The release gate validates quality before risk. No attestation is fabricated or signed.
    const data=quality?{id:runId,packId:before.asset.id}:{id:runId,packId:before.asset.id,toMSP:'PackOrgMSP',
      receiptHash:before.digest,expiresAt:new Date(Date.now()+3600000).toISOString().replace(/\.\d{3}Z$/,'Z')};
    const proof=await fabric.evaluateBusinessGate(actor.identity,{action:quality?'RequestRelease':'CreateTransfer',requestId:runId,data},expected);
    decision={method:'fabric-evaluate',code:expected.split(':')[0],layer:'Fabric Peer · 链码 Evaluate',reference:proof.proposalId,
      decision:proof.decision,targetMSP:proof.targetMSP,observation:quality?'由放行岗在真实组件快照上触发正式质检门禁。':'由回收方自己的交接员评估已报废 PACK，链码的转移创建规则拒绝。'};
  }else if(id==='a1'||id==='a8'){
    const observed=await fabric.evaluateLabPermission(actor.identity,id,runId);
    decision={...observed,method:id==='a8'?'fabric-evaluate-a8-simulation':'fabric-evaluate-empty',
      businessData:id==='a8'?'simulation':'empty',submittedToOrderer:false,
      layer:observed.roleDecisionReached?'Fabric Peer · 证书岗位检查':'Fabric Peer · 业务输入检查',
      observation:!observed.roleDecisionReached?'Peer 拒绝了业务输入，本次未取得岗位判定。':id==='a8'?
        '以固定仿真事件核验制造岗报废确认权限。Peer 在证书岗位检查处拒绝，调用仅执行 Evaluate。':'Peer 在读取业务内容前拒绝了当前证书岗位。'};
  }else{
    const proof=await fabric.evaluateA4Sender(actor.identity,runId);
    decision={...proof,method:'fabric-evaluate-a4-sender',layer:'Fabric Peer · 接收机构交接权限',
      roleDecisionReached:true,businessData:'transfer-id-only',submittedToOrderer:false,
      observation:'转出方以自己的交接员证书执行 Evaluate，仅提供交接单号。Peer 在接收机构交接员检查处拒绝。'};
  }
  const after=await readState(fabric,actor,id);
  if(before.digest!==after.digest)throw new HttpException({code:'LAB_SAMPLE_CHANGED'},409);
  return {id,runId,definition,asset:before.asset.id,transfer:before.transfer?.id,holder:before.asset.holderMSP,state:before.asset.state,
    beforeDigest:before.digest,afterDigest:after.digest,
    ...(id==='a4' && before.transfer && after.transfer ? {
      transferState:after.transfer.state,fromMSP:after.transfer.fromMSP,toMSP:after.transfer.toMSP,
      expiresAt:after.transfer.expiresAt,assetVersion:after.asset.version,
      objectDigests:{
        transfer:{before:sha256(canonicalJson(before.transfer)),after:sha256(canonicalJson(after.transfer))},
        pack:{before:sha256(canonicalJson(before.asset)),after:sha256(canonicalJson(after.asset))}
      }
    }:{}),
    ...(id==='a8'?{beforeVersion:before.asset.version,afterVersion:after.asset.version,beforeScrappedAt:before.asset.scrappedAt,afterScrappedAt:after.asset.scrappedAt}:{}),...decision};
}
