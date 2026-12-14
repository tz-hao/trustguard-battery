'use client';

import React, { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { canAccessRoute } from '@/lib/permissions';
import Link from 'next/link';
import {
  FileSearch,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useIdentity } from '@/components/IdentityProvider';
import { EmptyState, HashChip, OrgBadge, OverviewLoadNotice, PageBanner, SectionHeader, StagePill } from '@/components/Badges';
import './audit.css';
import { useListMotion } from '@/components/useListMotion';
import { PaginationBar, SlideDrawer } from '@/components/Visuals';
import { AuditAnalyticsStrip } from './AuditAnalyticsStrip';
import { AuditSources, type AuditSource } from './AuditSources';
import { CorrectionInbox, type CorrectionReview } from '@/components/CorrectionInbox';
import { eventReasons } from '@/lib/platform-events';
import { formatActionLabel, formatDateTime } from '@/lib/types';
import { useOverview } from '@/lib/use-overview';

interface TxRecord {
  requestId: string;
  stage: string;
  txId: string | null;
  blockNumber: string | null;
  errorCode: string | null;
  action: string;
  resourceId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SecurityLogRecord {
  id: string;
  actorHash: string;
  requestId: string | null;
  action: string;
  outcome: string;
  evidenceHash: string;
  signatureVersion: number;
  auditBatchId: string | null;
  anchoredTxId: string | null;
  createdAt: string;
}

interface AuditBatchRecord {
  id: string;
  signerMSP: string | null;
  blockNumber: string | null;
  stage: string | null;
  firstLogId: string;
  lastLogId: string;
  count: number;
  digest: string;
  txId: string | null;
  createdAt: string;
}

interface LedgerAuditRecord {
  requestId: string;
  resourceId: string;
  action: string;
  actorMSP: string;
  at: string;
  txId: string;
}

interface AuditPayload {
  transactions: TxRecord[];
  securityLogs: SecurityLogRecord[];
  auditBatches: AuditBatchRecord[];
  auditorRoleActive: boolean;
  corrections?: CorrectionReview[];
  ledgerAudits: LedgerAuditRecord[];
}

export default function AuditPage() {
  return <Suspense fallback={<p>正在读取审计记录…</p>}><AuditRoute /></Suspense>;
}

function AuditRoute() {
  const batch = useSearchParams().get('batch') ?? '';
  return <AuditView key={batch} batch={batch} />;
}

function AuditView({ batch }: { batch: string }) {
  const { actor, switching } = useIdentity();
  const { data, error, loading, load } = useOverview<AuditPayload>('/api/bff/audit' + (batch ? '?batch=' + encodeURIComponent(batch) : ''), switching ? undefined : actor?.name);
  const source = useSearchParams().get('source');
  const tab: AuditSource = source === 'logs' || source === 'batches' || source === 'tx'
    ? source : batch ? 'batches' : 'tx';
  function setTab(next: AuditSource) {
    if (tab === next) return;
    const url = new URL(window.location.href);
    url.searchParams.set('source', next);
    window.history.replaceState(null, '', url);
    setSelectedReqId(null);
    setQuery('');
    setTxPage(1);
    setLogPage(1);
  }
  const ledgerAudits = (data?.ledgerAudits ?? []).filter(a => !batch || (a.action === 'AnchorAudit' && a.resourceId === batch));
  const [stageFilter, setStageFilter] = useState<'ALL' | 'VERIFIED' | 'REJECTED'>('ALL');
  const [query, setQuery] = useState('');
  const [txPage, setTxPage] = useState(1);
  const [logPage, setLogPage] = useState(1);
  const pageSize = 8;

  const txRows = useListMotion<HTMLTableSectionElement>();
  const logRows = useListMotion<HTMLTableSectionElement>();
  const batchRows = useListMotion<HTMLDivElement>();
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);

  const verifiedTxCount = data?.transactions.filter(t => t.stage === 'ledger-verified').length ?? 0;
  const rejectedTxCount = data?.transactions.filter(t => t.stage === 'rejected' || t.stage === 'invalid').length ?? 0;

  const q = query.trim().toLowerCase();
  const filteredTx = (data?.transactions ?? []).filter(t => {
    if (stageFilter === 'VERIFIED' && t.stage !== 'ledger-verified') return false;
    if (stageFilter === 'REJECTED' && t.stage !== 'rejected' && t.stage !== 'invalid') return false;
    if (!q) return true;
    return (
      t.requestId.toLowerCase().includes(q) ||
      t.action.toLowerCase().includes(q) ||
      formatActionLabel(t.action).toLowerCase().includes(q) ||
      (t.txId ?? '').toLowerCase().includes(q) ||
      (t.resourceId ?? '').toLowerCase().includes(q) ||
      (t.errorCode ?? '').toLowerCase().includes(q)
    );
  });

  const filteredLogs = (data?.securityLogs ?? []).filter(l => {
    if (!q) return true;
    return (
      l.action.toLowerCase().includes(q) ||
      formatActionLabel(l.action).toLowerCase().includes(q) ||
      l.outcome.toLowerCase().includes(q) ||
      (l.requestId ?? '').toLowerCase().includes(q) ||
      l.evidenceHash.toLowerCase().includes(q)
    );
  });

  const batches = (data?.auditBatches ?? []).filter(b => !q ||
    [b.id,b.signerMSP,b.blockNumber,b.stage,b.digest,b.txId].join(' ').toLowerCase().includes(q));
  const txTotalPages = Math.max(1, Math.ceil(filteredTx.length / pageSize));
  const safeTxPage = Math.min(txPage, txTotalPages);
  const pagedTx = filteredTx.slice((safeTxPage - 1) * pageSize, safeTxPage * pageSize);

  const logTotalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safeLogPage = Math.min(logPage, logTotalPages);
  const pagedLogs = filteredLogs.slice((safeLogPage - 1) * pageSize, safeLogPage * pageSize);

  const selectedTx =
    pagedTx.find(t => t.requestId === selectedReqId) ?? null;
  const linkedLog = selectedTx
    ? data?.securityLogs.find(l => l.requestId === selectedTx.requestId) ?? null
    : null;
  const linkedBatch = data?.auditBatches.find(b =>
    (linkedLog?.auditBatchId && b.id===linkedLog.auditBatchId) ||
    (selectedTx?.action==='AnchorAudit' && (b.id===selectedTx.resourceId || (b.txId && b.txId===selectedTx.txId)))) ?? null;

  return (
    <div className="space-y-5">
      <PageBanner
        title="区块链审计"
        subtitle={batch ? '正在核对指定批次的链上摘要与签名记录。' : undefined}
        right={
          <button type="button" onClick={()=>void load()} disabled={loading} className="work-secondary">
            <RefreshCw className={loading?'animate-spin':''}/>
            刷新取证台账
          </button>
        }
      />
      <AuditSources active={tab} onSelect={setTab}/>
      <OverviewLoadNotice loading={loading} error={error} hasData={Boolean(data)} onRetry={() => void load()} />
      {data && <>
      {actor?.workspace==='management' && actor.role==='auditor' && data.corrections &&
        <CorrectionInbox key={actor.name} actor={actor} rows={data.corrections} stale={loading || error !== null} refresh={load}/>}
      <details className="audit-summary card-surface">
        <summary>
          <span>已核验 <strong>{verifiedTxCount}</strong></span>
          <span>已拒绝 <strong data-warning={rejectedTxCount>0}>{rejectedTxCount}</strong></span>
          <span>安全日志 <strong>{data.securityLogs.length}</strong></span>
          <span>审计批次 <strong>{data.auditorRoleActive ? data.ledgerAudits.length : data.auditBatches.length}</strong></span>
          <span className="audit-summary-action">统计图表</span>
        </summary>
        <AuditAnalyticsStrip
          totalLogs={data.securityLogs.length}
          anchoredLogs={data.securityLogs.filter(l => Boolean(l.anchoredTxId || l.auditBatchId)).length}
          transactions={data.transactions}
          selectedAction={tab==='tx' ? query : ''}
          onAction={action=>{
            setTab('tx'); setQuery(action); setTxPage(1); setStageFilter('ALL');
          }}
        />
      </details>

      {/* Main Forensics Book */}
      <div className="card-surface audit-book p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#dce4ee] pb-3">
          <h2 className="work-ledger-count">
            {tab === 'tx' ? '交易台账' : tab === 'logs' ? '安全日志' : '锚定批次'}
            <span>共 {tab === 'tx' ? filteredTx.length : tab === 'logs' ? filteredLogs.length : batches.length} 条</span>
          </h2>
          <div className="audit-filters">
            {tab === 'tx' && (
              <div className="approval-filters" role="group" aria-label="按交易状态筛选">
                {[
                  { id: 'ALL', label: '全部状态' },
                  { id: 'VERIFIED', label: '已核验' },
                  { id: 'REJECTED', label: '仅拒绝' },
                ].map(f => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={stageFilter===f.id}
                    onClick={() => {
                      setStageFilter(f.id as typeof stageFilter);
                      setTxPage(1);
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
              <input
                value={query}
                onChange={e => {
                  setQuery(e.target.value);
                  setTxPage(1);
                  setLogPage(1);
                }}
                type="search" aria-label="搜索审计记录"
                placeholder={tab==='batches'?'批次、区块或摘要':tab==='logs'?'请求编号、证据或动作':'请求编号、交易或动作'}
                className="w-56 rounded-lg border border-[#dce4ee] bg-[#F4F7FA] py-1.5 pr-3 pl-8 text-xs text-[#172B3A] outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>
          </div>
        </div>

        {/* Tab 1: Transactions Table + Linked Forensic Card */}
        {tab === 'tx' && (
          <div className="space-y-5">
            {pagedTx.length === 0 ? (
              <EmptyState title="暂无匹配的交易台账记录" subtitle={query || stageFilter !== 'ALL' ? '请清空搜索内容或调整交易状态。' : '当前范围内还没有交易。'} />
            ) : (
              <>
                <div className="work-ledger audit-transactions overflow-x-auto">
                  <table className="audit-table w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#dce4ee] bg-[#F4F7FA] text-[11px] text-[#64748B]">
                        <th className="px-3 py-2.5 font-semibold">业务动作</th>
                        <th className="px-3 py-2.5 font-semibold">请求编号</th>
                        <th className="px-3 py-2.5 font-semibold">关联资源</th>
                        <th className="px-3 py-2.5 font-semibold">交易阶段</th>
                        <th className="px-3 py-2.5 font-semibold">区块高度</th>
                        <th className="px-3 py-2.5 font-semibold">交易编号 / 错误码</th>
                        <th className="px-3 py-2.5 font-semibold">时间</th>
                        <th className="px-3 py-2.5 text-right font-semibold">操作</th>
                      </tr>
                    </thead>
                    <tbody ref={txRows} className="divide-y divide-[#edf2f7]">
                      {pagedTx.map(t => {
                        const isSelected = selectedTx?.requestId === t.requestId;
                        return (
                          <tr
                            key={t.requestId} data-row-key={t.requestId}
                            onClick={e => {
                              if ((e.target as Element).closest('button, a') || window.getSelection()?.toString()) return;
                              e.currentTarget.querySelector<HTMLButtonElement>('[data-investigate]')?.focus({preventScroll:true});
                              setSelectedReqId(t.requestId);
                            }}
                            className={`cursor-pointer transition ${
                              isSelected ? 'bg-[#2563EB]/6' : 'hover:bg-[#F4F7FA]'
                            }`}
                          >
                            <td className="audit-name px-3 py-2.5">
                              <div className="font-semibold text-[#172B3A]">{formatActionLabel(t.action)}</div>
                              <div className="mono text-[10px] text-[#64748B]">{t.action}</div>
                            </td>
                            <td data-field="请求" className="audit-request px-3 py-2.5">
                              <HashChip value={t.requestId} head={10} tail={4} />
                            </td>
                            <td className="audit-resource mono px-3 py-2.5 text-[#172B3A]">{t.resourceId ?? '—'}</td>
                            <td className="audit-stage px-3 py-2.5">
                              <StagePill stage={t.stage} />
                            </td>
                            <td data-field="区块" className="audit-height mono px-3 py-2.5 font-semibold text-[#172B3A]">
                              {t.blockNumber ? `#${t.blockNumber}` : '—'}
                            </td>
                            <td className="audit-proof-id px-3 py-2.5">
                              {t.txId ? (
                                <HashChip value={t.txId} head={10} tail={6} />
                              ) : (
                                <span className="mono font-semibold text-[#DC5353]">{t.errorCode ?? '未上链'}</span>
                              )}
                            </td>
                            <td className="audit-time px-3 py-2.5 text-[11px] text-[#64748B]">{formatDateTime(t.updatedAt)}</td>
                            <td className="audit-action-cell px-3 py-2.5 text-right">
                              <button
                                type="button"
                                data-investigate aria-haspopup="dialog"
                                onClick={() => setSelectedReqId(t.requestId)}
                                className="work-secondary"
                              >
                                取证核对
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <PaginationBar page={safeTxPage} totalPages={txTotalPages} totalItems={filteredTx.length} onPageChange={setTxPage} />

                {/* Coupled Forensic Evidence Detail Card (inspired by Mockup 3) */}
                {selectedTx && (
                  <SlideDrawer open onClose={()=>setSelectedReqId(null)} title="交易取证详情" subtitle={formatActionLabel(selectedTx.action)+' · '+formatDateTime(selectedTx.updatedAt)}>
                  <div role="region" aria-label="交易取证详情" className="audit-proof rounded-xl bg-[#10243A] p-4 text-white">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#1e3a5c] pb-3">
                      <div className="flex items-center gap-2">
                        <FileSearch className="h-4 w-4 text-[#0F9D8A]" />
                        <span className="text-sm font-bold">交易与关联证据</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <StagePill stage={selectedTx.stage} />
                        {selectedTx.blockNumber && (
                          <span className="mono rounded bg-[#17324f] px-2 py-0.5 text-[11px] text-sky-200">
                            Block #{selectedTx.blockNumber}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid min-w-0 gap-3 text-sm">
                      <div className="navy-subcard p-3.5 space-y-2">
                        <div className="text-[11px] font-semibold text-sky-300">1. 交易执行主记录</div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-400">requestId</span>
                          <HashChip value={selectedTx.requestId} head={10} tail={6} dark />
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-400">业务动作</span>
                          <span className="font-semibold text-white">
                            {formatActionLabel(selectedTx.action)}{' '}
                            <span className="mono text-[10px] font-normal text-slate-300">({selectedTx.action})</span>
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-400">目标资源</span>
                          <span className="mono text-slate-200">{selectedTx.resourceId ?? '—'}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-400">txId</span>
                          <HashChip value={selectedTx.txId} head={10} tail={6} dark />
                        </div>
                        {selectedTx.errorCode && (
                          <div className="rounded bg-[#DC5353]/20 px-2 py-1 text-[11px] text-rose-200">
                            拦截错误码：{selectedTx.errorCode}
                            {eventReasons[selectedTx.errorCode] ? `（${eventReasons[selectedTx.errorCode]}）` : ''}
                          </div>
                        )}
                      </div>

                      <div className="navy-subcard p-3.5 space-y-2">
                        <div className="text-[11px] font-semibold text-teal-300">2. 关联 Ed25519 安全审计日志</div>
                        {linkedLog ? (
                          <>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">日志 ID</span>
                              <span className="mono text-white">{linkedLog.id}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">执行结果</span>
                              <span className="mono font-semibold text-emerald-300">{linkedLog.outcome}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">签名版本</span>
                              <span className="mono text-slate-200">Ed25519 v{linkedLog.signatureVersion}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">操作者指纹</span>
                              <HashChip value={linkedLog.actorHash} head={8} tail={6} dark />
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">证据摘要</span>
                              <HashChip value={linkedLog.evidenceHash} head={8} tail={6} dark />
                            </div>
                          </>
                        ) : (
                          <div className="text-slate-400">
                            {selectedTx.action==='AnchorAudit' && linkedBatch ? '此交易锚定一批日志，所覆盖的日志编号见下方批次。' : '可见日志中没有匹配此请求编号的记录。'}
                          </div>
                        )}
                      </div>

                      <div className="navy-subcard p-3.5 space-y-2">
                        <div className="text-[11px] font-semibold text-amber-200">3. 链上批次摘要锚定证据</div>
                        {linkedBatch ? (
                          <>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">批次 ID</span>
                              <span className="mono text-white">{linkedBatch.id}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">涵盖日志</span>
                              <span className="mono text-slate-200">
                                #{linkedBatch.firstLogId} ~ #{linkedBatch.lastLogId} ({linkedBatch.count}条)
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">批次根摘要</span>
                              <HashChip value={linkedBatch.digest} head={8} tail={6} dark />
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-400">锚定 txId</span>
                              <HashChip value={linkedBatch.txId} head={8} tail={6} dark />
                            </div>
                          </>
                        ) : linkedLog?.anchoredTxId ? (
                          <>
                            <div className="text-slate-300">安全日志已直接关联链上锚定交易：</div>
                            <HashChip value={linkedLog.anchoredTxId} head={12} tail={8} dark />
                          </>
                        ) : (
                          <div className="space-y-2 text-slate-400">
                            <p>可见记录中暂无对应的锚定凭证。</p>
                            {actor && canAccessRoute(actor, '/identity') && <Link
                              href="/identity"
                              className="inline-block text-[11px] text-sky-300 underline hover:text-sky-200"
                            >
                              前往数字身份查验电池链上全历史 →
                            </Link>}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  </SlideDrawer>
                )}
              </>
            )}
          </div>
        )}

        {/* Tab 2: Ed25519 Security Logs */}
        {tab === 'logs' && (
          <div>
            {pagedLogs.length === 0 ? (
              <EmptyState title={q ? "没有匹配的安全日志" : "暂无安全事件日志"} />
            ) : (
              <>
                <div className="work-ledger audit-logs overflow-x-auto">
                  <table className="audit-table w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#dce4ee] bg-[#F4F7FA] text-[11px] text-[#64748B]">
                        <th className="px-3 py-2.5 font-semibold">日志 ID</th>
                        <th className="px-3 py-2.5 font-semibold">动作 / 结果</th>
                        <th className="px-3 py-2.5 font-semibold">操作者证书哈希</th>
                        <th className="px-3 py-2.5 font-semibold">证据摘要 SHA-256</th>
                        <th className="px-3 py-2.5 font-semibold">Ed25519 版本</th>
                        <th className="px-3 py-2.5 font-semibold">锚定交易 / 批次</th>
                        <th className="px-3 py-2.5 font-semibold">时间</th>
                      </tr>
                    </thead>
                    <tbody ref={logRows} className="divide-y divide-[#edf2f7]">
                      {pagedLogs.map(l => (
                        <tr key={l.id} data-row-key={l.id} className="hover:bg-[#F4F7FA]">
                          <td data-field="日志" className="mono px-3 py-2.5 font-semibold text-[#172B3A]">{l.id}</td>
                          <td className="record-wide px-3 py-2.5">
                            <div className="font-semibold text-[#172B3A]" title={l.action}>{formatActionLabel(l.action)}</div>
                            <span
                              className={`mono text-[11px] font-semibold ${
                                l.outcome.includes('REJECT') || l.outcome.includes('BLOCK') || l.outcome.includes('FAIL')
                                  ? 'text-[#DC5353]'
                                  : 'text-[#159B76]'
                              }`}
                            >
                              {l.outcome}
                            </span>
                          </td>
                          <td data-field="操作者" className="px-3 py-2.5">
                            <HashChip value={l.actorHash} />
                          </td>
                          <td data-field="证据" className="px-3 py-2.5">
                            <HashChip value={l.evidenceHash} />
                          </td>
                          <td data-field="Ed25519" className="mono px-3 py-2.5 text-[#172B3A]">v{l.signatureVersion}</td>
                          <td data-field="锚定" className="px-3 py-2.5">
                            {l.anchoredTxId ? (
                              <HashChip value={l.anchoredTxId} label="tx" />
                            ) : (
                              <span className="rounded bg-[#D99A2B]/15 px-2 py-0.5 text-[11px] font-medium text-[#b07612]">
                                待批锚定
                              </span>
                            )}
                          </td>
                          <td className="record-end px-3 py-2.5 text-[11px] text-[#64748B]">{formatDateTime(l.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar page={safeLogPage} totalPages={logTotalPages} totalItems={filteredLogs.length} onPageChange={setLogPage} />
              </>
            )}
          </div>
        )}

        {/* Tab 3: Audit Batches & On-Chain Ledger Audits */}
        {tab === 'batches' && (
          <div className={data?.auditorRoleActive ? "grid grid-cols-1 gap-5 lg:grid-cols-2" : "grid gap-5"}>
            <div className="subtle-surface p-4">
              <SectionHeader title="审计锚定批次" subtitle="批次摘要、链上签名组织与交易回执" />
              {!batches.length ? (
                <EmptyState title={q ? "没有匹配的批次" : "暂无已生成的批次记录"} />
              ) : (
                <div ref={batchRows} className="audit-batches">
                  {batches.map(b => (
                    <div key={b.id} data-row-key={b.id} className="rounded-lg border border-[#dce4ee] bg-white p-3 text-xs">
                      <div className="flex items-center justify-between font-semibold">
                        <a className="mono text-[#172B3A] underline" href={'/audit?batch=' + encodeURIComponent(b.id)}>{b.id}</a>
                        <span className="mono text-[#159B76]">{b.count} 条事件</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        <HashChip value={b.digest} label="digest" />
                        {batch && b.txId ? <span className="mono break-all">交易 ID {b.txId}</span> : <HashChip value={b.txId} label="txId" />}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {b.signerMSP && <span>签名组织 {b.signerMSP}</span>}
                        {b.blockNumber && <span>区块 #{b.blockNumber}</span>}
                        {b.stage && <span>回执 {b.stage}</span>}
                      </div>
                      <div className="mt-1.5 text-[11px] text-[#64748B]">
                        覆盖日志区间 #{b.firstLogId} ~ #{b.lastLogId} · {formatDateTime(b.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {data?.auditorRoleActive && <div className="subtle-surface p-4">
              <SectionHeader
                title="Fabric 链上审计账本（仅 auditor 角色可直查）"
                subtitle="链码 Query('audit') 实时返回的通道防篡改摘要记录"
              />
              {!ledgerAudits.length ? (
                <EmptyState title="暂无对应的链上审计记录" />
              ) : (
                <div className="space-y-2.5">
                  {ledgerAudits.map(a => (
                    <div key={a.txId} className="rounded-lg border border-[#dce4ee] bg-white p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="mono font-bold text-[#172B3A]">{a.resourceId || a.requestId}</span>
                        <OrgBadge mspId={a.actorMSP} />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <span>{a.action}</span>
                        <HashChip value={a.txId} label="txId" />
                      </div>
                      <div className="mt-1.5 text-[11px] text-[#64748B]">
                        上链时间 {formatDateTime(a.at)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>}
          </div>
        )}
      </div>
      </>}
    </div>
  );
}
