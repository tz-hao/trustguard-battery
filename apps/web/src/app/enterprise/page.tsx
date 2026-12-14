import Image from 'next/image';
import Link from 'next/link';
import {ArrowRight, ChevronRight, Route} from 'lucide-react';
import {enterpriseAdmin,managementSummary} from '@/lib/server/enterprise';
import {managementFile} from '@/lib/server/platform-archive';
import {listCases,withCases} from '@/lib/server/event-case-store';
import {readPlatformEvents} from '@/lib/server/platform-events';
import {caseStages,type CaseListItem} from '@/lib/event-cases';
import {orgName, ORG_PROFILES, JOURNEY_LABELS, formatDateTime} from '@/lib/types';
import type {PackJourneyRecord} from '../manage/PackJourney';
import {eventKinds} from '@/lib/platform-events';
import {EnterpriseQueue, RefreshOverview} from './EnterpriseQueue';
import {PackCodeSearch} from '../manage/PackCodeSearch';
import '../manage/management.css';
import './enterprise.css';

const duties={
  CellOrgMSP:{title:'电芯生产与供货',focus:'关注电芯批次、编码和供货授权记录',kinds:['source','componentInspection'],metric:'电芯来源'},
  PackOrgMSP:{title:'装配与放行',focus:'关注模组装配、风险凭证和放行异常',kinds:['assembly','register'],metric:'装配建档'},
  LabOrgMSP:{title:'检测与独立复核',focus:'关注检测签发、调查异常和待复核记录',kinds:['inspection','componentInspection'],metric:'检测签发'},
  RecycleOrgMSP:{title:'退役与回收',focus:'关注退役交接、回收接收和报废确认',kinds:['transfer','recycling','scrap','echelon'],metric:'回收交接'},
};

export default async function EnterpriseHome() {
  const admin=await enterpriseAdmin();
  const org=admin.mspId;
  const duty=duties[org];
  const [snapshot,{feed}]=await Promise.all([managementSummary(),readPlatformEvents()]);
  let tasks:CaseListItem[]|null=null;
  try {
    tasks=withCases(managementFile('cases'),db=>listCases(db,{org,name:admin.name}));
  } catch { /* The queue reports an unavailable store separately from an empty list. */ }
  const handled=new Set(tasks?.map(item=>item.id));
  const awaiting=feed?.events.filter(event=>event.org===org && !handled.has(event.id));
  const pending=tasks?.filter(item=>item.stage==='review'?item.reviewer===org:item.owner===org && item.stage!=='closed');
  const todo=pending && awaiting ? [
    ...pending.map(item=>({id:item.id,updated:item.updated,label:item.label,kind:item.kind,status:caseStages[item.stage],href:'/events?tab=cases&case='+item.id})),
    ...awaiting.map(item=>({id:item.id,updated:item.updatedAt,label:item.resource??item.ref??item.id,kind:item.kind,status:'待接办',href:'/events?event='+item.id})),
  ] : null;
  const relatedStep=(pack:PackJourneyRecord)=>pack.steps.findLast(step=>step.org===org && duty.kinds.includes(step.kind));
  const packs=snapshot?.journeys?.filter(relatedStep);
  const featured=packs?.[0];
  const activity=featured && relatedStep(featured);
  const compact=(todo?.length??0)<4 || !featured;
  const evidenceUrl=(pack:PackJourneyRecord,tx?:string)=>'/pack-journey?pack='+encodeURIComponent(pack.id)+(tx?'&tx='+encodeURIComponent(tx):'');
  const participants=featured
    ? [...new Set(featured.steps.flatMap(s=>s.sender?[s.sender,s.org]:[s.org]))] : [];
  const recent=feed?.events;
  return <div className="mg-page enterprise-home">
    <header className="enterprise-title">
      <div className="enterprise-brand">
        <Image src={'/visuals/org-'+org.replace('OrgMSP','').toLowerCase()+'.webp'} width={62} height={62} alt=""/>
        <div><h1>{orgName(org)} · {duty.title}</h1><p>{duty.focus}</p></div>
      </div>
      <PackCodeSearch/>
    </header>
    <dl className="enterprise-stats">
      <div><dt>本企业待办</dt><dd>{todo?.length??'—'}</dd></div>
      <div><dt>其中待复核</dt><dd>{pending?.filter(item=>item.stage==='review').length??'—'}</dd></div>
      <div><dt>联盟资产</dt><dd>{snapshot?.metrics.assets??'—'}</dd></div>
      <div><dt>最新事件区块</dt><dd>{snapshot?.metrics.block??'—'}</dd></div>
    </dl>
    <div className="enterprise-work" data-compact={compact}>
      <EnterpriseQueue items={todo}/>
      <section className="card-surface mg-panel enterprise-packs">
        <div className="mg-section-title">
          <h2><Route size={18}/>近期{duty.metric}</h2>
          <Link href="/pack-journey">电池溯源 <ArrowRight size={15}/></Link>
        </div>
        {!packs ? <p role="status">电池索引暂不可用，请刷新重试。</p> : !featured ?
          <p className="enterprise-empty">近期电池包中暂无本企业的相关记录。</p> : <div className="enterprise-pack-list">
          <div>
            <Link className="current-pack" href={evidenceUrl(featured,activity?.tx)}>
              <Image src="/visuals/battery-pack.jpg" width={250} height={142} alt="" sizes="(max-width:600px) 120px, 220px"/>
              <span>
                <strong>{featured.code}</strong>
                <small>{featured.simulation?'仿真电池包':'动力电池包'} · {featured.id}</small>
                <span>当前持有方　{orgName(featured.holder)}</span>
                {activity && <span className="own-step">{JOURNEY_LABELS[activity.kind]} · 区块 #{activity.block}</span>}
              </span>
            </Link>
            <h3 className="journey-caption">参与机构 <small>按首次记录排序</small></h3>
            <ol className="enterprise-route">
              {participants.map(id=>{
                const profile=ORG_PROFILES.find(p=>p.mspId===id);
                const step=featured.steps.find(s=>s.org===id || s.sender===id);
                const href=evidenceUrl(featured,step?.tx);
                return <li key={id}><Link href={href} data-own={id===org} title={'查看'+orgName(id)+'的参与记录'}>
                  {profile && <Image src={'/visuals/org-'+profile.logo+'.webp'} width={46} height={46} alt=""/>}
                  {orgName(id)}
                </Link></li>;
              })}
            </ol>
          </div>
          {packs.length>1 && <div className="related-packs">
            {compact && <h3>其他相关电池包</h3>}
            {packs.slice(1,compact?5:4).map(pack=>
              <Link className="enterprise-row" key={pack.id} href={evidenceUrl(pack,relatedStep(pack)?.tx)}>
                <code>{pack.code}</code><small>{pack.id}</small><ChevronRight size={16}/>
              </Link>)}
          </div>}
        </div>}
      </section>
    </div>
    <section className="enterprise-feed" aria-label="本企业可见的近期异常">
      <div>
        <Link href="/events">近期异常</Link>
        {recent && Object.entries(eventKinds).map(([kind,label])=>
          <Link key={kind} href={'/events?kind='+kind}>{label} <b>{recent.filter(e=>e.kind===kind).length}</b></Link>)}
      </div>
      <small>{feed?'每类最多 60 条 · '+formatDateTime(feed.updatedAt):'异常索引暂不可用'}</small>
      <RefreshOverview/>
    </section>
  </div>;
}
