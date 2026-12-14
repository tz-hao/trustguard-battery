'use client';

import { useRef, useState } from 'react';
import { checkReceipt, submitWithReceipt } from '@/lib/commands';
import { useExpiryClock } from '@/lib/use-expiry-clock';
import { scanRequestId } from '@/lib/scan-request-id';
import type { CommandResultState } from './Badges';
import { formatDateTime, type PublicIdentity } from '@/lib/types';

const fields:Record<string,string>={installedAt:'装车日期',firstUseAt:'首次投用日期',retiredAt:'退役日期',scrappedAt:'报废日期'};
const states:Record<string,string>={awaiting:'待本机构签批',signed:'本机构已签批',stale:'申请快照已变化',expired:'已到期',applied:'已应用'};
const actions:Record<string,string>={ProposeLifecycleCorrection:'申请',ApproveLifecycleCorrection:'签批',ApplyLifecycleCorrection:'应用'};
export interface CorrectionReview {
  id:string;assetId:string;assetCode:string|null;field:string;oldValue:string;newValue:string;reason:string|null;
  evidenceRef:string|null;reasonHash:string;evidenceHash:string;proposerMSP:string;proposerRole:string;proposerId:string;
  requiredOrgs:string[];approvals:{msp:string;at:string}[];status:string;expiresAt:string;latestTx:string;blockNumber:string;
  receipts:{action:string;txId:string;blockNumber:string;requestId:string;org:string}[];
}
export function CorrectionInbox({rows,actor,stale,refresh}:{
  rows:CorrectionReview[]; actor:PublicIdentity; stale:boolean; refresh:()=>void | Promise<void>;
}) {
  const [includeHistory,setIncludeHistory]=useState(false);
  const [busy,setBusy]=useState(false);
  const running=useRef(false);
  const [receipts,setReceipts]=useState<Record<string,CommandResultState>>({});
  const now = useExpiryClock(rows.map(row=>row.expiresAt));
  const assigned = rows.filter(row=>row.requiredOrgs.includes(actor.mspId));
  function statusOf(row:CorrectionReview) {
    if (row.status!=='awaiting' || receipts[row.id]?.needsReview) return row.status;
    if (receipts[row.id]?.ok || row.approvals.some(a=>a.msp===actor.mspId)) return 'signed';
    return Date.parse(row.expiresAt)>now ? 'awaiting' : 'expired';
  }
  const pending = assigned.filter(row=>statusOf(row)==='awaiting');
  const visible=includeHistory?assigned:pending;
  async function approve(row:CorrectionReview, attemptedAt:number) {
    const previous=receipts[row.id];
    if (running.current || !pending.includes(row) || (!previous?.needsReview && (stale || !(Date.parse(row.expiresAt)>attemptedAt)))) return;
    running.current=true;
    setBusy(true);
    try {
      const receipt = previous?.needsReview && previous.requestId
        ? await checkReceipt(previous.requestId,actor.receiptScope)
        : await submitWithReceipt('commands/lifecycle-correction-approvals', actor, {data:{id:row.id}},
          {success:'签批已由账本核验',failure:'签批未完成'}, 'corr-sign-'+scanRequestId());
      setReceipts(old=>({...old,[row.id]:receipt}));
      if (receipt.ok) await refresh();
    } finally {
      running.current=false;
      setBusy(false);
    }
  }
  return <section className="card-surface space-y-3 p-5" aria-labelledby="correction-inbox">
    <div className="flex flex-wrap items-center justify-between gap-3"><div>
      <h2 id="correction-inbox" className="font-bold text-slate-900">生命周期日期更正待办</h2>
      <p className="text-xs text-slate-600">本机构待签批 {pending.length} 项 · 仅显示要求本机构参与的申请</p></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeHistory}
        onChange={e=>setIncludeHistory(e.target.checked)} />显示已签批及历史申请</label></div>
    {!visible.length && <p className="text-sm text-slate-600">{includeHistory?'暂无相关申请。':'当前无待本机构签批的日期更正。'}</p>}
    {visible.map(row=><details key={row.id} className="rounded-lg border border-line bg-white p-3 text-sm">
      <summary className="cursor-pointer font-medium">{row.assetId} · {fields[row.field]??row.field} · {states[statusOf(row)]}</summary>
      <dl className="my-3 grid gap-2 text-xs sm:grid-cols-2">
        <div><dt>关联资产</dt><dd>{row.assetId} {row.assetCode}</dd></div>
        <div><dt>申请编号</dt><dd>{row.id}</dd></div>
        <div><dt>原有日期</dt><dd>{row.oldValue}</dd></div><div><dt>拟更正日期</dt><dd>{row.newValue}</dd></div>
        <div><dt>更正原因</dt><dd className="break-words">{row.reason??'历史记录仅有链上摘要'}</dd></div>
        <div><dt>业务凭证引用</dt><dd className="break-words">{row.evidenceRef??'历史记录仅有链上摘要'}</dd></div>
        <div><dt>申请机构与证书岗位</dt><dd>{row.proposerMSP} · {row.proposerRole}</dd></div>
        <div className="break-all"><dt>链上申请身份摘要</dt><dd>{row.proposerId}</dd></div>
        <div><dt>签批截止</dt><dd>{formatDateTime(row.expiresAt)}</dd></div>
        <div><dt>各机构签批状态</dt><dd>{row.requiredOrgs.map(msp=>{
          const approval=row.approvals.find(a=>a.msp===msp);
          return <p key={msp}>{msp} · {approval?'已签批 '+formatDateTime(approval.at):'待签批'}</p>;
        })}</dd></div>
      </dl>
      <details className="rounded border border-line p-2 text-xs"><summary className="cursor-pointer">交易及摘要证据</summary>
        <div className="mt-2 space-y-1 break-all"><p>原因 SHA-256 · {row.reasonHash}</p><p>业务凭证引用 SHA-256 · {row.evidenceHash}</p>
        <p>最近账本状态 · 区块 {row.blockNumber} · {row.latestTx}</p>
        {row.receipts.map(r=><p key={r.txId}>{actions[r.action]??r.action} · {r.org} · 区块 {r.blockNumber} · {r.txId} · {r.requestId}</p>)}</div>
      </details>
      {pending.includes(row) && <button className="mt-3 rounded bg-brand px-3 py-2 text-white disabled:opacity-50"
        disabled={busy || (stale && !receipts[row.id]?.needsReview)} onClick={()=>void approve(row, Date.now())}>
        {receipts[row.id]?.needsReview ? '核对签批回执' : '用本机构审计证书签批'}</button>}
    </details>)}
    {Object.entries(receipts).map(([id,r])=><p key={id} role="status" className="break-all text-xs">
      {id} · {r.ok ? '签批已由账本核验' : r.needsReview ? '签批结果待核对' : r.title}
      {r.blockNumber && ' · 区块 '+r.blockNumber} {r.txId} {r.errorCode}{r.requestId && ' · '+r.requestId}
    </p>)}
  </section>;
}
