import type {Pool} from 'pg';
import {sha256} from './config.js';
import type {BusinessIdentity} from './types.js';

// Certificate-free readers get identifiers and recorded outcomes only. Never export
// commands, model text, evidence payloads, credentials, or raw error messages.
export async function readPlatformEventProjection(pool:Pool, identities:BusinessIdentity[]) {
  const {rows} = await pool.query(`WITH
    tx AS (SELECT t.*,command->>'action' AS action_name,command->'data' AS input
      FROM transaction_requests t WHERE stage IN ('invalid','unknown','rejected')),
    risk AS (SELECT * FROM risk_results WHERE upper(body->>'level')='HIGH'),
    task AS (SELECT * FROM batch_investigations WHERE state IN ('partial','failed','revoked','unavailable'))
    SELECT 'transaction' AS kind, t.actor_hash, t.request_id AS ref, t.action_name AS action,
      t.input->>'id' AS resource,
      CASE WHEN target.state_key LIKE 'correction-id:%' THEN target.body#>>'{}'
        WHEN target.state_key IS NOT NULL THEN target.body->>'packId'
        WHEN t.action_name IN ('RegisterAsset','RegisterEchelonAsset') THEN t.input->>'id'
        WHEN t.action_name IN ('AuthorizeAssembly','ReplaceAssembly') THEN t.input->>'parentId'
        ELSE coalesce(t.input->>'packId',t.input->>'assetId') END AS pack_ref,
      t.stage AS state,t.error_code AS reason,
      t.created_at,t.updated_at,t.tx_id, t.block_number::text AS block, NULL::text AS evidence_hash,
      (SELECT jsonb_agg(jsonb_build_object('at',e.created_at,'label','安全审计日志','ref',e.id::text) ORDER BY e.created_at)
       FROM (SELECT id,created_at FROM security_logs WHERE actor_hash=t.actor_hash AND request_id=t.request_id ORDER BY created_at DESC LIMIT 5) e) AS steps
    FROM tx t LEFT JOIN state_index target ON target.state_key=(CASE
      WHEN t.action_name IN ('ApproveRelease','FinalizeRelease') THEN 'release:'
      WHEN t.action_name IN ('SendTransfer','AcceptTransfer','CommitTransfer','ConfirmTransfer','CancelTransfer','InitiateTransfer') THEN 'transfer:'
      WHEN t.action_name IN ('ApproveLifecycleCorrection','ApplyLifecycleCorrection') THEN 'correction-id:'
      END)||(t.input->>'id')
    UNION ALL SELECT 'risk', owner.actor_hash,r.id,'RiskAttestation',r.asset_id,r.asset_id,'high',
      CASE WHEN (r.body#>'{review,qualityRules}') ? 'STATISTICAL_OUTLIER' THEN 'STATISTICAL_OUTLIER'
           WHEN r.body#>>'{review,missingMeasurements}' ~ '^[1-9]' THEN 'MISSING_MEASUREMENTS'
           WHEN jsonb_typeof(r.body#>'{review,operationRules}')='array' AND r.body#>'{review,operationRules}'<>'[]'::jsonb THEN 'OPERATION_RULE' END,
      r.created_at,r.created_at,NULL,NULL,r.body->>'evidenceHash',NULL FROM risk r
      LEFT JOIN LATERAL (SELECT min(actor_hash) AS actor_hash FROM transaction_requests
        WHERE command->>'action'='RequestRelease' AND command->'data'->>'id'=r.request_id
          AND command->'data'->>'packId'=r.asset_id HAVING count(DISTINCT actor_hash)=1) owner ON true
    UNION ALL SELECT 'investigation',i.actor_hash,i.id::text,'BatchInvestigation',i.batch_id,NULL,i.state,
      CASE WHEN i.failure ~ '^[A-Z][A-Z0-9_]{1,63}$' THEN i.failure END,
      i.created_at,i.updated_at,NULL,NULL,NULL,
      (SELECT jsonb_agg(jsonb_build_object('at',coalesce(c.ended_at,c.started_at),'label',
          CASE c.state WHEN 'failed' THEN '模型调用失败' WHEN 'completed' THEN '模型调用完成'
          WHEN 'stopped' THEN '模型调用停止' ELSE '记录模型调用' END, 'ref',c.turn::text) ORDER BY c.turn)
       FROM batch_investigation_calls c WHERE c.task_id=i.id)
      FROM task i
    ORDER BY updated_at DESC, kind,ref`);
  const orgs=new Map(identities.map(i=>[sha256(i.mspId+':'+i.clientFingerprint),i.mspId]));
  const id=(value:unknown)=>typeof value==='string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(value)?value:null;
  const events=rows.map(r=>({
    id:sha256(JSON.stringify([r.kind,r.actor_hash,r.ref])),kind:r.kind,org:orgs.get(r.actor_hash)??null,
    ref:id(r.ref),action:id(r.action),resource:id(r.resource),packRef:id(r.pack_ref),state:r.state,reason:id(r.reason),
    createdAt:r.created_at,updatedAt:r.updated_at,tx:id(r.tx_id),block:id(r.block),evidenceHash:/^[a-f0-9]{64}$/.test(r.evidence_hash??'')?r.evidence_hash:null,steps:r.steps??[],
  }));
  return {updatedAt:new Date().toISOString(),events};
}
