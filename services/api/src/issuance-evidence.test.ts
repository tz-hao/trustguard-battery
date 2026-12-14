import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {RiskService} from './risk.js';
import {verifyIssuance} from './issuance-evidence.js';
import {canonicalJson, sha256} from './config.js';
import type {Asset, AuthenticatedActor} from './types.js';
import type {Database} from './database.js';
import type {FabricService} from './gateway.js';
import type {InternalClient} from './internal-client.js';
import {releaseBlockers} from './release-candidates.js';

const preimage = canonicalJson({snapshotHash:'snapshot',quality:{results:[
  {assetId:'cell',modelVersion:'iforest',anomalyScore:-0.02,triggeredRules:['STATISTICAL_OUTLIER']},
]},operations:{triggeredRules:[{rule:'HIGH_FREQUENCY'}]}});
const {publicKey,privateKey} = generateKeyPairSync('ed25519');
const key = Buffer.from(publicKey.export({format:'jwk'}).x!, 'base64url').toString('base64');
const unsigned = {id:'risk',requestId:'release',assetId:'pack',snapshotHash:'snapshot',policyVersion:1,
  modelVersion:'v1',level:'HIGH',evidenceHash:sha256(preimage),issuedAt:new Date(Date.now()-1000).toISOString(),
  expiresAt:new Date(Date.now()+200000).toISOString(),signerId:'signer',signature:''};
const risk = {...unsigned,signature:sign(null,Buffer.from(JSON.stringify(unsigned)),privateKey).toString('base64')};

test('signature verifies from unordered JSON and distinguishes changed original bytes and legacy evidence',()=>{
  const roundTrip = JSON.parse(canonicalJson(risk));
  assert.deepEqual(verifyIssuance(roundTrip,key,preimage),{signature:'verified',evidenceDigest:'verified'});
  assert.equal(verifyIssuance(roundTrip,key,preimage+' ').evidenceDigest,'mismatch');
  assert.equal(verifyIssuance(roundTrip,key,null).evidenceDigest,'unavailable');
  assert.equal(verifyIssuance({...risk,level:'LOW'},key,preimage).signature,'invalid');
});

function fixture() {
  const release = {id:'release',packId:'pack',risk,requiredOrgs:['LabOrgMSP'],approvals:[],state:'PENDING',
    policyVersion:1,snapshotHash:'snapshot',expiresAt:risk.expiresAt};
  const pack = {id:'pack',type:'PACK',holderMSP:'PackOrgMSP',state:'ASSEMBLED',quality:'QC_PASSED',inspectionVersion:1,
    version:2,children:['cell']} as Asset;
  const cell = {...pack,id:'cell',type:'CELL',batchId:'batch',children:[]} as Asset;
  const snapshot = {hash:'snapshot',assets:[pack,cell]};
  const fabric = {async query(_:unknown,kind:string,id:string) {
    if(kind==='policy') return {version:1,maxRiskSeconds:300,requiredOrgs:['LabOrgMSP'],highRiskOrgs:['LabOrgMSP'],riskKeys:{signer:key}};
    if(kind==='release') return release;
    if(kind==='snapshot') return snapshot;
    if(kind==='asset') return pack;
    if(kind==='retest') return id==='batch:batch' ? {subject:id} : null;
    if(kind==='batchStatus') return {quality:'QC_REJECTED',inspectionVersion:1};
    throw Error('unexpected query');
  }};
  const db={pool:{async query() {return {rows:[{issuance_evidence:preimage}]};}}};
  const actor={identity:{role:'approver',mspId:'LabOrgMSP'}} as AuthenticatedActor;
  const service = new RiskService(db as unknown as Database,fabric as unknown as FabricService,{} as InternalClient);
  return {service,actor,release,pack,cell,snapshot};
}

test('release grant reveals matching signed findings, independently flags batch gate and pending retest',async()=>{
  const {service,actor}=fixture();
  const result=await service.reviewRelease(actor,'release');
  assert.equal(result.issuedFindings?.measurements[0].score,-0.02);
  assert.equal(result.currentAnalysis,null);
  assert.deepEqual(result.qualityIssues?.map(i=>i.code).sort(),['BATCH_QUALITY','RETEST_PENDING']);
});
test('out of scope and concluded grants are denied; stale snapshots disclose no component rows',async()=>{
  const {service,actor,release,snapshot}=fixture();
  await assert.rejects(service.reviewRelease({...actor,identity:{...actor.identity,mspId:'RecycleOrgMSP'}},'release'));
  snapshot.hash='changed';
  const changed = await service.reviewRelease(actor,'release');
  assert.deepEqual(changed.components,[]);
  assert.equal(changed.issuedFindings,null);
  release.state='COMPLETED';
  await assert.rejects(service.reviewRelease(actor,'release'));
});
test('candidate index includes descendant quality and batched retest plus open applications',()=>{
  const {pack,cell} = fixture();
  assert.deepEqual(releaseBlockers(pack,new Map([[cell.id,cell]]),new Map(),new Set(),new Set()),[]);
  assert.deepEqual(new Set(releaseBlockers(pack,new Map([[cell.id,cell]]),new Map([['batch',{result:'QC_REJECTED',version:3}]]),new Set(['batch:batch:3']),new Set(['pack']))),
    new Set(['已有有效审批申请','批次最新质检未通过','批次待复检']));
});
