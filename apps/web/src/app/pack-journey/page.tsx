import {enterpriseAdmin,managementSummary} from '@/lib/server/enterprise';
import {lookupJourney} from '@/lib/server/platform-archive';
import {PackJourney} from '../manage/PackJourney';
import '../manage/management.css';
import '../manage/management-surfaces.css';

export default async function EnterpriseTrace({searchParams}:{searchParams:Promise<{code?:string;pack?:string;tx?:string}>}) {
  const admin=await enterpriseAdmin();
  const {code,pack,tx}=await searchParams;
  const snapshot=await managementSummary();
  const selected=code??pack??snapshot?.journeys?.[0]?.id;
  const lookup=typeof selected==='string' ? lookupJourney(selected.trim(),code!==undefined,admin.mspId)
    : {pack:null,events:[],unavailable:!snapshot?.journeys};
  return <PackJourney lookup={lookup} code={code} initialPack={pack}
    initialTx={tx} packs={snapshot?.journeys}/>;
}
