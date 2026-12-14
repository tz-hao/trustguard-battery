'use client';

import { QualityReview, type ReviewBatch } from '@/components/QualityReview';
import { BatchInvestigation } from '@/components/BatchInvestigation';
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Eye,
  FileLock2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useIdentity } from '@/components/IdentityProvider';
import { ReportDrawer, type ReportSummary } from '@/components/ReportDrawer';
import {
  DemoTag,
  EmptyState,
  HashChip,
  OrgBadge,
  OverviewLoadNotice,
  PageBanner,
  QualityBadge,
  SectionHeader,
  TxResultBanner,
  type CommandResultState,
} from '@/components/Badges';
import { PaginationBar } from '@/components/Visuals';
import { BatchYieldBars, MeasurementBulletGrid } from './MeasurementCharts';
import { formatDateTime, orgName, type BatteryAssetView } from '@/lib/types';

import { submitWithReceipt } from '@/lib/commands';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { inspectionIssue, type InspectionResult } from '@/lib/inspection';
import { measurementIssue } from '@/lib/measurement';
import { useExpiryClock } from '@/lib/use-expiry-clock';
import { useListMotion } from '@/components/useListMotion';
import './inspections.css';

interface MeasurementItem {
  asset_id: string;
  batch_id: string;
  chemistry: string;
  model: string;
  condition: string;
  capacity_mah: number;
  resistance_uohm: number;
  voltage_mv: number;
  temperature_c: number;
  simulation: boolean;
  sourceHash: string;
  createdAt: string;
  analysis: {
    reviewRequired: boolean;
    qualityConclusion: null;
    triggeredRules: string[];
    anomalyScore: number | null;
    referenceRange?: {count:number;features:Record<string,[number,number,number]>}|null;
    modelVersion: string;
    latencyMs: number;
  } | null;
}

interface ReportItem extends ReportSummary {
  createdAt: string;
  grants: { granteeMSP: string; expiresAt: string; revokedAt: string | null }[];
}

interface InspectionLedgerItem {
  id: string;
  assetId: string;
  version: number;
  result: string;
  reportHash: string;
  sourceHash: string;
  signerMSP: string;
  signerId: string;
  at: string;
  txId: string;
}

interface InspectionsPayload {
  riskReady: boolean;
  measurements: MeasurementItem[];
  reports: ReportItem[];
  inspections: InspectionLedgerItem[];
}

export default function InspectionsPage() {
  const { actor, switching } = useIdentity();
  if (!actor || switching) return <p role="status">正在读取检测权限…</p>;
  return <InspectionWorkspace key={actor.name} />;
}

async function readSnapshot<T>(url: string, signal?: AbortSignal): Promise<T | 401 | 403 | null> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 401 || response.status === 403) return response.status;
  return response.ok ? response.json() : null;
}

const csvFields = [
  ['capacity', '容量 (mAh)'], ['resistance', '内阻 (uOhm)'],
  ['voltage', '电压 (mV)'], ['temperature', '温度 (℃)'],
] as const;
const referenceValues = {capacity:'3000', resistance:'1500', voltage:'3300', temperature:'25'};
const outlierValues = {capacity:'2520', resistance:'2150', voltage:'3210', temperature:'28.5'};
const measurementValue = (raw: string) => raw === '' ? NaN : Number(raw);

// Center five readable ticks on the observed range. Fixed padding made a 1 μΩ
// difference smaller than a pixel even when those were the only two readings.
function measurementAxis(values: number[], singleStep: number) {
  const low = values.length ? Math.min(...values) : 0;
  const high = values.length ? Math.max(...values) : 0;
  const span = high - low;
  let step = singleStep;
  let center = low;
  if (span > 0) {
    const target = span / 2;
    const unit = 10 ** Math.floor(Math.log10(target));
    step = [1, 2, 5, 10].map(n => n * unit).find(n => n >= target) ?? target;
    center = Math.round((low + target) / step) * step;
  } else if (low > 0) {
    step = Math.min(step, low / 2);
  }
  const start = Math.max(0, center - 2 * step);
  return {
    percent: (value: number) => (value - start) / (4 * step) * 100,
    ticks: [0, 1, 2, 3, 4].map(i => Number((start + i * step).toPrecision(12))),
  };
}

function InspectionWorkspace() {
  const { actor, capabilities } = useIdentity();
  const [data, setData] = useState<InspectionsPayload | null>(null);
  const [assets, setAssets] = useState<BatteryAssetView[]>([]);
  const [reviewBatches, setReviewBatches] = useState<ReviewBatch[] | null>([]);
  const readGeneration = React.useRef(0);
  const [selectedM, setSelectedM] = useState<MeasurementItem | null>(null);
  const [plotSize, setPlotSize] = useState({width: 0, height: 0});
  const measurePlot = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect;
      setPlotSize({width, height});
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [readStatus, setReadStatus] = useState<'loading' | 'ready' | 'error' | 401 | 403>('loading');
  const loading = readStatus === 'loading';

  const [reportDrawer, setReportDrawer] = useState<ReportItem | null>(null);
  const [deniedReports, setDeniedReports] = useState<string[]>([]);
  const markDenied = useCallback((id:string) => {
    setDeniedReports(prev => prev.includes(id) ? prev : [...prev,id]);
  }, []);
  const [operation, setOperation] = useState<{kind:'import'} | {kind:'revoke'; id:string} | null>(null);
  const csvBusy = operation?.kind === 'import';

  const [banner, setBanner] = useState<CommandResultState | null>(null);
  const [rightTab, setRightTab] = useState<'sign' | 'csv'>('sign');
  // Only the first load may choose a default. A missing selection must
  // never move a drafted measurement or conclusion to another battery.
  const [targetAssetId, setTargetAssetId] = useState<string>();
  const [inspectResult, setInspectResult] = useState<InspectionResult>('QC_PASSED');
  const [assetFilter, setAssetFilter] = useState('');
  const [showUnavailable, setShowUnavailable] = useState(false);

  // Signed CSV Measurement Import State
  const [csvCellId, setCsvCellId] = useState<string>();
  const [csv, setCsv] = useState(referenceValues);

  // Filters & pagination for reports/inspections table
  const [filterResult, setFilterResult] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [tablePage, setTablePage] = useState(1);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const pageSize = 6;
  const inspectionRows = useListMotion<HTMLTableSectionElement>();

  const load = useCallback(async (signal?: AbortSignal) => {
    const generation = ++readGeneration.current;
    const [snapshot, inventory, batches] = await Promise.all([
      readSnapshot<InspectionsPayload>('/api/bff/inspections', signal).catch(() => null),
      readSnapshot<{ assets: BatteryAssetView[] }>('/api/bff/assets', signal).catch(() => null),
      readSnapshot<{ batches: ReviewBatch[] }>('/api/bff/batches', signal).catch(() => null),
    ]);
    if (signal?.aborted || generation !== readGeneration.current) return;
    setReviewBatches(batches && typeof batches !== 'number' && Array.isArray(batches.batches) ? batches.batches : null);
    if (typeof snapshot === 'number' || typeof inventory === 'number') {
      setData(null);
      setAssets([]);
      setReportDrawer(null);
      setSelectedM(null);
      setConfirmRevokeId(null);
      setReadStatus(snapshot === 401 || inventory === 401 ? 401 : 403);
      return;
    }
    if (snapshot) {
      setData(snapshot);
      setDeniedReports([]);
      setSelectedM(prev => snapshot.measurements.find(m =>
        m.asset_id === prev?.asset_id && m.sourceHash === prev?.sourceHash) ?? snapshot.measurements[0] ?? null);
    }
    if (inventory) {
      setAssets(inventory.assets);
      const available = inventory.assets.filter(a => a.state !== 'PROCESSED');
      const target = available.find(a => a.inspectionVersion === 0) ?? available[0];
      setTargetAssetId(prev => prev === undefined ? target?.id : available.some(a => a.id === prev) ? prev : '');
      const cells = inventory.assets.filter(a => a.type === 'CELL' && a.batchId);
      const first = cells.find(a => a.simulation && a.model && ['LFP', 'TERNARY'].includes(a.chemistry)) ?? cells[0];
      setCsvCellId(prev => prev === undefined ? first?.id : cells.some(cell => cell.id === prev) ? prev : '');
    }
    setReadStatus(snapshot && inventory ? 'ready' : 'error');
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // Do not start a catalogue read for a view that is already being replaced.
    queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal); });
    return () => controller.abort();
  }, [load]);

  async function revokeGrant(reportId: string, granteeMSP: string) {
    if (actionsUnavailable || revokeTarget(reportById.get(reportId)) !== granteeMSP) return;
    setOperation({kind:'revoke', id:reportId});
    setBanner(null);
    try {
      const res = await fetch(`/api/bff/reports/${encodeURIComponent(reportId)}/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ granteeMSP }),
      });
      const json = await res.json();
      if (res.ok && json.revoked) {
        setBanner({
          ok: true,
          title: `已撤回 ${granteeMSP} 对加密报告 ${reportId} 的后续解密权限（API 与独立密钥服务同步生效）`,
          requestId: json.requestId,
        });
        await load();
      } else {
        const errCode = json.code ?? `HTTP_${res.status}`;
        setBanner({
          ok: false,
          title:
            errCode === 'FORBIDDEN'
              ? `撤权权限不足（需报告签发机构 LabOrg inspector，当前 ${actor?.name ?? '—'}）`
              : `撤权请求未完成（当前 ${actor?.name ?? '—'}）`,
          errorCode: errCode,
        });
      }
    } catch {
      setBanner({ ok: false, title: '未收到撤权回执，请刷新报告台账核对授权状态。' });
    } finally {
      setOperation(null);
    }
  }

  const hasInspectionForm = !!actor && capabilities.canSubmitInspection;
  const unavailable = readStatus !== 'ready' || !!operation;
  const signing = useCommandReceipt({
    data: assets,
    unavailable,
    load: () => { setReadStatus('loading'); return load(); },
  });
  const submitting = signing.busy;

  function submitInspection(e: React.FormEvent) {
    e.preventDefault();
    const selected = signingTarget;
    if (signing.blocked || !hasInspectionForm || !selected) return;
    setBanner(null);
    const batch = inspectResult !== 'QC_PASSED' && selected.batchId;
    return signing.submit(() => submitWithReceipt('inspections', actor, {
      assetId: selected.id, result: inspectResult, expectedVersion: selected.inspectionVersion,
    }, {
      success: `已上传加密检测报告并更新链上质检结论（${inspectResult === 'QC_PASSED' ? '合格' : inspectResult === 'QC_REJECTED' ? '不合格' : '待独立复核'}）`,
      failure: '检测报告签发未完成，请核对台账。',
      forbidden: '当前岗位无权签发检测报告',
    }), {
      nextHref: batch ? `/trace?batchId=${encodeURIComponent(batch)}` : undefined,
      nextLabel: batch ? '追踪该异常批次影响的电池包' : undefined,
      visible: fresh => fresh.some(a => a.id === selected.id && a.inspectionVersion > selected.inspectionVersion),
    });
  }

  const cells = assets.filter(a => a.type === 'CELL' && a.batchId);
  const csvCell = cells.find(a => a.id === csvCellId);
  const csvRow = csvCell && {
    asset_id: csvCell.id,
    batch_id: csvCell.batchId,
    chemistry: csvCell.chemistry,
    model: csvCell.model,
    condition: '25C-1C',
    capacity_mah: measurementValue(csv.capacity),
    resistance_uohm: measurementValue(csv.resistance),
    voltage_mv: measurementValue(csv.voltage),
    temperature_c: measurementValue(csv.temperature),
  };
  const csvIssue = !cells.length ? '暂无带批次的电芯可导入。'
    : !csvRow || !csvCell?.batchId ? '所选电芯已不在当前台账，请重新选择后核对量测值。'
    : !csvCell.simulation ? '演示量测只可导入模拟电芯。' : measurementIssue(csvRow, csvCell.batchId);

  async function submitCsvMeasurement(e: React.FormEvent) {
    e.preventDefault();
    if (actionsUnavailable || !hasInspectionForm || !csvCell || !csvRow || csvIssue) return;
    setOperation({kind:'import'});
    setBanner(null);
    try {
      const res = await fetch('/api/bff/imports/measurements', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ batchId: csvCell.batchId, rows: [csvRow] }),
      });
      const json = await res.json();
      if (res.ok && json.imported) {
        setBanner({
          ok: true,
          title: `已导入 ${json.records} 条电芯量测，筛查结果以量测记录为准。`,
          requestId: json.requestId,
        });
        await load();
      } else {
        const errCode = json.code ?? `HTTP_${res.status}`;
        setBanner({
          ok: false,
          title:
            errCode === 'FORBIDDEN'
              ? `CSV 导入权限不足（需 LabOrgMSP inspector 身份，当前: ${actor?.name ?? '—'}）`
              : `CSV 导入未完成（当前: ${actor?.name ?? '—'}）`,
          errorCode: errCode,
        });
      }
    } catch {
      setBanner({ ok: false, title: '未收到量测导入回执，请先刷新核对量测记录。' });
    } finally {
      setOperation(null);
    }
  }

  const busy = submitting || !!operation;
  const actionsUnavailable = unavailable || submitting;
  const ms = data?.measurements ?? [];
  const plotted = ms.filter(m => Number.isFinite(m.capacity_mah) && Number.isFinite(m.resistance_uohm));
  const capacityAxis = measurementAxis(plotted.map(m => m.capacity_mah), 50);
  const resistanceAxis = measurementAxis(plotted.map(m => m.resistance_uohm), 75);

  const groups = new Map<string, MeasurementItem[]>();
  for (const m of plotted) {
    const key = m.capacity_mah + ':' + m.resistance_uohm;
    const items = groups.get(key);
    if (items) items.push(m);
    else groups.set(key, [m]);
  }
  function positionOf(m: MeasurementItem) {
    return {left: capacityAxis.percent(m.capacity_mah) + '%', bottom: resistanceAxis.percent(m.resistance_uohm) + '%'};
  }

  // An outlier can still compress nearby coordinates into one 28px hit area.
  // Keep a stable marker and cycle its readings, with guides at the exact value.
  const markers: {key: string; x: number; y: number; items: MeasurementItem[]; nearby: boolean}[] = [];
  for (const [key, items] of groups) {
    const x = capacityAxis.percent(items[0].capacity_mah) * plotSize.width / 100;
    const y = resistanceAxis.percent(items[0].resistance_uohm) * plotSize.height / 100;
    const overlap = plotSize.width > 0 && plotSize.height > 0
      ? markers.findIndex(point => Math.hypot(point.x - x, point.y - y) < 28)
      : -1;
    if (overlap >= 0) {
      const marker = markers[overlap];
      marker.items.push(...items);
      marker.nearby = true;
    } else {
      markers.push({key, x, y, items: [...items], nearby: false});
    }
  }
  const cursor = selectedM && plotted.includes(selectedM) ? positionOf(selectedM) : null;

  // Join inspections with measurements and reports
  const measurementByAsset = new Map(ms.map(m => [m.asset_id, m]));
  const reportById = new Map((data?.reports ?? []).map(r => [r.id, r]));
  const grantTime = useExpiryClock((data?.reports ?? []).flatMap(r=>r.grants.map(g=>g.expiresAt)));
  function hasAccess(report: ReportItem, org: string) {
    const grant = report.grants.find(g=>g.granteeMSP===org);
    return !grant || (!grant.revokedAt && Date.parse(grant.expiresAt)>grantTime);
  }
  function reportHolder(report: ReportItem) {
    if (report.assetId.startsWith('batch:')) {
      return assets.find(a=>a.batchId===report.assetId.slice(6))?.makerMSP;
    }
    return assets.find(a=>a.id===report.assetId)?.holderMSP;
  }
  function mayRead(report: ReportItem) {
    return actor && (report.ownerMSP===actor.mspId || reportHolder(report)===actor.mspId) &&
      hasAccess(report,actor.mspId);
  }
  function revokeTarget(report?: ReportItem) {
    if (!report || !hasInspectionForm || report.ownerMSP!==actor.mspId) return;
    const holder = reportHolder(report);
    return holder && holder!==report.ownerMSP && hasAccess(report,holder) ? holder : undefined;
  }
  const activeReport = reportDrawer && reportById.get(reportDrawer.id);
  const visibleReport = activeReport && mayRead(activeReport) ? activeReport : null;

  const assetQuery = assetFilter.trim().toLowerCase();
  const inspectionCandidates = assets
    .filter(a => !assetQuery || [a.id, a.code, a.batchId].some(value => value?.toLowerCase().includes(assetQuery)))
    .map(asset => ({asset, reason:inspectionIssue(asset, inspectResult)?.reason}))
    .filter(row => showUnavailable || !row.reason);
  const signingTarget = inspectionCandidates.find(row => row.asset.id === targetAssetId && !row.reason)?.asset;
  const mergedInspections = (data?.inspections ?? []).filter(ins => {
    if (filterResult && ins.result !== filterResult) return false;
    if (filterSearch.trim()) {
      const q = filterSearch.trim().toLowerCase();
      const m = measurementByAsset.get(ins.assetId);
      const hay = `${ins.id} ${ins.assetId} ${m?.batch_id ?? ''} ${ins.signerMSP}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(mergedInspections.length / pageSize));
  const currentPage = Math.min(tablePage, totalPages);
  const pagedInspections = mergedInspections.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  function showPage(page: number) {
    setConfirmRevokeId(null);
    setTablePage(page);
  }

  const assessed = ms.filter(m => m.analysis).length;
  const outlierCount = ms.filter(m => m.analysis?.reviewRequired).length;

  const analysis = selectedM?.analysis;
  const official = selectedM && assets.find(asset => asset.id === selectedM.asset_id);
  if (typeof readStatus === 'number') {
    return <OverviewLoadNotice loading={false} error={readStatus} hasData={false} onRetry={() => void load()} />;
  }
  const measurementDetail = selectedM && (
    <section key={selectedM.sourceHash + selectedM.asset_id}
      className={'measurement-detail workspace-panel-in ' + (hasInspectionForm ? 'card-surface p-5 xl:col-span-12' : 'subtle-surface p-4')}
      aria-label="当前量测依据">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="mono text-base font-bold" aria-live="polite">{selectedM.asset_id}</h3>
          <p>批次 {selectedM.batch_id} · {selectedM.chemistry} · {selectedM.condition} · {formatDateTime(selectedM.createdAt)}</p>
        </div>
        <span className="measurement-status" data-review={analysis ? String(analysis.reviewRequired) : 'unknown'}>
          {!analysis ? '未评估' : analysis.reviewRequired ? '触发复核' : '未触发复核'}
        </span>
      </div>
      <MeasurementBulletGrid measurement={selectedM} reference={analysis?.referenceRange} />
      <dl className="measurement-findings">
        <div><dt>统计离群检测</dt><dd>{analysis?.anomalyScore == null ? '无模型分数' :
          (analysis.triggeredRules.includes('STATISTICAL_OUTLIER') ? '统计离群' : '未检出离群') + ' · ' + analysis.anomalyScore.toFixed(4)}</dd></div>
        <div><dt>工程规则</dt><dd>{!analysis ? '未评估' : [
          analysis.triggeredRules.includes('VOLTAGE_OUTSIDE_DEMO_RULE') && '电压偏离演示规则',
          analysis.triggeredRules.includes('TEST_TEMPERATURE_OUTSIDE_REFERENCE') && '温度超出参考区间',
        ].filter(Boolean).join('、') || '未命中'}</dd></div>
        <div><dt>数据与参考组</dt><dd>{!analysis ? '未评估' :
          analysis.triggeredRules.includes('MISSING_MEASUREMENT') ? '量测数据缺失' :
          analysis.triggeredRules.includes('NO_MATCHING_REFERENCE_MODEL') ? '未匹配到参考模型' : '已取得分析'}</dd></div>
        <div><dt>正式质检结论</dt><dd>{official ? <QualityBadge quality={official.quality} pending={official.retestPending} /> : '未取得'}</dd></div>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {analysis ? <details className="work-disclosure">
          <summary>模型 {analysis.modelVersion} · 命中 {analysis.triggeredRules.length} 条规则</summary>
          <p>{analysis.triggeredRules.join('、') || '未命中异常规则'} · 质检结论由检测人员签发</p>
        </details> : <span>暂未取得模型结果，正式结论以签发的质检报告为准。</span>}
        <HashChip value={selectedM.sourceHash} label="测量源摘要" />
        {analysis?.reviewRequired && <BatchInvestigation key={actor?.name + selectedM.batch_id} batchId={selectedM.batch_id} />}
      </div>
    </section>
  );
  return (
    <div className="space-y-5">
      <PageBanner
        title="质量检测中心"
        right={
          <div className="inspection-links flex items-center gap-2">
            {data && <Link
              href="#measurement-evidence"
              className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              量测证据 <ArrowRight className="inline size-4" aria-hidden="true" />
            </Link>}
            {data && <Link href="#inspection-ledger" className="work-secondary">报告台账</Link>}
            <button
              onClick={() => { setConfirmRevokeId(null); void signing.refresh(); }}
              disabled={loading || busy}
              className="work-secondary"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        }
      />

      {readStatus === 'error' && <p className="subtle-surface p-3 text-danger" role="alert">部分检测数据未能更新，请刷新重试。</p>}
      <QualityReview key={actor?.name} assets={assets} batches={reviewBatches}
        refreshing={loading} onRefresh={load} />
      <dl className="inspection-stats card-surface">
        <div><dt>链上质检版本</dt><dd>{data?.inspections.length ?? '—'}</dd></div>
        <div><dt>加密质检报告</dt><dd>{data?.reports.length ?? '—'}</dd></div>
        <div><dt>量测样本</dt><dd>{data ? ms.length : '—'}
          {data && ms.length > 0 && <small data-alert={outlierCount>0}>
            {assessed ? outlierCount + ' 预警' : '未评估'}
          </small>}
        </dd></div>
        <div><dt>智能风控</dt><dd>
          <span className={data && !data.riskReady ? 'text-[#ac4a1d]' : undefined}>{!data ? '—' : data.riskReady ? '在线' : '降级'}</span>
          {ms.length > 0 && <small>已评估 {assessed}/{ms.length}</small>}
        </dd></div>
      </dl>

      <TxResultBanner {...signing.banner} />
      {banner && <TxResultBanner result={banner} onClose={() => setBanner(null)} />}

      {/* 批次良率堆叠可视化 */}
      {(() => {
        const byBatch = new Map<string, { passed: number; review: number; rejected: number; total: number }>();
        for (const a of assets) {
          if (!a.batchId) continue;
          const b = byBatch.get(a.batchId) ?? { passed: 0, review: 0, rejected: 0, total: 0 };
          b.total += 1;
          if (a.retestPending) b.review += 1;
          else if (a.quality === 'QC_PASSED') b.passed += 1;
          else if (a.quality === 'QC_REJECTED') b.rejected += 1;
          else if (a.quality === 'REVIEW_REQUIRED') b.review += 1;
          byBatch.set(a.batchId, b);
        }
        const batchList = Array.from(byBatch.entries()).map(([id, s]) => ({ id, ...s }));
        return <BatchYieldBars batches={batchList} pendingBatches={reviewBatches?.filter(b=>b.retestPending).map(b=>b.id)} />;
      })()}

      {data && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* 左：容量与内阻散点图 + AI 异常诊断 */}
          <div id="measurement-evidence" className={"card-surface min-w-0 p-5 " + (hasInspectionForm ? "xl:col-span-7" : "xl:col-span-12")}>
            <SectionHeader
              title="容量与内阻分布及离群检测"
              subtitle="点击圆点查看量测依据，重复点击带数字的圆点可切换重合或相邻样本。"
              icon={<Activity className="h-4 w-4 text-[#2563EB]" />}
              action={ms.some(m => m.simulation) && <DemoTag label={ms.every(m => m.simulation) ? "仿真量测" : "含仿真量测"} />}
            />

            {ms.length === 0 ? (
              <EmptyState title="暂无已导入测量数据" />
            ) : (
              <div className={hasInspectionForm ? "measurement-body" : "measurement-body xl:grid-cols-2"}>
                <figure className="measurement-chart">
                  <figcaption>容量与内阻 <span>{groups.size} 个坐标 · {plotted.length} / {ms.length} 条可绘制</span></figcaption>
                  {plotted.length > 0 ? <>
                    <div className="chart-unit">内阻（μΩ）</div>
                    <div className="measurement-plot" ref={measurePlot}>
                      {resistanceAxis.ticks.map((value, tick) => (
                        <div key={tick} className="measurement-gridline" style={{bottom: `${tick * 25}%`}}>
                          <span>{value}</span>
                        </div>
                      ))}
                      {cursor && <div className="measurement-guides" aria-hidden="true"
                        style={{width: cursor.left, height: cursor.bottom}} />}
                      {markers.map(({key, items, nearby}) => {
                        const selectedIndex = selectedM ? items.indexOf(selectedM) : -1;
                        const m = items[Math.max(0, selectedIndex)];
                        const next = items[(selectedIndex + 1) % items.length];
                        const count = items.length;
                        return <button key={key} type="button" className="measurement-point"
                          style={positionOf(items[0])}
                          data-review={m.analysis ? String(m.analysis.reviewRequired) : 'unknown'}
                          aria-label={`${m.asset_id}，容量 ${m.capacity_mah} mAh，内阻 ${m.resistance_uohm} μΩ` +
                            (count > 1 ? `，${nearby ? '相邻量测' : '同坐标'} ${count} 条，点击切换` : '')}
                          aria-pressed={selectedIndex >= 0}
                          onClick={() => setSelectedM(next)}>
                          {count > 1 && <span aria-hidden="true">{count}</span>}
                        </button>;
                      })}
                    </div>
                    <div className="measurement-ticks">{capacityAxis.ticks.map((value, i) =>
                      <span key={i}>{value}</span>)}</div>
                    <div className="chart-unit text-right">容量（mAh）</div>
                    <div className="measurement-key"><span>未触发复核</span><span>需复核</span><span>未评估</span></div>
                  </> : <p>缺少完整的容量与内阻量测，暂不能绘制坐标。</p>}
                  <label className="measurement-choice"><span>选择量测记录 {selectedM && <span>{ms.indexOf(selectedM)+1} / {ms.length}</span>}</span>
                    <select aria-label="选择量测记录" value={selectedM ? ms.indexOf(selectedM) : -1} onChange={e=>setSelectedM(ms[Number(e.target.value)])}>
                      {ms.map((m,i)=><option key={m.sourceHash+i} value={i}>{m.asset_id} · {formatDateTime(m.createdAt)}</option>)}
                    </select>
                  </label>
                </figure>
                {!hasInspectionForm && measurementDetail}
              </div>
            )}
          </div>

          {hasInspectionForm && measurementDetail}

          {/* 右：签发新版本质检报告 / 签名导入 CSV 量测 */}
          <div className={hasInspectionForm ? "card-surface inspection-controls p-5 xl:col-span-5 xl:col-start-8 xl:row-start-1" : "card-surface p-5 xl:col-span-12"}>
            {hasInspectionForm && <>
            <div className="inspection-tabs approval-filters mb-4" role="group" aria-label="检测操作">
              <button type="button" aria-pressed={rightTab === 'sign'} onClick={() => setRightTab('sign')}>
                签发版本化检测报告
              </button>
              <button type="button" aria-pressed={rightTab === 'csv'} onClick={() => setRightTab('csv')}>
                签名 CSV 导入 &amp; AI 筛查
              </button>
            </div>

            <div className="workspace-panel-in" key={rightTab}>
            {rightTab === 'sign' ? (
              <>
                <SectionHeader
                  title="签发版本化检测报告"
                  icon={<ShieldCheck className="h-4 w-4 text-[#0F9D8A]" />}
                />

                <form onSubmit={submitInspection} className="space-y-3.5 text-xs">
                  <div>
                    <label htmlFor="inspect-target" className="mb-1 block font-semibold text-[#64748B]">选择电池资产</label>
                    <input type="search" aria-label="查找待检资产" placeholder="资产编号、24 位编码或批次" value={assetFilter}
                      onChange={e => setAssetFilter(e.target.value)} className="mb-2 w-full rounded border border-line px-3 py-2" />
                    <label className="mb-2 block"><input type="checkbox" checked={showUnavailable} onChange={e => setShowUnavailable(e.target.checked)}/> 显示不可用及原因</label>
                    <select
                      id="inspect-target" value={signingTarget?.id ?? ''}
                      onChange={e => setTargetAssetId(e.target.value)}
                      className="mono w-full rounded-lg border border-[#dce4ee] bg-white px-3 py-2 text-xs"
                    >
                      <option value="">请选择当前检测对象</option>
                      {inspectionCandidates.map(({asset:a, reason}) => (
                        <option key={a.id} value={a.id} disabled={Boolean(reason)}>
                          {a.id} ({a.type} · 质检 v{a.inspectionVersion} · {reason || a.quality})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="inspect-result" className="mb-1 block font-semibold text-[#64748B]">检测结论</label>
                    <select
                      id="inspect-result" value={inspectResult}
                      onChange={e => setInspectResult(e.target.value as typeof inspectResult)}
                      className="w-full rounded-lg border border-[#dce4ee] bg-white px-3 py-2 text-xs"
                    >
                      <option value="QC_PASSED">QC_PASSED · 质检合格</option>
                      <option value="QC_REJECTED">QC_REJECTED · 质检不合格</option>
                      <option value="REVIEW_REQUIRED">REVIEW_REQUIRED · 需独立复核</option>
                    </select>
                  </div>

                  {signingTarget && <div className="signing-target" aria-live="polite">
                    <span>本次签发 <strong className="mono">{signingTarget.id}</strong></span>
                    <small>{selectedM && selectedM.asset_id !== signingTarget.id
                      ? '图中正在查看其他样本，切换图表不会更改签发对象。'
                      : '请核对签发对象和检测结论。'}</small>
                  </div>}
                  <button
                    type="submit"
                    disabled={signing.blocked || !signingTarget}
                    title="加密存储并签发检测报告"
                    className="work-primary w-full"
                  >
                    {submitting && !signing.banner.checking ? '加密上传与链码签发中...' : '加密存储并上链签发报告'}
                  </button>
                </form>
              </>
            ) : (
              <>
                <SectionHeader
                  title="LIMS 签名 CSV 量测数据导入"
                  icon={<Activity className="h-4 w-4 text-[#2563EB]" />}
                />
                <form onSubmit={submitCsvMeasurement} className="space-y-3 text-xs">
                  <div>
                    <label htmlFor="csv-cell" className="mb-1 block font-semibold text-[#64748B]">选择待检测电芯（含批次）</label>
                    <select
                      id="csv-cell" disabled={csvBusy}
                      value={csvCell?.id ?? ''}
                      onChange={e => setCsvCellId(e.target.value)}
                      className="mono w-full rounded-lg border border-[#dce4ee] bg-white px-3 py-2 text-xs"
                    >
                      {!csvCell && <option value="" disabled>请选择待检测电芯</option>}
                      {cells.map(c => (
                        <option key={c.id} value={c.id}>{c.id} ({c.batchId} · {c.chemistry})</option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {csvFields.map(([key, label]) => (
                      <div key={key}>
                        <label htmlFor={`csv-${key}`} className="mb-1 block font-semibold text-[#64748B]">{label}</label>
                        <input id={`csv-${key}`} type="number" step="any" required disabled={csvBusy}
                          value={csv[key]} onChange={e => setCsv({...csv, [key]:e.target.value})}
                          className="mono w-full rounded-lg border border-[#dce4ee] bg-[#F4F7FA] px-2.5 py-1.5 text-xs" />
                      </div>
                    ))}
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button" disabled={csvBusy}
                      onClick={() => setCsv(referenceValues)}
                      className="flex-1 rounded-md border border-[#dce4ee] bg-[#F4F7FA] py-1.5 text-[11px] font-medium text-[#172B3A]"
                    >
                      填充正常参考值
                    </button>
                    <button
                      type="button" disabled={csvBusy}
                      onClick={() => setCsv(outlierValues)}
                      className="flex-1 rounded-md border border-[#D99A2B]/40 bg-[#D99A2B]/12 py-1.5 text-[11px] font-semibold text-[#b07612]"
                    >
                      注入离群异常值
                    </button>
                  </div>
                  {readStatus === 'ready' && csvIssue && <p role="status" className="text-danger">{csvIssue}</p>}
                  <button
                    type="submit"
                    disabled={actionsUnavailable || Boolean(csvIssue)}
                    title="签名导入 CSV 量测并执行 AI 异常筛查"
                    className="work-primary w-full"
                  >
                    {csvBusy ? '签名导入与 AI 分析中...' : '签名导入 CSV 量测并 AI 筛查'}
                  </button>
                </form>
              </>
            )}
            </div>
            </>}
            <div className={hasInspectionForm ? "mt-5 border-t border-line pt-4" : ""}>
              <div className="mb-2 text-sm font-bold text-[#172B3A]">报告加密与访问控制</div>
              <div className={hasInspectionForm ? "space-y-1.5 text-xs text-ink-secondary" : "grid gap-3 text-sm text-ink-secondary lg:grid-cols-3 lg:gap-6"}>
                <div className="flex items-center justify-between">
                  <span>加密算法</span>
                  <span className="mono font-semibold text-[#172B3A]">AEAD AES-256-GCM</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>密钥管理隔离</span>
                  <span className="mono font-semibold text-[#159B76]">独立密钥服务</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>撤权一致性</span>
                  <span className="font-semibold text-[#172B3A]">接口与密钥服务双重校验</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 检测报告与链上质检明细表（支持筛选与分页 + 打开加密报告抽屉） */}
      {data && (
        <div id="inspection-ledger" className="card-surface p-5">
          <SectionHeader
            title="检测报告台账与受控解密访问"
            subtitle="按资产或批次查找报告。解密读取需当前机构获得授权。"
            icon={<FileLock2 className="h-4 w-4 text-[#2563EB]" />}
            action={
              <div className="report-controls flex flex-wrap gap-2">
                <input
                  type="search"
                  value={filterSearch}
                  onChange={e => {
                    setFilterSearch(e.target.value);
                    showPage(1);
                  }}
                  aria-label="搜索检测报告" placeholder="报告 ID、资产或批次"
                  className="rounded-lg border border-[#dce4ee] bg-[#F4F7FA] px-3 py-1.5 text-xs outline-none focus:border-[#2563EB] focus:bg-white"
                />
                <select aria-label="按质检结论筛选"
                  value={filterResult}
                  onChange={e => {
                    setFilterResult(e.target.value);
                    showPage(1);
                  }}
                  className="rounded-lg border border-[#dce4ee] bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">结论：全部</option>
                  <option value="QC_PASSED">合格 (QC_PASSED)</option>
                  <option value="QC_REJECTED">不合格 (QC_REJECTED)</option>
                  <option value="REVIEW_REQUIRED">待复核 (REVIEW_REQUIRED)</option>
                </select>
              </div>
            }
          />

          {pagedInspections.length === 0 ? (
            <div className="work-filter-empty" role="status">
              {filterResult || filterSearch.trim() ? <>
                未找到匹配的检测报告。
                <button type="button" onClick={() => { setFilterSearch(''); setFilterResult(''); showPage(1); }}>清除筛选</button>
              </> : '暂无检测报告。'}
            </div>
          ) : <div className="work-ledger overflow-x-auto">
            <table aria-label="检测报告台账" className="w-full text-left text-sm">
              <thead className="border-b border-[#dce4ee] text-[11px] text-[#64748B]">
                <tr>
                  <th className="py-2.5 pr-3">报告 ID / 资产</th>
                  <th className="py-2.5 pr-3">检测批次</th>
                  <th className="py-2.5 pr-3">检测机构 / 签发</th>
                  <th className="py-2.5 pr-3">容量 / 内阻</th>
                  <th className="py-2.5 pr-3">结论与版本</th>
                  <th className="py-2.5 pr-3">报告摘要 / 加密</th>
                  <th className="py-2.5 text-right">受控安全操作</th>
                </tr>
              </thead>
              <tbody ref={inspectionRows} className="divide-y divide-[#EDF2F7]">
                {pagedInspections.map(ins => {
                  const m = measurementByAsset.get(ins.assetId);
                  const rep = reportById.get(ins.id);
                  const revokedOrgs = rep?.grants.filter(g => g.revokedAt).map(g => g.granteeMSP) ?? [];
                  const readable = rep && mayRead(rep) && !deniedReports.includes(rep.id);
                  const targetOrg = revokeTarget(rep);
                  const confirmationKey = rep?.id + '/' + targetOrg;
                  const confirming = !!targetOrg && confirmRevokeId === confirmationKey;
                  return (
                    <tr key={ins.id} data-row-key={ins.id} className="hover:bg-[#F4F7FA]">
                      <td className="record-wide py-2.5 pr-3">
                        <div className="mono font-bold text-[#172B3A]">{ins.id}</div>
                        <div className="mono text-[10px] text-[#64748B]">{ins.assetId}</div>
                      </td>
                      <td data-field="批次" className="mono py-2.5 pr-3 text-[11px] text-[#172B3A]">{m?.batch_id ?? '—'}</td>
                      <td className="report-signer py-2.5 pr-3">
                        <OrgBadge mspId={ins.signerMSP} />
                        <div className="mono mt-0.5 text-[10px] text-[#64748B]">{formatDateTime(ins.at)}</div>
                      </td>
                      <td data-field="容量 / 内阻" className="mono py-2.5 pr-3 text-[11px]">
                        {m ? `${m.capacity_mah} mAh / ${m.resistance_uohm} μΩ` : '未导入 CSV'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-1.5">
                          <QualityBadge quality={ins.result} />
                          <span className="mono font-semibold text-[#64748B]">v{ins.version}</span>
                        </div>
                      </td>
                      <td data-field="摘要" className="py-2.5 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <HashChip value={ins.reportHash} />
                          {revokedOrgs.length > 0 && (
                            <span className="rounded bg-[#DC5353]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#DC5353]">
                              已撤权 {revokedOrgs.map(org => org.replace(/MSP$/, '')).join('、')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="record-wide py-2.5 text-right">
                        {rep && (readable || targetOrg) ? (
                          <div className="record-actions inline-flex flex-wrap justify-end gap-1.5">
                            {readable && <button
                              type="button"
                              onClick={() => setReportDrawer(rep)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#dce4ee] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#172B3A] hover:bg-[#EDF2F7]"
                            >
                              <Eye className="h-3 w-3" />
                              解密读取
                            </button>}
                            {targetOrg && (
                              <button type="button"
                                onClick={() => {
                                  if (!confirming) { setConfirmRevokeId(confirmationKey); return; }
                                  setConfirmRevokeId(null);
                                  void revokeGrant(rep.id, targetOrg);
                                }}
                                disabled={actionsUnavailable}
                                className={`cursor-pointer rounded-md border px-2.5 py-1 font-semibold disabled:opacity-50 ${
                                  confirming ? 'border-red-700 bg-red-700 text-white hover:bg-red-800'
                                    : 'border-red-200 bg-white text-red-700 hover:bg-red-50'
                                }`}
                              >{operation?.kind === 'revoke' && operation.id === rep.id ? '正在撤权…' : confirming ? '确认撤权？' : '撤回 '+orgName(targetOrg)+'读取权'}</button>
                            )}
                            {confirming && <button type="button" onClick={() => setConfirmRevokeId(null)}
                              className="cursor-pointer px-2 text-ink-secondary hover:text-ink">取消</button>}
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#94A3B8]">仅链上摘要</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}

          <PaginationBar
            page={currentPage}
            totalPages={totalPages}
            totalItems={mergedInspections.length}
            onPageChange={showPage}
          />
        </div>
      )}

      <ReportDrawer report={visibleReport} onClose={() => setReportDrawer(null)} onDenied={markDenied} />
    </div>
  );
}
