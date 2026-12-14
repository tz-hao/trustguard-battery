'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {eventKinds} from '@/lib/platform-events';
import {isBatteryLookupCode} from '@/lib/dossier';
import type {JourneyLookup} from '@/lib/server/platform-archive';
import {PackCodeSearch} from './PackCodeSearch';
import {useOptimistic, useState, useTransition, type CSSProperties} from 'react';
import {ArrowRightLeft, ChevronDown, ChevronLeft, ChevronRight, Route} from 'lucide-react';
import {HashChip} from '@/components/Badges';
import {PagedRecords} from '@/components/Visuals';
import {ORG_PROFILES,orgName,JOURNEY_LABELS as labels} from '@/lib/types';

interface Step { kind: keyof typeof labels; org: string; sender: string | null; subject: string; block: string; tx: string }
export interface PackJourneyRecord { id: string; code: string; holder: string; simulation: boolean; steps: Step[] }

export function PackJourney({packs, lookup, code, initialPack, initialTx}: {
  packs?: PackJourneyRecord[] | null; lookup:JourneyLookup; code?:string; initialPack?:string; initialTx?:string;
}) {
  const router=useRouter();
  const recent=packs??[];
  const pack=lookup.pack ?? (lookup.unavailable && !code ? recent.find(p=>p.id===(initialPack??recent[0]?.id)) : undefined);
  const options=pack && !recent.some(p=>p.id===pack.id)?[pack,...recent]:recent;
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useOptimistic(pack?.id ?? '');
  function selectPack(id: string) {
    startTransition(() => {
      setSelected(id);
      router.push('/pack-journey?pack=' + encodeURIComponent(id), {scroll: false});
    });
  }
  return <section id="pack-journey" aria-busy={pending} className="card-surface mg-panel pack-journey" aria-labelledby="pack-journey-title">
    <div className="mg-heading"><div><h1 id="pack-journey-title">电池溯源</h1><p>按电池码查看参与机构、交接记录和关联异常。</p></div></div>
    <div className="journey-search">
      <PackCodeSearch key={code ?? initialPack ?? ''} initial={code}/>
      {options.length>0 && <label>切换电池包 <select aria-label="切换电池包" value={selected} onChange={e=>selectPack(e.target.value)}>
        {!pack && <option value="" disabled>选择电池包</option>}
        {options.map(p=><option key={p.id} value={p.id}>{p.code}</option>)}</select></label>}</div>
    {pending && <span role="status" className="sr-only">正在读取电池溯源记录…</span>}
    {pack ? <>
      <JourneyEvidence key={pack.id+':'+(initialTx??'')} pack={pack} initialTx={initialTx}/>
      {lookup.unavailable ? <p role="status">异常索引暂不可用，请稍后刷新。</p> :
        <section className="case-related" aria-label="关联异常"><h3>关联异常 <small>{lookup.events.length} 条</small></h3>
          {lookup.events.length ? <PagedRecords key={pack.id} items={lookup.events} size={5} label="关联异常分页">
            {events=><ul>{events.map(event=><li key={event.id}><Link href={'/events?event='+event.id}>
              <span><strong>{eventKinds[event.kind]}</strong><code>{event.ref??event.id}</code></span><ChevronRight size={16}/></Link></li>)}</ul>}
          </PagedRecords>
            : <p>本企业暂无可见的关联异常。</p>}</section>}
    </> : <p role="status">{lookup.unavailable?'历史索引暂不可用，请稍后重试。':code && !isBatteryLookupCode(code)?
      '请输入 24 位电池码，或在原码后加 T 和 1 至 6 位字母或数字。':code || initialPack?'未找到对应的电池包，请核对输入。':'当前索引尚无电池包。'}</p>}
  </section>;
}

function JourneyEvidence({pack, initialTx}: {pack: PackJourneyRecord; initialTx?: string}) {
  const [position, setPosition] = useState(()=>{
    const match = initialTx ? pack.steps.findIndex(step=>step.tx===initialTx) : -1;
    return match>=0 ? match : pack.steps.length-1;
  });
  const steps = pack.steps;
  const index = Math.max(0, Math.min(position, steps.length - 1));
  const current = steps[index];
  const transfers = steps.filter(step => step.kind === 'transfer' && step.sender);
  const roles = new Map<string, Set<string>>();
  function addRole(org: string, role: string) {
    const entries = roles.get(org) ?? new Set<string>();
    entries.add(role);
    roles.set(org, entries);
  }
  for (const step of steps) {
    if (step.kind === 'transfer' && step.sender) addRole(step.sender, '交接转出');
    addRole(step.org, step.kind === 'transfer' ? '交接接收' : labels[step.kind]);
  }
  const parties = (step: Step) => (step.sender ? orgName(step.sender)+' → ' : '') + orgName(step.org);
  return <>
    <div className="journey-banner">
      <div className="journey-id"><p>{pack.simulation ? '仿真电池包' : '动力电池包'}</p>
        <strong>{pack.code}</strong><small>{pack.id}</small>
        <p className="journey-holder">当前登记持有方 <b>{orgName(pack.holder)}</b></p></div>
      <Image src="/visuals/battery-pack.jpg" alt="动力电池包结构示意" width={260} height={145} sizes="(max-width: 600px) 100px, 220px"/>
    </div>
    {current ? <>
      <div className="journey-title"><h2><Route size={18}/>参与机构</h2><span>按首次记录排序，点选机构查看对应依据</span></div>
      <ol className="journey-orgs" aria-label="按首次记录排序的参与机构">
        {Array.from(roles, ([org, activities])=>{
          const profile=ORG_PROFILES.find(p=>p.mspId===org);
          return <li key={org} data-involved={org===current.org || org===current.sender}>
            <button type="button" aria-pressed={org===current.org || org===current.sender}
              aria-controls="journey-evidence" onClick={()=>{
                const first=steps.findIndex(s=>s.org===org || s.sender===org);
                if(first>=0) setPosition(first);
              }}>
              {profile &&
                <Image src={'/visuals/org-'+profile.logo+'.webp'} alt="" width={48} height={48}/>}
              <span><strong>{profile?.shortName ?? org}</strong><small>{[...activities].join(' · ')}</small></span>
            </button>
          </li>;
        })}
      </ol>
      <section id="journey-evidence" className="journey-reader" aria-label="逐条查看链上依据">
        <header><h3>链上依据</h3>
          <div className="reader-pager"><button type="button" aria-label="上一条依据" disabled={index===0} onClick={()=>setPosition(index-1)}><ChevronLeft size={16}/></button>
            <span aria-live="polite" aria-atomic="true">{index+1} / {steps.length}</span>
            <button type="button" aria-label="下一条依据" disabled={index===steps.length-1} onClick={()=>setPosition(index+1)}><ChevronRight size={16}/></button></div></header>
        <div className="reader-scale" style={{'--position':steps.length===1?'0%':(100*index/(steps.length-1))+'%'} as CSSProperties}>
          <div className="reader-ticks" aria-hidden="true">{steps.map((s,i)=><i key={i} data-major={i===0 || s.kind==='transfer' || i===steps.length-1}/>)}
            <b className="reader-pointer"/></div>
          <input type="range" aria-label="选择链上记录" min={0} max={Math.max(1,steps.length-1)} step={1} value={index} disabled={steps.length===1}
            aria-valuetext={'第 '+(index+1)+' 条，'+labels[current.kind]+'，区块 '+current.block} onChange={e=>setPosition(Number(e.target.value))}/>
        </div>
        <div key={index} aria-live="polite" className="reader-value workspace-panel-in"><div><strong>{labels[current.kind]}</strong><span>{parties(current)}</span></div>
          <code>区块 #{current.block}</code><div className="reader-transaction"><HashChip value={current.tx} label="交易"/></div><small>{current.kind==='transfer'?'交接单':'关联资产'} · {current.subject}</small></div>
      </section>
      <div className="journey-custody"><strong><ArrowRightLeft size={15}/>持有权交接</strong>{transfers.length ? <ol>
        {transfers.map(s=><li key={s.tx}><button type="button" onClick={()=>setPosition(steps.indexOf(s))} aria-pressed={s===current}>
          <small>#{s.block}</small> {parties(s)}</button></li>)}
      </ol> : <span>尚无已完成的交接记录</span>}</div>
      <details className="journey-details"><summary>查看全部链上依据（{steps.length} 条）<ChevronDown size={16}/></summary>
        <p>按索引区块排序。组件取当前装配关系，同机构同类记录展示首笔，已完成的交接逐单列出。</p>
        <PagedRecords items={steps} label="电池溯源依据分页" size={5}>{(rows, start) =>
          <ol start={start + 1}>{rows.map(s=><li key={[s.kind,s.tx,s.subject].join(':')}><code>#{s.block}</code>
          <div><strong>{labels[s.kind]}</strong><span>{parties(s)}</span>
            <small>{s.kind==='transfer'?'交接单':'关联资产'} · {s.subject}</small><small>交易 · {s.tx}</small></div></li>)}</ol>}
        </PagedRecords>
      </details>
    </> : <p role="status">此电池包暂无可关联的机构记录。</p>}
  </>;
}
