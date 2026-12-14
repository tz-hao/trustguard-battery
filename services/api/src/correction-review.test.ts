import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256 } from './config.js';
import { viewCorrection } from './correction-review.js';

const row={
  body:{id:'c1',assetId:'pack1',field:'installedAt',oldValue:'2026-01-03T08:00:00Z',newValue:'2026-01-02T08:00:00Z',
    reasonHash:sha256('复核工单'),evidenceHash:sha256('work-order-1'),assetVersion:3,policyVersion:2,proposerMSP:'PackOrgMSP',
    proposerId:'identity-digest',proposerRole:'operator',requiredOrgs:['PackOrgMSP','LabOrgMSP'],approvals:[],
    expiresAt:'2026-01-06T00:00:00Z',state:'PENDING'},
  asset_code:'code',asset_version:3,policy_version:2,actual_value:'2026-01-03T08:00:00Z',
  tx_id:'proposal',block_number:'12',reason:'复核工单',evidence_ref:'work-order-1',receipts:[]
};
const now=Date.parse('2026-01-05T00:00:00Z');
test('only required organizations see a correction, with its matching restricted notes',()=>{
  assert.equal(viewCorrection(row,'RecycleOrgMSP',now),null);
  assert.equal(viewCorrection(row,'LabOrgMSP',now)?.status,'awaiting');
  assert.equal(viewCorrection(row,'LabOrgMSP',now)?.reason,'复核工单');
  assert.equal(viewCorrection({...row,reason:'unverified'},'LabOrgMSP',now)?.reason,null);
  assert.equal(viewCorrection({...row,evidence_ref:null},'LabOrgMSP',now)?.evidenceRef,null);
});
test('closed, already approved, expired and stale corrections are not actionable',()=>{
  const signed={...row,body:{...row.body,approvals:[{msp:'LabOrgMSP',actorId:'audit',digest:'digest',at:'2026-01-05T00:00:00Z'}]}};
  assert.equal(viewCorrection(signed,'LabOrgMSP',now)?.status,'signed');
  assert.equal(viewCorrection({...row,asset_version:4},'LabOrgMSP',now)?.status,'stale');
  assert.equal(viewCorrection({...row,policy_version:3},'LabOrgMSP',now)?.status,'stale');
  assert.equal(viewCorrection(row,'LabOrgMSP',Date.parse(row.body.expiresAt))?.status,'expired');
  assert.equal(viewCorrection({...row,body:{...row.body,state:'APPLIED'}},'LabOrgMSP',now)?.status,'applied');
});
