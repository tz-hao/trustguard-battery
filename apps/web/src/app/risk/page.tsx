'use client';

import {EventReview} from '../manage/EventReview';
import type {PlatformFeed} from '@/lib/platform-events';
import '../manage/management.css';
import { useIdentity } from '@/components/IdentityProvider';
import { useOverview } from '@/lib/use-overview';
import {PackCodeSearch} from '../manage/PackCodeSearch';

export default function RiskPage() {
  const {actor,switching}=useIdentity();
  if(!actor || switching) return <p role="status">正在读取风险记录…</p>;
  return actor.workspace==='management' ? <EnterpriseRisk key={actor.name} name={actor.name}/> : null;
}

function EnterpriseRisk({name}:{name:string}){
  const {data,loading}=useOverview<PlatformFeed>('/api/bff/risk',name);
  return <div className="mg-page">
    <header className="enterprise-title">
      <div><h1>异常与复核</h1><p>按触发原因筛选风险凭证，核对跟进机构和复核依据。</p></div>
      <PackCodeSearch/>
    </header>
    <EventReview key={data?.updatedAt??'missing'} initial={data} loading={loading} enterprise/>
  </div>;
}
