'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Fingerprint,
  ArrowRight,
  Check,
  CheckCircle2,
  FileUp,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useListMotion } from '@/components/useListMotion';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { useIdentity } from '@/components/IdentityProvider';
import { submitWithReceipt } from '@/lib/commands';
import { digestSha256Hex } from '@/lib/browser-digest';
import { useToast } from '@/components/ToastProvider';
import {
  EmptyState,
  HashChip,
  LifecycleBadge,
  OrgBadge,
  OverviewLoadNotice,
  PageBanner,
  SectionHeader,
  TxResultBanner,
} from '@/components/Badges';
import { PaginationBar } from '@/components/Visuals';
import { transferIssue, transferStatus, type TransferRecord } from '@/lib/transfer-eligibility';
import { TransferFlowOverview } from './TransferFlowOverview';
import { formatDateTime, orgName, type BatteryAssetView } from '@/lib/types';

const stateLabels = { CREATED: '待发出', SENT: '待签收', ACCEPTED: '待提交', EXPIRED: '已过期', COMMITTED: '已完成', CANCELLED: '已取消' };
const steps = {
  CREATED: { resource: 'transfer-dispatches', field: 'sentTx', label: '发出交接单', result: '已发出，等待接收方签收' },
  SENT: { resource: 'transfer-acceptances', field: 'acceptedTx', label: '签收凭证', result: '已签收，电池仍由转出方持有' },
  ACCEPTED: { resource: 'transfer-commits', field: 'committedTx', label: '提交持有权变更', result: '已完成，持有权已转至接收方' },
} as const;
type Step = (typeof steps)[keyof typeof steps];
const cancelStep = { resource: 'transfer-cancellations', field: 'cancelledTx', label: '取消交接', result: '已取消' } as const;
type ExpectedStep = { id: string; field: keyof TransferRecord; tx: string };

const STEPPER_STAGES = [
  { key: 'CREATED', label: '已创建' },
  { key: 'SENT', label: '已发出' },
  { key: 'ACCEPTED', label: '已签收' },
  { key: 'COMMITTED', label: '已交接' },
] as const;

function TransferRoute({tr}:{tr:TransferRecord}) {
  const stageIdx = STEPPER_STAGES.findIndex(stage => stage.key === tr.state);
  return (
    <div className="handoff-route">
    {tr.state !== 'CANCELLED' && (
      <div className="py-3">
        <div className="relative grid grid-cols-4 gap-2">
          {/* Background track line */}
          <div className="pointer-events-none absolute top-3 right-[12%] left-[12%] h-0.5 rounded-full bg-line" />
          {/* Active progress fill line */}
          <div
            className="pointer-events-none absolute top-3 left-[12%] h-0.5 rounded-full bg-gradient-to-r from-success to-teal transition-all duration-300"
            style={{
              width: `${Math.min(100, (Math.max(0, tr.state === 'COMMITTED' ? 3 : stageIdx) / 3) * 76)}%`,
            }}
          />
          {STEPPER_STAGES.map((st, idx) => {
            const completed = stageIdx > idx || tr.state === 'COMMITTED';
            const current = stageIdx === idx && tr.state !== 'COMMITTED';
            return (
              <div key={st.key} className="relative z-10 flex flex-col items-center gap-1.5 text-center">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold transition ${
                    completed
                      ? 'bg-success text-white shadow-xs shadow-success/30'
                      : current
                        ? 'border-2 border-teal bg-white text-teal ring-4 ring-teal/15'
                        : 'border border-line bg-canvas text-ink-muted'
                  }`}
                >
                  {completed ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    completed ? 'text-success' : current ? 'text-navy-900' : 'text-ink-muted'
                  }`}
                >
                  {st.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    )}

    <div className="handoff-owners">
      <div className="sm:col-span-4">
        <div className="text-[11px] text-ink-secondary">转出机构</div>
        <div className="mt-1 flex items-center gap-2">
          <OrgBadge mspId={tr.fromMSP} />
          <span className={tr.sentTx ? 'font-semibold text-success' : 'text-ink-secondary'}>
            {tr.sentTx ? '已发出交接单' : '无发出记录'}
          </span>
        </div>
      </div>
      <div className="flex flex-col items-center sm:col-span-3">
        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-teal/12 text-teal">
          <ArrowRight className="h-4 w-4" />
        </div>
        <span className="mono mt-1 text-[11px] text-ink-secondary">资产版本 v{tr.assetVersion}</span>
      </div>
      <div className="sm:col-span-4 sm:text-right">
        <div className="text-[11px] text-ink-secondary">接收机构</div>
        <div className="mt-1 flex items-center gap-2 sm:justify-end">
          <OrgBadge mspId={tr.toMSP} />
          <span className={`font-semibold ${tr.state === 'COMMITTED' ? 'text-success' : 'text-[#a86e0c]'}`}>
            {tr.receiverId ? '已签收' : '无签收记录'}
          </span>
        </div>
      </div>
    </div>

    </div>
  );
}

function inspectSha256(raw: string): { normalized: string; valid: boolean; message: string } {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return { normalized, valid: false, message: '可点击「系统自动生成」或上传交接单据计算 64 位 SHA-256 摘要' };
  }
  if (!/^[0-9a-f]+$/.test(normalized)) {
    return { normalized, valid: false, message: '格式无效：仅允许十六进制字符（0–9、a–f）' };
  }
  if (normalized.length !== 64) {
    return { normalized, valid: false, message: `长度校验未通过：当前 ${normalized.length} / 64 位` };
  }
  return { normalized, valid: true, message: 'SHA-256 格式校验通过（64 位十六进制有效摘要）' };
}

function checkReceivedHash(raw: string, expected: string) {
  const check = inspectSha256(raw);
  if (!check.normalized) return { ...check, message: '请核对转出方提供的凭证摘要。' };
  if (!check.valid) return check;
  if (check.normalized !== expected) {
    return { ...check, valid: false, message: '凭证与转出方不一致，请核对后再签收。' };
  }
  return { ...check, message: '凭证与转出方一致。' };
}

function createDraftIntent(packId: string, toMSP: string, receiptHash: string) {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('');
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return { id: `ui-tr-${nonce}`, packId, toMSP, receiptHash, expiresAt };
}

type TransferList = { transfers: TransferRecord[]; packs: BatteryAssetView[] };

async function readTransfers(expected?: ExpectedStep, signal?: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('/api/bff/transfers', { cache: 'no-store', signal });
    if (res.status === 401 || res.status === 403) return res.status;
    if (!res.ok) throw new Error('TRANSFER_LIST_UNAVAILABLE');
    const data = (await res.json()) as TransferList;
    const current = !expected || data.transfers.some(t => t.id === expected.id && t[expected.field] === expected.tx);
    if (current || attempt === 8) return { ...data, current };
    await new Promise(resolve => setTimeout(resolve, 350));
  }
}

export default function TransfersPage() {
  const { actor, switching } = useIdentity();
  if (!actor || switching) return <p role="status">正在读取交接权限…</p>;
  return <TransferWorkspace key={actor.name}/>;
}

function TransferWorkspace() {
  const { actor, loading: identityLoading, switching } = useIdentity();
  const { notify } = useToast();
  const [{transfers,packs}, setList] = useState<TransferList>({transfers:[],packs:[]});
  const transferRows = useListMotion<HTMLDivElement>();
  const compose = useRef<HTMLDetailsElement>(null);
  const [tab, setTab] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 5;
  const [selectedPackId, setSelectedPackId] = useState('');
  const [target, setTarget] = useState('');
  const [receiptDraft, setReceiptDraft] = useState({ scope:'', hash:'', note:'' });
  const [receivedHashes, setReceivedHashes] = useState<Record<string, string>>({});
  const [readStatus, setReadStatus] = useState<'loading' | 'ready' | 'error' | 401 | 403>('loading');
  const loading = readStatus === 'loading';
  const expectedStep = useRef<ExpectedStep | undefined>(undefined);
  const [asOf, setAsOf] = useState(0);
  const lastRead = useRef(0);

  const [packQuery, setPackQuery] = useState('');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const {choices, available, counts, expiries} = React.useMemo(() => {
    const active = new Map<string, string>();
    const counts = new Map<string, number>();
    const expiries: number[] = [];
    for (const t of transfers) {
      const status = transferStatus(t, asOf);
      counts.set(status, (counts.get(status) ?? 0) + 1);
      if (Object.hasOwn(steps, t.state)) {
        active.set(t.packId, status);
        expiries.push(Date.parse(t.expiresAt));
      }
    }
    function reason(p: BatteryAssetView) {
      if (p.holderMSP !== actor?.mspId) return '非本企业持有';
      if (p.state === 'RETIRED' && p.holderMSP === 'RecycleOrgMSP') return '已交回收企业，请办理回收接收';
      if (p.state === 'PROCESSED' || p.state === 'RECEIVED_FOR_RECYCLING') return '生命周期禁止再次交接';
      if (active.get(p.id) === 'EXPIRED') return '原单已过期，需先取消';
      return active.has(p.id) ? '已有未结交接单' : '';
    }
    const choices = packs.map(pack => ({pack, reason:reason(pack)}));
    return {choices, available:choices.filter(row => !row.reason), counts, expiries};
  }, [actor?.mspId, packs, transfers, asOf]);

  const query = packQuery.trim().toLowerCase();
  const options = showUnavailable ? choices : available;
  const {selectable, packOptions} = React.useMemo(() => {
    const matches = query ? options.filter(({pack:p}) => [p.id,p.code,p.batchId].some(value => value?.toLowerCase().includes(query))) : options;
    return {
      selectable: matches.filter(row => !row.reason),
      packOptions: matches.map(({pack:p, reason}) => (
        <option key={p.id} value={p.id} disabled={!!reason}>{p.id} · {p.state} · {reason || p.holderMSP}</option>
      )),
    };
  }, [query, options]);
  // A filter must not redirect an existing draft to another pack.
  const chosenId = selectedPackId || available[0]?.pack.id;
  const pack = selectable.find(row => row.pack.id === chosenId)?.pack;
  const destinations = pack ? ['CellOrgMSP', 'PackOrgMSP', 'LabOrgMSP', 'RecycleOrgMSP'].filter(
    org => org !== pack.holderMSP && (org === 'RecycleOrgMSP') === (pack.state === 'RETIRED'),
  ) : [];
  const toMSP = destinations.includes(target) ? target : destinations[0];
  const receiptScope = JSON.stringify([pack?.id, pack?.version, toMSP]);
  const activeDraft = receiptDraft.scope === receiptScope ? receiptDraft : null;
  const receiptHash = activeDraft?.hash ?? '';
  const digestJob = useRef(0);
  React.useLayoutEffect(() => () => { digestJob.current++; }, [receiptScope]);
  const receiptCheck = inspectSha256(receiptHash);

  const load = useCallback((expected = expectedStep.current, signal?: AbortSignal) => {
    expectedStep.current = expected;
    const request = ++lastRead.current;
    const active = () => !signal?.aborted && request === lastRead.current;
    return readTransfers(expected, signal)
      .then(data => {
        if (!active()) return;
        if (typeof data === 'number') {
          setList({transfers:[], packs:[]});
          setReceivedHashes({});
          setReceiptDraft({scope:'', hash:'', note:''});
          setReadStatus(data);
          return;
        }
        setList({transfers:data.transfers, packs:data.packs});
        setAsOf(Date.now());
        if (data.current) expectedStep.current = undefined;
        setReadStatus(data.current ? 'ready' : 'error');
      })
      .catch(() => {
        if (active()) setReadStatus('error');
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [load]);

  let nextExpiry = Infinity;
  for (const at of expiries) if (at > asOf) nextExpiry = Math.min(nextExpiry, at);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const delay = Math.min(nextExpiry, asOf + 2_147_483_647) - Date.now();
    const timer = setTimeout(() => setAsOf(Date.now()), Math.max(1, delay));
    return () => clearTimeout(timer);
  }, [nextExpiry, asOf]);

  const command = useCommandReceipt({
    unavailable: readStatus !== 'ready' || identityLoading || switching,
    load: () => { setReadStatus('loading'); return load(); },
  });
  const { busy: submitting, blocked } = command;

  // A new draft is optional and always needs fresh evidence, even for the same PACK.
  const cancelled = command.banner.result?.ok && command.banner.result.txId
    ? transfers.find(row => row.state === 'CANCELLED' && row.cancelledTx === command.banner.result?.txId &&
        row.fromMSP === actor?.mspId && available.some(x => x.pack.id === row.packId)) : undefined;
  function reopenDraft() {
    if (!cancelled || !compose.current || blocked || activeDraft?.hash) return;
    digestJob.current++;
    setPackQuery('');
    setSelectedPackId(cancelled.packId);
    setTarget(cancelled.toMSP);
    setReceiptDraft({scope:'',hash:'',note:''});
    compose.current.open = true;
    compose.current.querySelector<HTMLSelectElement>('#transfer-pack-select')?.focus();
  }

  async function calculateReceipt(file?: File) {
    if (!pack || !toMSP) return;
    const job = ++digestJob.current;
    setReceiptDraft({scope:receiptScope, hash:'', note:''});
    const source = file ? file.arrayBuffer() : Promise.resolve(new TextEncoder().encode(JSON.stringify({
      kind: 'TRUSTGUARD_CUSTODY_RECEIPT',
      packId: pack.id, version: pack.version, fromMSP: actor?.mspId ?? 'unknown', toMSP,
      issuedAt: new Date().toISOString(),
      nonce: Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join(''),
    })));
    const hash = await source.then(digestSha256Hex).catch(() => '');
    if (job !== digestJob.current) return;
    const note = file
      ? hash ? `已由文件「${file.name}」本地计算 SHA-256 摘要` : '读取或计算失败，请重新选取文件或手动填写摘要。'
      : hash ? `系统已基于 ${pack.id} 交接元数据生成 SHA-256 凭证摘要` : '未能生成摘要，请重试或手动填写。';
    setReceiptDraft({scope:receiptScope, hash, note});
    if (hash) notify(file
      ? { tone: 'info', title: '文件 SHA-256 计算完成', description: file.name }
      : { tone: 'success', title: '已生成 64 位 SHA-256 交接凭证', description: `${hash.slice(0, 12)}...${hash.slice(-8)}` });
  }

  function initiateTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!pack || !toMSP || !receiptCheck.valid || actor?.role !== 'custodian' || blocked) return;
    const draft = createDraftIntent(pack.id, toMSP, receiptCheck.normalized);
    return command.submit(() => submitWithReceipt('commands/transfer-drafts', actor, {data: draft}, {
      success: `交接单 ${draft.id} 已创建，等待转出方发出`,
      failure: `发起交接未完成（当前身份: ${actor.name}）`,
    }, draft.id), {
      onVerified: ({txId}) => {
        if (!txId) return;
        setReceiptDraft(prev => prev.scope === receiptScope && prev.hash === receiptHash ? {scope:'',hash:'',note:''} : prev);
        setTab('ALL');
        setPage(1);
        return load({ id: draft.id, field: 'createdTx', tx: txId });
      },
    });
  }

  function actOnTransfer(step: Step | typeof cancelStep, tr: TransferRecord) {
    if (!actor || actor.role !== 'custodian' || blocked) return;
    if (step === cancelStep && actor.mspId !== tr.fromMSP && (tr.state === 'CREATED' || actor.mspId !== tr.toMSP)) return;
    const received = checkReceivedHash(receivedHashes[tr.id] ?? '', tr.receiptHash);
    if (step.resource === 'transfer-acceptances' && !received.valid) return;
    if (step !== cancelStep && transferIssue(tr, Date.now())) {
      setAsOf(Date.now());
      return;
    }
    const payload = step.resource === 'transfer-acceptances' ? { id: tr.id, receiptHash: received.normalized } : { id: tr.id };
    return command.submit(() => submitWithReceipt(`commands/${step.resource}`, actor, {data: payload}, {
      success: `交接单 ${tr.id} ${step.result}`,
      failure: `交接操作未完成（当前身份: ${actor.name}）`,
    }), {
      nextHref: step.resource === 'transfer-commits' && tr.pack?.code ? `/identity?code=${encodeURIComponent(tr.pack.code)}` : undefined,
      nextLabel: step.resource === 'transfer-commits' && tr.pack?.code ? '打开该电池数字身份证' : undefined,
      onVerified: ({txId}) => txId ? load({ id: tr.id, field: step.field, tx: txId }) : undefined,
    });
  }

  if (typeof readStatus === 'number') {
    return <OverviewLoadNotice loading={false} error={readStatus} hasData={false} onRetry={() => void load()} />;
  }
  const filtered = tab === 'ALL' ? transfers : transfers.filter(t => transferStatus(t, asOf) === tab);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const activePage = Math.min(page, totalPages);
  const paged = filtered.slice((activePage - 1) * pageSize, activePage * pageSize);

  return (
    <div className="space-y-5">
      <PageBanner
        title="企业交接管理"
        right={
          <button
            type="button"
            onClick={command.refresh}
            disabled={loading || submitting}
            className="work-secondary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新交接单
          </button>
        }
      />

      <TxResultBanner {...command.banner} />
      {cancelled && !blocked && !activeDraft?.hash && <button type="button" className="work-secondary" onClick={reopenDraft}>
        为原电池包新建交接单
      </button>}
      {readStatus === 'error' && (
        <p role="alert" className="rounded-xl border border-danger/35 bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          暂未读到最新交接记录，请刷新列表核对交易状态。
        </p>
      )}

      <TransferFlowOverview transfers={transfers} />
      {!!counts.get('EXPIRED') && tab !== 'EXPIRED' && (
        <div className="subtle-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
          <span>{counts.get('EXPIRED')} 笔交接已过期，原单取消前无法重新交接。</span>
          <button className="work-secondary" type="button" onClick={() => {setTab('EXPIRED'); setPage(1);}}>查看过期单</button>
        </div>
      )}

      {actor?.role === 'custodian' && available.length > 0 && (
        <details ref={compose} className="task-compose work-disclosure card-surface">
          <summary><span>创建企业交接单</span><small>{available.length} 个可交接的电池包</small></summary>
          <form onSubmit={event => void initiateTransfer(event)} className="handoff-form">
            <div className="col-span-full flex flex-wrap items-center gap-3">
              <input type="search" disabled={submitting} value={packQuery} onChange={e => setPackQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                aria-label="查找交接电池包" placeholder="按资产编号、24 位编码或批次筛选"
                className="min-w-0 flex-1 basis-60 rounded-lg border border-line px-3 py-2" />
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={showUnavailable} onChange={e => setShowUnavailable(e.target.checked)} />
                显示不可交接原因
              </label>
            </div>
            <div>
              <label htmlFor="transfer-pack-select" className="mb-1.5 block font-semibold text-ink-secondary">
                选择交接电池包
              </label>
              <select
                id="transfer-pack-select"
                aria-label="选择交接电池包"
                disabled={submitting}
                value={pack?.id ?? ''}
                onChange={e => setSelectedPackId(e.target.value)}
                className="mono w-full rounded-lg border border-line bg-white px-3 py-2 text-xs outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
              >
                {!pack && <option value="" disabled>{selectable.length ? '请选择可交接的电池包' : '无可交接电池包'}</option>}
                {packOptions}
              </select>
            </div>

            <div>
              <label htmlFor="transfer-dest-select" className="mb-1.5 block font-semibold text-ink-secondary">
                目标接收机构
              </label>
              <select
                id="transfer-dest-select"
                aria-label="目标接收机构"
                disabled={!pack || submitting}
                value={toMSP ?? ''}
                onChange={e => setTarget(e.target.value)}
                className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
              >
                {!pack && <option value="">请先选择电池包</option>}
                {destinations.map(org => (
                  <option key={org} value={org}>
                    {org}
                  </option>
                ))}
              </select>
            </div>

            {/* Optimization 2: Auto-generate + File SHA-256 + Live Validation */}
            <fieldset className="min-w-0 space-y-2 disabled:opacity-60" disabled={!pack || !toMSP || submitting}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="transfer-receipt-hash" className="font-semibold text-ink-secondary">
                  发出凭证 SHA-256
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void calculateReceipt()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-brand/30 bg-brand/8 px-2 py-0.5 text-[11px] font-semibold text-brand transition hover:bg-brand/15"
                  >
                    <Fingerprint size={15}/>
                    系统自动生成
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition hover:border-brand/40 hover:text-ink">
                    <FileUp className="h-3 w-3" />
                    文件计算
                    <input type="file" className="sr-only" onChange={e => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void calculateReceipt(file);
                    }} />
                  </label>
                </div>
              </div>

              <input
                id="transfer-receipt-hash"
                aria-label="发出凭证 SHA-256"
                className={`mono w-full rounded-lg border bg-white px-3 py-2 text-xs outline-none transition ${
                  receiptHash && !receiptCheck.valid
                    ? 'border-danger/60 ring-2 ring-danger/15'
                    : receiptCheck.valid
                      ? 'border-success/55 ring-2 ring-success/12'
                      : 'border-line focus:border-brand focus:ring-2 focus:ring-brand/15'
                }`}
                required
                maxLength={64}
                placeholder="点击上方「系统自动生成」或输入 64 位 SHA-256"
                value={receiptHash}
                onChange={e => {
                  digestJob.current++;
                  setReceiptDraft({scope:receiptScope, hash:e.target.value, note:''});
                }}
              />

              <div
                className={`flex items-start gap-1.5 text-[11px] font-medium ${
                  receiptCheck.valid ? 'text-success' : receiptHash ? 'text-danger' : 'text-ink-muted'
                }`}
              >
                {receiptCheck.valid ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : receiptHash ? (
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : null}
                <span>{pack ? activeDraft?.note || receiptCheck.message : '选择电池包后可填写或生成交接凭证。'}</span>
              </div>
            </fieldset>

            <button
              type="submit"
              disabled={
                blocked ||
                actor?.role !== 'custodian' ||
                !pack ||
                !toMSP ||
                !receiptCheck.valid
              }
              className="work-primary w-full"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting && !command.banner.checking ? '提交中…' : '创建交接单'}
            </button>
          </form>
        </details>
      )}
      <div className="card-surface min-w-0 p-5">
          <SectionHeader
            title="交接记录"
            action={transfers.length > 0 &&
              <div className="approval-filters transfer-filters" role="group" aria-label="筛选交接单">
                {['ALL', ...Object.keys(stateLabels)].map(key => (
                  <button
                    key={key}
                    aria-pressed={tab===key}
                    type="button"
                    onClick={() => {
                      setTab(key);
                      setPage(1);
                    }}
                  >
                    {key === 'ALL' ? '全部' : stateLabels[key as keyof typeof stateLabels]}
                    <span className="filter-count">{key==='ALL'?transfers.length:counts.get(key)??0}</span>
                  </button>
                ))}
              </div>
            }
          />

          {loading && transfers.length === 0 ? (
            <div className="space-y-3 py-2">
              <div className="skeleton-block h-28" />
              <div className="skeleton-block h-28" />
            </div>
          ) : paged.length === 0 ? (
            transfers.length > 0 && tab !== 'ALL' ? (
              <div className="work-filter-empty" role="status">
                该状态下暂无交接单
                <button type="button" onClick={() => { setTab('ALL'); setPage(1); }}>查看全部交接单</button>
              </div>
            ) : <EmptyState title="暂无交接单" />
          ) : (
            <div ref={transferRows} className="task-rows">
              {paged.map(tr => {
                const status = transferStatus(tr, asOf);
                const expired = status === 'EXPIRED';
                const step = steps[tr.state as keyof typeof steps];
                const sender = actor?.role === 'custodian' && actor.mspId === tr.fromMSP;
                const receiver = actor?.role === 'custodian' && actor.mspId === tr.toMSP;
                const issue = step && transferIssue(tr, asOf);
                const canAct = !issue && (tr.state === 'CREATED' ? sender : receiver);
                const archived = tr.state === 'COMMITTED' || tr.state === 'CANCELLED';
                const recCheck = checkReceivedHash(receivedHashes[tr.id] ?? '', tr.receiptHash);

                return (
                  <div
                    key={tr.id} data-row-key={tr.id}
                    className="handoff-record" data-archived={archived}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="mono text-base text-ink">{tr.packId}</strong>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            tr.state === 'COMMITTED'
                              ? 'bg-success/15 text-success'
                              : tr.state === 'SENT'
                                ? 'bg-warning/15 text-[#a86e0c]'
                                : tr.state === 'ACCEPTED'
                                  ? 'bg-brand/12 text-brand'
                                  : tr.state === 'CANCELLED'
                                    ? 'bg-danger/12 text-danger'
                                    : 'bg-white text-ink-secondary border border-line'
                          }`}
                        >
                          {tr.state === 'COMMITTED' && <CheckCircle2 className="h-3 w-3" />}
                          {tr.state === 'CANCELLED' && <XCircle className="h-3 w-3" />}
                          {expired ? '已过期' : (stateLabels[tr.state as keyof typeof stateLabels] ?? tr.state) + ' (' + tr.state + ')'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mono text-[11px] text-ink-secondary">区块 #{tr.blockNumber}</span>
                        <HashChip value={tr.txId} label="tx" />
                      </div>
                    </div>

                    {archived || expired ? (
                      <div className="handoff-endpoints" aria-label="交接双方">
                        <span>{orgName(tr.fromMSP)}</span>
                        <ArrowRight size={15} aria-label="转交至"/>
                        <span>{orgName(tr.toMSP)}</span>
                      </div>
                    ) : <TransferRoute tr={tr}/>}
                    <div className="handoff-meta mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-ink-secondary">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>交接单号 <span className="mono">{tr.id}</span></span>
                        {tr.pack && <LifecycleBadge state={tr.pack.state} label={tr.pack.statusLabel} />}
                        {tr.pack && <span>当前持有方 {tr.pack.holderMSP}</span>}

                      </div>
                      <div className="flex items-center gap-3">
                        {!archived && !expired && <span className="mono text-xs">有效期至 {formatDateTime(tr.expiresAt)}</span>}
                        {tr.pack && (
                          <Link
                            href={`/identity?code=${encodeURIComponent(tr.pack.code)}`}
                            className="font-semibold text-brand hover:underline"
                          >
                            查看档案
                          </Link>
                        )}
                      </div>
                    </div>

                    <details className="work-disclosure handoff-receipts">
                      <summary>交接凭证与分步交易</summary>
                      {(archived || expired) && <>
                        {expired && <p className="mt-2 text-sm">到期前的链上状态　{tr.state}</p>}
                        <TransferRoute tr={tr}/>
                        <p className="mt-2 text-xs text-ink-secondary">原交接单有效期至 {formatDateTime(tr.expiresAt)}</p>
                      </>}
                      <div className="flex flex-wrap gap-2 py-2">
                        <HashChip value={tr.receiptHash} label="交接凭证" />
                      {(
                        [
                          ['创建', tr.createdTx],
                          ['发出', tr.sentTx],
                          ['签收', tr.acceptedTx],
                          ['提交', tr.committedTx],
                          ['取消', tr.cancelledTx],
                        ] as const
                      ).map(([label, tx]) => tx && <HashChip key={label} value={tx} label={label} />)}
                      </div>
                    </details>

                    {step && (
                      <div className="mt-3 flex flex-wrap items-center gap-2.5 border-t border-line pt-3">
                        {tr.state === 'SENT' && canAct && (
                          <div className="w-full space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label htmlFor={`recv-hash-${tr.id}`} className="font-semibold text-ink-secondary">
                                所收凭证 SHA-256
                              </label>
                              <button
                                type="button"
                                onClick={() => setReceivedHashes({ ...receivedHashes, [tr.id]: tr.receiptHash })}
                                className="cursor-pointer text-[11px] font-semibold text-brand hover:underline"
                              >
                                一键填入核对凭证（演示辅助）
                              </button>
                            </div>
                            <input
                              id={`recv-hash-${tr.id}`}
                              aria-label="所收凭证 SHA-256"
                              aria-invalid={Boolean(receivedHashes[tr.id]) && !recCheck.valid}
                              aria-describedby={`recv-check-${tr.id}`}
                              className="mono w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                              maxLength={64}
                              placeholder="粘贴或核对转出方提供的 64 位 SHA-256 交接凭证"
                              value={receivedHashes[tr.id] ?? ''}
                              onChange={e => setReceivedHashes({ ...receivedHashes, [tr.id]: e.target.value })}
                            />
                            <div id={`recv-check-${tr.id}`} aria-live="polite"
                              className={`text-sm font-medium ${
                                recCheck.valid
                                  ? 'text-success'
                                  : receivedHashes[tr.id]
                                    ? 'text-danger'
                                    : 'text-ink-muted'
                              }`}
                            >
                              {recCheck.message}
                            </div>
                          </div>
                        )}
                        {canAct && <button
                          type="button"
                          disabled={blocked || (tr.state === 'SENT' && !recCheck.valid)}
                          onClick={() => void actOnTransfer(step, tr)}
                          className="work-primary"
                        >
                          {step.label}
                        </button>}
                        {(sender || (tr.state !== 'CREATED' && receiver)) && <button
                          type="button"
                          disabled={blocked}
                          onClick={() => void actOnTransfer(cancelStep, tr)}
                          className="work-secondary"
                        >
                          取消交接
                        </button>}
                        {!canAct && (
                          <span className="text-sm text-ink-secondary">
                            {expired && <>有效期至 {formatDateTime(tr.expiresAt)}。 </>}
                            {expired && !sender && tr.state === 'CREATED' ? '草稿已过期，请由转出方取消。' :
                              issue || `等待 ${tr.state === 'CREATED' ? tr.fromMSP : tr.toMSP} 的交接保管员操作`}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <PaginationBar page={activePage} totalPages={totalPages} totalItems={filtered.length} onPageChange={setPage} />
        </div>


    </div>
  );
}
