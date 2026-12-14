'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Eye,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { scanRequestId } from '@/lib/scan-request-id';
import { submitWithReceipt } from '@/lib/commands';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { useIdentity } from '@/components/IdentityProvider';
import {
  HashChip,
  OrgBadge,
  OverviewLoadNotice,
  PageBanner,
  QualityBadge,
  SectionHeader,
  TxResultBanner,
} from '@/components/Badges';
import { PagedRecords, PaginationBar, SlideDrawer } from '@/components/Visuals';
import { ApprovalRingProgress, WindowCountdownBar } from './ApprovalProgress';
import { formatDateTime, orgName, type BatteryAssetView, type PolicyData } from '@/lib/types';
import { useListMotion } from '@/components/useListMotion';
import { useOverview } from '@/lib/use-overview';

interface ReleaseRecord {
  id: string;
  packId: string;
  snapshotHash: string;
  policyVersion: number;
  requiredOrgs: string[];
  approvals: { msp: string; actorId: string; digest: string; at: string }[];
  risk: {
    id: string;
    modelVersion: string;
    level: string;
    evidenceHash: string;
    issuedAt: string;
    expiresAt: string;
    signerId: string;
  };
  riskReview?: { missingMeasurements: number; qualityRules: string[]; operationRules: string[] } | null;
  state: string;
  expiresAt: string;
  txId: string;
}

function releaseTask(rel: ReleaseRecord, policyVersion: number) {
  const application = Date.parse(rel.expiresAt);
  const risk = Date.parse(rel.risk?.expiresAt);
  const deadline = Math.min(application, risk);
  const signatures = new Map(rel.approvals.map(a => [a.msp, a]));
  let state = rel.state;
  if (state === 'PENDING' && !Number.isFinite(deadline)) state = 'UNCONFIRMED';
  if (state === 'PENDING' && rel.policyVersion !== policyVersion) state = 'STALE_APPROVAL';
  return {
    ...rel, deadline, riskFirst: risk < application, signatures, state,
    missing: rel.requiredOrgs.filter(org => !signatures.has(org)),
  };
}
type ReleaseTask = ReturnType<typeof releaseTask>;

function SignatureList({rel}: {rel:ReleaseTask}) {
  return (
    <div className="approval-signatures">
      {rel.requiredOrgs.map(org => {
        const sig = rel.signatures.get(org);
        return (
          <div
            key={org} data-signed={!!sig}
          >
            {sig ? <CheckCircle2 size={17} aria-label="已审批"/> : <span className="await-signature"/>}
            <div>
              <strong title={org}>{orgName(org)}</strong>
              <span>{sig ? formatDateTime(sig.at) : rel.state === 'EXPIRED' ? '过期未签' : rel.state === 'PENDING' ? '待审批' : '未见签章'}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function statusLabel(state:string) {
  switch (state) {
    case 'COMPLETED': return '已批准放行';
    case 'EXPIRED': return '已过期';
    case 'PENDING': return '待联合审批';
    case 'UNCONFIRMED': return '有效期待核对';
    case 'STALE_APPROVAL': return '策略已变更';
    default: return '状态待核对';
  }
}

const RISK_RULE_LABELS: Record<string, string> = {
  MISSING_MEASUREMENT: '量测记录缺少必要字段',
  VOLTAGE_OUTSIDE_DEMO_RULE: '电压超出演示规则范围',
  TEST_TEMPERATURE_OUTSIDE_REFERENCE: '测试温度超出参考范围',
  NO_MATCHING_REFERENCE_MODEL: '没有匹配该材料、型号和工况的参考模型',
  STATISTICAL_OUTLIER: '量测值偏离参考样本',
  HIGH_FREQUENCY: '近期操作频率过高',
  HIGH_REJECTION_RATIO: '近期操作拒绝比例过高',
  REPEATED_REPORT_REVERSAL: '近期质检结论反复变更',
  FAST_APPROVAL_CLUSTER: '近期多次极速审批',
  CYCLIC_APPROVAL_RELATIONSHIP: '近期跨组织审批形成闭环',
};

interface ReleaseIssue {
  kind: 'BATCH' | BatteryAssetView['type'];
  subject: string;
  reason: string;
}
type ReleasePack = BatteryAssetView & {releaseBlockers:string[]; releaseIssues?: ReleaseIssue[]};

const issueKinds = { BATCH:'批次', CELL:'电芯', MODULE:'模组', PACK:'电池包' };

function PackReadiness({pack}:{pack:ReleasePack}) {
  const reasons = pack.releaseBlockers;
  const items = pack.releaseIssues ?? [];
  const retry = reasons.some(reason => reason.includes('复检'));
  const assembly = reasons.some(reason => reason.includes('装配') || reason === '缺少电芯');
  const detail = items.filter(item => item.subject && issueKinds[item.kind] && reasons.includes(item.reason));
  const other = reasons.filter(reason => !detail.some(item => item.reason === reason));
  const groups = new Map<string, {kind:ReleaseIssue['kind']; subject:string; reasons:string[]}>();
  for (const {kind, subject, reason} of detail) {
    const key = kind+':'+subject;
    const row = groups.get(key) ?? {kind, subject, reasons:[]};
    if (!row.reasons.includes(reason)) row.reasons.push(reason);
    groups.set(key, row);
  }
  const hints = [];
  if (assembly) hints.push('请装配员核对组件');
  if (retry) hints.push('请检测员处理待签发的复检');
  if (other.some(reason => reason.includes('质检')) ||
      [...groups.values()].some(row => row.reasons.some(r => r.includes('质检')) && !row.reasons.some(r => r.includes('复检'))))
    hints.push('请检测机构核对未通过的报告');
  return <li className="grid min-w-0 gap-1 py-3 sm:grid-cols-[minmax(0,30%)_minmax(0,1fr)] sm:gap-4">
    <strong className="break-all font-mono">{pack.id}</strong>
    <div className="min-w-0 space-y-1">
      {!!other.length && <p className="text-ink">{other.join('、')}</p>}
      {detail.length > 0 && <PagedRecords items={[...groups.values()]} size={4} label={pack.id + ' 原因分页'}>
        {rows => <ul className="text-sm text-ink-secondary">{rows.map(item => (
          <li key={item.kind+':'+item.subject} className="grid grid-cols-[3.5em_minmax(0,1fr)] items-baseline gap-x-2 py-1 sm:grid-cols-[4em_minmax(0,1fr)_minmax(0,1fr)]">
            <span className="font-semibold">{issueKinds[item.kind]}</span>
            <span className="mono break-all">{item.subject}</span>
            <span className="col-start-2 text-ink sm:col-start-auto">{item.reasons.join('、')}</span>
          </li>
        ))}</ul>}
      </PagedRecords>}
      {!!hints.length && <p className="text-sm text-teal">{hints.join('，')}</p>}
    </div>
  </li>;
}

interface ApprovalsPayload {
  currentPolicy: PolicyData;
  releases: ReleaseRecord[];
  packs: ReleasePack[];
}

interface RiskFindings {
  measurements:{assetId:string; modelVersion:string; score:number|null; reasons:string[]}[];
  operationRules:string[]; missingRecords:string[];
}

function FindingSummary({findings}: {findings: RiskFindings}) {
  return <div className="space-y-2 p-3">
    <p>已有关联量测 {findings.measurements.length} 颗 · 整条记录缺失 {findings.missingRecords.length} 颗</p>
    {findings.measurements.map(m => <div key={m.assetId} className="border-l-2 border-teal/40 pl-2">
      <strong className="break-all font-mono">{m.assetId}</strong> · {m.modelVersion} · 模型分数 {m.score?.toFixed(4) ?? '无分数'}
      <div>{m.reasons.map(reason => RISK_RULE_LABELS[reason] ?? reason).join('、') || '无复核标记'}</div>
    </div>)}
    {findings.missingRecords.length > 0 && <p>与快照比对缺测 · {findings.missingRecords.join('、')}</p>}
    <p>同期机构行为 · {findings.operationRules.map(r => RISK_RULE_LABELS[r] ?? r).join('、') || '未命中'}</p>
  </div>;
}

const QUALITY_ISSUES: Record<string,string> = {INSPECTION:'最新质检未通过', EMPTY_ASSEMBLY:'装配为空', NO_CELLS:'缺少电芯',
  TERMINAL:'组件已退役或已处理', RETEST_PENDING:'有待完成复检', BATCH_QUALITY:'批次质检未通过'};

interface Verification {
  releaseWindowOpen:boolean; packReady:boolean; policyOrgsMatch:boolean;
  issuedFindings: RiskFindings|null; currentAnalysis: RiskFindings|null;
  qualityIssues:{subject:string; code:string}[]|null;
  checkedAt: string; evidenceDigest: string; signature: string; sameSnapshot: boolean;
  samePolicy: boolean; boundToRequest: boolean; validTime: boolean; missingOrgs: string[];
  components: { id: string; type: string; quality: string; inspectionVersion: number }[];
}

// This panel belongs to one verified snapshot. A fresh review unmounts it,
// so a late comparison cannot be displayed against different evidence.
function CurrentAnalysis({url, available}: {url:string; available:boolean}) {
  const [result, setResult] = useState<Verification | 'loading' | 'error' | null>(null);
  async function compare() {
    if (!available || result === 'loading') return;
    setResult('loading');
    try {
      const response = await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      if (!response.ok) throw new Error('REANALYSIS_FAILED');
      setResult(await response.json());
    } catch { setResult('error'); }
  }
  return <>
    {available && <button type="button" className="my-3 rounded border px-3 py-2 text-brand" disabled={result === 'loading'}
      onClick={compare}>{result === 'loading' ? '正在核对最新量测与行为…' : '用当前数据重新分析'}</button>}
    {result === 'error' && <p role="alert">当前数据重新分析失败，请刷新核对申请权限与风控服务。</p>}
    {typeof result === 'object' && result?.currentAnalysis && <details open className="work-disclosure">
      <summary>当前重新分析 · {formatDateTime(result.checkedAt)}</summary>
      <FindingSummary findings={result.currentAnalysis}/><p>本次读取不签发风险凭证。</p></details>}
  </>;
}

function ReleaseVerification({releaseId, actor}: {releaseId: string; actor: string}) {
  const url = '/api/bff/releases?review=' + encodeURIComponent(releaseId);
  const {data, error, loading, load} = useOverview<Verification>(url,actor);
  if (error === 403) return <p role="status" className="text-sm text-ink-secondary">
    核验范围已变化，以下为申请时留存的依据。
  </p>;
  return <section className="rounded-xl border border-teal/30 bg-white p-4">
    <div className="flex items-center justify-between"><h3 className="text-base font-semibold">放行证据核验</h3>
      <button type="button" disabled={loading} onClick={load}>重新核验</button></div>
    {loading ? <p role="status">正在读取账本与签发记录…</p> : error !== null ?
      <p role="alert">证据读取失败，请重试。</p> : data &&
      <><p className="mt-2 text-ink-secondary">{formatDateTime(data.checkedAt)} · 当前账本</p>
        <dl className="my-3 grid grid-cols-2 gap-2">
          <dt>签名（按当前受信密钥）</dt><dd>{data.signature === 'verified' ? '已验真' : '未通过'}</dd>
          <dt>签发时原始证据</dt><dd>{data.evidenceDigest === 'verified' ? '哈希复算一致' : data.evidenceDigest === 'unavailable' ? '旧记录缺原包' : '摘要不一致'}</dd>
          <dt>申请与资产绑定</dt><dd>{data.boundToRequest ? '相符' : '不符'}</dd>
          <dt>签发快照与当前组件</dt><dd>{data.sameSnapshot ? '一致' : '已变化'}</dd>
          <dt>申请窗口</dt><dd>{data.releaseWindowOpen ? '可受理' : '已结束或已过期'}</dd>
          <dt>PACK 持有方与生命周期</dt><dd>{data.packReady ? '符合放行前提' : '当前不满足放行前提'}</dd>
          <dt>必需审批机构与当前策略</dt><dd>{data.policyOrgsMatch ? '一致' : '需重新核对'}</dd>
          <dt>安全策略</dt><dd>{data.samePolicy ? '同一版本' : '版本已变化'}</dd>
          <dt>风险凭证时效</dt><dd>{data.validTime ? '有效期内' : '不在有效期内'}</dd>
        </dl>
        <div className="mb-3 rounded-lg bg-slate-50 p-3">
          <strong>当前质量门禁预检</strong>
          <p>{data.qualityIssues === null ? '申请范围已变化，详情不可读' : data.qualityIssues.length ? '存在质量阻断' : '当前检查未发现阻断'}</p>
          {data.qualityIssues?.map(i => <p key={i.subject+i.code}>{i.subject} · {QUALITY_ISSUES[i.code] ?? i.code}</p>)}
        </div>
        <details className="work-disclosure"><summary>签发时的量测与行为依据</summary>{data.issuedFindings ?
          <FindingSummary findings={data.issuedFindings}/> : <p>缺少可核验的原始证据，或签发快照未匹配。</p>}</details>
        <CurrentAnalysis url={url} available={data.sameSnapshot && data.samePolicy}/>
        <p>尚缺审批 · {data.missingOrgs.join('、') || '机构已齐'}</p>
        <details className="work-disclosure mt-2"><summary>当前组件及质检版本（{data.components.length}）</summary>
          <PagedRecords items={data.components} label="放行组件分页">
            {items => items.map(a => <p key={a.id} className="mt-1 break-all font-mono">{a.id} · {a.quality} · v{a.inspectionVersion}</p>)}
          </PagedRecords></details></>}
  </section>;
}

export default function ApprovalsPage() {
  const { actor, switching } = useIdentity();
  const { data, loading, error, load } = useOverview<ApprovalsPayload>('/api/bff/releases', switching ? undefined : actor?.name);
  const [now, setNow] = useState(() => Date.now());
  const releaseRows = useListMotion<HTMLDivElement>();
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'COMPLETED' | 'EXPIRED'>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 5;
  const [preferredPackId, setPreferredPackId] = useState('');
  const eligible = (data?.packs ?? []).filter(p => p.holderMSP === actor?.mspId && p.state === 'ASSEMBLED' && p.releaseBlockers?.length === 0);
  const blockedPacks = (data?.packs ?? []).filter(p => p.holderMSP === actor?.mspId &&
    ['ASSEMBLED','REGISTERED'].includes(p.state) && p.releaseBlockers?.length &&
    !p.releaseBlockers.includes('已有有效审批申请'))
    .sort((a,b) => Number(b.state === 'ASSEMBLED') - Number(a.state === 'ASSEMBLED'));
  const selectedPackId = (preferredPackId ? eligible.find(p => p.id === preferredPackId) : eligible[0])?.id ?? '';
  const [drawerReleaseId, setDrawerReleaseId] = useState<string | null>(null);
  const tasks = React.useMemo(() => data?.releases
    .filter(r => actor?.role === 'release' || (actor?.role === 'approver' && r.requiredOrgs.includes(actor.mspId)))
    .map(rel => releaseTask(rel, data.currentPolicy.version)) ?? [], [actor, data]);
  const allReleases = tasks.map(task => task.state === 'PENDING' && task.deadline <= now
    ? {...task, state:'EXPIRED'} : task);
  const drawerRelease = allReleases.find(release => release.id === drawerReleaseId);
  const releaseRole = actor?.role === 'release' && actor.mspId === 'PackOrgMSP';
  const command = useCommandReceipt({ data, load, unavailable: loading || switching || error !== null });
  const { busy, blocked: unavailable, refresh } = command;

  function requestRelease(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPackId || unavailable || !releaseRole) return;
    const id = `ui-rel-${scanRequestId()}`;
    return command.submit(() => submitWithReceipt('release-request', actor, {id, packId: selectedPackId}, {
      success: `放行申请 ${id} 已上链创建，并绑定服务端签名风险凭证`,
      failure: '放行申请未完成，请核对审批记录。',
      forbidden: '当前岗位无权申请放行',
    }), { visible: fresh => fresh.releases.some(row => row.id === id) });
  }

  function releaseAction(resource: 'release-approvals' | 'release-finalizations', release: ReleaseTask, attemptedAt: number) {
    if (!actor || unavailable || release.state !== 'PENDING' || !(release.deadline > attemptedAt)) return;
    if (resource === 'release-approvals' ? !mayApprove(release) : !mayFinalize(release)) return;
    const releasedCode = resource === 'release-finalizations' ? packMap.get(release.packId)?.code : undefined;
    return command.submit(() => submitWithReceipt(`commands/${resource}`, actor, {data: {id: release.id}}, {
      success: resource === 'release-approvals' ? `已代表 ${actor.mspId} 签署批准` : `${release.packId} 已放行，下一步由 PACK 企业的运维岗登记装车`,
      failure: '审批或放行未完成，请核对审批记录。',
      forbidden: '当前岗位无权执行该操作',
    }), {
      nextHref: releasedCode ? `/identity?code=${encodeURIComponent(releasedCode)}` : undefined,
      nextLabel: releasedCode ? '查看已放行 PACK 的生命周期档案' : undefined,
      visible: fresh => {
        const row = fresh.releases.find(r => r.id === release.id);
        return !row || row.state !== 'PENDING' ||
          (resource === 'release-approvals' && row.approvals.some(a => a.msp === actor.mspId));
      },
    });
  }

  // Keep history accessible without pushing current tasks onto a later page.
  const completedPacks = new Set(allReleases.filter(r => r.state === 'COMPLETED').map(r => r.packId));
  const filteredReleases = allReleases.filter(r => statusFilter === 'ALL' || r.state === statusFilter)
    .sort((a,b) => Number(b.state === 'PENDING') - Number(a.state === 'PENDING'));
  const totalPages = Math.max(1, Math.ceil(filteredReleases.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedReleases = filteredReleases.slice((safePage - 1) * pageSize, safePage * pageSize);

  const packMap = new Map((data?.packs ?? []).map(p => [p.id, p]));
  function mayApprove(release: ReleaseTask) {
    return actor?.role === 'approver' && release.missing.includes(actor.mspId);
  }
  function finalizationIssue(release: ReleaseTask) {
    const pack = packMap.get(release.packId);
    if (!pack || !Array.isArray(pack.releaseBlockers)) return '请刷新核对当前放行条件';
    // The pending request blocks a second application, but not its own finalization.
    return pack.releaseBlockers.filter(reason => reason !== '已有有效审批申请').join('、');
  }
  function mayFinalize(release: ReleaseTask) {
    const pack = packMap.get(release.packId);
    return releaseRole && release.requiredOrgs.length > 0 && !release.missing.length &&
      pack?.holderMSP === 'PackOrgMSP' && pack.state === 'ASSEMBLED' &&
      pack.quality === 'QC_PASSED' && !pack.retestPending && !finalizationIssue(release);
  }
  const drawerPack = drawerRelease && packMap.get(drawerRelease.packId);
  // Approvers receive only assigned tasks, not the PACK inventory. The API rechecks custody.
  const canReview = drawerRelease && actor && (
    (releaseRole && drawerPack?.holderMSP === actor.mspId) ||
    (actor.role === 'approver' && drawerRelease.requiredOrgs.includes(actor.mspId) &&
      drawerRelease.state === 'PENDING')
  );
  const pending = allReleases.filter(r => r.state === 'PENDING');
  const pendingCount = pending.length;
  const waitingForUs = pending.filter(r => actor && r.missing.includes(actor.mspId)).length;
  // A hidden countdown only needs to wake up at the next actual expiry.
  let nextTick = pagedReleases.some(r => r.state === 'PENDING') ? now + 1000 : Infinity;
  for (const r of pending) nextTick = Math.min(nextTick, r.deadline);
  useEffect(() => {
    if (!Number.isFinite(nextTick)) return;
    const delay = Math.min(nextTick, now + 2_147_483_647) - Date.now();
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, delay));
    return () => clearTimeout(timer);
  }, [nextTick, now]);

  const completedCount = allReleases.filter(r => r.state === 'COMPLETED').length;

  return (
    <div className="space-y-5">
      <PageBanner
        title="联合审批"
        right={
          <div className="flex items-center gap-2">
            <button
              onClick={refresh}
              disabled={loading || busy}
              className="work-secondary"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        }
      />

      <OverviewLoadNotice loading={loading} error={error} hasData={Boolean(data)} onRetry={refresh} />
      {data && <>
      <section className="card-surface approval-summary">
        <div>
          <h2>{pendingCount ? '待会签申请 ' + pendingCount + ' 笔' : '当前无待会签申请'}</h2>
          {actor?.role === 'approver' && pendingCount>0 && <p>其中 {waitingForUs} 笔待本机构审批</p>}
        </div>
        <dl>
          <div><dt>可见申请</dt><dd>{allReleases.length}</dd></div>
          <div><dt>已放行</dt><dd>{completedCount}</dd></div>
          <div><dt>生效策略</dt><dd>v{data.currentPolicy.version}</dd></div>
        </dl>
        {allReleases.length > 0 && <details className="work-disclosure release-policy">
          <summary>查看会签机构与放行条件</summary>
          <div className="flex flex-wrap items-center gap-2 py-2">
            <span>常规会签</span>{data.currentPolicy.requiredOrgs.map(o => <OrgBadge key={o} mspId={o}/>)}
          </div>
          <p className="mb-3">高风险追加复核由{data.currentPolicy.highRiskOrgs.filter(o=>!data.currentPolicy.requiredOrgs.includes(o)).map(orgName).join('、') || '原会签机构'}负责。放行前还需核对电芯最新质检结果。</p>
        </details>}
      </section>
      <TxResultBanner {...command.banner} />

      {releaseRole && !eligible.length && !blockedPacks.length && !pendingCount &&
        <p className="card-surface p-4 text-sm text-ink-secondary">当前没有由本企业持有、可发起放行的电池包。请先核对装配和交接记录。</p>}
      {releaseRole && (eligible.length > 0 || blockedPacks.length > 0) && (
        <details className="task-compose work-disclosure card-surface" open={!eligible.length}>
          <summary><span>{eligible.length ? '发起 PACK 放行申请' : '核对放行条件'}</span>
            <small>{eligible.length ? eligible.length+' 个电池包可申请' : '暂无可申请的电池包，可查看原因'}</small></summary>
          <form onSubmit={requestRelease} className="release-form">
            {eligible.length > 0 && <><div>
              <label htmlFor="release-pack" className="mb-1 block font-semibold text-ink-secondary">选择电池包</label>
              <select id="release-pack" disabled={busy || loading}
                value={selectedPackId}
                onChange={e => setPreferredPackId(e.target.value)}
                className="mono w-full rounded-lg border border-[#dce4ee] bg-white px-3 py-2 text-xs"
              >
                {!selectedPackId && <option value="" disabled>{eligible.length ? '请重新选择可放行的电池包' : '暂无满足条件的 PACK'}</option>}
                {eligible.map(p => (
                  <option key={p.id} value={p.id}>{p.id} · 已装配 · 质检合格</option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={unavailable || !selectedPackId}
              title={selectedPackId ? '提交放行申请' : '仅已装配 (ASSEMBLED) 状态的电池包可发起放行'}
              className="work-primary w-full"
            >
              {busy ? '风控评估与链码提交中...' : selectedPackId ? '签发凭证并提交申请' : '所选电池包当前状态不可放行'}
            </button></>}
            {blockedPacks.length > 0 && (
              <details className="work-disclosure col-span-full" open={!eligible.length}>
                <summary className="text-brand">待处理的电池包（{blockedPacks.length}）</summary>
                <PagedRecords items={blockedPacks} label="不可用电池包分页" size={4}>
                  {items => <ul className="mt-2 divide-y divide-line">
                    {items.map(p => <PackReadiness key={p.id} pack={p} />)}
                  </ul>}
                </PagedRecords>
              </details>
            )}
          </form>
        </details>
      )}
      <div id="approval-inbox" className="card-surface p-5">
          <SectionHeader
            title="审批任务"
            subtitle={!allReleases.length ? '暂无放行申请，下方为当前生效的放行条件。'
              : statusFilter === 'ALL' && pendingCount < allReleases.length
                ? (pendingCount ? '待会签申请已排在历史记录前。' : '以下为历史记录，无需再次会签。') : undefined}
            icon={<ClipboardCheck className="h-4 w-4 text-[#2563EB]" />}
            action={allReleases.length > 0 &&
              <div role="group" aria-label="筛选审批任务" className="approval-filters">
                {(['ALL', 'PENDING', 'COMPLETED', 'EXPIRED'] as const).map(st => (
                  <button
                    key={st}
                    aria-pressed={statusFilter === st}
                    onClick={() => {
                      setStatusFilter(st);
                      setPage(1);
                    }}
                  >
                    {st === 'ALL' ? '全部' : st === 'PENDING' ? '待审批' : st === 'EXPIRED' ? '已过期' : '已放行'}
                  </button>
                ))}
              </div>
            }
          />

          {pagedReleases.length === 0 ? (
            allReleases.length > 0 && statusFilter !== 'ALL' ? (
              <div className="work-filter-empty" role="status">
                该筛选条件下暂无放行申请
                <button type="button" onClick={() => { setStatusFilter('ALL'); setPage(1); }}>查看全部申请</button>
              </div>
            ) : (
              <dl className="grid gap-4 border-t border-line pt-4 text-sm md:grid-cols-2">
                <div>
                  <dt className="font-semibold">常规会签</dt>
                  <dd className="mt-2 flex flex-wrap gap-2">{data.currentPolicy.requiredOrgs.map(org => <OrgBadge key={org} mspId={org}/>)}</dd>
                </div>
                <div>
                  <dt className="font-semibold">高风险会签</dt>
                  <dd className="mt-2 flex flex-wrap gap-2">{data.currentPolicy.highRiskOrgs.map(org => <OrgBadge key={org} mspId={org}/>)}</dd>
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg bg-slate-50 px-4 py-3 text-ink-secondary md:col-span-2">
                  <dt>放行前核对最新质检结果</dt>
                  <dd>风险凭证有效期 {data.currentPolicy.maxRiskSeconds} 秒</dd>
                  <dd>会签窗口 {data.currentPolicy.releaseSeconds} 秒</dd>
                </div>
              </dl>
            )
          ) : (
            <div ref={releaseRows} className="task-rows">
              {pagedReleases.map(rel => {
                const { state, deadline, riskFirst, missing } = rel;
                const pack = packMap.get(rel.packId);
                const isHighRisk = rel.risk?.level === 'HIGH';
                return (
                  <div key={rel.id} data-row-key={rel.id} className="approval-record" data-status={state}>
                    <div className="approval-main flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        {state === 'PENDING' && <ApprovalRingProgress approved={rel.requiredOrgs.length-missing.length} required={rel.requiredOrgs.length} />}
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="mono text-base text-ink">{rel.packId}</strong>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              state === 'COMPLETED'
                                ? 'bg-[#159B76]/15 text-[#159B76]'
                                : state === 'EXPIRED' ? 'bg-[#DC5353]/12 text-[#DC5353]' : 'bg-[#D99A2B]/15 text-[#b07612]'
                            }`}
                          >
                            {statusLabel(state)}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              isHighRisk ? 'bg-[#DC5353]/12 text-[#DC5353]' : 'bg-[#2563EB]/10 text-[#2563EB]'
                            }`}
                          >
                            {rel.risk?.level==='HIGH'?'高风险':rel.risk?.level==='LOW'?'低风险':rel.risk?.level==='MEDIUM'?'中风险':'风险等级 '+(rel.risk?.level??'未知')}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDrawerReleaseId(rel.id)}
                        className="work-secondary"
                      >
                        <Eye size={16} />
                        核对放行依据
                      </button>
                    </div>

                    {state === 'PENDING' && <WindowCountdownBar
                      deadline={deadline} riskFirst={riskFirst} now={now}
                      windowSeconds={riskFirst ? data.currentPolicy.maxRiskSeconds : data.currentPolicy.releaseSeconds}
                    />}
                    {state === 'UNCONFIRMED' && <p className="mt-2 text-sm text-[#955a0c]">
                      申请或风险凭证的有效期不完整，请刷新后再核对。
                    </p>}

                    <div className="approval-meta mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[#64748B]">
                      <span>
                        申请编号 <span className="mono">{rel.id}</span>
                      </span>
                      {state === 'PENDING' && <strong className="text-teal">{missing.length
                        ? '待' + missing.map(orgName).join('、') + '会签' : '会签齐备，待最终放行'}</strong>}
                      {pack && state === 'PENDING' && <QualityBadge quality={pack.quality} pending={pack.retestPending} />}
                      <span className="mono">策略 v{rel.policyVersion}</span>
                      {rel.txId && <HashChip value={rel.txId} label="tx" />}
                    </div>

                    {state === 'PENDING' ? <SignatureList rel={rel}/> : (
                      <details className="work-disclosure approval-history">
                        <summary>会签记录（{rel.requiredOrgs.length-missing.length}/{rel.requiredOrgs.length}）</summary>
                        <SignatureList rel={rel}/>
                      </details>
                    )}

                    {(state === 'STALE_APPROVAL' || state === 'EXPIRED') && <p className="mt-3 text-sm text-ink-secondary">
                      {state === 'EXPIRED' ? '申请或风险凭证已过期。' : '原会签策略已变更。'}
                      {completedPacks.has(rel.packId) ? '该包已有放行记录，本单仅供查阅。'
                        : pending.some(row => row.packId === rel.packId) ? '该包已有有效申请，请查看当前待办。'
                        : releaseRole && eligible.some(row => row.id === rel.packId) ? '如仍需放行，可重新发起申请。'
                        : '本单仅供查阅。'}
                    </p>}
                    {state === 'PENDING' && (() => {
                      const alreadySigned = actor && rel.signatures.has(actor.mspId);
                      const canApprove = mayApprove(rel);
                      const canFinalize = mayFinalize(rel);
                      const allApproved = missing.length === 0;
                      const approveHint = alreadySigned ? '本组织已完成审批' : '等待所需组织会签';
                      return (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#dce4ee] pt-3">
                          {actor && canApprove && <button
                            type="button"
                            disabled={unavailable}
                            title="签署本组织审批"
                            onClick={() => void releaseAction('release-approvals', rel, Date.now())}
                            className="work-primary"
                          >
                            {`以 ${actor.name} 批准`}
                          </button>}
                          {canFinalize && <button
                            type="button"
                            disabled={unavailable}
                            title="全部会签已齐备"
                            onClick={() => void releaseAction('release-finalizations', rel, Date.now())}
                            className="work-primary"
                          >
                            执行最终放行
                          </button>}
                          {!canApprove && !canFinalize && (
                            <span className="text-sm text-ink-secondary">
                              {allApproved ? releaseRole ? finalizationIssue(rel) || '请核对电池包持有方和当前状态' : '会签已齐备，等待装配企业最终放行' : approveHint}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}

          <PaginationBar page={safePage} totalPages={totalPages} totalItems={filteredReleases.length} onPageChange={setPage} />
      </div>

      {/* 核对放行依据抽屉 */}
      <SlideDrawer
        open={Boolean(drawerRelease)}
        onClose={() => setDrawerReleaseId(null)}
        title={drawerRelease ? `放行审批详情 · ${drawerRelease.id}` : ''}
        subtitle={drawerRelease ? `目标 PACK：${drawerRelease.packId}` : undefined}
      >
        {drawerRelease && (
          <div className="space-y-4 text-xs">
            {actor && canReview ? (
              <ReleaseVerification key={actor.name + drawerRelease.id} releaseId={drawerRelease.id} actor={actor.name} />
            ) : (
              <section className="release-archive">
                <h3>放行存证</h3>
                <p>{drawerPack?.holderMSP && <>当前持有方为{orgName(drawerPack.holderMSP)}。</>}以下为申请时的快照、风险凭证和签章记录。</p>
              </section>
            )}
            <div className="release-facts subtle-surface space-y-2 p-4">
              <div className="flex justify-between">
                <span className="text-[#64748B]">放行单号</span>
                <span className="mono font-bold">{drawerRelease.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">审批状态</span>
                <span className="font-bold">{statusLabel(drawerRelease.state)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">申请有效期至</span>
                <span className="mono">{formatDateTime(drawerRelease.expiresAt)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">风险凭证有效期至</span>
                <span className="mono">{formatDateTime(drawerRelease.risk?.expiresAt)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">快照摘要</span>
                <HashChip value={drawerRelease.snapshotHash} />
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">策略版本</span>
                <span className="mono font-semibold">v{drawerRelease.policyVersion}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">AI 风险凭证</span>
                <span className="mono font-semibold">
                  {drawerRelease.risk?.id ?? '暂无记录'}
                  {drawerRelease.risk && <small className="block text-ink-secondary">{drawerRelease.risk.level} · {drawerRelease.risk.modelVersion}</small>}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#64748B]">Fabric 交易</span>
                {drawerRelease.txId ? <HashChip value={drawerRelease.txId} /> : '未读取'}
              </div>
            </div>

            <div className="subtle-surface space-y-2 p-4">
              <div className="font-bold text-[#172B3A]">签发时辅助摘要</div>
              <p className="text-ink-secondary">原证据哈希覆盖资产快照摘要、质量分析与行为分析输出。单独统计的缺测数属于链下辅助记录。</p>
              {drawerRelease.riskReview ? (
                <ul className="list-disc space-y-1 pl-4">
                  {drawerRelease.riskReview.missingMeasurements > 0 && (
                    <li>{drawerRelease.riskReview.missingMeasurements} 个电芯缺少已导入的量测记录，需要独立复核</li>
                  )}
                  {drawerRelease.riskReview.qualityRules.map(rule => (
                    <li key={rule}>质量量测 · {RISK_RULE_LABELS[rule] ?? rule}</li>
                  ))}
                  {drawerRelease.riskReview.operationRules.map(rule => (
                    <li key={rule}>平台近 5 分钟的操作记录 · {RISK_RULE_LABELS[rule] ?? rule}</li>
                  ))}
                  {drawerRelease.risk?.level === 'LOW' && <li>本次评估未触发复核规则</li>}
                </ul>
              ) : (
                <p className="text-[#64748B]">该凭证未保存规则明细，无法追溯具体触发原因。</p>
              )}
            </div>

            <div>
              <div className="mb-2 font-bold text-[#172B3A]">多组织审批签章明细</div>
              <div className="space-y-2">
                {drawerRelease.approvals.length === 0 && <p className="text-ink-secondary">暂无机构签章</p>}
                {drawerRelease.approvals.map(a => (
                  <div key={a.msp} className="subtle-surface flex flex-wrap items-center justify-between gap-2 p-3">
                    <div>
                      <OrgBadge mspId={a.msp} />
                      <div className="mt-1">
                        <HashChip value={a.digest} label="签名摘要" />
                      </div>
                    </div>
                    <span className="mono text-[11px] text-[#64748B]">{formatDateTime(a.at)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/8 p-3.5 text-[11px] text-[#172B3A]">
              <div className="flex items-center gap-1.5 font-bold text-[#2563EB]">
                <ShieldAlert className="h-4 w-4" />
                链码放行判定依据
              </div>
              <p className="mt-1 text-[#64748B]">
                Go 链码逐一核验 snapshot 中所有电芯、模组与 PACK 本身的最新质检均为 <code className="mono">QC_PASSED</code>，且风险凭证未过期并与策略 v
                {drawerRelease.policyVersion} 匹配后才允许进入 <code className="mono">RELEASED</code>。
              </p>
            </div>
          </div>
        )}
      </SlideDrawer>
      </>}
    </div>
  );
}
