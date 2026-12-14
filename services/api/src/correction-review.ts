import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { Database } from './database.js';
import { sha256 } from './config.js';
import type { AuthenticatedActor } from './types.js';

export const correctionNotes = z.object({
  reason: z.string().trim().min(1).max(500),
  evidenceRef: z.string().trim().min(1).max(300),
}).strict();
type Notes = z.infer<typeof correctionNotes>;

export async function saveCorrectionNotes(db:Database, actor:AuthenticatedActor, requestId:string, notes:Notes) {
  if (actor.workspace !== 'business' || !['operator','recycler'].includes(actor.identity.role)) {
    throw new HttpException({code:'FORBIDDEN'},403);
  }
  // Only display notes when a verified proposal from this very request matches both ledger digests.
  const result=await db.pool.query(`INSERT INTO lifecycle_correction_evidence(actor_hash,request_id,reason,evidence_ref)
    VALUES($1,$2,$3,$4) ON CONFLICT(actor_hash,request_id) DO UPDATE SET request_id=EXCLUDED.request_id
    WHERE lifecycle_correction_evidence.reason=EXCLUDED.reason
      AND lifecycle_correction_evidence.evidence_ref=EXCLUDED.evidence_ref RETURNING request_id`,
    [actor.actorHash,requestId,notes.reason,notes.evidenceRef]);
  if (!result.rowCount) throw new HttpException({code:'IDEMPOTENCY_CONFLICT'},409);
  return {reasonHash:sha256(notes.reason),evidenceHash:sha256(notes.evidenceRef)};
}

interface Approval {msp:string;at:string;digest:string;actorId:string}
interface Correction {
  id:string;assetId:string;field:string;oldValue:string;newValue:string;reasonHash:string;evidenceHash:string;
  assetVersion:number;policyVersion:number;proposerMSP:string;proposerId:string;proposerRole:string;
  requiredOrgs:string[];approvals:Approval[];expiresAt:string;state:string;appliedTxId?:string;
}
interface RecordRow {
  body:Correction; asset_code:string|null; asset_version:number|null; policy_version:number|null; actual_value:string|null;
  tx_id:string;block_number:string;reason:string|null;evidence_ref:string|null;
  receipts:{action:string;txId:string;blockNumber:string;requestId:string;org:string}[];
}
export function viewCorrection(row:RecordRow,msp:string,now=Date.now()){
  const c=row.body;
  if (!c.requiredOrgs.includes(msp)) return null;
  const status=c.state==='APPLIED' ? 'applied' : Date.parse(c.expiresAt)<=now ? 'expired' :
    c.state!=='PENDING' || c.assetVersion!==row.asset_version || c.policyVersion!==row.policy_version || row.actual_value!==c.oldValue ? 'stale' :
    c.approvals.some(a=>a.msp===msp) ? 'signed' : 'awaiting';
  const matched=!!row.reason && !!row.evidence_ref && sha256(row.reason)===c.reasonHash && sha256(row.evidence_ref)===c.evidenceHash;
  return {...c,status,assetCode:row.asset_code,reason:matched?row.reason:null,evidenceRef:matched?row.evidence_ref:null,
    latestTx:row.tx_id,blockNumber:row.block_number,receipts:row.receipts};
}

export async function readCorrectionInbox(db:Database,actor:AuthenticatedActor){
  if(actor.workspace!=='management'||actor.identity.role!=='auditor') throw new HttpException({code:'FORBIDDEN'},403);
  const {rows}=await db.pool.query<RecordRow>(`
    SELECT c.body,a.code AS asset_code,(a.body->>'version')::int AS asset_version,
      a.body->>(c.body->>'field') AS actual_value,(p.body->>'version')::int AS policy_version,
      c.tx_id,c.block_number::text,notes.reason,notes.evidence_ref,tx.receipts
    FROM state_index c
    LEFT JOIN asset_index a ON a.id=c.body->>'assetId'
    LEFT JOIN state_index p ON p.state_key='policy:active'
    LEFT JOIN LATERAL (
      SELECT n.reason,n.evidence_ref FROM transaction_requests t
      JOIN lifecycle_correction_evidence n USING(actor_hash,request_id)
      JOIN state_index proof ON proof.state_key='audit:'||t.tx_id AND proof.body->>'action'='ProposeLifecycleCorrection'
      WHERE t.command->>'action'='ProposeLifecycleCorrection' AND t.command->'data'->>'id'=c.body->>'id'
        AND t.command->'data'->>'assetId'=c.body->>'assetId' AND proof.body->>'actorMSP'=c.body->>'proposerMSP'
      LIMIT 1
    ) notes ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('action',t.command->>'action','txId',proof.tx_id,
        'blockNumber',proof.block_number::text,'requestId',t.request_id,'org',proof.body->>'actorMSP')
        ORDER BY proof.block_number,proof.tx_id),'[]'::jsonb) AS receipts
      FROM transaction_requests t JOIN state_index proof ON proof.state_key='audit:'||t.tx_id
        AND proof.body->>'action'=t.command->>'action'
      WHERE t.command->'data'->>'id'=c.body->>'id'
        AND t.command->>'action' IN ('ProposeLifecycleCorrection','ApproveLifecycleCorrection','ApplyLifecycleCorrection')
    ) tx ON TRUE
    WHERE c.state_key LIKE 'correction:%' AND c.body->'requiredOrgs' ? $1
    ORDER BY c.block_number DESC,c.state_key`,[actor.identity.mspId]);
  return rows.map(row=>viewCorrection(row,actor.identity.mspId)).filter(row=>row!==null);
}
