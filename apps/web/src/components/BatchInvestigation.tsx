'use client';

import { useEffect, useRef, useState } from 'react';
import { useIdentity } from './IdentityProvider';

import {investigationStates as states,investigationReasons as failures,investigationTools as tools} from '@/lib/investigation-labels';
interface Step {id:string;tool:string;count:number;facts:Record<string,unknown>[];latencyMs:number;usage:{total_tokens:number}|null}
interface Baseline {cells:number;needsReview:string[];current:{packId:string}[];historical:{packId:string;historicalOnly:boolean}[];indexedBlock:string;uncertainPaths:number}
interface Result {id:string;state:string;failure?:string;steps?:Step[];baseline?:Baseline;report?:{suggestion?:string;references?:string[];currentPacks?:string[];historicalOnly?:string[]|null}}
export function BatchInvestigation({batchId}:{batchId:string}){
  const [objective,setObjective]=useState('full_impact');
  const {actor,switching}=useIdentity();
  const [running,setRunning]=useState(false);
  const [result,setResult]=useState<Result|null>(null);
  const [baseline,setBaseline]=useState<Baseline|null>(null);
  const [error,setError]=useState('');
  const current=useRef<AbortController|null>(null);
  const [taskId,setTaskId]=useState('');
  const [cancelling,setCancelling]=useState(false);
  useEffect(()=>()=>current.current?.abort(),[actor?.name,batchId]);
  if(switching || actor?.workspace==='management' || actor?.mspId!=='LabOrgMSP' || !['auditor','inspector'].includes(actor.role) || !batchId) return null;
  async function cancel(){
    if(!taskId || !current.current || cancelling) return;
    // Hand off ownership before stopping advance. Its late response cannot unlock a new task.
    const previous=current.current;
    const controller=new AbortController();
    current.current=controller;
    previous.abort();
    setCancelling(true);
    try{
      const response=await fetch('/api/bff/investigations',{
        method:'POST',signal:controller.signal,headers:{'content-type':'application/json'},
        body:JSON.stringify({action:'cancel',id:taskId}),
      });
      if(!response.ok){
        if([401,403,409].includes(response.status)) setBaseline(null);
        throw Error('CANCEL_UNCONFIRMED');
      }
      const record:Result=await response.json();
      if(record.id!==taskId) throw Error('CANCEL_UNCONFIRMED');
      if(!controller.signal.aborted) setResult(record);
    }catch{
      if(!controller.signal.aborted){
        setResult(null);
        setError('已停止请求后续步骤。取消结果尚未确认，请联系企业管理员核对调查记录。');
      }
    }finally{
      if(current.current===controller && !controller.signal.aborted){
        current.current=null;
        setCancelling(false);
        setRunning(false);
      }
    }
  }
  async function investigate(){
    if(current.current) return;
    const controller=new AbortController();
    current.current=controller;
    setTaskId('');setRunning(true);setError('');setResult(null);setBaseline(null);
    const call=async(body:Record<string,unknown>):Promise<Result>=>{
      const response=await fetch('/api/bff/investigations',{method:'POST',signal:controller.signal,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      if(!response.ok){
        const reason=await response.json().catch(()=>null);
        if([401,403,409].includes(response.status)) {setBaseline(null);setResult(null);}
        if(response.status===401) throw Error('SESSION_REQUIRED');
        if(response.status===403 && !Object.hasOwn(failures,reason?.code)) throw Error('FORBIDDEN');
        throw Error(reason?.code ?? 'INVESTIGATION_ERROR');
      }
      return response.json();
    };
    try{
      const opened=await call({action:'open',batchId,objective,consent:true});
      if(controller.signal.aborted) return;
      setTaskId(opened.id);setBaseline(opened.baseline??null);
      let expectedSteps=0;
      while(!controller.signal.aborted){
        const next=await call({action:'advance',id:opened.id,expectedSteps});
        if(controller.signal.aborted) break;
        if(next.id!==opened.id) throw Error('INVESTIGATION_ERROR');
        setResult(next);
        if(next.state!=='ready' || next.failure) break;
        const completedSteps=next.steps?.length??0;
        if(completedSteps<=expectedSteps) break;
        expectedSteps=completedSteps;
      }
    }catch(e){
      if(!controller.signal.aborted){
        const code=e instanceof Error ? e.message : '';
        setError(code==='FORBIDDEN' ? '当前岗位无权调查此批次。' :
          Object.hasOwn(failures,code) ? failures[code] : '未取得调查结果。请先核对任务状态，再决定是否重试。');
      }
    }
    finally{if(current.current===controller){current.current=null;if(!controller.signal.aborted)setRunning(false);}}
  }
  return <section className="my-4 min-w-0 rounded-xl border border-teal-800/25 bg-white p-4 text-sm text-slate-800 [overflow-wrap:anywhere]" aria-label="批次安全调查">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold">批次安全调查</h3><p className="mt-1 text-slate-600">批次 {batchId} · 仅授权外发仿真数据的脱敏汇总，可产生模型费用。</p></div>
    <label className="flex max-w-full flex-wrap items-center gap-2">调查目标 <select className="max-w-full" disabled={running} value={objective} onChange={e=>{setObjective(e.target.value);setResult(null);setBaseline(null);setError('');}}>
      <option value="full_impact">完整批次影响调查</option><option value="current_installation">核对当前装配 PACK</option>
    </select></label>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={running} onClick={()=>void investigate()} className="work-primary">
        {running?'调查中…':'授权并调查此批次'}
      </button>
      {running && taskId && <button type="button" disabled={cancelling} onClick={()=>void cancel()} className="work-secondary">
        {cancelling?'正在取消…':'取消调查'}
      </button>}
    </div></div>
    {baseline && <div className="my-3 border-l-2 border-teal-600 pl-3"><strong>确定性核验 · 区块 {baseline.indexedBlock}</strong>
    <p>电芯 {baseline.cells} 颗，待复核 {baseline.needsReview.join('、')||'无'}。当前影响 {Array.from(new Set(baseline.current.map(p=>p.packId))).join('、')||'无'}；仅历史关联 {Array.from(new Set(baseline.historical.filter(p=>p.historicalOnly).map(p=>p.packId))).join('、')||'无'}。</p>
    {!!baseline.uncertainPaths && <p>时间边界待人工核验的路径 {baseline.uncertainPaths} 条。</p>}</div>}
    <div role="status" aria-live="polite">
      {result && !error && states[result.state]} {error || (result?.failure &&
        (Object.hasOwn(failures,result.failure) ? failures[result.failure] : failures.INVESTIGATION_ERROR))
        || (result?.state==='running'?'该任务已有调用正在执行。':'')}
    </div>
    {result?.steps?.map(s=><details key={s.id} className="my-2 border-b py-2"><summary>{s.id} · {tools[s.tool]} · {s.count} 条证据 · {s.latencyMs} ms · {s.usage?.total_tokens??'未知'} Token</summary>
      <ul className="divide-y divide-slate-200">
        {s.facts.map((f,i)=><li className="grid gap-1 py-2" key={i}>
          <strong>{[f.assetId??f.cellId,f.moduleId,f.packId].filter(Boolean).map(String).join(' → ')}</strong>
          {f.formal!==undefined && <span>正式质检 {String(f.formal)} · 量测 {f.score===null?'无模型分数':String(f.score)} · {Array.isArray(f.rules)&&f.rules.length?f.rules.join('、'):'无规则命中'}</span>}
          {f.holder!==undefined && <span>当前持有方 {String(f.holder)} · {String(f.state)} · 关联交接 {Array.isArray(f.transfers)?f.transfers.length:0} 笔</span>}
          {f.historicalOnly!==undefined && <span>{f.historicalOnly?'仅历史关联':'历史路径，当前亦有关联'}</span>}
          <details><summary className="text-xs text-teal-800">查看记录标识与交易依据</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all p-2">{JSON.stringify(f,null,2)}</pre></details>
        </li>)}
      </ul></details>)}
    {result?.state==='complete' && <p className="font-semibold">调查完成 · {result.report?.historicalOnly===null?'当前装配核对（历史和召回未评估）':'完整影响调查'} · {result.report?.suggestion}。当前关联 PACK：{result.report?.currentPacks?.join('、')||'无'}（依据 {result.report?.references?.join('、')}），由责任人复核。</p>}
  </section>;
}
