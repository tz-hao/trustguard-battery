'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import './trace.css';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowRight,
  GitBranch,
  History,
  Layers,
  Move,
  RotateCcw,
  ShieldAlert,
  Wrench,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useIdentity } from '@/components/IdentityProvider';
import { useOverview } from '@/lib/use-overview';
import {
  EmptyState,
  HashChip,
  LifecycleBadge,
  PageBanner,
  QualityBadge,
  SectionHeader,
} from '@/components/Badges';
import { AssemblyWorkbench, type AssemblyReceipt } from '@/components/AssemblyWorkbench';
import { BatchInvestigation } from '@/components/BatchInvestigation';
import { PagedRecords, SlideDrawer } from '@/components/Visuals';
import { CHEMISTRY_LABELS, type BatteryAssetView } from '@/lib/types';

interface BatchSummary {
  id: string;
  makerMSP: string;
  materialLotIds: string[];
  simulation: boolean;
  cellCount: number;
  cells: {
    id: string;
    code: string;
    chemistry: string;
    model: string;
    state: string;
    quality: string;
    parentId: string | null;
  }[];
}

interface TracePath {
  cellId: string;
  moduleId: string;
  packId: string;
  edgeIds: string[];
  historical: boolean;
}

interface TraceResponse {
  mode: 'batch' | 'asset';
  trace?: {
    batchId: string;
    current: { packIds: string[]; paths: TracePath[] };
    historical: { packIds: string[]; paths: TracePath[]; uncertainPaths?: TracePath[] };
    packs: BatteryAssetView[];
    source: string;
    indexedBlock: string | null;
    ledgerHeight: string;
    stale: boolean;
    updatedAt: string | null;
  };
  batchMeta?: BatchSummary | null;
  modules?: BatteryAssetView[];
  asset?: BatteryAssetView;
  ancestry?: BatteryAssetView[];
  snapshot?: { hash: string; assets: BatteryAssetView[] } | null;
  edges?: { id: string; parentId: string; childId: string; revision: number; activeFrom: string; activeTo: string | null; txId: string }[];
}

interface GraphNode {
  id: string;
  label: string;
  code?: string;
  type: 'MATERIAL' | 'BATCH' | 'CELL' | 'MODULE' | 'PACK' | 'LIFECYCLE';
  quality?: string;
  state?: string;
  chemistry?: string;
}

interface GraphEdge {
  from: string;
  to: string;
  historical: boolean;
}

function qualityStyle(q?: string) {
  if (q === 'QC_PASSED') return { stroke: '#0F9D8A', badgeBg: '#159B76', text: '#6EE7B7' };
  if (q === 'QC_REJECTED') return { stroke: '#DC5353', badgeBg: '#DC5353', text: '#FCA5A5' };
  if (q === 'REVIEW_REQUIRED') return { stroke: '#D99A2B', badgeBg: '#D99A2B', text: '#FDE68A' };
  return { stroke: '#3185D8', badgeBg: '#64748B', text: '#CBD5E1' };
}

function TraceContent() {
  const searchParams = useSearchParams();
  const { actor, capabilities, switching } = useIdentity();
  const qBatch = searchParams.get('batchId') ?? '';
  const qAsset = searchParams.get('assetId') ?? '';
  const qCell = searchParams.get('cellId') ?? '';
  const qView = searchParams.get('view') ?? '';

  const batchCatalog = useOverview<{ batches: BatchSummary[] }>('/api/bff/batches', actor?.name);
  const assetCatalog = useOverview<{ assets: BatteryAssetView[] }>('/api/bff/assets', actor?.name);
  const batches = batchCatalog.data?.batches ?? [];
  const packs = assetCatalog.data?.assets.filter(a => a.type === 'PACK') ?? [];
  const cellsAll = assetCatalog.data?.assets.filter(a => a.type === 'CELL') ?? [];
  const failedCatalogs = [
    batchCatalog.error !== null && '批次',
    assetCatalog.error !== null && '电芯和电池包',
  ].filter(Boolean).join('、');
  const selectedAsset = qCell || (!qBatch ? qAsset : '');
  const selectedBatch = selectedAsset ? '' : qBatch || batches[0]?.id || '';
  const traceMode = selectedAsset
    ? (qCell || qView === 'forward' ? 'forward' : 'reverse')
    : (qView === 'history' ? 'history' : 'batch');
  const query = selectedAsset ? `assetId=${encodeURIComponent(selectedAsset)}&view=${traceMode}`
    : selectedBatch ? `batchId=${encodeURIComponent(selectedBatch)}` : '';
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{query: string; revision: number; data: TraceResponse | null} | null>(null);
  const current = response?.query === query && response.revision === revision ? response : null;
  const loading = Boolean(query && !current);
  const data = current?.data ?? null;
  const traceError = current && !data;
  const waiting = loading || (!query && batchCatalog.loading);
  const [drawerNode, setDrawerNode] = useState<GraphNode | null>(null);

  // Assembly Authorization & Binding Drawer State
  const [assemblyOpen, setAssemblyOpen] = useState(false);
  const [assemblyReceipts, setAssemblyReceipts] = useState<AssemblyReceipt[]>([]);
  // Interactive pan, zoom & per-node drag offsets
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showHistorical, setShowHistorical] = useState(true);
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});

  const canvas = useRef<HTMLDivElement>(null);
  const canvasDrag = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const nodeDrag = useRef<{ id: string; startX: number; startY: number; origDx: number; origDy: number } | null>(null);

  const suppressNodeClick = useRef(false);
  const resetLayout = useCallback(() => {
    setZoom(1);
    canvas.current?.scrollTo({left:0, top:0});
    setPan({ x: 0, y: 0 });
    setNodeOffsets({});
  }, []);

  function selectTrace(id: string, mode: 'batch' | 'history' | 'reverse' | 'forward') {
    if (!id) return;
    const encoded = encodeURIComponent(id);
    const params = mode === 'forward' ? `cellId=${encoded}`
      : mode === 'reverse' ? `assetId=${encoded}&view=reverse`
      : `batchId=${encoded}${mode === 'history' ? '&view=history' : ''}`;
    if (mode === 'history') setShowHistorical(true);
    setDrawerNode(null);
    resetLayout();
    if ((selectedBatch === id && (mode === 'history' || mode === 'batch')) ||
        (selectedAsset === id && mode === traceMode)) {
      setRevision(n => n + 1);
    }
    window.history.replaceState(null, '', `/trace?${params}`);
  }

  // The address bar is the only source of trace requests, including deep links and browser navigation.
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch(`/api/bff/trace?${query}`, { cache: 'no-store', signal })
      .then(async res => {
        if (!res.ok) throw new Error('TRACE_UNAVAILABLE');
        const data = await res.json() as TraceResponse;
        if (!signal.aborted) setResponse({ query, revision, data });
      })
      .catch(() => {
        if (!signal.aborted) setResponse({ query, revision, data: null });
      });
    return () => controller.abort();
  }, [query, revision]);

  // Build full lineage graph columns: Material/Batch -> Cell -> Module -> PACK -> Use/Scrap Stage
  const graph: {
    cols: GraphNode[][];
    edges: GraphEdge[];
  } | null = (() => {
    if (!data) return null;
    if (data.mode === 'batch' && data.trace) {
      const cells = data.batchMeta?.cells ?? [];
      const paths = showHistorical ? data.trace.historical.paths : data.trace.current.paths;
      const visibleModules = new Set([...paths.map(p => p.moduleId), ...cells.flatMap(c => c.parentId ? [c.parentId] : [])]);
      const visiblePacks = new Set(paths.map(p => p.packId));
      const mods = (data.modules ?? []).filter(m => visibleModules.has(m.id));
      const packList = (data.trace.packs ?? []).filter(p => visiblePacks.has(p.id));
      const lifecycleNodes: GraphNode[] = packList
        .filter(p => ['IN_USE', 'RETIRED', 'RECEIVED_FOR_RECYCLING', 'PROCESSED'].includes(p.state))
        .map(p => ({
          id: `stage-${p.id}`,
          label: p.scrapped ? '已报废确认' : p.state === 'IN_USE' ? '整车使用中' : '退役/回收',
          type: 'LIFECYCLE',
          state: p.state,
            quality: p.quality,
        }));

      return {
        cols: [
          [{ id: data.trace.batchId, label: data.trace.batchId, type: 'BATCH' as const }],
          cells.map(c => ({
            id: c.id,
            label: c.id,
            code: c.code,
            type: 'CELL' as const,
            quality: c.quality,
            state: c.state,
            chemistry: c.chemistry,
          })),
          mods.map(m => ({
            id: m.id,
            label: m.id,
            code: m.code,
            type: 'MODULE' as const,
            quality: m.quality,
            state: m.state,
            chemistry: m.chemistry,
          })),
          packList.map(p => ({
            id: p.id,
            label: p.id,
            code: p.code,
            type: 'PACK' as const,
            quality: p.quality,
            state: p.state,
            chemistry: p.chemistry,
          })),
          lifecycleNodes,
        ],
        edges: [
          ...cells.map(c => ({ from: data.trace!.batchId, to: c.id, historical: false })),
          ...cells.flatMap(c => c.parentId ? [{ from: c.id, to: c.parentId, historical: false }] : []),
          ...paths.filter(p => !cells.some(c => c.id === p.cellId && c.parentId === p.moduleId))
            .map(p => ({ from: p.cellId, to: p.moduleId, historical: p.historical })),
          ...mods.flatMap(m => m.parentId && visiblePacks.has(m.parentId) ? [{ from: m.id, to: m.parentId, historical: false }] : []),
          ...paths.filter(p => !mods.some(m => m.id === p.moduleId && m.parentId === p.packId))
            .map(p => ({ from: p.moduleId, to: p.packId, historical: p.historical })),
          ...lifecycleNodes.map(ln => ({ from: ln.id.replace('stage-', ''), to: ln.id, historical: false })),
        ],
      };
    }

    if (data.mode === 'asset' && data.asset) {
      const snapAssets = data.snapshot?.assets ?? [data.asset, ...(data.ancestry ?? [])];
      const cells = snapAssets.filter(a => a.type === 'CELL');
      const mods = snapAssets.filter(a => a.type === 'MODULE');
      const packList = snapAssets.filter(a => a.type === 'PACK');
      const batchNodes = [...new Set(cells.map(c => c.batchId).filter(Boolean))] as string[];
      const lifecycleNodes: GraphNode[] = packList
        .filter(p => ['IN_USE', 'RETIRED', 'RECEIVED_FOR_RECYCLING', 'PROCESSED'].includes(p.state))
        .map(p => ({
          id: `stage-${p.id}`,
          label: p.scrapped ? '已报废确认' : p.state === 'IN_USE' ? '整车使用中' : '退役/回收',
          type: 'LIFECYCLE',
          state: p.state,
          quality: p.quality,
        }));

      return {
        cols: [
          batchNodes.map(id => ({ id, label: id, type: 'BATCH' as const })),
          cells.map(c => ({
            id: c.id,
            label: c.id,
            code: c.code,
            type: 'CELL' as const,
            quality: c.quality,
            state: c.state,
            chemistry: c.chemistry,
          })),
          mods.map(m => ({
            id: m.id,
            label: m.id,
            code: m.code,
            type: 'MODULE' as const,
            quality: m.quality,
            state: m.state,
            chemistry: m.chemistry,
          })),
          packList.map(p => ({
            id: p.id,
            label: p.id,
            code: p.code,
            type: 'PACK' as const,
            quality: p.quality,
            state: p.state,
            chemistry: p.chemistry,
          })),
          lifecycleNodes,
        ],
        edges: [
          ...cells.filter(c => c.batchId).map(c => ({ from: c.batchId!, to: c.id, historical: false })),
          ...cells.filter(c => c.parentId).map(c => ({ from: c.id, to: c.parentId!, historical: false })),
          ...mods.filter(m => m.parentId).map(m => ({ from: m.id, to: m.parentId!, historical: false })),
          ...lifecycleNodes.map(ln => ({ from: ln.id.replace('stage-', ''), to: ln.id, historical: false })),
        ],
      };
    }
    return null;
  })();

  const columnTitles = ['原料 / 批次', '电芯单体', '模组', '电池包', '在用 / 退役 / 回收'];
  const columns = (graph?.cols ?? []).map((items, i) => ({ items, title: columnTitles[i] }))
    .filter(({items}) => items.length > 0);
  const maxRows = Math.max(1, ...columns.map(({items}) => items.length));
  const canvasHeight = 56 + maxRows * 96;
  const svgWidth = Math.max(1, columns.length) * 242;
  const basePos = new Map<string, { x: number; y: number }>();
  const columnX = (index: number) => 121 + 242 * index;
  columns.forEach(({items}, cIdx) => {
    const step = (canvasHeight - 56) / items.length;
    items.forEach((item, rIdx) => {
      const off = nodeOffsets[item.id] ?? { dx: 0, dy: 0 };
      basePos.set(item.id, { x: columnX(cIdx) + off.dx, y: 44 + step * (rIdx + .5) + off.dy });
    });
  });

  // Keep ordinary wheel gestures available for the page and tall graphs.
  const hasGraph = Boolean(graph);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    function wheel(event: WheelEvent) {
      if (!event.altKey || !event.deltaY) return;
      event.preventDefault();
      setZoom(z => Math.min(2.2, Math.max(.55, Number((z + (event.deltaY < 0 ? .1 : -.1)).toFixed(2)))));
    }
    el.addEventListener('wheel', wheel, {passive:false});
    return () => el.removeEventListener('wheel', wheel);
  }, [hasGraph]);

  // Highlight connected edges when a node is selected
  const connectedIds = new Set<string>();
  if (drawerNode && graph) {
    connectedIds.add(drawerNode.id);
    for (const e of graph.edges) {
      if (e.from === drawerNode.id || e.to === drawerNode.id) {
        connectedIds.add(e.from);
        connectedIds.add(e.to);
      }
    }
  }

  const showAssemblyButton = capabilities.canAuthorizeAssembly || capabilities.canBindAssembly;
  const batchTrace = data?.trace;
  const currentPacks = new Set(batchTrace?.current.packIds ?? []);
  const formerPacks = batchTrace?.historical.packIds.filter(id => !currentPacks.has(id)) ?? [];
  const visiblePaths = (showHistorical ? batchTrace?.historical : batchTrace?.current)?.paths ?? [];

  return (
    <div className="space-y-5">
      <PageBanner
        title="电池谱系追溯"
        right={showAssemblyButton &&
          <button type="button" data-primary onClick={()=>setAssemblyOpen(true)} className="work-primary">
            <Wrench className="h-4 w-4"/>
            {capabilities.canAuthorizeAssembly ? '电芯供货授权' : '装配清单'}
          </button>
        }
      />

      {failedCatalogs && <div role="alert" className="card-surface flex flex-wrap items-center justify-between gap-3 p-4">
        <span>{failedCatalogs}目录读取失败。已加载的追溯对象仍可使用。</span>
        <button type="button" className="work-secondary" onClick={() => {
          if (batchCatalog.error !== null) void batchCatalog.load();
          if (assetCatalog.error !== null) void assetCatalog.load();
        }}>重试目录</button>
      </div>}
      {data?.ancestry && <p role="status" className="card-surface p-3">当前装配路径　{[data.asset!, ...data.ancestry].map(node => node.id).join(' → ')}{!data.ancestry.length && '（未装配）'}</p>}
      {/* 四种追溯视角切换栏 */}
      <section className="card-surface trace-chooser">
        <div className="trace-selection">
          <div className="trace-modes" role="group" aria-label="追溯方向">
            {[
              { id: 'batch', label: '批次影响范围', available: batches.length > 0 },
              { id: 'forward', label: '电芯 → PACK', available: cellsAll.length > 0 },
              { id: 'reverse', label: 'PACK → 电芯', available: packs.length > 0 },
              { id: 'history', label: '历史拆装换件', available: batches.length > 0 },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={traceMode === tab.id}
                disabled={!tab.available}
                onClick={() => {
                  if (tab.id === 'batch' || tab.id === 'history') {
                    const bId = selectedBatch || batches[0]?.id;
                    if (bId) selectTrace(bId, tab.id);
                  } else if (tab.id === 'reverse') {
                    const pId = packs.find(p => p.id === selectedAsset)?.id ?? packs[0]?.id;
                    if (pId) selectTrace(pId, 'reverse');
                  } else {
                    const cell = cellsAll.find(c => c.id === selectedAsset) ?? cellsAll[0];
                    if (cell) selectTrace(cell.id, 'forward');
                  }
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="trace-choice">
            <h2 className="text-sm font-semibold text-ink">选择追溯对象</h2>
            {(traceMode === 'batch' || traceMode === 'history') && <select
              aria-label="选择电芯批次"
              value={selectedBatch}
              onChange={e => e.target.value && selectTrace(e.target.value, traceMode === 'history' ? 'history' : 'batch')}
              className="mono w-full rounded-lg border border-line bg-white px-3 py-2"
            >
              <option value="">选择电芯批次...</option>
              {selectedBatch && !batches.some(b => b.id === selectedBatch) && <option value={selectedBatch}>{selectedBatch}</option>}
              {batches.map(b => (
                <option key={b.id} value={b.id}>
                  {b.id} ({b.cellCount} 电芯)
                </option>
              ))}
            </select>}

            {(traceMode === 'forward' || traceMode === 'reverse') && <select
              value={selectedAsset}
              aria-label={traceMode === 'forward' ? '正向追溯电芯' : '反向追溯电池包'}
              onChange={e => selectTrace(e.target.value, traceMode)}
              className="mono w-full rounded-lg border border-line bg-white px-3 py-2"
            >
              <option value="">{traceMode === 'forward' ? '选择电芯...' : '选择电池包 PACK...'}</option>
              {selectedAsset && !(traceMode === 'forward' ? cellsAll : packs).some(a => a.id === selectedAsset) &&
                <option value={selectedAsset}>{selectedAsset}</option>}
              {(traceMode === 'forward' ? cellsAll : packs).map(p => (
                <option key={p.id} value={p.id}>
                  {p.id} ({p.state})
                </option>
              ))}
            </select>}
          </div>
        </div>
        <aside aria-live="polite" className="trace-summary">
          {batchTrace ? <>
            <dl className="grid grid-cols-2 gap-3">
              <div><dt className="text-xs text-slate-600">当前包含 · PACK</dt><dd className="text-2xl font-bold">{currentPacks.size}</dd></div>
              <div><dt className="text-xs text-slate-600">仅历史关联 · PACK</dt><dd className="text-2xl font-bold">{formerPacks.length}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-slate-600">索引区块 {batchTrace.indexedBlock ?? '未知'} · 账本高度 {batchTrace.ledgerHeight}
              {batchTrace.stale && ' · 索引同步中，范围可能不完整'}</p>
            {!!batchTrace.historical.uncertainPaths?.length && <details className="work-disclosure mt-2 text-xs">
              <summary>待核验装配先后顺序 · {batchTrace.historical.uncertainPaths.length} 条</summary>
              <PagedRecords key={batchTrace.batchId} items={batchTrace.historical.uncertainPaths} label="待核验装配顺序分页">
                {items => items.map(p => <p className="mt-1 break-all font-mono" key={p.edgeIds.join('|')}>{p.cellId} → {p.moduleId} → {p.packId}</p>)}
              </PagedRecords>
            </details>}
          </> : data?.asset ? <div className="workspace-panel-in" key={data.asset.id}>
            <h3 className="mono font-semibold">{data.asset.code || data.asset.id}</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              <LifecycleBadge state={data.asset.state} label={data.asset.statusLabel} />
              <QualityBadge quality={data.asset.quality} />
            </div>
          </div> : traceError ? <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
            <span>谱系读取失败，请重试。</span>
            <button type="button" className="work-secondary" onClick={() => setRevision(n => n + 1)}>重试追溯</button>
          </div> : <p className="text-sm">{waiting ? '正在查询账本与谱系索引…' : '选择对象后可查看上下游组件及链上状态。'}</p>}
        </aside>
      </section>

      {batchTrace && <BatchInvestigation key={actor?.name + batchTrace.batchId} batchId={batchTrace.batchId} />}

      {/* 交互式工业谱系图画布（呼应效果图 2） */}
      <div className="navy-control-panel trace-panel p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-white">
              <GitBranch className="h-4 w-4 text-[#0F9D8A]" />
              {loading
                ? '正在构建谱系图谱...'
                : data?.mode === 'batch'
                  ? `批次影响追溯：${data.trace?.batchId}`
                  : data?.asset
                    ? `资产谱系溯源：${data.asset.id}`
                    : '谱系关系画布'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {batchTrace && <button
              type="button"
              aria-pressed={showHistorical}
              onClick={() => setShowHistorical(v => !v)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
                showHistorical
                  ? 'border-[#0F9D8A] bg-[#0F9D8A]/20 text-teal-200'
                  : 'border-[#1e3a5c] bg-[#10243A] text-slate-300'
              }`}
            >
              {showHistorical ? '含历史装配边' : '仅当前装配'}
            </button>}
            <button
              type="button"
              onClick={() => setZoom(z => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
              className="rounded-md border border-[#1e3a5c] bg-[#10243A] p-1.5 text-slate-200 hover:bg-[#17324f]"
              disabled={!graph || zoom <= 0.55} title="缩小"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="mono min-w-[44px] text-center text-[11px] text-slate-200">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom(z => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
              className="rounded-md border border-[#1e3a5c] bg-[#10243A] p-1.5 text-slate-200 hover:bg-[#17324f]"
              disabled={!graph || zoom >= 2.2} title="放大"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!graph}
              onClick={resetLayout}
              className="inline-flex items-center gap-1 rounded-md border border-[#1e3a5c] bg-[#10243A] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#17324f]"
            >
              <RotateCcw className="h-3 w-3" />
              重置画布
            </button>
          </div>
        </div>

        {!graph ? (
          waiting ? <p className="trace-loading" role="status">正在读取装配关系…</p>
            : traceError || !query ? <p className="trace-loading">{traceError ? '重新读取后将展示装配关系' : '请选择追溯对象'}</p>
            : <EmptyState title="暂无可展示的谱系节点" dark />
        ) : (
          <div
            ref={canvas}
            onPointerDown={e => {
              if (e.button || e.pointerType === 'touch') return;
              if ((e.target as HTMLElement).closest('[data-node="true"]')) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              canvasDrag.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y };
            }}
            onPointerMove={e => {
              if (nodeDrag.current) {
                const dx = (e.clientX - nodeDrag.current.startX) / zoom;
                const dy = (e.clientY - nodeDrag.current.startY) / zoom;
                if (Math.hypot(dx, dy) > 3) suppressNodeClick.current = true;
                const id = nodeDrag.current.id;
                const origDx = nodeDrag.current.origDx;
                const origDy = nodeDrag.current.origDy;
                setNodeOffsets(prev => ({ ...prev, [id]: { dx: origDx + dx, dy: origDy + dy } }));
                return;
              }
              if (canvasDrag.current) {
                setPan({
                  x: canvasDrag.current.origX + (e.clientX - canvasDrag.current.startX),
                  y: canvasDrag.current.origY + (e.clientY - canvasDrag.current.startY),
                });
              }
            }}
            onPointerUp={() => {
              canvasDrag.current = null;
              nodeDrag.current = null;
            }}
            onPointerCancel={() => {
              canvasDrag.current = null;
              nodeDrag.current = null;
            }}
            className="trace-dark-grid relative cursor-grab overflow-auto rounded-xl border border-[#1e3a5c] select-none active:cursor-grabbing"
          >
            <svg className="trace-graph" style={{ minWidth: svgWidth }} width="100%" height={canvasHeight}
              viewBox={`0 0 ${svgWidth} ${canvasHeight}`} aria-label="电池装配与流转关系">
              <defs>
                <marker id="arr-teal" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L7,3 z" fill="#0F9D8A" />
                </marker>
                <marker id="arr-warn" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L7,3 z" fill="#D99A2B" />
                </marker>
                <marker id="arr-hist" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                  <path d="M0,0 L0,6 L7,3 z" fill="#64748B" />
                </marker>
              </defs>

              <g transform={`translate(${pan.x}, ${pan.y})`}><g className="trace-zoom" style={{transform: `scale(${zoom})`}}>
                {columns.map(({title},index) => ({x:columnX(index), title})).map(h => (
                    <g key={h.title}>
                      <rect x={h.x - 66} y="12" width="132" height="26" rx="4" fill="#10243A" stroke="#1e3a5c" />
                      <text x={h.x} y="30" textAnchor="middle" fontSize="13" fontWeight="700" fill="#CBD5E1">
                        {h.title}
                      </text>
                    </g>
                  ))}

                {/* Edges */}
                {graph.edges.map((e, idx) => {
                  const p1 = basePos.get(e.from);
                  const p2 = basePos.get(e.to);
                  if (!p1 || !p2) return null;
                  const highlighted = drawerNode ? connectedIds.has(e.from) && connectedIds.has(e.to) : true;
                  const x1 = p1.x + 97;
                  const y1 = p1.y;
                  const x2 = p2.x - 101;
                  const y2 = p2.y;
                  const d = `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`;
                  return (
                    <g key={`${e.from}-${e.to}-${idx}`}>
                      <path
                        d={d}
                        fill="none"
                        stroke={e.historical ? '#64748B' : highlighted ? '#0F9D8A' : '#3185D8'}
                        strokeOpacity={highlighted ? 0.9 : 0.22}
                        strokeWidth={e.historical ? 1.5 : highlighted ? 2.4 : 1.6}
                        strokeDasharray={e.historical ? '6 4' : undefined}
                        markerEnd={e.historical ? 'url(#arr-hist)' : 'url(#arr-teal)'}
                      />
                      {!e.historical && highlighted && (
                        <path
                          d={d}
                          fill="none"
                          stroke="#5EEAD4"
                          strokeOpacity="0.85"
                          strokeWidth="1.6"
                          className="svg-dash-flow-slow"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Nodes (Draggable!) */}
                {graph.cols.flat().map(node => {
                  const pos = basePos.get(node.id);
                  if (!pos) return null;
                  const st = qualityStyle(node.quality);
                  const isSel = drawerNode?.id === node.id;
                  const dimmed = Boolean(drawerNode && !connectedIds.has(node.id));
                  const w = 194;
                  const h = 74;
                  return (
                    <g
                      key={node.id}
                      data-node="true"
                      role="button"
                      tabIndex={0}
                      aria-label={`查看 ${node.type} ${node.label} 证据`}
                      aria-pressed={isSel}
                      style={{ opacity: dimmed ? 0.38 : 1 }}
                      className="cursor-pointer"
                      onPointerDown={ev => {
                        ev.stopPropagation();
                        suppressNodeClick.current = false;
                        if (ev.pointerType === 'touch' || ev.button) return;
                        ev.currentTarget.setPointerCapture(ev.pointerId);
                        const cur = nodeOffsets[node.id] ?? { dx: 0, dy: 0 };
                        nodeDrag.current = {
                          id: node.id,
                          startX: ev.clientX,
                          startY: ev.clientY,
                          origDx: cur.dx,
                          origDy: cur.dy,
                        };
                      }}
                      onClick={ev => {
                        ev.stopPropagation();
                        if (suppressNodeClick.current) return;
                        setDrawerNode(node);
                      }}
                      onKeyDown={ev => {
                        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setDrawerNode(node); }
                      }}
                    >
                      <title>{node.label}</title>
                      <rect
                        x={pos.x - w / 2}
                        y={pos.y - h / 2}
                        width={w}
                        height={h}
                        rx={8}
                        fill="#10243A"
                        stroke={isSel ? '#2563EB' : st.stroke}
                        strokeWidth={isSel ? 2.6 : 1.6}
                      />
                      <circle cx={pos.x - w / 2 + 12} cy={pos.y - 19} r="4" fill={st.badgeBg} />
                      <text x={pos.x - w / 2 + 22} y={pos.y - 15} fontSize="12" fontWeight="700" fill={st.text}>
                        {node.type} {node.chemistry ? `· ${node.chemistry}` : ''}
                      </text>
                      <text x={pos.x - w / 2 + 12} y={pos.y + 5} fontSize="13" fontWeight="700" fill="#FFFFFF">
                        {node.label.length > 20 ? `${node.label.slice(0, 18)}..` : node.label}
                      </text>
                      <text x={pos.x - w / 2 + 12} y={pos.y + 24} fontSize="12" fill="#b9c9da">
                        {node.code ? `码 ..${node.code.slice(-8)}` : node.state ?? '关联谱系节点'}
                      </text>
                    </g>
                  );
                })}
              </g></g>
            </svg>
            <div className="trace-guide">
              <span>{columns.reduce((count, col) => count+col.items.length,0)} 个节点 · {graph.edges.length} 条关系</span>
              <span>点击节点查看证据</span>
              <span><Move size={14}/>拖动排布 · Alt + 滚轮缩放</span>
            </div>
          </div>
        )}
      </div>

      {/* 底部：受影响 PACK 与装配路径表（呼应效果图 2） */}
      {data?.mode === 'batch' && data.trace && (
        <div className="card-surface p-5">
          <SectionHeader
            title={`受影响 PACK 清单与完整装配路径（现行 ${data.trace.current.packIds.length} · 含历史 ${data.trace.historical.packIds.length}）`}
            subtitle="一旦某批次电芯发现内阻或容量异常，立即锁定全部受影响模组、PACK 及当前持有企业"
            action={
              actor?.mspId==='LabOrgMSP' && ['auditor','inspector'].includes(actor.role) ? <Link
                href="/inspections#measurement-evidence"
                className="inline-flex items-center gap-1 rounded-lg bg-[#DC5353] px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-600"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                核对检测量测依据
              </Link> : undefined
            }
          />

          {visiblePaths.length === 0 ? (
            <EmptyState title={showHistorical ? '当前索引未发现已确认的下游 PACK 路径' : '当前未装配至下游 PACK'} />
          ) : (
            <div className="work-ledger overflow-x-auto">
              <table aria-label="电池包装配路径" className="w-full text-left text-sm">
                <thead className="border-b border-[#dce4ee] text-[11px] text-[#64748B]">
                  <tr>
                    <th className="py-2 pr-3">序号</th>
                    <th className="py-2 pr-3">PACK 编号</th>
                    <th className="py-2 pr-3">完整装配路径（批次 → 电芯 → 模组 → PACK）</th>
                    <th className="py-2 pr-3">关系状态</th>
                    <th className="py-2 pr-3">PACK 生命周期</th>
                    <th className="py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2F7]">
                  {visiblePaths.map((path, idx) => {
                    const pAsset = data.trace?.packs.find(p => p.id === path.packId);
                    return (
                      <tr key={`${path.packId}-${idx}`} className="hover:bg-[#F4F7FA]">
                        <td className="mono py-2.5 pr-3 text-[#64748B]">{idx + 1}</td>
                        <td className="mono py-2.5 pr-3 font-bold text-[#172B3A]">{path.packId}</td>
                        <td data-field="装配路径" className="record-wide mono py-2.5 pr-3 text-[11px] text-[#172B3A]">
                          {data.trace?.batchId} → {path.cellId} → {path.moduleId} → {path.packId}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3">
                          <span
                            className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-[10px] font-bold ${
                              path.historical ? 'bg-[#EDF2F7] text-[#64748B]' : 'bg-[#159B76]/15 text-[#159B76]'
                            }`}
                          >
                            {path.historical ? '历史拆装边' : '现行有效装配'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3">
                          {pAsset ? <LifecycleBadge state={pAsset.state} /> : '—'}
                        </td>
                        <td className="record-end record-actions whitespace-nowrap py-2.5 text-right">
                          {pAsset && (
                            <Link
                              href={`/identity?code=${encodeURIComponent(pAsset.code)}`}
                              className="whitespace-nowrap font-semibold text-[#2563EB] hover:underline"
                            >
                              数字身份证 →
                            </Link>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {data?.mode === 'asset' && data.edges && (
        <div className="card-surface p-5">
          <SectionHeader
            title="历史拆装、返工与换件装配边记录"
            subtitle="所有变更通过 revision 递增保留历史边，保证质量事故追责可回溯"
            icon={<History className="h-4 w-4 text-[#2563EB]" />}
          />
          {data.edges.length === 0 ? (
            <EmptyState title="暂无装配边记录" />
          ) : (
            <div className="space-y-2 text-xs">
              {data.edges.map(edge => (
                <div key={edge.id} className="subtle-surface flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="mono font-semibold text-[#172B3A]">
                    rev {edge.revision}：{edge.childId} → {edge.parentId}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                        edge.activeTo ? 'bg-[#EDF2F7] text-[#64748B]' : 'bg-[#159B76]/15 text-[#159B76]'
                      }`}
                    >
                      {edge.activeTo ? '历史边 (已拆解)' : '现行绑定'}
                    </span>
                    <HashChip value={edge.txId} label="tx" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 右侧节点取证抽屉 */}
      <SlideDrawer
        open={Boolean(drawerNode)}
        onClose={() => setDrawerNode(null)}
        title={drawerNode ? `谱系节点详情 · ${drawerNode.id}` : ''}
        subtitle={drawerNode ? `层级类型：${drawerNode.type}` : undefined}
      >
        {drawerNode && (
          <div className="space-y-4 text-xs">
            <div className="subtle-surface space-y-2 p-4">
              <div className="flex justify-between">
                <span className="text-[#64748B]">节点标识</span>
                <span className="mono font-bold text-[#172B3A]">{drawerNode.id}</span>
              </div>
              {drawerNode.code && (
                <div className="flex justify-between">
                  <span className="text-[#64748B]">24 位标准编码</span>
                  <span className="mono font-bold text-[#2563EB]">{drawerNode.code}</span>
                </div>
              )}
              {drawerNode.type === 'BATCH' && data?.batchMeta?.materialLotIds.length ? (
                <div><span className="text-[#64748B]">关联原料批次</span>
                  <p className="mt-1 break-all font-mono">{data.batchMeta.materialLotIds.join('、')}</p></div>
              ) : null}
              {drawerNode.chemistry && (
                <div className="flex justify-between">
                  <span className="text-[#64748B]">材料体系</span>
                  <span className="font-semibold">{CHEMISTRY_LABELS[drawerNode.chemistry] ?? drawerNode.chemistry}</span>
                </div>
              )}
              {drawerNode.quality && (
                <div className="flex justify-between">
                  <span className="text-[#64748B]">质量结论</span>
                  <QualityBadge quality={drawerNode.quality} />
                </div>
              )}
              {drawerNode.state && (
                <div className="flex justify-between">
                  <span className="text-[#64748B]">生命周期状态</span>
                  <LifecycleBadge state={drawerNode.state} />
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {drawerNode.type === 'PACK' && (
                <button
                  type="button"
                  onClick={() => selectTrace(drawerNode.id, 'reverse')}
                  className="work-secondary"
                >
                  <Layers className="h-3.5 w-3.5" />
                  以此 PACK 反向追溯电芯
                </button>
              )}
              {drawerNode.code && (
                <Link
                  href={`/identity?code=${encodeURIComponent(drawerNode.code)}`}
                  className="work-primary"
                >
                  打开数字身份证 <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>
        )}
      </SlideDrawer>

      {/* 受控装配授权与绑定/拆解抽屉 */}
      <SlideDrawer
        open={assemblyOpen}
        onClose={() => setAssemblyOpen(false)}
        title={capabilities.canAuthorizeAssembly ? '电芯供货授权' : '装配清单'}
        subtitle={capabilities.canAuthorizeAssembly ? '选择目标模组，再核对可供货的电芯。' : '提交前核对保留、新增和移除的组件。历史装配记录会保留。'}
      >
        {actor && !switching && showAssemblyButton &&
          <AssemblyWorkbench key={actor.name} actor={actor} supply={capabilities.canAuthorizeAssembly} currentBatch={selectedBatch}
            receipts={assemblyReceipts} setReceipts={setAssemblyReceipts} />}
      </SlideDrawer>
    </div>
  );
}

export default function TracePage() {
  const { actor, switching } = useIdentity();
  if (!actor || switching) return <p role="status">正在读取岗位权限…</p>;
  return (
    <Suspense fallback={<div className="card-surface p-8 text-center text-sm text-[#64748B]">正在加载交互式谱系追溯中心...</div>}>
      <TraceContent key={actor.name} />
    </Suspense>
  );
}
