import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { activeBusinessLease, responseMetering, tariffRange, terminalFailure } from './investigation-audit.js';
import { z } from 'zod';
import { aiError, loadAiConfig } from './deepseek.js';
import { canonicalJson, sha256 } from './config.js';
import { Database } from './database.js';
import { FabricService } from './gateway.js';
import { InternalClient } from './internal-client.js';
import { TraceService } from './trace.js';
import type { Asset, AuthenticatedActor } from './types.js';

import { investigationTools as names, decisionFailure, proposedTool, modelDecision, incompleteInvestigation, type ToolObservation, type Suggestion, type InvestigationTool as Tool } from './investigation-decision.js';
const descriptions: Record<Tool,string> = {
  inspect_quality:'核对整批电芯的量测、工程规则、缺测和正式质检，返回覆盖数量与待复核数量。',
  trace_current:'查待复核电芯现行有效的装配关系。查询对象只包括待复核电芯。',
  trace_history:'查待复核电芯过去的装配关系和时间不确定性，可与当前关系区分换件影响。查询对象只包括待复核电芯。',
  check_custody:'核验与待复核电芯有关联的 PACK 的当前持有方、生命周期和交接。没有关联 PACK 时无查询对象。'
};

const start = z.object({batchId:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/),
  objective:z.enum(['full_impact','current_installation']).default('full_impact'), consent:z.literal(true), lease:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
interface Scope { batchId:string; hash:string; cells:Asset[]; flagged:string[]; quality:Record<string,unknown>[];
  trace:Awaited<ReturnType<TraceService['batch']>>; transfers:{id:string;packId:string;state:string;txId:string}[] }
interface Step {id:string; tool:Tool; count:number; facts:unknown[]; usage:unknown; latencyMs:number}
type Objective = 'full_impact' | 'current_installation';
function taskSnapshot(hash:string,objective:Objective) {
  return objective==='full_impact' ? hash : sha256(canonicalJson({hash,objective}));
}
interface Task {objective:Objective;id:string; batch_id:string; snapshot_hash:string; state:string; steps:Step[]; report:unknown; failure:string|null}
type Analysis = {assetId:string; triggeredRules:string[]; anomalyScore:number|null; reviewRequired:boolean; modelVersion:string};

export class BatchInvestigations {
  constructor(private db:Database, private fabric:FabricService, private trace:TraceService, private internal:InternalClient) {}
  private authorize(actor:AuthenticatedActor, lease:string) {
    if (actor.identity.mspId!=='LabOrgMSP' || !['inspector','auditor'].includes(actor.identity.role) || !/^[0-9a-f]{64}$/.test(lease))
      throw aiError('INVESTIGATION_FORBIDDEN',403);
    if(!activeBusinessLease(lease,actor.identity)) throw aiError('SESSION_REQUIRED',401);
  }
  private async scope(actor:AuthenticatedActor, batchId:string):Promise<Scope> {
    // A signed laboratory measurement anchors this task. The user cannot supply an arbitrary PACK or other scope.
    const measurements=await this.db.pool.query<{body:Record<string,unknown>;source_hash:string}>(`SELECT DISTINCT ON (asset_id) body,source_hash FROM measurements
      WHERE batch_id=$1 ORDER BY asset_id,created_at DESC,source_hash LIMIT 201`,[batchId]);
    if (!measurements.rows.length || measurements.rows.length>200) throw aiError('BATCH_SCOPE_UNAVAILABLE',403);
    const indexed=await this.db.pool.query<{body:Asset}>("SELECT body FROM asset_index WHERE body->>'type'='CELL' AND body->>'batchId'=$1 ORDER BY id LIMIT 201",[batchId]);
    if (!indexed.rows.length || indexed.rows.length>200) throw aiError('BATCH_SCOPE_UNAVAILABLE',403);
    const cells:Asset[]=[];
    for(const {body} of indexed.rows){
      const cell=await this.fabric.query<Asset>(actor.identity,'asset',body.id);
      if(cell.batchId!==batchId || cell.type!=='CELL' || cell.simulation!==true) throw aiError('SIMULATED_BATCH_REQUIRED',403);
      cells.push(cell);
    }
    const ids=new Set(cells.map(c=>c.id));
    if(measurements.rows.some(({body})=>body.simulation!==true || body.batch_id!==batchId || !ids.has(String(body.asset_id))))
      throw aiError('SIMULATED_BATCH_REQUIRED',403);
    const analyzed=await this.internal.post<{results:Analysis[]}>(process.env.TRUSTGUARD_RISK_URL??'https://localhost:18000','/quality/analyze',
      {measurements:measurements.rows.map(r=>r.body)});
    if(analyzed.results.length!==measurements.rows.length || analyzed.results.some((r,i)=>r.assetId!==measurements.rows[i].body.asset_id))
      throw aiError('INCOMPLETE_ANALYSIS',503);
    const quality=cells.map(cell=>{
      const i=measurements.rows.findIndex(r=>r.body.asset_id===cell.id);
      const analysis=analyzed.results[i];
      return {assetId:cell.id, formal:cell.quality, inspectionVersion:cell.inspectionVersion,txId:cell.txId,
        sourceHash:measurements.rows[i]?.source_hash??null, rules:analysis?.triggeredRules??['MISSING_MEASUREMENT'],
        score:analysis?.anomalyScore??null,model:analysis?.modelVersion??null,
        review:!analysis || analysis.reviewRequired || ['QC_REJECTED','REVIEW_REQUIRED'].includes(cell.quality)};
    });
    const flagged=quality.filter(r=>r.review).map(r=>r.assetId);
    const trace=await this.trace.batch(actor,batchId);
    if(trace.stale) throw aiError('INDEX_SYNC_PENDING',409);
    const paths=trace.historical.paths.filter(p=>flagged.includes(p.cellId));
    for(const id of new Set(paths.map(p=>p.moduleId))){
      if((await this.fabric.query<Asset>(actor.identity,'asset',id)).simulation!==true) throw aiError('SIMULATED_BATCH_REQUIRED',403);
    }
    const packIds=new Set(paths.map(p=>p.packId));
    const packs=trace.packs.filter(p=>packIds.has(p.id));
    if(packs.some(a=>a.simulation!==true)) throw aiError('SIMULATED_BATCH_REQUIRED',403);
    const transferRows=await this.db.pool.query<{id:string;packId:string;state:string;txId:string}>(`SELECT body->>'id' id,body->>'packId' "packId",body->>'state' state,tx_id "txId"
      FROM state_index WHERE state_key LIKE 'transfer:%' AND body->>'packId'=ANY($1::text[]) ORDER BY state_key`,[[...packIds]]);
    const transfers=transferRows.rows;
    const uncertain=trace.historical.uncertainPaths.filter(p=>flagged.includes(p.cellId));
    const hash=sha256(canonicalJson({quality,paths,uncertain,packs:packs.map(p=>[p.id,p.version,p.holderMSP,p.state]),transfers}));
    return {batchId,hash,cells,flagged,quality,trace,transfers};
  }
  private async run(tool:Tool,s:Scope,actor:AuthenticatedActor):Promise<unknown[]> {
    const paths=s.trace.historical.paths.filter(p=>s.flagged.includes(p.cellId));
    const current=new Set(paths.filter(p=>!p.historical).map(p=>p.packId));
    switch(tool){
      case 'inspect_quality': {
        const facts=[];
        for(const fact of s.quality){
          const records=await this.fabric.query<{id:string;version:number;txId:string;result:string}[]>(actor.identity,'inspections',String(fact.assetId));
          const latest=records.find(r=>r.version===fact.inspectionVersion);
          facts.push({...fact,inspection:latest?{id:latest.id,version:latest.version,txId:latest.txId,result:latest.result}:null});
        }
        return facts;
      }
      case 'trace_current': {
        const confirmed=[];
        for (const cellId of s.flagged) {
          const {ancestors}=await this.fabric.query<{ancestors:Asset[]}>(actor.identity,'ancestry',cellId);
          const pack=ancestors.find(a=>a.type==='PACK');
          const match=paths.find(p=>p.cellId===cellId && !p.historical);
          if(pack?.id!==match?.packId) throw aiError('INDEX_SYNC_PENDING',409);
          if(match && pack) confirmed.push({...match,packTx:pack.txId});
        }
        return confirmed;
      }
      case 'trace_history':{
        const historical=paths.filter(p=>p.historical);
        const edgeIds=[...new Set(historical.flatMap(p=>p.edgeIds))];
        const edges=await this.db.pool.query<{id:string;tx:string;start:string;end:string|null}>(`
          SELECT body->>'id' id,body->>'txId' tx,body->>'activeFrom' start,body->>'activeTo' "end"
          FROM state_index WHERE state_key LIKE 'edge:%' AND body->>'id'=ANY($1::text[])`,[edgeIds]);
        if(edges.rows.length!==edgeIds.length) throw aiError('INCOMPLETE_HISTORY',409);
        return historical.map(p=>({...p,historicalOnly:!current.has(p.packId),intervals:edges.rows.filter(e=>p.edgeIds.includes(e.id))}));
      }
      case 'check_custody':{
        const facts=[];
        for(const packId of new Set(paths.map(p=>p.packId))){
          const asset=await this.fabric.query<Asset>(actor.identity,'asset',packId);
          if(!asset.simulation || !s.trace.packs.some(p=>p.id===packId && p.version===asset.version)) throw aiError('EVIDENCE_CHANGED',409);
          facts.push({packId,holder:asset.holderMSP,state:asset.state,txId:asset.txId,transfers:s.transfers.filter(t=>t.packId===packId)});
        }
        return facts;
      }
    }
  }
  async open(actor:AuthenticatedActor, raw:unknown){
    const {batchId,lease,objective}=start.parse(raw);
    this.authorize(actor,lease);
    const s=await this.scope(actor,batchId);
    this.authorize(actor,lease);
    const snapshot=taskSnapshot(s.hash,objective);
    const previous=await this.db.pool.query<Pick<Task,'id'|'state'>>(`SELECT id,state FROM batch_investigations
      WHERE session_digest=$1 AND actor_hash=$2 AND batch_id=$3 AND coalesce(evidence_snapshot_hash,snapshot_hash)=$4
      ORDER BY created_at DESC,id DESC LIMIT 1`,[lease,actor.actorHash,batchId,snapshot]);
    let opened=previous.rows[0];
    if(!opened || opened.state==='unavailable' || opened.state==='failed'){
      // Explicit retries get their own audit trail. Concurrent clicks following the same attempt share a key.
      const attemptKey=opened ? sha256(canonicalJson({snapshot,previousAttempt:opened.id})) : snapshot;
      const created=await this.db.pool.query<Pick<Task,'id'|'state'>>(`INSERT INTO batch_investigations
        (id,session_digest,actor_hash,batch_id,snapshot_hash,evidence_snapshot_hash,state,objective)
        VALUES($1,$2,$3,$4,$5,$6,'ready',$7) ON CONFLICT(session_digest,actor_hash,batch_id,snapshot_hash)
        DO UPDATE SET snapshot_hash=excluded.snapshot_hash RETURNING id,state`,
        [randomUUID(),lease,actor.actorHash,batchId,attemptKey,snapshot,objective]);
      opened=created.rows[0];
    }
    const current=s.trace.current.paths.filter(p=>s.flagged.includes(p.cellId));
    const currentPacks=new Set(current.map(p=>p.packId));
    const historical=s.trace.historical.paths.filter(p=>p.historical && s.flagged.includes(p.cellId)).map(p=>({...p,historicalOnly:!currentPacks.has(p.packId)}));
    this.authorize(actor,lease);
    return {id:opened.id,state:opened.state,baseline:{cells:s.cells.length,needsReview:s.flagged,current,historical,
      indexedBlock:s.trace.indexedBlock,uncertainPaths:s.trace.historical.uncertainPaths.filter(p=>s.flagged.includes(p.cellId)).length}};
  }
  async cancel(actor:AuthenticatedActor, raw:unknown){
    const {id,lease}=z.object({id:z.string().uuid(),lease:z.string().regex(/^[0-9a-f]{64}$/)}).strict().parse(raw);
    this.authorize(actor,lease);
    const args=[id,lease,actor.actorHash];
    await this.db.pool.query(`UPDATE batch_investigations SET state='cancelled',failure='USER_CANCELLED',updated_at=now()
      WHERE id=$1 AND session_digest=$2 AND actor_hash=$3 AND state IN ('ready','running')`,args);
    const task=await this.readTask(actor,id,lease);
    return {id,state:task.state,steps:task.steps,report:task.report,failure:task.failure};
  }
  private async readTask(actor:AuthenticatedActor,id:string,lease:string) {
    this.authorize(actor,lease);
    const {rows}=await this.db.pool.query<Task>('SELECT id,batch_id,objective,coalesce(evidence_snapshot_hash,snapshot_hash) AS snapshot_hash,state,steps,report,failure FROM batch_investigations WHERE id=$1 AND session_digest=$2 AND actor_hash=$3',[id,lease,actor.actorHash]);
    if(!rows[0]) throw aiError('TASK_NOT_FOUND',404);
    return rows[0];
  }
  private async ensureRunning(actor:AuthenticatedActor,id:string,lease:string) {
    const task=await this.readTask(actor,id,lease);
    if(task.state!=='running') throw aiError(task.failure??'TURN_INTERRUPTED',409);
  }
  async advance(actor:AuthenticatedActor, raw:unknown){
    const {id,lease,expectedSteps}=z.object({id:z.string().uuid(),lease:z.string().regex(/^[0-9a-f]{64}$/),expectedSteps:z.number().int().min(0).max(names.length)}).strict().parse(raw);
    const task=await this.readTask(actor,id,lease);
    const args=[id,lease,actor.actorHash];
    const read=async()=>{const t=await this.readTask(actor,id,lease);return {id,state:t.state,steps:t.steps,report:t.report,failure:t.failure};};
    if(task.state==='running'){
      await this.db.pool.query(`UPDATE batch_investigations SET state=CASE WHEN jsonb_array_length(steps)>0 THEN 'partial' ELSE 'failed' END,
        failure='TURN_INTERRUPTED',updated_at=now() WHERE id=$1 AND state='running' AND updated_at<now()-interval '2 minutes'`,[id]);
      return read();
    }
    if(task.state!=='ready' || task.steps.length!==expectedSteps) return read();
    // Claim only this task and evidence version. Other investigations proceed independently.
    const reserved=await this.db.pool.query(`UPDATE batch_investigations SET state='running',failure=NULL,updated_at=now()
      WHERE id=$1 AND session_digest=$2 AND actor_hash=$3 AND state='ready'
        AND jsonb_array_length(steps)=$4 RETURNING id`,[...args,expectedSteps]);
    if(!reserved.rowCount) return read();
    const before=Date.now(), turn=expectedSteps+1;
    try {
      await this.ensureRunning(actor,id,lease);
      const config=loadAiConfig();
      if(!config.enabled || !config.apiKey) throw aiError('AI_NOT_CONFIGURED');
      const permitted=process.env.TRUSTGUARD_AI_BATCH_ALLOWLIST;
      if(permitted!==undefined && !permitted.split(',').map(v=>v.trim()).includes(task.batch_id)) throw aiError('BATCH_EXTERNAL_CALL_DENIED',403);
      const s=await this.scope(actor,task.batch_id);
      if(task.snapshot_hash!==taskSnapshot(s.hash,task.objective)) throw aiError('EVIDENCE_CHANGED',409);
      const done=new Set(task.steps.map(r=>r.tool));
      const available=names.filter(n=>!done.has(n));
      const uncertainPaths=s.trace.historical.uncertainPaths.filter(p=>s.flagged.includes(p.cellId)).length;
      const affected=task.steps.some(r=>(r.tool==='trace_current' || r.tool==='trace_history') && r.count>0);
      const qualityChecked=done.has('inspect_quality');
      const recommendations:Suggestion[]=qualityChecked ? (s.flagged.length ? ['复核电芯量测'] : ['当前证据未提示批次影响']) : [];
      if(qualityChecked && s.quality.some(q=>Array.isArray(q.rules) && q.rules.includes('MISSING_MEASUREMENT'))) recommendations.push('补充检测证据');
      if(done.has('trace_history') && (uncertainPaths || task.steps.some(r=>r.tool==='trace_history' && r.count))) recommendations.push('核对历史换件');
      if(affected && done.has('check_custody')) recommendations.push('人工评估召回范围');
      const tools:Record<string,unknown>[]=available.map(name=>({type:'function',function:{name,description:descriptions[name],parameters:{type:'object',properties:{},additionalProperties:false}}}));
      const evidenceIds=task.steps.map(step=>step.id);
      if(qualityChecked) tools.push({type:'function',function:{name:'finish',description:'列出本任务全部证据编号，每个编号一次，结合这些证据提出结案建议。',
        parameters:{type:'object',properties:{references:{type:'array',uniqueItems:true,minItems:evidenceIds.length,maxItems:evidenceIds.length,items:{type:'string',enum:evidenceIds}},suggestion:{type:'string',enum:recommendations}},required:['references','suggestion'],additionalProperties:false}}});
      // Allowlisted aggregates only. Identifiers, uploaded text, paths and reports stay local.
      const observations:ToolObservation[]=task.steps.map(r=>({reference:r.id,query:r.tool,records:r.count,...(r.tool==='inspect_quality'?{
          needsReview:s.flagged.length,
          statistical:s.quality.filter(q=>Array.isArray(q.rules)&&q.rules.includes('STATISTICAL_OUTLIER')).length,
          missing:s.quality.filter(q=>Array.isArray(q.rules)&&q.rules.includes('MISSING_MEASUREMENT')).length,
          failedInspection:s.quality.filter(q=>q.formal==='QC_REJECTED').length
        }:{}),...(r.tool==='trace_history'?{timeOrderUnknown:s.trace.historical.uncertainPaths.filter(p=>s.flagged.includes(p.cellId)).length}:{}),
          ...(r.tool==='check_custody'?{handovers:s.transfers.length}:{})}));
      const prompt={
        goal:task.objective==='current_installation'?'装配台账复核：定位本批待复核电芯今天仍装在哪些 PACK。仅回答当前装配，不对历史暴露、持有机构或召回作结论。根据观察自行选择查询；证据足以回答问题即可结案。records 是质检覆盖数量，needsReview 是待复核对象数量。':'调查此批次待复核电芯的影响范围，依据已返回的观察决定本轮工具。records 是查询返回的条数；质检的 records 与 cellCount 相等表示覆盖整批，needsReview 是后续追溯的对象数。没有待复核对象时，装配和持有查询不能补充证据。有待复核对象时，须查清当前和历史关联；有实际关联 PACK 时还须有持有与交接证据。选择能填补证据缺口的工具；证据已覆盖目标就提交报告。避免无对象或无收益的查询。每轮只选一个工具，业务查询的参数为空对象。',
        cellCount:s.cells.length,observations,
        finishContract:{references:evidenceIds,suggestionOptions:recommendations,instruction:'结案时 references 必须逐项复制上述全部编号，每个一次，包括结果为零的查询。suggestion 只能原样复制一个已列出的中文选项，保留原字符，不能翻译或改写。'}
      };
      await this.ensureRunning(actor,id,lease);
      const dispatched=await this.db.pool.query(`INSERT INTO batch_investigation_calls(task_id,turn,state,model)
        SELECT id,$2,'dispatched',$3 FROM batch_investigations WHERE id=$1 AND state='running' RETURNING turn`,[id,turn,config.model]);
      if(!dispatched.rowCount) return read();
      const response=await fetch('https://api.deepseek.com/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(config.timeoutMs),
        headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,messages:[{role:'user',content:JSON.stringify(prompt)}],
          tools,tool_choice:'required',thinking:{type:'disabled'},max_tokens:process.env.TRUSTGUARD_AI_MAX_TOKENS ? config.maxTokens : undefined})}).catch((error:unknown)=>{
          if (error instanceof TypeError) throw aiError('MODEL_CONNECTION_FAILED');
          throw error;
        });
      if(!response.ok){
        await response.body?.cancel();
        const codes:Record<number,string>={401:'MODEL_CREDENTIAL_REJECTED',402:'MODEL_BALANCE_INSUFFICIENT',429:'MODEL_RATE_LIMITED',503:'MODEL_PROVIDER_UNAVAILABLE'};
        throw aiError(codes[response.status]??'MODEL_PROVIDER_FAILED');
      }
      const raw:unknown=await response.json();
      const offered=tools.map(t=>(t.function as {name:string}).name);
      const meter=responseMetering(raw);
      const usageSnapshot=meter.usage && {...meter.usage,tariffRange:tariffRange(config.model,meter.usage,process.env.TRUSTGUARD_AI_TARIFF_FEN_PER_MILLION)};
      await this.db.pool.query(`UPDATE batch_investigation_calls SET state='responded',usage=$3,model=coalesce($4,model),
        charged_amount=$5,currency=$6,tool=$7 WHERE task_id=$1 AND turn=$2`,[id,turn,usageSnapshot,meter.model,meter.amount,meter.currency,proposedTool(raw,offered)]);
      await this.ensureRunning(actor,id,lease);
      let decision:ReturnType<typeof modelDecision>;
      try{decision=modelDecision(raw,offered,task.steps.map(st=>st.id),recommendations);}
      catch(error){throw aiError(decisionFailure(error),502);}
      await this.db.pool.query("UPDATE batch_investigation_calls SET state='selected',tool=$3 WHERE task_id=$1 AND turn=$2",[id,turn,decision.name]);
      const fresh=await this.scope(actor,task.batch_id);
      if(fresh.hash!==s.hash) throw aiError('EVIDENCE_CHANGED',409);
      await this.ensureRunning(actor,id,lease);
      const usage=meter.usage, latencyMs=Date.now()-before;
      const isFinish=decision.name==='finish';
      let facts:unknown[]=[];
      let report:unknown=null;
      if(decision.name==='finish'){
        const missing=incompleteInvestigation(observations,fresh.cells.length,task.objective);
        if(missing) throw aiError(missing,409);
        const packIds=(tool:'trace_current'|'trace_history')=>{
          const records=task.steps.find(step=>step.tool===tool)?.facts??[];
          return records.map(record=>z.object({packId:z.string().min(1)}).parse(record).packId);
        };
        const currentPacks=new Set(packIds('trace_current'));
        report={...decision.conclusion,objective:task.objective,model:decision.model,usage,latencyMs,
          unresolvedTimeOrder:task.objective==='current_installation'?null:observations.find(o=>o.query==='trace_history')?.timeOrderUnknown??0,
          currentPacks:[...currentPacks],historicalOnly:task.objective==='current_installation'?null:[...new Set(packIds('trace_history'))].filter(pack=>!currentPacks.has(pack))};
      }else{
        await this.db.pool.query("UPDATE batch_investigation_calls SET state='executing' WHERE task_id=$1 AND turn=$2",[id,turn]);
        await this.ensureRunning(actor,id,lease);
        facts=await this.run(decision.name,fresh,actor);
      }
      await this.ensureRunning(actor,id,lease);
      const ref=isFinish?null:'E'+turn;
      const steps=isFinish?task.steps:[...task.steps,{id:ref,tool:decision.name,count:facts.length,facts,usage,latencyMs:Date.now()-before}];
      const saved=await this.db.pool.query(`WITH saved AS (
        UPDATE batch_investigations SET state=$3,steps=$4::jsonb,report=$5,failure=NULL,updated_at=now()
        WHERE id=$1 AND state='running' RETURNING id)
        UPDATE batch_investigation_calls SET state='completed',evidence_ref=$6,result_count=$7,ended_at=now()
        WHERE task_id IN (SELECT id FROM saved) AND turn=$2 RETURNING turn`,
        [id,turn,isFinish?'complete':'ready',JSON.stringify(steps),report,ref,isFinish?null:facts.length]);
      if(!saved.rowCount) throw aiError('TURN_INTERRUPTED',409);
      return read();
    } catch(error){
      const response=error instanceof HttpException ? error.getResponse() : null;
      const code=response && typeof response==='object' && 'code' in response && typeof response.code==='string' && /^[A-Z_]{1,64}$/.test(response.code)
        ? response.code : error instanceof Error && error.name==='TimeoutError' ? 'MODEL_TIMEOUT' : 'INVESTIGATION_ERROR';
      const failure=activeBusinessLease(lease,actor.identity)?code:'SESSION_REQUIRED';
      const state=terminalFailure(task.steps.length,failure);
      await this.db.pool.query("UPDATE batch_investigations SET state=$2,failure=$3,updated_at=now() WHERE id=$1 AND state='running'",[id,state,failure]);
      await this.db.pool.query(`UPDATE batch_investigation_calls c SET state=CASE WHEN t.state IN ('cancelled','revoked') THEN 'stopped' ELSE 'failed' END,
        failure=coalesce(t.failure,$3),ended_at=now() FROM batch_investigations t
        WHERE t.id=c.task_id AND c.task_id=$1 AND c.turn=$2 AND c.ended_at IS NULL`,[id,turn,failure]);
      return read();
    }
  }
}
