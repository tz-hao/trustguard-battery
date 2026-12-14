import { ArrowRight } from 'lucide-react';
import { orgName } from '@/lib/types';

interface Flow {
  fromMSP:string;
  toMSP:string;
  total:number;
  completed:number;
}

export function TransferFlowOverview({transfers}: {
  transfers: { state:string; fromMSP:string; toMSP:string }[];
}) {
  if (!transfers.length) return null;
  const flows = new Map<string,Flow>();
  let completed=0;
  let cancelled=0;
  for (const {fromMSP,toMSP,state} of transfers) {
    const pair=fromMSP+'-'+toMSP;
    const flow=flows.get(pair) ?? {fromMSP,toMSP,total:0,completed:0};
    flow.total++;
    if (state==='COMMITTED') { flow.completed++; completed++; }
    if (state==='CANCELLED') cancelled++;
    flows.set(pair,flow);
  }
  return <details className="card-surface work-disclosure handoff-flows">
    <summary>
      <span>企业间交接统计</span>
      <small>共 {transfers.length} 笔　已完成 {completed} 笔　已取消 {cancelled} 笔</small>
    </summary>
    <ul>
      {Array.from(flows,([pair,flow])=><li key={pair}>
        <span>{orgName(flow.fromMSP)} <ArrowRight aria-label="转交至" size={15}/> {orgName(flow.toMSP)}</span>
        <span>共 {flow.total} 笔，已完成 {flow.completed} 笔</span>
      </li>)}
    </ul>
  </details>;
}
