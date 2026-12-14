'use client';

import Link from 'next/link';
import {useSearchParams} from 'next/navigation';
import {EventList} from './EventList';
import {useState,useSyncExternalStore} from 'react';
import {RotateCw} from 'lucide-react';
import {eventKinds,eventStates as states,eventReasons as reasons,type PlatformFeed,type PlatformEvent} from '@/lib/platform-events';
import {formatActionLabel,ORG_PROFILES} from '@/lib/types';

import {CasePanel} from './CasePanel';
import {CaseQueue} from './CaseQueue';

const orgName=(org:string|null)=>ORG_PROFILES.find(p=>p.mspId===org)?.shortName??'来源待确认';
const fmt=(date:string)=>new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Shanghai'}).format(new Date(date));
const subscribe=()=>()=>{};
interface ReviewProps {
  initial: PlatformFeed | null;
  loading?: boolean;
  kind?: string;
  eventId?: string;
  enterprise?: boolean;
  historical?: PlatformEvent|null;
}
export function PlatformEventReview({initial,kind,historical}:Pick<ReviewProps,'initial'|'kind'|'historical'>) {
  const params = useSearchParams();
  const activeKind = params.get('kind') ?? kind;
  return <EventReview initial={initial} kind={activeKind} eventId={params.get('event') ?? ''} historical={historical}/>;
}

export function EventReview({initial, loading=false, kind, eventId, enterprise=false,historical}: ReviewProps) {
  const params=useSearchParams();
  const queue=!enterprise && params.get('tab')==='cases';
  function changeTab(next:boolean) {
    const url=new URL(window.location.href);
    if(next) url.searchParams.set('tab','cases'); else url.searchParams.delete('tab');
    url.searchParams.delete('case');
    window.history.replaceState(null,'',url);
  }
  const ready = useSyncExternalStore(subscribe,()=>true,()=>false);
  const [feed,setFeed] = useState(initial);
  const category = kind && Object.hasOwn(eventKinds,kind) ? kind : '';
  const [reason,setReason] = useState<string|null>(null);
  const [org,setOrg] = useState('');
  const [query,setQuery] = useState('');
  const [enterpriseRecord,setEnterpriseRecord] = useState('');
  const current = enterprise ? enterpriseRecord : eventId;
  const [busy,setBusy] = useState(false);
  const [refreshFailed,setRefreshFailed] = useState(false);

  async function refresh() {
    if (!current && picked) selectRecord(picked.id);
    setBusy(true);
    setRefreshFailed(false);
    try {
      const r = await fetch(enterprise ? '/api/bff/risk' : '/api/bff/platform-events',{cache:'no-store'});
      if (!r.ok) { setRefreshFailed(true); return; }
      const next: PlatformFeed = await r.json();
      if (!Array.isArray(next?.events)) { setRefreshFailed(true); return; }
      setFeed(next);
    } catch { setRefreshFailed(true); } finally { setBusy(false); }
  }
  function selectRecord(id: string, type=category) {
    if (enterprise) { setEnterpriseRecord(id); return; }
    const url = new URL(window.location.href);
    if (type) url.searchParams.set('kind',type); else url.searchParams.delete('kind');
    if (id) url.searchParams.set('event',id); else url.searchParams.delete('event');
    if (url.href!==window.location.href) window.history.replaceState(null,'',url);
  }
  function resetFilters() { setReason(null); setOrg(''); setQuery(''); selectRecord('',''); }
  const recent=feed?.events??[];
  const events=historical && current===historical.id && !recent.some(e=>e.id===historical.id)?[historical,...recent]:recent;
  const triggers = new Map<string,number>();
  if (enterprise) for (const e of events) {
    const key=e.reason ?? '';
    triggers.set(key,(triggers.get(key) ?? 0)+1);
  }
  const activeReason = reason !== null && triggers.has(reason) ? reason : null;
  const filtered = events.filter(e=>(activeReason===null || (e.reason??'')===activeReason) && (!category || e.kind===category) && (!org || (e.org??'unknown')===org) &&
    [e.id, e.action, e.action && formatActionLabel(e.action), e.ref, e.resource, e.tx, e.reason, e.reason && reasons[e.reason],
      orgName(e.org), states[e.state]].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const picked = current ? filtered.find(e=>e.id===current) : filtered[0];
  const single = filtered.length === 1 && Boolean(picked);
  const timeline = picked ? [
    {at:picked.createdAt,label:picked.kind==='risk'?'签发风险凭证':'创建记录'},
    ...picked.steps.map(s=>({at:s.at,label:s.label+' #'+s.ref})),
    ...(picked.kind==='risk'?[]:[{at:picked.updatedAt,label:states[picked.state]}]),
  ].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)) : [];

  return <section className="card-surface mg-panel event-review ev-full">
    <div className="review-navigation">
      <div className="work-views" role="group" aria-label="异常视图">
        {enterprise ? <>
          <Link href="/events">异常记录</Link>
          <Link href="/events?tab=cases">办理台账</Link>
        </> : <>
          <button type="button" aria-pressed={!queue} onClick={()=>changeTab(false)}>异常记录</button>
          <button type="button" aria-pressed={queue} aria-label="异常办理台账" onClick={()=>changeTab(true)}>办理台账</button>
        </>}
        <Link href="/risk" aria-current={enterprise?'page':undefined}>AI 风险分析</Link>
      </div>
      {!queue && <button type="button" className="mg-refresh" disabled={!ready || busy || loading} aria-busy={busy || loading} onClick={refresh}>
        <RotateCw size={16}/><span>{busy?'刷新中…':'刷新'}</span>
      </button>}
    </div>
    {!queue && refreshFailed && feed && <p className="my-3 text-sm text-amber-800" role="alert">
      刷新未完成，当前仍显示上次读取的记录。请稍后重试。
    </p>}
    {queue ? <CaseQueue/> : loading || (busy && !feed && !historical) ? (
      <div className="my-4 space-y-3" role="status">
        <p className="text-sm text-ink-secondary">{enterprise ? '正在读取本企业风险记录…' : '正在读取异常记录…'}</p>
        <div aria-hidden="true" className="skeleton-block h-12" />
        <div aria-hidden="true" className="skeleton-block h-24" />
      </div>
    ) : !feed && !historical ? <p className="my-4" role="alert">近期异常索引暂不可用，请稍后刷新。</p> : <>
        {enterprise && <h2 className="risk-title">风险触发原因</h2>}
        <div className={enterprise ? 'risk-controls' : undefined}>
          {enterprise && triggers.size === 1 && <p className="risk-total">本企业共 <strong>{events.length}</strong> 条风险凭证</p>}
          {enterprise && triggers.size>1 && <div className="risk-triggers" role="group" aria-label="按风险触发原因筛选">
            {[[null,events.length] as const,...triggers].map(([code,count])=>
              <button type="button" key={code??'all'} aria-pressed={activeReason===code} onClick={()=>{
                setReason(code); selectRecord('');
              }}>
                <span>{code===null?'全部风险凭证':code?(reasons[code]??code):'触发原因未记录'}</span>
                <strong>{count}<small> 条</small></strong>
                <i aria-hidden="true"><i style={{width:100*count/events.length+'%'}}/></i>
              </button>)}
          </div>}
          <div className="ev-filters">
            {!enterprise && <label>事件类型<select disabled={!ready} value={category} onChange={e=>selectRecord('',e.target.value)}>
              <option value="">全部类型</option>
              {Object.entries(eventKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select></label>}
            <label>搜索记录<input type="search" disabled={!ready} placeholder={enterprise?'电池包编号、凭证编号或触发原因':'动作、错误码或记录编号'} value={query} onChange={e=>{setQuery(e.target.value);selectRecord('');}}/></label>
            {!enterprise && <label>涉及机构<select disabled={!ready} value={org} onChange={e=>{setOrg(e.target.value);selectRecord('');}}>
              <option value="">全部可见机构</option>{ORG_PROFILES.filter(o=>events.some(e=>e.org===o.mspId)).map(o=><option key={o.mspId} value={o.mspId}>{o.shortName}</option>)}<option value="unknown">机构未确认</option></select></label>}
          </div>
        </div>
        {filtered.length ? <div className="ev-split" data-single={filtered.length===1}>
          {!single && <EventList items={filtered} label="事件列表" selected={picked} onSelect={selectRecord}>{e=><>
            <strong>{e.kind==='transaction'?formatActionLabel(e.action):e.resource??eventKinds[e.kind]}</strong>
            <span>{enterprise && e.reason ? (reasons[e.reason] ?? e.reason) : states[e.state]+' · '+orgName(e.org)}</span>
            <time dateTime={e.updatedAt}>{fmt(e.updatedAt)}</time>
          </>}</EventList>}
          {picked ? <article key={picked.id} aria-label="异常详情" className="ev-detail workspace-panel-in">
            <header>
              <span>{eventKinds[picked.kind]} · {orgName(picked.org)} · {states[picked.state]}</span>
              {single && <time dateTime={picked.updatedAt}>更新于 {fmt(picked.updatedAt)}</time>}
              <h3>{picked.resource || (picked.action && formatActionLabel(picked.action)) || picked.ref || eventKinds[picked.kind]}</h3>
              {picked.kind==='transaction' && picked.resource && <p>{formatActionLabel(picked.action)}</p>}
            </header>
            <div className="ev-cause">
              <h4>记录原因</h4>
              <p>{picked.reason ? (reasons[picked.reason]??'已记录原因码，具体原因待核对') : '原因待确认'}</p>
              {picked.reason && <code className="ev-reason-code">{picked.reason}</code>}
            </div>
            <CasePanel key={picked.id} eventId={picked.id} sourceOrg={picked.org}/>
            <h4>证据与时间线</h4><ol className="ev-timeline">{timeline.map((step,i)=><li key={i}><strong>{step.label}</strong><time dateTime={step.at}>{fmt(step.at)}</time></li>)}</ol>
            <dl>{[['来源记录',picked.ref],['关联资源',picked.resource],['交易编号',picked.tx],['签发证据摘要',picked.evidenceHash],['区块高度',picked.block]].filter(([,v])=>v!=null && v!=='').map(([n,v])=><div key={n}><dt>{n}</dt><dd>{v}</dd></div>)}</dl>
          </article> : <p role="status">这条记录暂未收录在当前索引。可从列表选择其他记录。</p>}
        </div> : <div className="ev-empty" role="status"><p>当前筛选范围内没有异常记录。</p>
          {Boolean(category || query || org || activeReason!==null) && <button className="mg-refresh" type="button" onClick={resetFilters}>清除筛选</button>}</div>}
      {feed && <p className="mg-source">{historical && current===historical.id ? '含按编号查到的历史记录' : '本企业可见记录 · 每类最近 60 条以内'} · {fmt(feed.updatedAt)}（北京时间）</p>}
    </>}
  </section>;
}
