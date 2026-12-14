import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { suggestions } from './investigation-decision.js';
import { Database } from './database.js';
import { requiredEnv, sha256 } from './config.js';
import type { AuthenticatedActor, BusinessIdentity } from './types.js';

export function activeBusinessLease(digest:string, actor:BusinessIdentity) {
  const store=new DatabaseSync(path.join(path.dirname(requiredEnv('TRUSTGUARD_IDENTITIES_FILE')),'demo-sessions.sqlite'),{readOnly:true});
  try {
    return Boolean(store.prepare(`SELECT 1 FROM sessions JOIN session_scopes USING(digest)
      WHERE workspace='business' AND digest=? AND actor=? AND organization=? AND expires>?`)
      .get(digest,actor.name,actor.mspId,Date.now()));
  } finally { store.close(); }
}

const tokens=z.object({
  prompt_tokens:z.number().int().nonnegative(), completion_tokens:z.number().int().nonnegative(),
  total_tokens:z.number().int().nonnegative(), prompt_cache_hit_tokens:z.number().int().nonnegative().optional(),
  prompt_cache_miss_tokens:z.number().int().nonnegative().optional()
});
export function responseMetering(raw:unknown) {
  const parsed=z.object({usage:z.unknown().optional(),model:z.string().regex(/^[a-zA-Z0-9_.:/-]{1,100}$/).optional()}).safeParse(raw);
  const usage=tokens.safeParse(parsed.success ? parsed.data.usage : null);
  // Only accept an explicit amount with an explicit currency; token totals alone cannot prove a charge.
  const charge=z.object({cost:z.union([z.string().regex(/^\d{1,8}(?:\.\d{1,18})?$/),z.number().finite().nonnegative().max(99999999)]),
    currency:z.enum(['CNY','USD'])}).safeParse(parsed.success ? parsed.data.usage : null);
  return {usage:usage.success?usage.data:null,model:parsed.success?parsed.data.model:null,
    amount:charge.success?String(charge.data.cost):null,currency:charge.success?charge.data.currency:null};
}

// Price snapshot supplied for an acceptance run: model and integer fen per million tokens at the two tariffs.
export function tariffRange(model:string,usage:ReturnType<typeof responseMetering>['usage'],setting?:string) {
  if(!usage || !setting || usage.prompt_cache_hit_tokens===undefined || usage.prompt_cache_miss_tokens===undefined ||
      usage.prompt_cache_hit_tokens+usage.prompt_cache_miss_tokens!==usage.prompt_tokens) return null;
  const rate=z.number().int().min(0).max(100000);
  const tariff=z.object({model:z.string(),lower:z.tuple([rate,rate,rate]),upper:z.tuple([rate,rate,rate])});
  try{
    const prices=tariff.parse(JSON.parse(setting));
    if(prices.model!==model || prices.lower.some((n,i)=>n>prices.upper[i])) return null;
    const counts=[usage.prompt_cache_hit_tokens,usage.prompt_cache_miss_tokens,usage.completion_tokens].map(BigInt);
    const amount=(rates:number[])=>{
      const fenPerMillion=rates.reduce((total,n,i)=>total+BigInt(n)*counts[i],0n);
      return (fenPerMillion/100000000n).toString()+'.'+(fenPerMillion%100000000n).toString().padStart(8,'0');
    };
    return {lowerCny:amount(prices.lower),upperCny:amount(prices.upper),prices};
  }catch{return null;}
}

export function terminalFailure(completedTools:number,code:string) {
  if(code==='SESSION_REQUIRED' || code==='INVESTIGATION_FORBIDDEN') return 'revoked';
  if(code==='USER_CANCELLED') return 'cancelled';
  if(code==='AI_NOT_CONFIGURED') return 'unavailable';
  return completedTools ? 'partial' : 'failed';
}
type AuditFact=Record<string,unknown>;
function evidenceSummary(step:{id:string;tool:string;count:number;facts?:AuditFact[]}) {
  const facts=Array.isArray(step.facts)?step.facts:[];
  const proofs=new Set<string>();
  const add=(v:unknown)=>{if(typeof v==='string' && /^[0-9a-f]{64}$/i.test(v)) proofs.add(v);};
  const record=(v:unknown):AuditFact=>v!==null && typeof v==='object'?v as AuditFact:{};
  for(const f of facts){
    add(f.txId);add(f.packTx);add(f.sourceHash);add(record(f.inspection).txId);
    for(const item of Array.isArray(f.intervals)?f.intervals:[]) add(record(item).tx);
    for(const item of Array.isArray(f.transfers)?f.transfers:[]) add(record(item).txId);
  }
  const summary=step.tool==='inspect_quality'? '待复核电芯 '+facts.filter(f=>f.review===true).length+' 颗' :
    step.tool==='trace_history'?'仅历史关联路径 '+facts.filter(f=>f.historicalOnly===true).length+' 条' :
    step.tool==='trace_current'?'当前装配路径 '+facts.length+' 条' :
    '已核对 PACK '+facts.length+' 个';
  return {reference:step.id,tool:step.tool,count:step.count,summary,proofs:[...proofs]};
}

export async function investigationAudit(db:Database, actor:AuthenticatedActor, directory:BusinessIdentity[], id?:string) {
  if(actor.workspace!=='management' || !['admin','auditor'].includes(actor.identity.role)) throw new HttpException({code:'FORBIDDEN'},403);
  const identities=new Map(directory.filter(i=>i.mspId===actor.identity.mspId).map(i=>[sha256(i.mspId+':'+i.clientFingerprint),i]));
  const hashes=[...identities.keys()];
  const where='actor_hash=ANY($1::text[]) AND ($2::uuid IS NULL OR id=$2)';
  const args=[hashes,id??null];
  const pending=await db.pool.query(`SELECT id,actor_hash,session_digest FROM batch_investigations
    WHERE ${where} AND state IN ('ready','running')`,args);
  for(const row of pending.rows){
    const owner=identities.get(row.actor_hash);
    if(owner && !activeBusinessLease(row.session_digest,owner))
      await db.pool.query("UPDATE batch_investigations SET state='revoked',failure='SESSION_REQUIRED',updated_at=now() WHERE id=$1 AND state IN ('ready','running')",[row.id]);
  }
  await db.pool.query(`UPDATE batch_investigations SET state=CASE WHEN jsonb_array_length(steps)>0 THEN 'partial' ELSE 'failed' END,
    failure='TURN_INTERRUPTED',updated_at=now() WHERE ${where} AND state='running' AND updated_at<now()-interval '2 minutes'`,args);
  if(!id) {
    const rows=await db.pool.query(`SELECT id,state,created_at,updated_at,jsonb_array_length(steps) AS completed_tools,failure
      FROM batch_investigations WHERE ${where} ORDER BY updated_at DESC LIMIT 80`,args);
    return {tasks:rows.rows};
  }
  const {rows}=await db.pool.query(`SELECT id,batch_id,objective,actor_hash,state,failure,created_at,updated_at,
    steps,report,created_at>=(SELECT applied_at FROM schema_migrations WHERE version=13) AS metered FROM batch_investigations WHERE ${where}`,args);
  const task=rows[0];
  if(!task) throw new HttpException({code:'TASK_NOT_FOUND'},404);
  const owner=identities.get(task.actor_hash)!;
  const calls=await db.pool.query(`SELECT c.turn,c.state,c.tool,c.model,c.evidence_ref,c.result_count,c.failure,
    c.usage,c.charged_amount::text,c.currency,c.started_at,c.ended_at FROM batch_investigation_calls c
    JOIN batch_investigations t ON t.id=c.task_id WHERE t.id=$2 AND t.actor_hash=ANY($1::text[]) ORDER BY turn`,args);
  return {detail:{id:task.id,batchId:task.batch_id,objective:task.objective,state:task.state,failure:task.failure,startedAt:task.created_at,
    updatedAt:task.updated_at,organization:owner.mspId,identity:owner.name,role:owner.role,
    evidence:task.steps.map(evidenceSummary),suggestion:suggestions.find(value=>value===task.report?.suggestion)??null,
    calls:calls.rows,callHistoryKnown:calls.rows.length>0 || task.metered===true}};
}
