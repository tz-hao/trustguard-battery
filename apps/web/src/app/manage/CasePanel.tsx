'use client';

import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,ChevronDown,RotateCw} from 'lucide-react';
import {orgName} from '@/lib/types';
import {eventKinds,eventReasons,eventStates} from '@/lib/platform-events';
import {caseActions,caseResults,caseStages,type CaseAction,type CaseDetail,type CaseResult,type EvidenceRef} from '@/lib/event-cases';

const formatTime=(at:string)=>new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Shanghai'}).format(new Date(at));
const errors:Record<string,string>={
  SESSION_REQUIRED:'登录已过期，请重新登录。',CASE_CHANGED:'另一位管理员已更新这条异常，请按最新进度操作。',
  CASE_NOT_VISIBLE:'当前岗位没有这条异常的办理权限。',ACTION_NOT_ALLOWED:'当前阶段不允许此操作。',
  DISTINCT_ORGS_REQUIRED:'请选择两家不同的企业。',INVALID_EVIDENCE:'所选依据不属于这条异常。',
  EVIDENCE_REQUIRED:'请选择至少一条记录依据。',NOTE_REQUIRED:'请填写 1 至 600 字的办理说明。',
  RESULT_REQUIRED:'请选择复核结论。',ARCHIVE_UNAVAILABLE:'异常索引暂不可用，请稍后重试。',
  FORBIDDEN:'当前岗位没有办理权限。',EVENT_NOT_FOUND:'无法找到异常来源记录，请刷新列表。',
};
function errorMessage(code?:string) {return errors[code??'']??'办理记录暂不可用，请重试。';}
function Evidence({items}:{items:EvidenceRef[]}) {
  return <ul className="case-evidence">{items.map(ref=><li key={ref.key}><span>{ref.label}</span><code>{ref.reference}</code></li>)}</ul>;
}
export function CasePanel({eventId,sourceOrg,showSource=false,stale=false,onChanged}:{eventId:string;stale?:boolean;sourceOrg?:string|null;showSource?:boolean;onChanged?:()=>void}) {
  const [detail,setDetail]=useState<CaseDetail|null>(null);
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const [saving,setSaving]=useState(false);
  const [owner,setOwner]=useState('');
  const [reviewer,setReviewer]=useState('');
  const [note,setNote]=useState('');
  const [ref,setRef]=useState('');
  const [outcome,setOutcome]=useState<CaseResult|''>('');
  const settled=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    let reading=false;
    async function load() {
      if(reading || controller.signal.aborted) return;
      reading=true;
      try {
        const response=await fetch('/api/bff/event-cases?event='+eventId,{cache:'no-store',signal:controller.signal});
        const body=await response.json();
        if(!response.ok) throw Error(errorMessage(body.code));
        const data:CaseDetail=body;
        const first=data.owner;
        if(controller.signal.aborted) return;
        setDetail(previous=>(previous?.record?.revision??0)>(data.record?.revision??0)?previous:data);
        if(data.record?.stage==='closed') settled.current=true;
        setOwner(first);
        setRef(value=>value||data.references[0]?.key||'');
        setError('');
      } catch(cause) {
        if(!controller.signal.aborted) {setDetail(null);setError(cause instanceof Error?cause.message:errorMessage());}
      } finally {reading=false;}
    }
    const refreshVisible=()=>{if(!document.hidden && !settled.current) void load();};
    void load();
    const interval=window.setInterval(refreshVisible,12000);
    window.addEventListener('focus',refreshVisible);
    document.addEventListener('visibilitychange',refreshVisible);
    return ()=>{
      controller.abort();window.clearInterval(interval);
      window.removeEventListener('focus',refreshVisible);document.removeEventListener('visibilitychange',refreshVisible);
    };
  },[eventId,sourceOrg,reload]);

  async function act(action:CaseAction) {
    if(!detail || saving || stale) return;
    setSaving(true);setError('');
    try {
      const response=await fetch('/api/bff/event-cases',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({event:eventId,action,revision:detail.record?.revision??0,owner,reviewer,note,evidence:ref?[ref]:[],outcome})});
      const next=await response.json();
      if(!response.ok) {
        if(response.status===409) setReload(n=>n+1);
        throw Error(errorMessage(next.code));
      }
      settled.current=next.record?.stage==='closed';
      setDetail(next);setNote('');setOutcome('');onChanged?.();
    } catch(cause) {setError(cause instanceof Error?cause.message:errorMessage());}
    finally {setSaving(false);}
  }
  const record=detail?.record;
  const last=record?.entries.at(-1);
  const phase=record ? ({assigned:0,following:1,returned:1,review:2,closed:3})[record.stage] : 0;
  const steps=[record || sourceOrg ? '接办' : '认领', record?.stage==='returned'?'补充依据':'跟进取证', '独立复核','结案'];
  const actions=detail?.actions??[];
  const requiresEvidence=actions.includes('submit') || actions.includes('close');
  const validRef=detail?.references.some(item=>item.key===ref) ?? false;
  return <section className="case-panel" aria-label="跟进与复核">
    <header><h3>跟进与复核</h3><div className="case-status">{detail && <span className="case-stage" data-stage={record?.stage??'new'}>{record?caseStages[record.stage]:sourceOrg?'待接办':'待认领'}</span>}<button type="button" className="mg-refresh" aria-label="刷新办理进度" disabled={saving}
        onClick={()=>setReload(n=>n+1)}><RotateCw size={14}/></button></div></header>
    {error && <p role="alert" className="case-error">{error} <button type="button" onClick={()=>{setError('');setReload(n=>n+1);}}>重新读取</button></p>}
    {!detail && !error && <p role="status">正在读取办理记录…</p>}
    {detail && <>
      {showSource && record && <div className="case-source"><strong>{eventKinds[record.event.kind]} · {eventStates[record.event.state]??record.event.state}</strong>
        <span>记录机构 · {record.event.org?orgName(record.event.org):'未确认'}</span>
        {record.event.reason && <span>{eventReasons[record.event.reason]??record.event.reason}</span>}
        {record.event.resource && <span>关联资源 · {record.event.resource}</span>}
        {record.event.ref && <code>来源记录 · {record.event.ref}</code>}</div>}
      <ol className="case-progress" aria-label="办理进度">
        {steps.map((label,i)=><li key={i} data-complete={i<phase || phase===3}
          aria-current={i===phase?'step':undefined}><span>{i+1}</span>{label}</li>)}
      </ol>
      {record ? <>
        <div className="case-parties"><div><small>跟进机构</small><strong>{orgName(record.owner)}</strong></div>
          <div><small>独立复核机构</small><strong>{orgName(record.reviewer)}</strong></div></div>
        {last?.outcome ? <div className="case-result"><h4>复核结果 · {caseResults[last.outcome]}</h4><p>{last.note}</p>
          <Evidence items={last.evidence}/><small>{orgName(record.reviewer)} · {last.actor} · {formatTime(last.at)}</small></div> :
          last?.note && <div className="case-result"><h4>{last.action==='return'?'退回原因':'跟进意见'}</h4><p>{last.note}</p><Evidence items={last.evidence}/></div>}
        <details className="case-history"><summary>办理记录（{record.entries.length}）<ChevronDown size={15}/></summary>
          <ol>{record.entries.map(entry=><li key={entry.revision}><strong>{caseActions[entry.action]}</strong><time dateTime={entry.at}>{formatTime(entry.at)}</time>
            <div>{entry.org?orgName(entry.org):'原平台管理'} · {entry.actor}</div>{entry.note && <p>{entry.note}</p>}
            {entry.evidence.length>0 && <Evidence items={entry.evidence}/>}</li>)}</ol></details>
      </> : <p>{sourceOrg ? (actions.includes('take') ? '接办时请选择另一家机构独立复核。' : '待'+orgName(sourceOrg)+'接办。') : '来源机构待确认，认领后由本企业跟进。'}</p>}
      {actions.includes('take') && <div className="case-form"><div className="case-form-pair">
        <div><small>跟进机构</small><p>{orgName(owner)}</p></div>
        <label>独立复核机构<select aria-label="独立复核机构" value={reviewer} onChange={e=>setReviewer(e.target.value)}>
          <option value="">请选择复核机构</option>
          {detail.orgs.filter(id=>id!==owner).map(id=><option key={id} value={id}>{orgName(id)}</option>)}</select></label>
      </div><button type="button" className="work-primary" disabled={saving || stale || !owner || !reviewer} onClick={()=>act('take')}>{sourceOrg?'接办异常':'认领异常'}</button></div>}
      {requiresEvidence && <div className="case-form">
        <label>{actions.includes('close')?'复核说明':'跟进说明'}<textarea rows={2} maxLength={600} value={note} onChange={e=>setNote(e.target.value)}/></label>
        <label>结果依据<select aria-label="结果依据" value={validRef?ref:''} onChange={e=>setRef(e.target.value)}>
          {!validRef && <option value="" disabled>请选择有效的结果依据</option>}
          {detail.references.map(r=><option value={r.key} key={r.key}>{r.label} · {r.reference}</option>)}</select></label>
        {validRef && <Evidence items={detail.references.filter(item=>item.key===ref)}/>}
        {actions.includes('close') && <label>复核结论<select aria-label="复核结论" value={outcome} onChange={e=>setOutcome(e.target.value as CaseResult|'')}>
          <option value="">选择结论</option>{Object.entries(caseResults).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>}
      </div>}
      <div className="case-actions">{actions.filter(a=>a!=='take').map(a=><button key={a} type="button" className={a==='return'?'work-secondary':'work-primary'}
        disabled={saving || stale || (requiresEvidence && (!note.trim() || !validRef)) || (a==='close' && !outcome)} onClick={()=>act(a)}>{caseActions[a]}</button>)}</div>
      {detail.links.map(link=><Link className="ev-follow" key={link.id} href={'/pack-journey?pack='+encodeURIComponent(link.id)+(link.matchingTx?'&tx='+encodeURIComponent(link.matchingTx):'')+'#pack-journey'}>
        查看电池足迹 · {link.code}<ArrowUpRight size={15}/></Link>)}
    </>}
  </section>;
}
