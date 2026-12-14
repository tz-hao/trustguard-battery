import {ChevronDown, FileCheck2} from 'lucide-react';
import {HandoffReadbacks} from '@/components/HandoffReadbacks';
import {formatDateTime} from '@/lib/types';
import type {latestLabDecisions} from '@/lib/server/lab-code-check';
import {labDecision} from './labDecision';

type Receipt = Awaited<ReturnType<typeof latestLabDecisions>>[number];

function ReceiptHeader({title, scenario, at, code}: {
  title: string; scenario: string; at: string; code: string;
}) {
  return <summary>
    <FileCheck2 size={16}/><strong>{title}</strong>
    <time dateTime={at} title={at}>{formatDateTime(at)}</time>
    <span className="lab-outcome">{labDecision(scenario, code)}</span>
    <ChevronDown size={16}/>
  </summary>;
}

export function EvidenceReceipt({receipt: r, peer}: {receipt: Receipt; peer: boolean}) {
  const fields = [
    ['核验证书', r.actor], ['判定层', r.layer], ['原始判定', r.code],
    ['核验样本', [r.asset, r.assetState, r.holder].filter(Boolean).join(' · ')],
    ['仿真事件', r.testEvent && [r.testEvent.id, formatDateTime(r.testEvent.at), '仅 Evaluate'].join(' · ')],
    ['交接单', !r.objectDigests && r.transfer],
  ];
  const proof = [
    ['原始响应', r.reason], ['审计行', r.row], ['证据编号', r.reference],
    ['事件摘要', r.testEvent?.digest], ['策略预演', r.preview && r.caseCount+' 个结果 · '+r.preview],
    ['核验前摘要', !r.objectDigests && r.before], ['核验后摘要', !r.objectDigests && r.after], ['回执摘要', r.digest],
  ];
  return <details className="lab-receipt">
    <ReceiptHeader title={peer ? 'Peer 实测回执' : '已验签规则回执'} scenario={r.id} at={r.at} code={r.code}/>
    <div className="lab-receipt-content">
      <dl className="lab-facts">{fields.map(([label,value]) => value ? <div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div> : null)}</dl>
      {r.objectDigests && r.transfer && r.transferState && <HandoffReadbacks id={r.transfer} state={r.transferState} digests={r.objectDigests}/>}
      <details className="lab-raw work-disclosure">
        <summary>原始响应与完整摘要</summary>
        <dl>{proof.map(([label,value]) => value ? <div key={String(label)}><dt>{label}</dt><dd><code>{value}</code></dd></div> : null)}</dl>
      </details>
    </div>
  </details>;
}
