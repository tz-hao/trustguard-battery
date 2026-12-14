'use client';
import type { BatteryAssetView } from '@/lib/types';
import { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { submitWithReceipt } from '@/lib/commands';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { QualityBadge, TxResultBanner } from '@/components/Badges';
import { inspectionIssue, type InspectionResult, type InspectionState, type Retest } from '@/lib/inspection';
import { useOverview } from '@/lib/use-overview';
import { useIdentity } from './IdentityProvider';
import { PagedRecords } from './Visuals';

interface Subject {
  state: InspectionState;
  reports: { id: string; version: number; result: string; txId: string; reportHash: string }[];
  retests?: Retest[];
  proposal: Retest | null;
}

export type ReviewBatch = {
  id: string;
  quality?: string;
  inspectionVersion?: number;
  retestPending?: boolean;
};

type SubjectChoice = ReviewBatch & {
  type: BatteryAssetView['type'] | 'BATCH';
  state?: string;
};

const subjectTypes = {BATCH:'批次', PACK:'电池包', MODULE:'模组', CELL:'电芯'};

function queueLabel(row:SubjectChoice, propose:boolean, sign:boolean) {
  if (row.state === 'PROCESSED' || !row.inspectionVersion) return;
  if (row.retestPending) return sign ? '待签发复检' : undefined;
  if (propose && row.quality === 'REVIEW_REQUIRED') return '待发起复检';
  if (propose && row.quality === 'QC_REJECTED') return '不合格 · 可提议';
}

export function QualityReview({assets, batches, refreshing, onRefresh}: {
  assets: BatteryAssetView[];
  batches: ReviewBatch[] | null;
  refreshing:boolean;
  onRefresh:()=>Promise<void>;
}) {
  const {actor,capabilities}=useIdentity();
  const batchList = batches?.map(batch => batch.id) ?? [];
  const [selected, setSelected] = useState('');
  const [result, setResult] = useState<InspectionResult | ''>('');
  const [note, setNote] = useState('');
  const target = batchList.some(id => 'batch:' + id === selected) || assets.some(a => a.id === selected) ? selected : '';
  const selection = target.startsWith('batch:') ? batches?.find(b => 'batch:' + b.id === target) : assets.find(a => a.id === target);
  const versionKey = selection && actor ? [actor.name,selection.inspectionVersion,selection.retestPending].join(':') : undefined;
  const report = useOverview<Subject>('/api/bff/inspections?subject=' + encodeURIComponent(target), versionKey);
  const current = !report.loading && report.error === null && report.data?.state && Array.isArray(report.data.reports)
    ? report.data : null;
  // The detail query reads the live proposal. The catalogue may still be catching up to its block.
  const rows: SubjectChoice[] = [...(batches ?? []).map(b => ({...b,type:'BATCH' as const})), ...assets];
  const queue = rows.flatMap(row => {
    const value = row.type === 'BATCH' ? 'batch:' + row.id : row.id;
    const entry = value === target && current
      ? {...row, quality:current.state.quality, state:current.state.state ?? row.state,
        inspectionVersion:current.state.inspectionVersion, retestPending:!!current.proposal}
      : row;
    const label = queueLabel(entry,capabilities.canProposeRetest,capabilities.canSubmitInspection);
    return label ? [{id:row.id,type:row.type,quality:entry.quality,value,label}] : [];
  });
  function choose(value:string) {
    if (value === selected) return;
    setSelected(value);
    setNote('');
    setResult('');
  }
  const readError = !!target && !report.loading && !current;
  const command = useCommandReceipt({data: current, scope: selected, load: report.load, unavailable: !current});
  const busy = command.busy;
  const last = command.banner.result;
  const pending = last?.needsReview;
  const ready = current && (!pending || command.refreshed);
  const passIssue = ready ? inspectionIssue(current.state, 'QC_PASSED', current.proposal) : undefined;
  const stale = passIssue?.code === 'VERSION_CONFLICT';
  const terminal = passIssue?.code === 'TERMINAL_STATE' || assets.some(a=>a.id===target && a.state==='PROCESSED');
  const canPropose = !!ready && !terminal && !stale && capabilities.canProposeRetest && current.state.inspectionVersion > 0 && !current.proposal;
  const canSign = !!ready && !terminal && capabilities.canSubmitInspection;
  const conclusion = stale || (result === 'QC_PASSED' && passIssue) ? '' : result;
  const feedback = last?.ok && last.txId
    ? { ...last, title: `已核验交易 ${last.txId}`, txId: undefined } : last;

  async function submit(propose: boolean) {
    if (!actor || command.blocked || !ready || !note.trim() || (propose ? !canPropose : !canSign || !conclusion)) return;
    const version = current.state.inspectionVersion;
    const titles = {success: propose ? '复检提议已由账本核验' : '检测结论已由账本核验', failure: '未完成，请核对当前报告版本。'};
    const receipt = await command.submit(() => propose
      ? submitWithReceipt('commands/retest-proposals', actor, {
        data: {subject:target, version}, autoHashes: {reasonHash:note},
      }, titles)
      : submitWithReceipt('inspections', actor, {
        assetId:target, result:conclusion, note, retest:Boolean(current.proposal), expectedVersion:version,
      }, titles), {
      onVerified: async () => {
        setNote('');
        setResult('');
        await Promise.all([report.load(), onRefresh()]);
      },
      visible: fresh => fresh.state.inspectionVersion > version || (propose && !!fresh.proposal),
    });
    if (receipt && !receipt.ok && !receipt.needsReview) void report.load();
  }

  return (
    <section className="quality-review card-surface p-5 text-sm">
      <div>
        <h2 className="flex items-center gap-2 text-[17px] font-semibold text-ink">
          <ClipboardCheck className="h-4 w-4 text-teal" />
          <span>整批质检与独立复检</span>
        </h2>
      </div>

      {!batches && <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
        <span>批次列表读取失败，仍可按资产查询。</span>
        <button className="work-secondary" type="button" disabled={busy || refreshing} onClick={() => void onRefresh()}>重试批次</button>
      </div>}
      {queue.length > 0 && <section aria-label="复检待办" className="retest-queue">
        <h3>复检待办 <span>{queue.length}</span></h3>
        <PagedRecords items={queue} label="复检待办分页" size={4}>
          {rows => <ul>{rows.map(row => <li key={row.value}>
            <button type="button" aria-pressed={target === row.value} disabled={busy || !!pending || refreshing}
              onClick={() => choose(row.value)}>
              <span>{subjectTypes[row.type]}</span>
              <strong className="mono">{row.id}</strong>
              <span>{row.quality === 'QC_PASSED' && '上次合格 · '}{row.label}</span>
            </button>
          </li>)}</ul>}
        </PagedRecords>
      </section>}
      <div className="quality-review-controls">
        <label className="quality-review-field">
          <span>质检对象</span>
          <select
            value={target}
            disabled={busy || !!pending}
            onChange={e => choose(e.target.value)}
            className="mono w-full rounded-lg border border-line bg-white px-3 py-2 text-sm font-normal text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
          >
            <option value="">选择批次或资产</option>
            {batchList.map(id => (
              <option key={'batch:' + id} value={'batch:' + id}>
                批次 {id}
              </option>
            ))}
            {assets.map(a => (
              <option key={a.id} value={a.id}>
                资产 {a.id}
              </option>
            ))}
          </select>
        </label>

        {canSign && (
          <label className="quality-review-field">
            <span>检测结论</span>
            <select
              disabled={command.blocked}
              value={conclusion}
              onChange={e => setResult(e.target.value as InspectionResult)}
              className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs font-normal text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
            >
              <option value="" disabled>请选择检测结论</option>
              <option value="QC_REJECTED">不合格</option>
              <option value="REVIEW_REQUIRED">待复核</option>
              {!passIssue && <option value="QC_PASSED">合格</option>}
            </select>
          </label>
        )}
      </div>

      {selected && !target && <p role="status">所选批次或资产已不在当前列表，请重新选择。</p>}
      {readError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
        <span>无法读取当前报告版本，请重试。</span>
        <button className="work-secondary" type="button" onClick={command.refresh}>重试读取报告</button>
      </div> : target && !ready && !pending && <p role="status">正在读取报告版本…</p>}

      {ready && (
        <div key={target} className="workspace-panel-in space-y-3">
          <div className="subtle-surface flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono font-bold text-ink">
                当前 v{current.state.inspectionVersion}{!current.proposal && ' · ' + current.state.quality}
              </span>
              <QualityBadge quality={current.state.quality} pending={!!current.proposal} />
            </div>
            {current.proposal && (
              <details className="work-disclosure min-w-0 text-sm text-ink-secondary">
                <summary>待独立复检 · 查看提议凭证</summary>
                <p className="mono mt-1 break-all">提议交易 {current.proposal.proposedTx}</p>
              </details>
            )}
          </div>

          {stale && <p role="status" className="text-danger">{passIssue.reason}</p>}
          {canSign && passIssue?.code === 'RETEST_REQUIRED' && <p className="text-sm text-ink-secondary">恢复合格需先由独立复检员提出复检。</p>}
          {(canPropose || canSign) && <>
          <label className="block space-y-1 font-semibold text-ink-secondary">
            <span>检测说明或复检理由</span>
            <input
              disabled={command.blocked}
              value={note}
              maxLength={500}
              onChange={e => setNote(e.target.value)}
              placeholder="填写复检理由或质检结论说明..."
              className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs font-normal text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
            />
          </label>

          <div className="flex flex-wrap gap-2.5">
            {canPropose && <button
              className="work-secondary"
              type="button"
              disabled={command.blocked || !note.trim()}
              onClick={() => submit(true)}
            >
              提出复检
            </button>}
            {canSign && <button
              className="work-primary"
              type="button"
              disabled={command.blocked || !note.trim() || !conclusion}
              onClick={() => submit(false)}
            >
              {current.proposal ? '独立签发复检' : '签发检测报告'}
            </button>}
          </div></>}

          {(current.retests?.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <PagedRecords items={current.retests ?? []} label="复检记录分页">{rows => rows.map(p => (
                <details key={p.proposedTx} className="subtle-surface p-2.5">
                  <summary className="cursor-pointer font-semibold text-ink">复检记录 · 原报告 v{p.version}</summary>
                  <p className="mono mt-1.5 break-all text-[11px] text-ink-secondary">
                    提议身份摘要 {p.proposer} · 提议交易 {p.proposedTx} · 签发交易 {p.completedTx || '待签发'}
                  </p>
                </details>
              ))}</PagedRecords>
            </div>
          )}

          {current.reports.length > 0 && (
            <div className="space-y-1.5">
              <PagedRecords items={current.reports} label="质检报告分页">{rows => rows.map(r => (
                <details key={r.id} className="subtle-surface p-2.5">
                  <summary className="cursor-pointer font-semibold text-ink">
                    v{r.version} · {r.result}
                  </summary>
                  <p className="mono mt-1.5 break-all text-[11px] text-ink-secondary">
                    交易 {r.txId} · 报告摘要 {r.reportHash}
                  </p>
                </details>
              ))}</PagedRecords>
            </div>
          )}
        </div>
      )}

      <TxResultBanner {...command.banner} result={feedback} hint={pending ? '未收到提交回执，请先核对当前报告。' : command.banner.hint} />
      {!!target && !readError && (pending || command.waiting || stale) && <button type="button" className="work-secondary"
        disabled={busy} onClick={command.refresh}>重试读取报告</button>}
    </section>
  );
}
