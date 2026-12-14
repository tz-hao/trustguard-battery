'use client';

import {useEffect,useState} from 'react';
import {EventList} from './EventList';
import {useSearchParams} from 'next/navigation';
import {caseStages,type CaseListItem} from '@/lib/event-cases';
import {eventKinds} from '@/lib/platform-events';
import {CasePanel} from './CasePanel';
import {orgName} from '@/lib/types';

export function CaseQueue() {
  const [firstId, setFirstId]=useState('');
  const [stage,setStage]=useState('');
  const params=useSearchParams();
  const id=params.get('case');
  const [items,setItems]=useState<CaseListItem[]|null>(null);
  const [error,setError]=useState(false);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let busy=false;
    async function load() {
      if(busy || controller.signal.aborted) return;
      busy=true;
      try {
        const response=await fetch('/api/bff/event-cases',{cache:'no-store',signal:controller.signal});
        if (!response.ok) {
          if (!controller.signal.aborted && (response.status===401 || response.status===403)) setItems(null);
          throw Error();
        }
        const body=await response.json() as {items:CaseListItem[]};
        if (!Array.isArray(body?.items)) throw Error();
        if (controller.signal.aborted) return;
        setItems(body.items);
        setFirstId(prev=>body.items.some(item=>item.id===prev) ? prev : body.items[0]?.id??'');
        setError(false);
      } catch {if(!controller.signal.aborted)setError(true);} finally {busy=false;}
    }
    void load();
    const refreshVisible=()=>{if(!document.hidden) void load();};
    const timer=window.setInterval(refreshVisible,12000);
    window.addEventListener('focus',refreshVisible);
    return ()=>{controller.abort();window.clearInterval(timer);window.removeEventListener('focus',refreshVisible);};
  },[refresh]);
  const visible=items?.filter(item=>!stage || item.stage===stage) ?? [];
  const selected=id ? visible.find(item=>item.id===id) : visible.find(item=>item.id===firstId) ?? visible[0];
  function select(value:string) {
    const url=new URL(window.location.href);
    if(value) url.searchParams.set('case',value); else url.searchParams.delete('case');
    window.history.replaceState(null,'',url);
  }
  if(error && !items) return <p role="alert">暂时无法读取办理台账。 <button className="mg-refresh" onClick={()=>setRefresh(n=>n+1)}>重试</button></p>;
  if(!items) return <p role="status">正在读取办理台账…</p>;
  return <>
    {error && <p role="alert" className="case-error">台账未能更新，暂时保留原记录和草稿。请刷新台账后再办理。</p>}
    <div className="case-queue-heading"><label>办理进度
      <select value={stage} aria-label="筛选办理进度" className="bg-white" onChange={e=>{const next=e.target.value;setStage(next);select(items.find(item=>!next || item.stage===next)?.id??'');}}>
        <option value="">全部记录（{items.length}）</option>
        {Object.entries(caseStages).map(([key,name])=><option key={key} value={key}>{name}（{items.filter(i=>i.stage===key).length}）</option>)}
      </select></label>
    <button type="button" className="mg-refresh" onClick={()=>setRefresh(n=>n+1)}>刷新台账</button></div>
    {!visible.length ? <p role="status">{stage?'当前进度下没有办理记录。':'本企业暂无跟进或复核记录。'}</p> : <div className="ev-split case-queue" data-single={visible.length===1}>
    <EventList items={visible} label="办理记录列表" selected={selected} onSelect={select}>{item=><>
      <strong>{item.label}</strong><span>{eventKinds[item.kind]} · {caseStages[item.stage]}</span>
      <small>{orgName(item.owner)} 跟进 · {orgName(item.reviewer)} 复核</small>
      {item.ref && item.ref!==item.label && <code className="case-list-ref" title={item.ref}>{item.ref}</code>}
    </>}</EventList>
    {selected ? <CasePanel key={selected.id} eventId={selected.id} showSource stale={error} onChanged={()=>setRefresh(n=>n+1)}/> :
      <p role="status">当前台账没有这条异常，请从列表选择。</p>}
  </div>}</>;
}
