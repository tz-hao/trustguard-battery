'use client';
import {useState} from 'react';
import {AuditSources} from '../audit/AuditSources';
import {ChevronRight, ClipboardList, RefreshCw} from 'lucide-react';
import {SlideDrawer, PaginationBar} from '@/components/Visuals';
import {useListMotion} from '@/components/useListMotion';
import './investigation.css';
import {useIdentity} from '@/components/IdentityProvider';
import {useOverview} from '@/lib/use-overview';
import {PageBanner} from '@/components/Badges';
import {formatDateTime} from '@/lib/types';
import {investigationStates as states,investigationReasons as reasons,investigationTools as toolNames} from '@/lib/investigation-labels';

interface Task {id:string;state:string;completed_tools:number;created_at:string;updated_at:string;failure:string|null}
interface Call {turn:number;state:string;tool:string|null;model:string;evidence_ref:string|null;result_count:number|null;failure:string|null;
  usage:{prompt_tokens:number;completion_tokens:number;total_tokens:number;tariffRange?:{lowerCny:string;upperCny:string}|null}|null;charged_amount:string|null;currency:string|null;started_at:string;ended_at:string|null}
interface Detail {objective:string;id:string;batchId:string;startedAt:string;updatedAt:string;identity:string;organization:string;state:string;failure:string|null;
  evidence:{reference:string;tool:string;count:number;summary:string;proofs:string[]}[];calls:Call[];callHistoryKnown:boolean;suggestion:string|null}
const phases:Record<string,string>={dispatched:'已发起模型请求',responded:'已收到模型响应',selected:'已选工具',executing:'工具查询中',completed:'已完成',failed:'失败',stopped:'已中止'};
function InvestigationDetail({id,actor}:{id:string;actor:string}){
  const {data,error,load}=useOverview<{detail:Detail}>('/api/bff/investigation-audit?id='+encodeURIComponent(id),actor);
  if(error!==null)return <p role="alert">调查详情读取失败。<button onClick={()=>void load()}>重新读取</button></p>;
  if(!data)return <p role="status">正在读取授权记录…</p>;
  const t=data.detail;
  const usage = t.calls.filter(c=>c.usage);
  const elapsed = Math.round((Date.parse(t.updatedAt)-Date.parse(t.startedAt))/1000);
  return <section className="investigation-detail space-y-4" aria-label="调查详情">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{states[t.state]??t.state}</h2>
      <button className="border border-line rounded-lg px-3 py-2" onClick={()=>void load()}>刷新详情</button>
    </div>
    <p>{t.objective==='current_installation'?'当前装配核对':'完整影响调查'} · 批次 {t.batchId} · {t.organization} · {t.identity==='lab-inspector'?'质量检测员':t.identity==='lab-auditor'?'独立复检员':t.identity}</p>
    <p className="investigation-note">{t.failure ? reasons[t.failure]??t.failure
      : t.state==='complete'?'报告和证据引用已通过程序核验。'
      : t.state==='ready'?'等待下一轮工具选择。':states[t.state]??t.state}</p>
    <dl className="investigation-metrics">
      <div><dt>模型请求</dt><dd>{t.callHistoryKnown?t.calls.length+' 次':'历史用量未知'}</dd></div>
      <div><dt>已核验证据</dt><dd>{t.evidence.length} 项</dd></div>
      <div><dt>{usage.length===t.calls.length?'合计':'已返回'} Token</dt><dd>{usage.length?usage.reduce((sum,c)=>sum+(c.usage?.total_tokens??0),0).toLocaleString('zh-CN'):'未返回'}</dd></div>
      <div><dt>调查耗时</dt><dd>{Number.isFinite(elapsed)&&elapsed>=0?elapsed+' 秒':'未知'}</dd></div>
    </dl>
    {t.suggestion && <p>调查建议　{t.suggestion}</p>}
    {t.calls.length>0 && <h3>模型调用记录</h3>}
    {t.calls.map(call=><details key={call.turn} className="work-disclosure investigation-call">
      <summary>
      <strong>第 {call.turn} 次 · {toolNames[call.tool??'']??'等待有效工具选择'} · {phases[call.state]??call.state}</strong></summary>
      <p>{call.model} · {formatDateTime(call.started_at)} {call.ended_at && '至 '+formatDateTime(call.ended_at)}</p>
      <p>输入 / 输出 / 合计 Token　{call.usage?[call.usage.prompt_tokens,call.usage.completion_tokens,call.usage.total_tokens].join(' / '):'提供商未返回'}</p>
      <p>实际扣费　{call.charged_amount!==null?call.charged_amount+' '+call.currency:'提供商未返回账单金额'}</p>
      {call.usage?.tariffRange && <p>按本轮费率及已返回用量估算　¥{call.usage.tariffRange.lowerCny} 至 ¥{call.usage.tariffRange.upperCny}</p>}
      {call.evidence_ref && <p>引用 {call.evidence_ref} · 取得 {call.result_count} 条业务记录</p>}
      {call.failure && <p>{reasons[call.failure]??call.failure}</p>}
    </details>)}
    {t.evidence.length>0 && <h3>工具证据</h3>}
    {t.evidence.map(e=><details key={e.reference} className="work-disclosure investigation-call"><summary>{e.reference} · {toolNames[e.tool]} · {e.summary}</summary>
      <p>已核对 {e.count} 条业务记录，相关交易与证据摘要共 {e.proofs?.length??0} 项。</p>{e.proofs?.map(proof=><p key={proof} className="break-all font-mono text-xs">{proof}</p>)}</details>)}
  </section>;
}
export default function InvestigationAudit(){
  const {actor,switching}=useIdentity();
  const [selected,setSelected]=useState<{id:string;actor:string}|null>(null);
  const {data,error,loading,load}=useOverview<{tasks:Task[]}>('/api/bff/investigation-audit',switching?undefined:actor?.name);
  const [filter,setFilter]=useState('');
  const [page,setPage]=useState(1);
  const rows=useListMotion<HTMLDivElement>();
  const tasks=data?.tasks??[];
  const visible=tasks.filter(t=>!filter || t.state===filter);
  const pages=Math.max(1,Math.ceil(visible.length/10));
  const current=Math.min(page,pages);
  const scope = actor && !switching && actor.name===selected?.actor ? selected : null;
  return <section className="space-y-4">
    <PageBanner title="本机构调查审计"
      right={<button disabled={loading} onClick={()=>void load()}><RefreshCw size={16}/>刷新记录</button>}/>
    <AuditSources active="investigation"/>
    {error!==null && <p className="card-surface p-4" role="alert">调查记录读取失败，请刷新重试。</p>}
    {loading && <p role="status">正在核对调查记录…</p>}
    {data && <div className="card-surface p-5">
      {tasks.length ? <>
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-lg font-semibold"><ClipboardList size={18} className="text-teal"/>调查记录</h2>
          <select aria-label="筛选调查状态" className="rounded-lg border border-line bg-white px-3 py-2" value={filter}
            onChange={e=>{setFilter(e.target.value);setPage(1);}}>
            <option value="">全部状态（{tasks.length}）</option>
            {[...new Set(tasks.map(t=>t.state))].map(state=><option key={state} value={state}>
              {states[state]??state}（{tasks.filter(t=>t.state===state).length}）
            </option>)}
          </select>
        </header>
        <div className="investigation-list" ref={rows}>
          {visible.slice((current-1)*10,current*10).map(t=>
            <button type="button" key={t.id} data-row-key={t.id} aria-haspopup="dialog"
              onClick={()=>actor && setSelected({id:t.id,actor:actor.name})}>
              <span className="investigation-state" data-state={t.state}>{states[t.state]??t.state}</span>
              <span><code>{t.id}</code>{t.failure && <small>{reasons[t.failure]??t.failure}</small>}</span>
              <span>工具调用 {t.completed_tools} 次</span>
              <time dateTime={t.updated_at}>更新于 {formatDateTime(t.updated_at)}</time>
              <ChevronRight aria-hidden="true" size={17}/>
            </button>)}
        </div>
        <PaginationBar page={current} totalPages={pages} totalItems={visible.length} onPageChange={setPage}/>
      </> : <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="inline-flex items-center gap-2 text-lg font-semibold"><ClipboardList size={18} className="text-teal"/>本机构暂无批次调查记录</h2>
          <p className="mt-1 text-sm text-ink-secondary">本机构发起批次调查后，可在这里查看模型调用、执行状态和证据。</p>
        </div>
      </div>}
    </div>}
    {scope && <SlideDrawer open title="调查详情" subtitle={scope.id} onClose={()=>setSelected(null)}>
      <InvestigationDetail key={scope.actor+scope.id} actor={scope.actor} id={scope.id}/>
    </SlideDrawer>}
  </section>;
}
