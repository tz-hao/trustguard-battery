'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTransition} from 'react';
import {ArrowRight, ChevronRight, ClipboardCheck, RefreshCw} from 'lucide-react';
import {PagedRecords} from '@/components/Visuals';
import {eventKinds, type EventKind} from '@/lib/platform-events';
import {formatDateTime} from '@/lib/types';

interface Task {
  id:string; updated:string; label:string; kind:EventKind; status:string; href:string;
}

export function RefreshOverview() {
  const router=useRouter();
  const [pending,start]=useTransition();
  return <button className="mg-refresh" disabled={pending} aria-busy={pending}
    onClick={()=>start(()=>router.refresh())}>
    <RefreshCw size={15}/>{pending?'刷新中…':'刷新'}
  </button>;
}

export function EnterpriseQueue({items}:{items:Task[]|null}) {
  return <section className="card-surface mg-panel enterprise-tasks">
    <div className="mg-section-title">
      <h2><ClipboardCheck size={18}/>我的待办</h2>
      <Link href="/events?tab=cases">办理台账 <ArrowRight size={15}/></Link>
    </div>
    {!items ? <p role="status">待办记录暂不可用，请刷新重试。</p> : items.length ?
      <PagedRecords items={items} size={5} label="我的待办分页">
        {visible=>visible.map(item=><Link className="enterprise-row" key={item.id} href={item.href}>
          <span><strong>{eventKinds[item.kind]}</strong>
            <time dateTime={item.updated}>{formatDateTime(item.updated)}</time>
            <code>{item.label}</code>
          </span>
          <small>{item.status}</small><ChevronRight size={16}/>
        </Link>)}
      </PagedRecords> :
      <p className="enterprise-empty">当前没有需要本企业处理的异常。</p>}
    <div className="enterprise-links">
      <Link href="/events">全部异常记录 <ArrowRight size={15}/></Link>
      <Link href="/risk">AI 风险分析 <ArrowRight size={15}/></Link>
    </div>
  </section>;
}
