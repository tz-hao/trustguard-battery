import {enterpriseAdmin} from '@/lib/server/enterprise';
import {historicalEvent} from '@/lib/server/platform-archive';
import {readPlatformEvents} from '@/lib/server/platform-events';
import {PlatformEventReview} from '../manage/EventReview';
import {PackCodeSearch} from '../manage/PackCodeSearch';
import '../manage/management.css';

export default async function EnterpriseEvents({searchParams}:{searchParams:Promise<{event?:string}>}) {
  const admin=await enterpriseAdmin();
  const {event}=await searchParams;
  const {feed}=await readPlatformEvents();
  const historical=typeof event==='string' && /^[a-f0-9]{64}$/.test(event) && !feed?.events.some(e=>e.id===event)
    ? historicalEvent(event,admin.mspId):null;
  return <div className="mg-page">
    <header className="enterprise-title"><div><h1>异常与复核</h1><p>办理本企业异常、跨机构复核和联盟待认领事项。</p></div><PackCodeSearch/></header>
    <PlatformEventReview key={event??'recent'} initial={feed} historical={historical}/>
  </div>;
}
