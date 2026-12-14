'use client';

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useListMotion } from '@/components/useListMotion';
import './identity.css';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { MesImport } from '@/components/MesImport';
import { BatteryScanner } from '@/components/BatteryScanner';
import { FieldEvidence, ProofLink } from '@/components/FieldEvidence';
import { ScanObservations } from '@/components/ScanObservations';
import { hasLifecycleTask, LifecycleEventCard } from '@/components/identity/LifecycleEventCard';
import { AssetTaskRoles } from '@/components/AssetTaskRoles';
import { useToast } from '@/components/ToastProvider';
import { InspectionRecords, type DossierInspection } from '@/components/identity/InspectionRecords';
import { RegistrationDrawer } from '@/components/identity/RegistrationDrawer';
import { scanRequestId } from '@/lib/scan-request-id';
import { disposition, eventTimeError, isBatteryLookupCode } from '@/lib/dossier';
import { readConfirmed } from '@/lib/confirmed-read';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { submitWithReceipt } from '@/lib/commands';
import { useExpiryClock } from '@/lib/use-expiry-clock';
import { canAccessRoute, canRequestHealth } from '@/lib/permissions';
import { MAX_CYCLES, validHealthCount } from '@/lib/health-input';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  Info,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useIdentity } from '@/components/IdentityProvider';
import {
  BatteryQrBadge,
  DemoTag,
  HashChip,
  LifecycleBadge,
  OrgBadge,
  OverviewLoadNotice,
  PageBanner,
  QualityBadge,
  SectionHeader,
  SourceTag,
  StagePill,
  TxResultBanner,
  type CommandResultState,
} from '@/components/Badges';
import { BatteryStructureSvg, PaginationBar } from '@/components/Visuals';
import { ServiceLifeBar, SohGaugeCard } from './BatteryHealthCharts';
import {
  CHEMISTRY_LABELS,
  ERROR_DESCRIPTIONS,
  PRODUCT_TYPE_LABELS,
  formatDateTime,
  formatServiceAge,
  type BatteryAssetView,
  type HealthDataView,
  type ParsedCodeView,
} from '@/lib/types';

type EvidenceTab = 'history' | 'inspections' | 'edges' | 'corrections';

interface BatteryQueryResult {
  codeValid: boolean;
  rawCode: string;
  parseError?: { code?: string };
  parsed?: ParsedCodeView;
  registered?: boolean;
  unregisteredReason?: string;
  maker?: { code: string; name: string; msp: string; simulation: boolean; sourceHash: string } | null;
  battery: BatteryAssetView | null;
  health?: { allowed: boolean; status?: number; data?: HealthDataView; error?: { code?: string } };
  history?: { txId: string; at: string; value: BatteryAssetView }[];
  inspections?: DossierInspection[];
  edges?: {
    id: string;
    parentId: string;
    childId: string;
    revision: number;
    activeFrom: string;
    activeTo: string | null;
    txId: string;
  }[];
  evidenceReadErrors?: Partial<Record<EvidenceTab, number | null>>;
  correctionReadError?: number|null;
  correctionReviewAvailable?: boolean;
  correctionPolicyVersion?: number|null;
  corrections?: {
    id: string;
    field: string;
    from?: string;
    to?: string;
    oldValue?: string;
    newValue?: string;
    state: string;
    approvals?: { msp: string }[];
    requiredOrgs?: string[];
    proposerMSP?: string;
    proposerRole?: string;
    policyVersion?: number;
    assetVersion?: number;
    expiresAt?: string;
  }[];
}

const CODE_SEGMENTS = [
  {
    key: 'maker',
    label: 'X1–X3 厂商',
    fullLabel: '厂商代码（第 1–3 位）',
    range: [0, 3],
    pill: 'bg-brand/[0.06] border-brand/25 text-ink',
    desc: '生产企业厂商代码（3 位大写字母或数字）。',
  },
  {
    key: 'type',
    label: 'X4 类型',
    fullLabel: '产品类别代码（第 4 位）',
    range: [3, 4],
    pill: 'bg-info/[0.08] border-info/30 text-ink',
    desc: 'C＝电池单体（CELL）、M＝电池模块（MODULE）、P＝电池包（PACK）。',
  },
  {
    key: 'chem',
    label: 'X5 材料',
    fullLabel: '电池类型 / 正极材料代码（第 5 位）',
    range: [4, 5],
    pill: 'bg-teal/[0.08] border-teal/30 text-ink',
    desc: 'B＝磷酸铁锂，E＝三元材料，H＝磷酸锰铁锂，J＝钠离子电池。',
  },
  {
    key: 'spec',
    label: 'X6–X7 规格',
    fullLabel: '企业规格代码（第 6–7 位）',
    range: [5, 7],
    pill: 'bg-subtle border-line text-ink',
    desc: '制造企业定义的 2 位产品规格代码。',
  },
  {
    key: 'trace',
    label: 'X8–X14 追溯',
    fullLabel: '企业追溯信息代码（第 8–14 位）',
    range: [7, 14],
    pill: 'bg-brand/[0.05] border-brand/20 text-ink',
    desc: '7 位企业生产产线与批次追溯代码。',
  },
  {
    key: 'date',
    label: 'X15–X17 日期',
    fullLabel: '生产日期代码（第 15–17 位）',
    range: [14, 17],
    pill: 'bg-warning/[0.1] border-warning/35 text-ink',
    desc: '3 位生产年、月、日编码。',
  },
  {
    key: 'serial',
    label: 'X18–X24 序列号',
    fullLabel: '生产序列号（第 18–24 位）',
    range: [17, 24],
    pill: 'bg-teal/[0.06] border-teal/25 text-ink',
    desc: '7 位产品生产唯一序列号。',
  },
] as const;

type ReadSource = 'lookup' | 'lifecycle' | 'evidence';
const emptyFilters = { type: '', state: '', quality: '', search: '' };

function IdentityContent() {
  const searchParams = useSearchParams();
  const { actor, capabilities, switching } = useIdentity();
  const actorName = actor?.name;
  const receiptScope = actor?.receiptScope;
  const taskAsset = actor?.taskAsset;
  const initialCode = taskAsset ? '' : searchParams.get('code') ?? '';

  const [codeInput, setCodeInput] = useState(initialCode);
  const [response, setResponse] = useState<{ actor?: string; data: BatteryQueryResult } | null>(null);
  const result = response && response.actor === actor?.name ? response.data : null;
  const {notify} = useToast();
  const hideRevokedReport = useCallback((id: string) => {
    setResponse(previous => previous && ({
      ...previous, data: {...previous.data, inspections:previous.data.inspections?.map(row =>
        row.id === id ? {...row, reportAccess:null} : row)},
    }));
    notify({tone:'warning', title:'报告读取权限已变化', description:'已停止读取，请重新查档核对。'});
  }, [notify]);
  const asOf = useExpiryClock(result?.corrections?.map(c=>c.expiresAt) ?? []);
  const requestSeq = useRef(0);
  const lookupRequest = useRef<AbortController | null>(null);
  const committedCatalog = useRef<AbortController | null>(null);
  const ledgerRows = useListMotion<HTMLTableSectionElement>();
  const fromLedger = useRef<string | null>(null);
  const lastCode = useRef('');
  useEffect(() => () => {
    lookupRequest.current?.abort();
    committedCatalog.current?.abort();
    lastCode.current = '';
  }, []);
  // Only one dossier request can be current. A failed switch or read-back
  // keeps the displayed record, unlike a failed direct lookup.
  const [read, setRead] = useState<{ source: ReadSource; code: string; failure?: number; retryIn?: number; confirmed?: boolean } | null>(null);
  const loading = read?.source === 'lookup' && read.failure === undefined && !read.retryIn;
  const pendingPackCode = read?.source === 'lifecycle' && read.failure === undefined ? read.code : '';
  const evidenceReload = read?.source !== 'evidence' ? 'idle' : read.failure === undefined ? 'loading' : 'failed';
  const queryError = read?.source === 'lookup' && read.failure !== undefined
    ? read.confirmed ? '建档已由账本确认，档案暂未读回。请稍后按码查询，无需重新建档。'
      : read.failure === 429 ? '档案查询达到频率限制，请稍后重查。' : '档案查询失败，请重试' : '';
  const packError = read?.source === 'lifecycle' && read.failure !== undefined
    ? read.failure === 429 ? '切换过于频繁，已保留原电池包，请稍后重试。' : '切换失败，已保留原档案，请重新选择电池包。' : '';
  const packAnchor = useRef<{ element: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const anchor = packAnchor.current;
    packAnchor.current = null;
    if (!anchor?.element.isConnected) return;
    // On small screens the timeline above can reflow as dates and labels change.
    const shift = anchor.element.getBoundingClientRect().top - anchor.top;
    if (Math.abs(shift) >= 1) window.scrollBy({ top: shift, behavior: 'instant' });
  }, [result]);
  const [scansOpen, setScansOpen] = useState(false);
  const [scanDenied, setScanDenied] = useState<'read' | 'record' | null>(null);
  const mayRecordScan = capabilities.canRecordScans && !scanDenied;
  const [samples, setSamples] = useState<BatteryAssetView[]>([]);
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | number>('loading');
  const catalogSeq = useRef(0);
  const editingCode = useRef(false);
  const [scanFeedback, setScanFeedback] = useState<{ text: string; warning: boolean } | null>(null);
  const [registeredCode, setRegisteredCode] = useState('');
  const [registrationSync, setRegistrationSync] = useState('');
  const [activeSeg, setActiveSeg] = useState<string>('chem');
  const [preferredTab, setEvidenceTab] = useState<EvidenceTab>('history');
  const [evidencePage, setEvidencePage] = useState(1);
  useEffect(() => {
    if (!fromLedger.current || loading) return;
    if (result?.rawCode !== fromLedger.current && !queryError) return;
    fromLedger.current = null;
    const target = document.querySelector<HTMLElement>(result?.battery ? '#id-summary' : '.identity-lookup');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block: 'start'});
  }, [result, loading, queryError]);

  const [sourceInspect, setSourceInspect] = useState<'电池编码' | '生产厂商' | null>(null);

  // Registration Drawer
  const [regBatchSeed, setRegBatchSeed] = useState('');

  // Health Snapshot Import
  const [healthOpen, setHealthOpen] = useState(false);
  const [healthBanner, setHealthBanner] = useState<CommandResultState | null>(null);
  const [healthSohBp, setHealthSohBp] = useState('');
  const [healthCycles, setHealthCycles] = useState('');
  const [healthBusy, setHealthBusy] = useState(false);

  // Lifecycle Date Correction Flow
  const [corrField, setCorrField] = useState<'installedAt' | 'firstUseAt' | 'retiredAt' | 'scrappedAt'>('firstUseAt');
  const [corrNewVal, setCorrNewVal] = useState('');
  const dateFields = [
    ['installedAt','装车日期'],['firstUseAt','首次投用日期'],['retiredAt','退役日期'],['scrappedAt','报废日期'],
  ] as const;
  const eligibleDates=dateFields.filter(([field])=>result?.battery?.[field] &&
    (actor?.role==='recycler' ? field==='scrappedAt' : field!=='scrappedAt'));
  const selectedDate=eligibleDates.find(([field])=>field===corrField)?.[0] ?? eligibleDates[0]?.[0];
  const mayPropose=capabilities.canProposeCorrection && !!result?.battery && !!selectedDate &&
    (!actor?.taskAsset || actor.taskAsset===result.battery.id) &&
    (actor?.mspId===result.battery.makerMSP || actor?.mspId===result.battery.holderMSP);
  const [corrReason,setCorrReason] = useState('');
  const [corrEvidence,setCorrEvidence] = useState('');
  const correction = useCommandReceipt({
    data: result, scope: result?.battery?.code,
    unavailable: loading || switching || healthBusy || !!pendingPackCode || evidenceReload !== 'idle',
  });
  const corrBusy = correction.busy;

  // Asset Ledger Filter & Pagination
  const [filters, setFilters] = useState(emptyFilters);
  function changeFilter(field: keyof typeof filters, value: string) {
    setFilters(prev => ({...prev, [field]: value}));
    setLedgerPage(1);
  }
  const [ledgerPage, setLedgerPage] = useState(1);
  const pageSize = 6;

  const fetchBattery = useCallback(
    async (target: string, source: ReadSource = 'lookup', confirmed = false) => {
      const cleaned = target.trim().toUpperCase();
      if (!cleaned || !actorName || (source === 'evidence' && lookupRequest.current)) return;
      const pending = { source, code: cleaned, confirmed };
      setRead(pending);
      lookupRequest.current?.abort();
      const request = new AbortController();
      lookupRequest.current = request;
      const seq = ++requestSeq.current;
      const inline = source === 'lifecycle';
      const changed = lastCode.current !== cleaned;
      if (source === 'lookup') {
        editingCode.current = false;
        lastCode.current = cleaned;
        setScanFeedback(null);
      }
      const url = `/api/bff/battery?code=${encodeURIComponent(cleaned)}` as const;
      const response = await (confirmed || source === 'evidence'
        ? readConfirmed(url, request.signal, retryIn => {
            if (seq !== requestSeq.current || request.signal.aborted) return;
            if (confirmed) setResponse(null);
            setRead({ ...pending, retryIn });
          }, receiptScope)
        : fetch(url, {cache:'no-store', signal:request.signal, headers:{'x-trustguard-view':'identity'}})
      ).catch(()=>null);
      const data = response?.ok ? await response.json().catch(()=>null) as BatteryQueryResult|null : null;
      if (request.signal.aborted || seq !== requestSeq.current) return;
      lookupRequest.current = null;
      if (confirmed && data?.battery?.code !== cleaned) {
        setResponse(null);
        setRead({ ...pending, failure:response?.status ?? 0 });
        return;
      }
      if (response?.status === 401 || (response?.status === 403 && source === 'evidence')) {
        setResponse(null);
        setRead({ ...pending, source:'lookup', failure:response.status });
        return;
      }
      if (source !== 'lookup' && (data?.battery?.code !== cleaned || (inline && data.battery.type !== 'PACK'))) {
        setRead({ ...pending, failure: response?.status ?? 0 });
        return;
      }
      setRead(data ? null : { ...pending, failure: response?.status ?? 0 });
      if (source === 'evidence' && data) {
        setResponse({actor: actorName, data});
        return;
      }
      if (inline) {
        const element = document.getElementById('lifecycle-target-pack');
        const top = element?.getBoundingClientRect().top;
        if (element && top !== undefined && top >= 0 && top < window.innerHeight) {
          packAnchor.current = { element, top };
        }
        editingCode.current = false;
        lastCode.current = cleaned;
        setScanFeedback(null);
        window.history.replaceState(null, '', `/identity?code=${encodeURIComponent(cleaned)}`);
        setSourceInspect(null);
      }
      if (changed) {
        setHealthBanner(null);
        setHealthSohBp('');
        setHealthCycles('');
        setEvidencePage(1);
        setCorrField('firstUseAt');
        setCorrNewVal('');
        setCorrReason('');
        setCorrEvidence('');
        setHealthOpen(false);
      }
      if (!editingCode.current) setCodeInput(cleaned);
      setResponse(data ? { actor: actorName, data } : null);
    },
    [actorName, receiptScope, setCorrReason, setCorrEvidence],
  );

  const queryCode = useCallback(
    async (target: string, confirmed = false) => {
      const cleaned = target.trim().toUpperCase();
      if (!cleaned) return;
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/identity?code=${encodeURIComponent(cleaned)}`);
      }
      setCodeInput(cleaned);
      setSourceInspect(null);
      await fetchBattery(cleaned, 'lookup', confirmed);
    },
    [fetchBattery],
  );

  const refreshAssetsList = useCallback((signal?: AbortSignal, afterCommit = false) => {
    const request = ++catalogSeq.current;
    committedCatalog.current?.abort();
    const job = afterCommit ? new AbortController() : null;
    committedCatalog.current = job;
    const response = job
      ? readConfirmed('/api/bff/assets', job.signal, () => setCatalogStatus('loading'), receiptScope)
      : fetch('/api/bff/assets', { cache: 'no-store', signal });
    return response.then(async res => {
      const data = res.ok ? await res.json() as { assets: BatteryAssetView[] } : null;
      if (signal?.aborted || job?.signal.aborted || request !== catalogSeq.current) return;
      if (!Array.isArray(data?.assets)) {
        if (res.status === 401 || res.status === 403) {
          setSamples([]);
          lookupRequest.current?.abort();
          lookupRequest.current = null;
          lastCode.current = '';
          setResponse(null);
          setRead(null);
        }
        setCatalogStatus(res.ok ? 0 : res.status);
        return;
      }
      setSamples(data.assets);
      setCatalogStatus('ready');
      if (!lastCode.current && !editingCode.current && data.assets.length > 0) {
        const held = data.assets.filter(asset => asset.holderMSP === actor?.mspId);
        const live = held.find(asset => hasLifecycleTask(actor, asset)) ??
          (actorName === 'cell-manufacturer' ? held.find(a => a.type === 'CELL' && !a.parentId) : undefined) ??
          held.find(a => a.type === 'PACK' && a.state !== 'PROCESSED') ?? held[0] ??
          data.assets.find(a => a.type === 'PACK' && a.state === 'IN_USE') ?? data.assets[0];
        void fetchBattery(live.code);
      }
    }).catch(() => {
      if (!signal?.aborted && !job?.signal.aborted && request === catalogSeq.current) setCatalogStatus(0);
    });
  }, [actor, actorName, fetchBattery, receiptScope]);

  useEffect(() => {
    if (!registeredCode) return;
    const ctrl = new AbortController();
    async function sync() {
      for (let attempt = 0; attempt < 5; attempt++) {
        const response = await readConfirmed('/api/bff/assets', ctrl.signal, seconds =>
          setRegistrationSync(`建档已确认，台账读取受限，${seconds} 秒后自动重读。`), receiptScope);
        if (!response.ok) throw new Error('CATALOG_UNAVAILABLE');
        const { assets } = await response.json() as { assets: BatteryAssetView[] };
        if (ctrl.signal.aborted) return;
        if (assets.some(a => a.code === registeredCode)) {
          catalogSeq.current++;
          setSamples(assets);
          setCatalogStatus('ready');
          setRegistrationSync('新建资产已同步到台账。');
          return;
        }
        if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 350 * 2 ** attempt));
        if (ctrl.signal.aborted) return;
      }
      setRegistrationSync('建档已由账本确认，台账索引仍在同步，可按码查看链上档案。');
    }
    void sync().catch(() => {
      if (!ctrl.signal.aborted) setRegistrationSync('建档已由账本确认，台账暂时无法读取。');
    });
    return () => ctrl.abort();
  }, [registeredCode, receiptScope]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) void refreshAssetsList(controller.signal);
    });
    return () => controller.abort();
  }, [refreshAssetsList]);

  useEffect(() => {
    if (!initialCode || !actor?.name) return;
    let active = true;
    queueMicrotask(() => {
      if (active && initialCode !== lastCode.current) void fetchBattery(initialCode);
    });
    return () => { active = false; };
  }, [initialCode, fetchBattery, actor?.name]);

  const [scanRevision, setScanRevision] = useState(0);
  const onScan = useCallback(
    async (code: string, record: boolean) => {
      void queryCode(code);
      if (!record) return;
      const lookup = requestSeq.current;
      try {
        const res = await fetch('/api/bff/scans', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, requestId: scanRequestId() }),
        });
        if (res.status === 403) {
          setScanDenied('record');
          setScanFeedback({text:'本站登记权限已变更，本次仅查询档案。', warning:true});
          return;
        }
        if (!res.ok) throw new Error('站点登记未确认，请核对记录');
        const row = await res.json();
        if (lookup !== requestSeq.current) return;
        setScanFeedback({ text: row.previousSite ? `异地冲突预警：${row.previousSite} → ${row.site}` : '本站扫码已记录', warning: Boolean(row.previousSite) });
        setScanRevision(n => n + 1);
      } catch (e) {
        if (lookup !== requestSeq.current) return;
        setScanFeedback({ text: e instanceof Error ? e.message : '站点登记未确认', warning: true });
      }
    },
    [queryCode],
  );

  const standaloneSample =
    samples.find(a => a.type === 'CELL' && a.state === 'REGISTERED' && !a.parentId && a.chemistry === 'LFP') ??
    samples.find(a => a.type === 'CELL' && a.state === 'REGISTERED' && !a.parentId);
  const liveSample = samples.find(a => a.type === 'PACK' && a.state === 'IN_USE');
  const scrappedSample = samples.find(a => a.type === 'PACK' && disposition(a) === 'scrapped');
  const sodiumSample = samples.find(a => a.chemistry === 'SODIUM_ION');

  const showHealthImport = capabilities.canImportHealth;
  const validSoh = !!healthSohBp && validHealthCount(Number(healthSohBp), 10000);
  const validCycles = !!healthCycles && validHealthCount(Number(healthCycles), MAX_CYCLES);
  const retryRead = evidenceReload === 'failed' && result?.battery && (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-ink-secondary">
      更新后的档案暂时无法读取，以下仍是之前的数据。
      <button type="button" className="work-secondary" onClick={() => void fetchBattery(result.rawCode, 'evidence')}>重新读取档案</button>
    </div>
  );
  const writeBusy = loading || switching || corrBusy || healthBusy || !!pendingPackCode || evidenceReload === 'loading';
  const canImport = !writeBusy && !healthBanner?.needsReview && validSoh && validCycles;
  const correctionError = selectedDate && result?.battery && corrNewVal.trim()
    ? corrNewVal.trim() === result.battery[selectedDate] ? '拟更正时间与原记录相同'
      : eventTimeError(result.battery, selectedDate, corrNewVal.trim())
    : '';
  const canCorrect = mayPropose && result?.correctionReviewAvailable !== false && !correction.blocked && !correctionError &&
    !!corrNewVal.trim() && !!corrReason.trim() && !!corrEvidence.trim();

  async function submitHealthImport(e: React.FormEvent) {
    e.preventDefault();
    const battery = result?.battery;
    if (!battery || !actor || !showHealthImport || !canImport) return;
    setHealthBusy(true);
    setHealthBanner(null);
    try {
      const receipt = await submitWithReceipt('imports/health', actor, {
        assetId: battery.id,
        sohBasisPoints: Number(healthSohBp),
        cycleCount: Number(healthCycles),
        measuredAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }, {
        success: `已签名导入 BMS 健康快照（SOH ${(Number(healthSohBp) / 100).toFixed(2)}%），快照已入库，未上链。`,
        failure: 'BMS 健康快照导入失败',
        forbidden: '导入健康快照需质量检测员岗位。',
      });
      if (lastCode.current !== battery.code) return;
      setHealthBanner(receipt);
      if (receipt.ok) {
        setHealthOpen(false);
        setHealthSohBp('');
        setHealthCycles('');
        await fetchBattery(battery.code, 'evidence');
      }
    } finally {
      setHealthBusy(false);
    }
  }

  async function proposeCorrection(e: React.FormEvent) {
    e.preventDefault();
    const battery = result?.battery;
    if (!actor || !battery || !canCorrect) return;
    const id = `ui-corr-${Date.now().toString(36)}`;
    await correction.submit(() => submitWithReceipt('commands/lifecycle-corrections', actor, {
      data: { id, assetId: battery.id, field: selectedDate, newValue: corrNewVal.trim(), assetVersion: battery.version },
      notes: { reason: corrReason.trim(), evidenceRef: corrEvidence.trim() },
    }, { success: `已提交受控日期更正提案 ${id}`, failure: '发起日期更正被拒绝' }), {
      visible: fresh => !!fresh.corrections?.some(c => c.id === id),
      onVerified: async () => {
        if (lastCode.current !== battery.code) return;
        setCorrNewVal('');
        setCorrReason('');
        setCorrEvidence('');
        setEvidencePage(1);
        await fetchBattery(battery.code, 'evidence');
      },
    });
  }

  function canApply(c: NonNullable<BatteryQueryResult['corrections']>[number], now: number) {
    const battery = result?.battery;
    const field = eligibleDates.find(([key]) => key === c.field)?.[0];
    return !!actor && mayPropose && battery?.type === 'PACK' && !!field &&
      c.state === 'PENDING' && c.proposerMSP === actor.mspId && c.proposerRole === actor.role &&
      c.assetVersion === battery.version && (c.oldValue ?? c.from) === battery[field] &&
      c.policyVersion != null && c.policyVersion === result.correctionPolicyVersion &&
      !!c.expiresAt && Date.parse(c.expiresAt) > now && !!c.requiredOrgs?.length &&
      c.requiredOrgs.every(msp => c.approvals?.some(approval => approval.msp === msp));
  }

  async function actCorrection(id: string, attemptedAt: number) {
    const battery = result?.battery;
    const proposal = result?.corrections?.find(c => c.id === id);
    if (!actor || !battery || correction.blocked || !proposal || !canApply(proposal, attemptedAt)) return;
    await correction.submit(() => submitWithReceipt('commands/lifecycle-correction-applications', actor, {data: {id}}, {
      success: `应用日期更正 ${id} 已上链确认`, failure: `应用日期更正 ${id} 被拒绝`,
    }), {
      visible: fresh => !!fresh.corrections?.some(c => c.id === id && c.state === 'APPLIED'),
      onVerified: () => lastCode.current === battery.code ? fetchBattery(battery.code, 'evidence') : undefined,
    });
  }

  const selectedSegment = CODE_SEGMENTS.find(s => s.key === activeSeg) ?? CODE_SEGMENTS[2];

  const asset = result?.battery;
  const selectedRetest = asset?.retestPending ?? samples.find(item =>
    item.id === asset?.id && item.inspectionVersion === asset.inspectionVersion)?.retestPending;
  const outcome = disposition(asset);
  const assemblyEdge = asset && result?.edges?.find(edge => !edge.activeTo && (
    asset.parentId ? edge.childId === asset.id && edge.parentId === asset.parentId
      : edge.parentId === asset.id && edge.revision === asset.assemblyVersion
  ));
  const lifecycleMilestones = result?.battery
    ? [
        {
          key: 'unmounted',
          label: '生产建档',
          active: result.battery.state === 'REGISTERED',
          done: true,
          time: result.battery.manufacturedAt,
          note: '生产登记完成',
        },
        {
          key: 'assembled',
          label: '组件装配',
          active: ['ASSEMBLED', 'RELEASED', 'INSTALLED'].includes(result.battery.state),
          done: Boolean(assemblyEdge || result.battery.assemblyVersion || result.battery.parentId || result.battery.children.length),
          time: assemblyEdge?.activeFrom ? formatDateTime(assemblyEdge.activeFrom)
            : result.battery.assemblyVersion ? `装配版本 ${result.battery.assemblyVersion}`
            : result.battery.parentId ? '已绑定父级' : '暂无装配记录',
          note: result.battery.parentId ? `父级 ${result.battery.parentId}` : `${result.battery.children.length} 子组件`,
        },
        {
          key: 'in_use',
          label: '投入使用',
          active: result.battery.state === 'IN_USE',
          done: Boolean(result.battery.firstUseAt),
          time: result.battery.firstUseAt ? formatDateTime(result.battery.firstUseAt) : '暂无首次投用',
          note: result.battery.serviceAge ? `已使用 ${formatServiceAge(result.battery.serviceAge)}` : '不推算年限',
        },
        {
          key: 'retired',
          label: '退役交接',
          active: ['RETIRED', 'RECEIVED_FOR_RECYCLING'].includes(result.battery.state),
          done: Boolean(result.battery.retiredAt),
          time: result.battery.retiredAt ? formatDateTime(result.battery.retiredAt) : '尚未退役',
          note: result.battery.recyclingReceivedAt || result.battery.holderMSP === 'RecycleOrgMSP'
            ? '已交回收企业' : result.battery.retiredAt && !outcome ? '待回收交接' : '',
        },
        {
          key: 'disposition',
          label: outcome === 'echelon' ? '梯次利用' : outcome === 'unverified' ? '处理结果待核验' : '报废确认',
          active: outcome === 'scrapped' || outcome === 'echelon',
          done: outcome === 'scrapped' || outcome === 'echelon',
          time: outcome === 'echelon' ? '已关联新编码'
            : outcome === 'unverified' ? '缺少明确处理凭证'
            : result.battery.scrappedAt ? formatDateTime(result.battery.scrappedAt) : '未报废',
          note: outcome === 'scrapped' ? '回收企业已确认' : '',
        },
      ]
    : [];

  const query = filters.search.trim().toLowerCase();
  const filteredLedger = samples.filter(item => {
    if (filters.type && item.type !== filters.type) return false;
    if (filters.state && item.state !== filters.state) return false;
    if (filters.quality === 'RETEST_PENDING' ? !item.retestPending
      : filters.quality && (item.retestPending || item.quality !== filters.quality)) return false;
    if (query) {
      const hay = `${item.id} ${item.code} ${item.model} ${item.batchId ?? ''} ${item.makerName ?? ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
  const totalLedgerPages = Math.max(1, Math.ceil(filteredLedger.length / pageSize));
  const currentLedgerPage = Math.min(ledgerPage, totalLedgerPages);
  const pagedLedger = filteredLedger.slice((currentLedgerPage - 1) * pageSize, currentLedgerPage * pageSize);
  function clearLedgerFilters() {
    setFilters(emptyFilters);
    setLedgerPage(1);
  }

  const showRegisterAction = capabilities.canRegisterAnyAsset;
  const healthStatus = result?.health?.status;
  const showHealth = !!result?.battery && canRequestHealth(actor, result.battery) &&
    (result.health?.allowed === true || (healthStatus != null && healthStatus !== 403));
  const healthUnavailable = healthStatus === 401 ? '登录已失效' : healthStatus === 429 ? '读取受限' : '读取失败';
  const canRetryHealth = showHealth && !result?.health?.allowed && healthStatus !== 401;
  const showHealthPanel = showHealthImport || (showHealth && !!result?.health?.allowed);
  const showLifecycleCard = capabilities.canAdvanceAnyLifecycle;
  const lifecycleAvailable = showLifecycleCard && (
    (!!result?.battery && hasLifecycleTask(actor, result.battery)) ||
    samples.some(asset=>asset.id!==result?.battery?.id && hasLifecycleTask(actor, asset))
  );
  const splitEvidence = lifecycleAvailable || (showHealthImport && healthOpen);
  const evidenceSize = splitEvidence ? 4 : 7;
  const evidenceError = (tab: EvidenceTab) =>
    result?.evidenceReadErrors?.[tab] ?? (tab === 'corrections' ? result?.correctionReadError : null);
  const evidenceTabs = (['history','inspections','edges','corrections'] as const).filter(tab=>evidenceError(tab)!==403);
  const evidenceTab = evidenceTabs.find(tab=>tab===preferredTab) ?? evidenceTabs.at(0);
  const withHistory = evidenceTabs.includes('history');
  const activeReadError = evidenceTab && evidenceError(evidenceTab);
  const evidenceLabels = { history:'状态变更历史', inspections:'质检版本', edges:'装配关系', corrections:'日期更正' };
  const evidenceCount = !evidenceTab || activeReadError ? 0 : result?.[evidenceTab]?.length ?? 0;
  const evidencePages = Math.max(1, Math.ceil(evidenceCount / evidenceSize));
  const activeEvidencePage = Math.min(evidencePage, evidencePages);
  const evidenceStart = (activeEvidencePage - 1) * evidenceSize;
  const evidenceEnd = evidenceStart + evidenceSize;
  const showMesImport = capabilities.canRegisterAnyAsset || capabilities.canBindAssembly;
  if (catalogStatus === 401 || catalogStatus === 403) {
    return <OverviewLoadNotice loading={false} error={catalogStatus} hasData={false} onRetry={() => void refreshAssetsList()} />;
  }

  return (
    <div className="identity-workspace space-y-4">
      <PageBanner
        title="电池数字身份"
        right={showRegisterAction &&
            <button
              type="button"
              onClick={() => setRegBatchSeed(`ui-batch-${Math.floor(Date.now() / 1000).toString(36)}`)}
              className="work-primary"
            >
              <Plus className="h-3.5 w-3.5" />
              {capabilities.canCreateBatch ? '新建批次 / 24 位码建档' : '模组与电池包建档'}
            </button>
        }
      />

      <div tabIndex={-1} className="identity-lookup card-surface">
        {taskAsset ? <p className="text-sm font-semibold">专项任务 · {taskAsset}</p> : <><form
          onSubmit={e => {
            e.preventDefault();
            void queryCode(codeInput);
          }}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <div className="identity-code-input relative min-w-0 flex-1">
            <QrCode className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" />
            <input
              type="text"
              aria-label="电池编码"
              aria-describedby="identity-code-length"
              value={codeInput}
              onChange={e => {
                editingCode.current = true;
                if (read?.retryIn) {
                  lookupRequest.current?.abort();
                  lookupRequest.current = null;
                  setRead(null);
                }
                setCodeInput(e.target.value.toUpperCase());
              }}
              placeholder="输入或粘贴电池码或梯次码"
              className="mono h-10 w-full rounded-lg border border-line bg-canvas pr-20 pl-10 text-xs font-semibold text-ink outline-none transition focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/15 sm:pr-32 sm:text-sm sm:tracking-wider"
            />
            {(() => {
              const trimmed = codeInput.trim();
              const isValidLen = isBatteryLookupCode(trimmed);
              const isEchelon = isValidLen && trimmed.length > 24;
              return (
                <span
                  id="identity-code-length"
                  className={`mono rounded-md px-2 py-0.5 text-[11px] font-bold ${
                    isValidLen ? 'bg-success/15 text-success' : 'bg-subtle text-ink-secondary'
                  }`}
                >
                  {isEchelon ? `梯次码 · ${trimmed.length} 位` : `${trimmed.length} / 24 位`}
                </span>
              );
            })()}
          </div>
          <button
            type="submit"
            disabled={loading || !codeInput.trim()}
            className="work-primary min-w-32"
          >
            <Search className="h-4 w-4" />
            {loading ? '链上核验中...' : '按码查询'}
          </button>
        </form>

        <BatteryScanner onRead={onScan} canRecord={mayRecordScan} /></>}

        {scanFeedback && (
          <p
            role="status"
            className={`mt-2.5 rounded-lg border px-3 py-2 text-xs font-semibold ${
              scanFeedback.warning
                ? 'border-danger/35 bg-danger/10 text-danger'
                : 'border-success/35 bg-success/10 text-[#0c5e47]'
            }`}
          >
            {scanFeedback.text}
          </p>
        )}
        {read?.retryIn && <p role="status" className="mt-2.5 text-sm text-ink-secondary">
          {read.confirmed ? '建档已确认' : '档案更新中'}，档案读取受限，{read.retryIn} 秒后自动重读，无需重新提交。
        </p>}
        {queryError && (
          <p role="alert" className="mt-2.5 rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">
            {queryError}
          </p>
        )}

        {!taskAsset && <div className="identity-examples" role="group" aria-label="快捷示例">
          <span>快捷示例</span>
          {[
            {label:'未装配电芯', code:standaloneSample?.code},
            {label:'使用中电池包', code:liveSample?.code},
            {label:'已报废电池包', code:scrappedSample?.code},
            {label:'钠离子电池 (J)', code:sodiumSample?.code},
            {label:'非法编码反例', code:'DMAPI010000001E110000100'},
          ].map(({label,code})=>code && <button key={label} type="button"
            aria-pressed={result?.rawCode===code} onClick={()=>void queryCode(code)}>{label}</button>)}
        </div>}
        {result && <div className="identity-tools">
          <details key={result.rawCode} className="identity-code work-disclosure" open={!result.codeValid || !result.registered}>
            <summary>
              {result.codeValid ? <CheckCircle2 size={17} className="shrink-0 text-success"/> : <XCircle size={17} className="shrink-0 text-danger"/>}
              <span className="font-semibold">{result.codeValid
                ? 'GB/T 34014 编码结构解析通过'
                : `编码解析拒绝：${result.parseError?.code ?? 'INVALID_CODE'}`}</span>
              <span className="ml-auto text-xs text-ink-secondary">
                {result.codeValid && result.parsed
                  ? result.parsed.standardVersion
                  : ERROR_DESCRIPTIONS[result.parseError?.code ?? ''] ?? '编码长度、材料类型或日期代码不合规'}
              </span>
            </summary>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-[1.05fr_0.75fr_0.75fr_0.85fr_1.75fr_1.05fr_1.75fr]">
              {CODE_SEGMENTS.map(seg => {
                const slice = result.rawCode.slice(seg.range[0], seg.range[1]) || '—';
                const isErrorSeg =
                  !result.codeValid &&
                  ((result.parseError?.code === 'CODE_PRODUCT' && seg.key === 'type') ||
                    (result.parseError?.code === 'CODE_CHEMISTRY' && seg.key === 'chem') ||
                    (result.parseError?.code === 'CODE_DATE' && seg.key === 'date'));
                const isSelected = activeSeg === seg.key;
                return (
                  <button
                    type="button"
                    key={seg.key}
                    aria-pressed={isSelected}
                    onClick={() => setActiveSeg(seg.key)}
                    className={`cursor-pointer rounded-xl border p-2.5 text-left transition ${
                      isErrorSeg
                        ? 'border-danger bg-danger/10 text-danger ring-2 ring-danger/30'
                        : isSelected
                          ? `${seg.pill} ring-2 ring-brand/40 shadow-2xs`
                          : `${seg.pill} opacity-85 hover:opacity-100`
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="truncate">{seg.label}</span>
                      <span className="mono ml-1 shrink-0 text-[10px] opacity-65">
                        {seg.range[0] + 1}–{seg.range[1]}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-nowrap gap-0.5 overflow-x-auto">
                      {slice.split('').map((ch, idx) => (
                        <span
                          key={idx}
                          className="mono inline-flex h-6 min-w-[18px] items-center justify-center rounded border border-line bg-white px-0.5 text-[11px] font-bold text-ink"
                        >
                          {ch}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            <div key={activeSeg} className="subtle-surface workspace-panel-in my-3 px-4 py-2.5 text-sm text-ink">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{selectedSegment.fullLabel}</strong>
                {result.parsed && activeSeg === 'date' && (
                  <span className="mono font-semibold text-[#a86e0c]">
                    {result.parsed.dateCode} → 首周期 {result.parsed.productionDateCode.cycleFirstYear}年
                    {result.parsed.productionDateCode.month}月{result.parsed.productionDateCode.day}日（30 年循环）
                  </span>
                )}
                {result.parsed?.additionalSpecCodeCandidate && activeSeg === 'trace' && (
                  <span className="mono font-semibold text-brand">
                    X8 规格候选位：{result.parsed.additionalSpecCodeCandidate}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-ink-secondary">{selectedSegment.desc}</p>
            </div>
          </details>
          {result.battery && <nav aria-label="档案页内快速定位" className="identity-jumps">
            <a href="#id-summary">数字身份证</a>
            <a href="#id-lifecycle">生命周期</a>
            {(evidenceTab || showHealthPanel || lifecycleAvailable) && <a href="#id-records">{showHealthPanel ? '链上证据与健康' : '链上证据'}</a>}
            {!taskAsset && <a href="#id-ledger">资产台账</a>}
          </nav>}
        </div>}
      </div>

      {actor?.taskAccess && <AssetTaskRoles currentId={result?.battery?.id}/>}

      {/* 结构合规但未登记提示 */}
      {result && result.codeValid && !result.registered && result.parsed && (
        <div className="card-surface card-accent-amber bg-warning/8 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
            <div className="space-y-1 text-xs text-ink">
              <div className="text-sm font-bold">该编码尚未在链上登记资产档案</div>
              <p className="leading-relaxed text-ink-secondary">
                解析厂商代码 <strong className="mono text-ink">{result.parsed.makerCode}</strong>、产品类型{' '}
                <strong className="text-ink">
                  {PRODUCT_TYPE_LABELS[result.parsed.productType] ?? result.parsed.productType}
                </strong>
                、材料 <strong className="text-ink">{result.parsed.batteryTypeName}</strong>。
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 核心档案：电池数字身份证主区 + 物理剖面图 */}
      {result?.battery && (
        <>
          <div id="id-summary" tabIndex={-1} key={'summary-' + result.battery.id} aria-label="电池数字身份证"
            className="workspace-panel-in card-surface grid min-w-0 gap-5 p-4 sm:p-6 lg:grid-cols-12">
            {/* 左侧：电池数字身份信息卡 */}
            <div className="identity-brief flex min-w-0 flex-col lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
                <div className="flex min-w-0 items-center gap-2">
                  <ShieldCheck className="h-5 w-5 shrink-0 text-brand" aria-hidden="true"/>
                  <h2 className="mono text-base font-semibold text-navy-900">{result.battery.id}</h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {result.battery.simulation && <DemoTag />}
                  <QualityBadge quality={result.battery.quality} pending={selectedRetest} />
                </div>
              </div>

              <dl className="identity-facts">
                <div className="relative">
                  <dt className="text-ink-secondary">
                    <button type="button" className="flex cursor-pointer items-center gap-1 after:absolute after:inset-0"
                      aria-expanded={sourceInspect === '电池编码'}
                      onClick={() => setSourceInspect(sourceInspect === '电池编码' ? null : '电池编码')}>
                      电池编码 <Info className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </dt>
                  <dd className="mono mt-1 break-all font-semibold text-ink">{result.battery.code}</dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">
                    <ProofLink available={withHistory} field="type">电池类型 / 型号</ProofLink>
                  </dt>
                  <dd className="mt-1 font-semibold text-ink">
                    {PRODUCT_TYPE_LABELS[result.battery.type]?.split(' ')[0]} · {result.battery.model}
                  </dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">
                    <ProofLink available={withHistory} field="chemistry">材料类型</ProofLink>
                  </dt>
                  <dd className="mt-1 font-semibold text-ink">
                    {CHEMISTRY_LABELS[result.battery.chemistry] ?? result.battery.chemistry}
                  </dd>
                </div>

                <div className="relative">
                  <dt className="text-ink-secondary">
                    <button type="button" className="flex cursor-pointer items-center gap-1 after:absolute after:inset-0"
                      aria-expanded={sourceInspect === '生产厂商'}
                      onClick={() => setSourceInspect(sourceInspect === '生产厂商' ? null : '生产厂商')}>
                      生产厂商 <Info className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </dt>
                  <dd className="mt-1 font-semibold text-ink">{result.battery.makerName ?? result.battery.makerCode}</dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">
                    <ProofLink available={withHistory} field="manufacturedAt">生产日期</ProofLink>
                  </dt>
                  <dd className="mono mt-1 font-semibold text-ink">{result.battery.manufacturedAt}</dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">
                    <ProofLink available={withHistory} field="batchId">生产批次</ProofLink>
                  </dt>
                  <dd className="mono mt-1 font-semibold text-ink">
                    {result.battery.batchId && canAccessRoute(actor, '/trace') ? (
                      <Link href={`/trace?batchId=${encodeURIComponent(result.battery.batchId)}`} className="text-brand underline underline-offset-4">
                        {result.battery.batchId}
                      </Link>
                    ) : (
                      result.battery.batchId || '暂无独立批次'
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">
                    <ProofLink available={withHistory} field="state">当前状态</ProofLink>
                  </dt>
                  <dd className="mt-1">
                    <LifecycleBadge state={result.battery.state} label={result.battery.statusLabel} />
                  </dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">
                    <ProofLink available={withHistory} field="holderMSP">当前登记持有方</ProofLink>
                  </dt>
                  <dd className="mt-1">
                    <OrgBadge mspId={result.battery.holderMSP} />
                  </dd>
                </div>

                <div>
                  <dt className="text-ink-secondary">数据来源</dt>
                  <dd className="mt-1 font-semibold text-ink">
                    {result.battery.evidence?.source === 'FABRIC_COMMITTED_STATE'
                      ? <span title={result.battery.evidence.source}>已上链确认</span>
                      : result.battery.evidence?.source || '暂无来源'}
                  </dd>
                </div>
              </dl>

              {sourceInspect && (
                <div role="status" className="workspace-panel-in mt-4 flex items-center justify-between gap-2 rounded-lg border border-info/30 bg-info/10 px-3.5 py-2.5 text-xs break-all text-ink">
                  <span>
                    <strong>{sourceInspect}溯源：</strong>
                    {sourceInspect === '电池编码'
                      ? `GB/T 34014 24 位标准编码 ${result.battery.code}，与内部资产主键 ${result.battery.id} 唯一绑定。`
                      : `厂商代码 ${result.battery.makerCode} 来自本地模拟备案映射（simulation=${String(result.battery.makerSource?.simulation ?? true)}，sourceHash=${result.battery.makerSource?.sourceHash ?? '—'}）。`}
                  </span>
                  <button type="button" onClick={() => setSourceInspect(null)} className="shrink-0 cursor-pointer font-semibold underline">
                    关闭
                  </button>
                </div>
              )}
            </div>

            {/* 右侧：结构剖面示意图 + 使用状态参数 */}
            <div className="min-w-0 lg:col-span-5">
              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <BatteryStructureSvg type={result.battery.type} />
                  </div>
                  <div className="shrink-0">
                    <BatteryQrBadge code={result.battery.code} size={96} />
                  </div>
                </div>

                <div className="space-y-2.5">
                  {showHealth && <SohGaugeCard
                    sohPct={result.health?.data?.sohPct}
                    allowed={Boolean(result.health?.allowed)}
                    unavailableLabel={healthUnavailable}
                    cycleCount={result.health?.data?.cycleCount}
                    measuredAt={result.health?.data?.measuredAt}
                  />}
                  <ServiceLifeBar
                    serviceAge={result.battery.serviceAge}
                    designLifeMonths={result.battery.designLifeMonths}
                    outcome={outcome}
                    manufacturedAt={result.battery.manufacturedAt}
                    installedAt={result.battery.installedAt}
                    firstUseAt={result.battery.firstUseAt}
                    retiredAt={result.battery.retiredAt}
                  />
                </div>

                </div>
            </div>
            <div className={`identity-service grid gap-x-5 border-t border-line pt-2 text-sm sm:grid-cols-2 lg:col-span-12 ${showHealth ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
                  <div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink available={withHistory} field="firstUseAt">首次投入使用日期</ProofLink>
                    </span>
                    <span className="mono font-semibold text-ink">
                      {result.battery.firstUseAt ? formatDateTime(result.battery.firstUseAt) : '暂无数据'}
                    </span>
                  </div>
                  <div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink available={withHistory} field="serviceAge">已使用年限（北京时间）</ProofLink>
                    </span>
                    <span className="font-bold text-brand">{formatServiceAge(result.battery.serviceAge)}</span>
                  </div>
                  <div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink available={withHistory} field="designLifeMonths">厂商设计使用寿命</ProofLink>
                    </span>
                    <span className="mono font-semibold text-ink">
                      {result.battery.designLifeMonths !== null
                        ? `${(result.battery.designLifeMonths / 12).toFixed(1)} 年（${result.battery.designLifeMonths} 个月）`
                        : '暂无数据'}
                    </span>
                  </div>
                  {showHealth && <><div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink field="sohPct">SOH 健康度（授权读取）</ProofLink>
                      {result.health?.allowed && result.health.data?.measuredAt && (
                        <small className="block text-[11px] text-ink-muted">
                          测量于 {formatDateTime(result.health.data.measuredAt)}
                        </small>
                      )}
                    </span>
                    <span className={result.health?.allowed && result.health.data?.sohPct != null ? 'mono font-semibold text-success' : 'text-ink-secondary'}>
                      {result.health?.allowed
                        ? result.health.data?.sohPct !== null && result.health.data?.sohPct !== undefined
                          ? `${result.health.data.sohPct}%`
                          : '暂无 BMS 快照'
                        : healthStatus === 401 ? '登录已失效，请重新登录。'
                        : healthStatus === 429 ? '读取频率受限，请稍后再试。' : '暂未取得健康数据'}
                    </span>
                    {canRetryHealth && <button type="button" className="work-secondary justify-self-start"
                      disabled={writeBusy} onClick={() => void fetchBattery(result.rawCode, 'evidence')}>
                      {evidenceReload === 'loading' ? '读取中…' : '重试健康数据'}
                    </button>}
                  </div>
                  <div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink field="plannedScrapAt">预计报废日期（预测）</ProofLink>
                    </span>
                    <span className="font-medium text-ink-secondary">
                      {result.health?.allowed && result.health.data?.plannedScrapAt
                        ? result.health.data.plannedScrapAt
                        : '暂无数据'}
                    </span>
                  </div></>}
                  <div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink available={withHistory} field="retiredAt">实际退役日期</ProofLink>
                    </span>
                    <span className="mono font-semibold text-ink">
                      {result.battery.retiredAt ? formatDateTime(result.battery.retiredAt) : '暂无数据'}
                    </span>
                  </div>
                  <div className="grid content-start gap-1 py-2">
                    <span className="text-ink-secondary">
                      <ProofLink available={withHistory} field="scrappedAt">实际报废日期 / 状态</ProofLink>
                    </span>
                    <span className={`mono font-bold ${outcome === 'scrapped' ? 'text-danger' : 'text-ink-secondary'}`}>
                      {outcome === 'echelon' ? '已转入梯次利用' : outcome === 'unverified' ? '处理结果待核验'
                        : result.battery.scrappedAt ? `已报废 · ${formatDateTime(result.battery.scrappedAt)}`
                        : '未报废（暂无确认记录）'}
                    </span>
                  </div>
            </div>
          </div>

          {!taskAsset && (result.battery.originCode || result.battery.echelonCode) && (
            <div className="rounded-xl border border-brand/35 bg-brand/[0.06] px-4 py-3 text-xs text-ink flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-brand">梯次利用新旧编码关联：</span>
                {result.battery.originCode ? (
                  <>
                    当前为梯次利用重组电池，原退役编码{' '}
                    <button
                      type="button"
                      onClick={() => void queryCode(result.battery!.originCode!)}
                      className="mono font-bold text-brand underline"
                    >
                      {result.battery.originCode}
                    </button>
                    （不按普通在用电池混淆统计）。
                  </>
                ) : (
                  <>
                    该退役电池已合规转入梯次利用，新编码{' '}
                    <button
                      type="button"
                      onClick={() => void queryCode(result.battery!.echelonCode!)}
                      className="mono font-bold text-brand underline"
                    >
                      {result.battery.echelonCode}
                    </button>
                    （原码已锁定保留关联，非报废处置）。
                  </>
                )}
              </div>
            </div>
          )}

          {result.battery.containingPack && (
            <div className="rounded-xl border border-info/35 bg-info/10 px-4 py-3 text-xs text-ink">
              该组件已装配至电池包{' '}
              <Link
                href={`/trace?assetId=${encodeURIComponent(result.battery.containingPack.id)}`}
                className="mono font-bold text-brand underline"
              >
                {result.battery.containingPack.id}
              </Link>
              （所属包状态：{result.battery.containingPack.state}）。
            </div>
          )}

          {/* 5 节点生命周期时间轴 */}
          <div id="id-lifecycle" className="card-surface p-5">
            <SectionHeader
              title="电池全生命周期时间轴"
              icon={<Clock className="h-4 w-4 text-brand" />}
              action={<SourceTag source="链上状态" />}
            />
            <ol className="lifecycle-line">
              {lifecycleMilestones.map((m, idx) => (
                <li key={m.key} data-done={m.done} aria-current={m.active ? 'step' : undefined}>
                  <span aria-hidden="true">{m.done ? <CheckCircle2 size={18}/> : idx+1}</span>
                  <div>
                    <strong>{m.label}</strong>
                    <time>{m.time}</time>
                    {m.note && <p>{m.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/* 链上记录 + 受控事件推进（含电池包切换选择器）与健康授权 */}
          <div id="id-records" className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {evidenceTab && <div className={`evidence-card card-surface min-w-0 p-5 ${splitEvidence ? 'lg:col-span-7' : 'lg:col-span-12'}`}
              aria-busy={Boolean(pendingPackCode)} inert={Boolean(pendingPackCode)}>
              <SectionHeader
                title="链上记录与历史证据"
                subtitle={`资产版本 v${result.battery.version} · 最后更新 ${formatDateTime(result.battery.updatedAt)}`}
                icon={<History className="h-4 w-4 text-brand" />}
                action={<HashChip value={result.battery.txId} label="最新交易" />}
              />

              <div className="evidence-switcher mb-3 overflow-x-auto rounded-lg bg-subtle p-1">
                <div className="evidence-track" data-filtered={evidenceTabs.length < 4 || undefined} data-tab={evidenceTab} role="group" aria-label="证据类型">
                  {evidenceTabs.length === 4 && <span aria-hidden="true" className="evidence-selection" />}
                {evidenceTabs.map(tab => (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={evidenceTab === tab}
                    onClick={() => {
                      if (tab !== evidenceTab) {
                        setEvidenceTab(tab);
                        setEvidencePage(1);
                      }
                    }}
                    className="relative rounded-md px-2 py-2 text-sm font-medium whitespace-nowrap"
                  >
                    {evidenceLabels[tab]} ({evidenceError(tab) ? '—' : result[tab]?.length ?? 0})
                  </button>
                ))}
                </div>
              </div>

              <TxResultBanner {...correction.banner} />
              {correction.waiting && !activeReadError && !corrBusy && (
                <button type="button" className="work-secondary" disabled={writeBusy}
                  onClick={() => void fetchBattery(result.rawCode, 'evidence')}>重新读取日期更正</button>
              )}
              {evidencePages > 1 && (
                <nav className="evidence-pager" aria-label="链上证据分页">
                  <PaginationBar page={activeEvidencePage} totalPages={evidencePages}
                    totalItems={evidenceCount} onPageChange={setEvidencePage} />
                </nav>
              )}
              <div key={`${evidenceTab}-${activeEvidencePage}`} className="evidence-panel text-xs" data-tab={evidenceTab}>
                {activeReadError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
                  <span>{activeReadError === 401 ? '登录已失效，请重新登录。'
                    : evidenceReload === 'failed' ? '重新读取失败，已保留本次查询的其他记录。'
                    : '这类证据暂时无法读取，记录数未知。'}</span>
                  {activeReadError !== 401 && <button type="button" className="work-secondary"
                    disabled={loading || switching || evidenceReload === 'loading' || corrBusy || healthBusy}
                    onClick={() => void fetchBattery(result.rawCode, 'evidence')}>
                    {evidenceReload === 'loading' ? '读取中…' : '重试读取证据'}
                  </button>}
                </div>}
                {!activeReadError && evidenceTab === 'history' && !result.history?.length &&
                  <p className="py-5 text-center text-ink-secondary">暂无状态变更记录</p>}
                {!activeReadError && evidenceTab === 'history' &&
                  (result.history ?? []).slice(evidenceStart, evidenceEnd).map((h, i) => (
                    <div
                      key={`${h.txId}-${evidenceStart + i}`}
                      className="evidence-row"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mono font-bold text-navy-900">v{h.value.version}</span>
                        <LifecycleBadge state={h.value.state}
                          label={h.value.version === result.battery?.version && h.value.state === result.battery.state
                            ? result.battery.statusLabel : h.value.statusLabel} />
                        <OrgBadge mspId={h.value.holderMSP} />
                        <StagePill stage="VALID" />
                      </div>
                      <HashChip value={h.txId} label="交易凭证" />
                      <time className="mono text-ink-secondary" dateTime={h.at}>{formatDateTime(h.at)}</time>
                    </div>
                  ))}

                {!activeReadError && evidenceTab === 'inspections' &&
                  ((result.inspections ?? []).length === 0 ? (
                    <div className="py-8 text-center text-ink-secondary">暂无直接质检签发记录</div>
                  ) : (
                    <InspectionRecords asset={result.battery} rows={(result.inspections ?? []).slice(evidenceStart, evidenceEnd)}
                      onDenied={hideRevokedReport} />
                  ))}

                {!activeReadError && evidenceTab === 'edges' &&
                  ((result.edges ?? []).length === 0 ? (
                    <div className="py-8 text-center text-ink-secondary">暂无装配边记录</div>
                  ) : (
                    (result.edges ?? []).slice(evidenceStart, evidenceEnd).map(edge => (
                      <div key={edge.id} className="subtle-surface flex flex-wrap items-center justify-between gap-2 p-3">
                        <div className="mono font-medium text-ink">
                          rev {edge.revision}：{edge.childId} → {edge.parentId}
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                              edge.activeTo ? 'bg-subtle text-ink-secondary' : 'bg-success/15 text-success'
                            }`}
                          >
                            {edge.activeTo ? '历史边' : '现行绑定'}
                          </span>
                          <HashChip value={edge.txId} />
                        </div>
                      </div>
                    ))
                  ))}

                {!activeReadError && evidenceTab === 'corrections' && (
                  <div className="space-y-3">
                    {(result.corrections ?? []).length === 0 ? (
                      <div className="py-4 text-center text-ink-secondary">暂无受控日期更正记录</div>
                    ) : (
                      (result.corrections ?? []).slice(evidenceStart, evidenceEnd).map(c => (
                        <div key={c.id} className="subtle-surface p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="mono font-bold text-ink">
                              {c.id} · {c.field}
                            </span>
                            <span className="rounded bg-brand/10 px-2 py-0.5 text-[11px] font-bold text-brand">
                              {c.state}
                            </span>
                          </div>
                          <div className="mono mt-1 text-[11px] text-ink-secondary">
                            {c.oldValue ?? c.from ?? '空'} → {c.newValue ?? c.to ?? '—'}
                          </div>
                          {c.state==='PENDING' && <p className="mt-1 text-xs">审批进度 {c.approvals?.length??0}/{c.requiredOrgs?.length??0} · 待签机构 {c.requiredOrgs?.filter(msp=>!c.approvals?.some(a=>a.msp===msp)).join('、')||'无'}</p>}
                          {c.state === 'PENDING' && c.proposerMSP === actor?.mspId && c.proposerRole === actor?.role &&
                            typeof result.correctionPolicyVersion === 'number' && c.policyVersion !== result.correctionPolicyVersion &&
                            <p className="mt-1 text-sm text-ink-secondary">策略已换版，原申请仅供核对。</p>}
                          {canApply(c, asOf) && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={correction.blocked}
                                onClick={() =>
                                  void actCorrection(c.id, Date.now())
                                }
                                className="work-primary"
                              >
                                应用生效
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}

                    {result.correctionPolicyVersion === null && mayPropose && <p role="status" className="text-sm text-ink-secondary">
                      暂未核对更正策略。<button type="button" className="work-secondary" disabled={writeBusy}
                        onClick={() => void fetchBattery(result.rawCode, 'evidence')}>重新核对策略</button>
                    </p>}
                    {result.battery.type === 'PACK' && mayPropose && result.correctionReviewAvailable === false && (
                      <p role="status" className="rounded-lg bg-canvas p-3 text-sm text-ink-secondary">
                        制造方、当前持有方和检测机构需分别复核。相关机构尚未全部开通独立复核，暂不能发起日期更正。
                      </p>
                    )}
                    {result.battery.type === 'PACK' && mayPropose && result.correctionReviewAvailable !== false && (
                      <form onSubmit={proposeCorrection} className="rounded-xl border border-line bg-white p-3.5">
                        <fieldset className="min-w-0 space-y-2.5" disabled={writeBusy}>
                        <div className="font-bold text-ink">发起受控日期更正提案（仅支持 PACK · 需多方批准）</div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <select
                            aria-label="更正字段" value={selectedDate}
                            disabled={correction.blocked} onChange={e => setCorrField(e.target.value as typeof corrField)}
                            className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs"
                          >
                            {eligibleDates.map(([field,label])=><option key={field} value={field}>{label}</option>)}
                          </select>
                          <input
                            type="text"
                            aria-label="拟更正日期" aria-invalid={!!correctionError} required placeholder="2026-12-08T08:00:00Z"
                            value={corrNewVal}
                            disabled={correction.blocked} onChange={e => setCorrNewVal(e.target.value)}
                            className="mono rounded-lg border border-line px-2.5 py-1.5 text-xs sm:col-span-2"
                          />
                        </div>
                        {correctionError && <p className="text-danger" role="status">{correctionError}</p>}
                        <label className="block text-xs">更正原因
                          <textarea disabled={correction.blocked} required maxLength={500} value={corrReason} onChange={e=>setCorrReason(e.target.value)}
                            className="mt-1 block w-full rounded-lg border border-line px-2.5 py-1.5" /></label>
                        <label className="block text-xs">业务凭证引用（工单编号或交接记录编号）
                          <input disabled={correction.blocked} required maxLength={300} value={corrEvidence} onChange={e=>setCorrEvidence(e.target.value)}
                            className="mt-1 block w-full rounded-lg border border-line px-2.5 py-1.5" /></label>
                        <button
                          type="submit"
                          disabled={!canCorrect}
                          className="work-primary"
                        >
                          {corrBusy ? '提交中...' : '发起日期更正申请'}
                        </button>
                        </fieldset>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </div>}

            {showLifecycleCard && (
              <div className={`min-w-0 empty:hidden ${lifecycleAvailable && evidenceTab ? 'order-first lg:order-none lg:col-span-5' : 'lg:col-span-12'}`}>
                <LifecycleEventCard
                  currentBattery={result.battery}
                  allAssets={samples}
                  pendingCode={pendingPackCode}
                  error={packError}
                  loading={loading || corrBusy || healthBusy || evidenceReload === 'loading'}
                  onSelectBattery={code => {
                    fromLedger.current = null;
                    if (code === result.battery?.code) {
                      lookupRequest.current?.abort();
                      lookupRequest.current = null;
                      requestSeq.current++;
                      setRead(null);
                      return;
                    }
                    void fetchBattery(code, 'lifecycle');
                  }}
                  onEventCommitted={async targetCode => {
                    if (lastCode.current !== result.battery?.code || lookupRequest.current) return;
                    await Promise.allSettled([
                      targetCode === result.battery.code ? fetchBattery(targetCode, 'evidence') : queryCode(targetCode, true),
                      refreshAssetsList(undefined, true),
                    ]);
                  }}
                />
              </div>
            )}

            {showHealthPanel && (
              <div inert={Boolean(pendingPackCode)} className={`card-surface min-w-0 p-5 ${!showLifecycleCard && healthOpen && showHealthImport ? 'lg:col-span-5' : 'lg:col-span-12'}`}>
                <SectionHeader
                  title="BMS 健康数据"
                  subtitle={showHealthImport ? '按当前电池编码导入检测快照。' : undefined}
                  icon={<Cpu className="h-4 w-4 text-teal" />}
                  action={
                    showHealthImport ? (
                      <button
                        type="button"
                        disabled={healthBusy}
                        onClick={() => setHealthOpen(v => !v)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs font-semibold text-brand transition hover:border-brand"
                      >
                        <Activity className="h-3.5 w-3.5" />
                        {healthOpen ? '收起导入' : '导入健康快照'}
                      </button>
                    ) : undefined
                  }
                />
                {healthBanner && <TxResultBanner result={healthBanner}
                  onClose={healthBanner.ok && retryRead ? undefined : () => setHealthBanner(null)} />}
                {healthBanner?.ok && retryRead}
                {healthOpen && showHealthImport && (
                  <form onSubmit={submitHealthImport} className="workspace-panel-in mb-3 space-y-2.5 rounded-xl border border-line bg-canvas p-3.5 text-xs">
                    <div className="font-semibold text-ink">签名导入模拟 BMS 快照</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="health-soh" className="mb-0.5 block text-[11px] text-ink-secondary">SOH 基点 (9650=96.5%)</label>
                        <input
                          type="number"
                          id="health-soh" required min={0} max={10000} step={1} placeholder="例如 9650" disabled={healthBusy}
                          aria-invalid={!!healthSohBp && !validSoh}
                          value={healthSohBp}
                          onChange={e => setHealthSohBp(e.target.value)}
                          className="mono w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="health-cycles" className="mb-0.5 block text-[11px] text-ink-secondary">循环次数 (cycleCount)</label>
                        <input
                          type="number"
                          id="health-cycles" required min={0} max={MAX_CYCLES} step={1} placeholder="例如 142" disabled={healthBusy}
                          aria-invalid={!!healthCycles && !validCycles}
                          value={healthCycles}
                          onChange={e => setHealthCycles(e.target.value)}
                          className="mono w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                    <p className="text-ink-secondary">SOH 填写 0–10000 的整数，循环次数填写非负整数。</p>
                    {(!!healthSohBp && !validSoh || !!healthCycles && !validCycles) &&
                      <p role="status" className="text-danger">请核对整数范围，循环次数上限为 {MAX_CYCLES}。</p>}
                    <button
                      type="submit"
                      disabled={!canImport}
                      className="work-primary w-full"
                    >
                      {healthBusy ? '签名导入中...' : '写入已签名健康快照'}
                    </button>
                  </form>
                )}
                {showHealth && result.health?.allowed && result.health.data ? (
                  <div className="subtle-surface p-3.5 text-xs">
                    {result.health.data.measuredAt || result.health.data.sohPct != null
                      ? <div className="font-bold text-success">已授权读取最新 BMS/检测快照</div>
                      : <div className="font-bold text-ink-secondary">当前电池暂无健康快照</div>}
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <div>
                        <span className="text-ink-secondary">SOH:</span>{' '}
                        <strong className="mono text-ink">
                          {result.health.data.sohPct !== null && result.health.data.sohPct !== undefined
                            ? `${result.health.data.sohPct}%`
                            : '暂无'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-ink-secondary">循环:</span>{' '}
                        <strong className="mono text-ink">{result.health.data.cycleCount ?? '暂无'}</strong>
                      </div>
                      <div>
                        <span className="text-ink-secondary">剩余寿命:</span>{' '}
                        <strong className="mono text-ink">暂无模型</strong>
                      </div>
                    </div>
                  </div>
                ) : (
                  showHealth && <p className="text-sm text-ink-secondary">
                    {result.health?.allowed ? '暂无健康快照' : '暂未取得健康数据'}
                  </p>
                )}
              </div>
            )}
          </div>

          <FieldEvidence asset={result.battery} history={result.history ?? []} historyStatus={evidenceError('history')} health={showHealth ? result.health : undefined} />
          {capabilities.canReadScans && scanDenied !== 'read' && <details className="card-surface work-disclosure p-4"
            onToggle={event => setScansOpen(event.currentTarget.open)}>
            <summary className="font-semibold text-ink">
              标签扫码站点记录与异地冲突监测
            </summary>
            <div className="mt-3">
              <ScanObservations active={scansOpen} key={`${actor?.name}-${result.battery.code}-${scanRevision}`} code={result.battery.code}
                canRecord={mayRecordScan} onDenied={setScanDenied} />
            </div>
          </details>}
        </>
      )}

      {/* 资产台账筛选与分页表 */}
      {!taskAsset && <div id="id-ledger" className="card-surface p-5">
        {registrationSync && <p role="status" className="mb-3 text-sm text-ink-secondary">{registrationSync}</p>}
        <SectionHeader
          title="链上电池资产台账" subtitle="选择一条记录查看电池数字身份证"
        />
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <input
            type="search"
            aria-label="搜索电池资产台账"
            value={filters.search}
            onChange={e => changeFilter('search', e.target.value)}
            placeholder="搜索资产 ID、编码、型号或批次..."
            className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs outline-none transition focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/15"
          />
          <select
            aria-label="按资产类型筛选"
            value={filters.type}
            onChange={e => changeFilter('type', e.target.value)}
            className="rounded-lg border border-line bg-white px-3 py-2 text-xs"
          >
            <option value="">类型：全部</option>
            <option value="CELL">电芯 (CELL)</option>
            <option value="MODULE">模组 (MODULE)</option>
            <option value="PACK">电池包 (PACK)</option>
          </select>
          <select
            aria-label="按生命周期筛选"
            value={filters.state}
            onChange={e => changeFilter('state', e.target.value)}
            className="rounded-lg border border-line bg-white px-3 py-2 text-xs"
          >
            <option value="">生命周期：全部</option>
            <option value="REGISTERED">未装配 (REGISTERED)</option>
            <option value="ASSEMBLED">已装配 (ASSEMBLED)</option>
            <option value="IN_USE">使用中 (IN_USE)</option>
            <option value="RETIRED">已退役 (RETIRED)</option>
            <option value="PROCESSED">已处理/报废 (PROCESSED)</option>
          </select>
          <select
            aria-label="按质检状态筛选"
            value={filters.quality}
            onChange={e => changeFilter('quality', e.target.value)}
            className="rounded-lg border border-line bg-white px-3 py-2 text-xs"
          >
            <option value="">质检状态：全部</option>
            <option value="QC_PASSED">合格 (QC_PASSED)</option>
            <option value="QC_REJECTED">不合格 (QC_REJECTED)</option>
            <option value="REVIEW_REQUIRED">待复核 (REVIEW_REQUIRED)</option>
            <option value="RETEST_PENDING">待复检</option>
            <option value="NOT_TESTED">未检测 (NOT_TESTED)</option>
          </select>
        </div>

        <OverviewLoadNotice
          loading={catalogStatus === 'loading'}
          error={typeof catalogStatus === 'number' ? catalogStatus : null}
          hasData={samples.length > 0}
          onRetry={() => { setCatalogStatus('loading'); void refreshAssetsList(); }}
        />
        {samples.length === 0 ? (
          catalogStatus === 'ready' && <p className="work-filter-empty" role="status">台账中暂无电池资产。</p>
        ) : pagedLedger.length === 0 ? (
          <div className="work-filter-empty" role="status">
            当前条件下未找到资产。
            <button type="button" onClick={clearLedgerFilters}>清除筛选</button>
          </div>
        ) : <div className="work-ledger overflow-x-auto rounded-xl border border-line/70">
          <table aria-label="电池资产台账" className="tg-table text-left text-xs">
            <thead>
              <tr>
                <th className="py-2.5 pr-3 pl-3">资产编号 / 24 位编码</th>
                <th className="py-2.5 pr-3">类型</th>
                <th className="py-2.5 pr-3">材料</th>
                <th className="py-2.5 pr-3">首次登记</th>
                <th className="py-2.5 pr-3">生命周期状态</th>
                <th className="py-2.5 pr-3">质检状态</th>
                <th className="py-2.5 pr-3 text-right">持有机构</th>
              </tr>
            </thead>
            <tbody ref={ledgerRows} className="divide-y divide-line/60">
              {pagedLedger.map(item => {
                const selected = result?.battery?.code === item.code;
                return (
                  <tr
                    key={item.id}
                    data-row-key={item.id}
                    onClick={() => { fromLedger.current = item.code; void queryCode(item.code); }}
                    data-current={selected}
                    className="asset-row cursor-pointer"
                  >
                    <td className="record-wide py-3 pr-3 pl-2">
                      <button type="button" aria-label={`查看资产 ${item.id}`} className="mono text-left font-bold text-ink">{item.id}</button>
                      {item.code === registeredCode && <span className="text-xs font-semibold text-teal">本次建档</span>}
                      <div className="mono text-xs text-ink-secondary">{item.code}</div>
                    </td>
                    <td className="py-3 pr-3 font-medium">
                      {PRODUCT_TYPE_LABELS[item.type]?.split(' ')[0] ?? item.type}
                    </td>
                    <td className="py-3 pr-3">{CHEMISTRY_LABELS[item.chemistry]?.split(' ')[0] ?? item.chemistry}</td>
                    <td data-field="登记于" className="py-3 pr-3">{item.registeredAt ? formatDateTime(item.registeredAt) : '未知'}</td>
                    <td className="py-3 pr-3 [&>span]:text-xs">
                      <LifecycleBadge state={item.state} label={item.statusLabel} />
                    </td>
                    <td className="py-3 pr-3 [&>span]:text-xs">
                      <QualityBadge quality={item.quality} pending={item.retestPending} />
                    </td>
                    <td data-field="持有方" className="py-3 pr-2 text-right [&>span]:text-xs">
                      <OrgBadge mspId={item.holderMSP} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>}
        <PaginationBar
          page={currentLedgerPage}
          totalPages={totalLedgerPages}
          totalItems={filteredLedger.length}
          onPageChange={setLedgerPage}
        />
      </div>}

      {showMesImport && (
        <details className="card-surface group p-4 text-xs">
          <summary className="cursor-pointer list-none font-bold text-ink flex items-center justify-between">
            <span>{capabilities.canBindAssembly ? '装配记录批量导入' : '产线生产记录批量导入'}</span>
            <span className="text-brand group-open:rotate-180 transition-transform">▾</span>
          </summary>
          <div className="mt-3">
            <MesImport />
          </div>
        </details>
      )}

      {/* 新增批次与 24 位编码建档抽屉 */}
      <RegistrationDrawer
        open={!!regBatchSeed}
        onClose={() => setRegBatchSeed('')}
        initialBatchId={regBatchSeed}
        registeredCode={registeredCode}
        onRegistered={code => {
          setRegisteredCode(code);
          setRegistrationSync('建档已由账本确认，正在同步台账。');
          clearLedgerFilters();
          void queryCode(code, true);
        }}
      />
    </div>
  );
}

export default function IdentityPage() {
  const { actor, switching } = useIdentity();
  if (!actor || switching) return <p role="status">正在读取资产访问权限…</p>;
  return (
    <Suspense
      fallback={
        <div className="card-surface space-y-3 p-6">
          <div className="skeleton-block h-6 w-64" />
          <div className="skeleton-block h-24 w-full" />
        </div>
      }
    >
      <IdentityContent key={actor.name} />
    </Suspense>
  );
}
