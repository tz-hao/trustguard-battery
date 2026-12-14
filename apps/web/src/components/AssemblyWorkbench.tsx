'use client';

import { useListMotion } from './useListMotion';
import { PagedRecords } from './Visuals';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowRight, BatteryMedium, Layers, Package, RefreshCw } from 'lucide-react';
import { assemblyDelta, candidateReason, editableParent } from '@/lib/assembly';
import { checkReceipt, submitWithReceipt } from '@/lib/commands';
import type { CommandResultState } from './Badges';
import { scanRequestId } from '@/lib/scan-request-id';
import type { BatteryAssetView as Asset, PublicIdentity } from '@/lib/types';

export type AssemblyReceipt = { item: string; requestId: string; stage: string; detail?: string; txId?: string; blockNumber?: string };

export function AssemblyWorkbench({ actor, supply, currentBatch, receipts, setReceipts }: {
  actor: PublicIdentity; supply: boolean; currentBatch: string; receipts: AssemblyReceipt[]; setReceipts: Dispatch<SetStateAction<AssemblyReceipt[]>>;
}) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [parentId, setParentId] = useState('');
  const [query, setQuery] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const verifiedBlock = useRef<bigint | null>(receipts.reduce<bigint | null>((largest, r) => {
    if (r.stage !== 'ledger-verified' || !r.blockNumber || !/^\d+$/.test(r.blockNumber)) return largest;
    const block = BigInt(r.blockNumber);
    return largest === null || largest < block ? block : largest;
  }, null));
  const candidateList = useListMotion<HTMLDivElement>();

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadCatalog() {
      let awaitingIndex = false;
      for (let attempt = 0; attempt < 8; attempt++) {
        const response = await fetch('/api/bff/assets', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('资产读取失败');
        const data = await response.json() as { assets: Asset[]; indexedBlock?: string | null };
        if (controller.signal.aborted) return;
        if (verifiedBlock.current !== null && (!data.indexedBlock || BigInt(data.indexedBlock) < verifiedBlock.current)) {
          awaitingIndex = true;
          setError('账本已确认，候选清单正在同步。');
          await new Promise(resolve => setTimeout(resolve, 400));
          continue;
        }
        setAssets(data.assets);
        if (awaitingIndex) setError(prev => prev === '账本已确认，候选清单正在同步。' ? '' : prev);
        const parents = data.assets.filter(a => editableParent(a) && (!supply || a.type === 'MODULE'));
        setParentId(previous => parents.some(a => a.id === previous) ? previous : parents[0]?.id ?? '');
        setLoading(false); return;
      }
      throw new Error('INDEX_BEHIND');
    }
    void loadCatalog().catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setAssets([]); setLoading(false);
        setError(cause instanceof Error && cause.message === 'INDEX_BEHIND' ? '索引尚未追上已确认区块，请刷新清单。' : '资产列表读取失败，请刷新清单。');
      }
    });
    return () => controller.abort();
  }, [supply, refresh]);

  const parents = assets.filter(a => editableParent(a) && (!supply || a.type === 'MODULE'));
  const parent = parents.find(a => a.id === parentId);
  const delta = assemblyDelta(parent?.children ?? [], added, removed);
  const keyword = query.trim().toLowerCase();
  const matches = parent ? assets
    .filter(asset => asset.type === (parent.type === 'PACK' ? 'MODULE' : 'CELL') &&
      [asset.id, asset.code, asset.batchId].some(value => value?.toLowerCase().includes(keyword)))
    .map(asset => ({ asset, reason: candidateReason(asset, parent, supply) })) : [];
  const rows = matches.filter(row => unavailable || !row.reason)
    .sort((a,b) => Number(b.asset.batchId === currentBatch) - Number(a.asset.batchId === currentBatch));
  const available = rows.filter(row => !row.reason);

  const pending = receipts.filter(r => !['rejected','invalid','ledger-verified','not-started'].includes(r.stage));
  function clearSelection() { setAdded([]); setRemoved([]); setEditing(false); }
  function reload() {
    clearSelection(); setLoading(true); setRefresh(n => n + 1);
  }
  function toggle(ids: string[], id: string) {
    return ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
  }
  function record(receipt: AssemblyReceipt) {
    setReceipts(prev => prev.map(r => r.requestId === receipt.requestId ? receipt : r));
  }
  function recordResult(receipt: AssemblyReceipt, result: CommandResultState) {
    if (result.ok && result.blockNumber && /^\d+$/.test(result.blockNumber)) {
      const block = BigInt(result.blockNumber);
      if (verifiedBlock.current === null || block > verifiedBlock.current) verifiedBlock.current = block;
    }
    record({ ...receipt, stage: !result.requestId ? 'not-started' : result.stage ?? (result.needsReview ? 'unknown' : 'rejected'),
      detail: !result.requestId ? result.title : result.errorCode ?? undefined, txId: result.txId ?? receipt.txId, blockNumber: result.blockNumber ?? receipt.blockNumber });
  }
  async function execute() {
    if (!parent || running.current || loading || pending.length || (!added.length && !removed.length) || (!supply && delta.children.length > 1000)) return;
    const target = parent;
    if (removed.length && !window.confirm(`确认从 ${target.id} 移除 ${removed.length} 个组件？提交后清单共 ${delta.children.length} 件。`)) return;
    running.current = true; setBusy(true); setError('');
    const signal = lifetime.current!.signal;
    const work = (supply ? added : [target.id]).map(item => ({item,requestId:'ui-' + scanRequestId(),stage:'not-started'}));
    setReceipts(prev => [...prev,...work]);
    try {
      for (const entry of work) {
        if (signal.aborted) break;
        const { item, requestId } = entry;
        const receipt = { item, requestId, stage: 'unknown' };
        const resource = supply ? 'assembly-authorizations' : 'assembly';
        const data = supply ? { childId: item, parentId: target.id } :
          { parentId: target.id, children: delta.children, revision: target.assemblyVersion + 1 };
        record(receipt);
        const result = await submitWithReceipt(`commands/${resource}`, actor, {
          data, autoHashes: { evidenceHash: JSON.stringify(data) },
        }, { success: '账本已核验', failure: '装配操作未完成' }, requestId, signal);
        if (signal.aborted) break;
        recordResult(receipt, result);
        if (result.needsReview) {
          setError('本次操作结果待核对。已停止发送后续请求。');
          break;
        }
        if (!result.ok && (!result.stage || result.errorCode === 'FORBIDDEN')) break;
      }
    } finally {
      running.current = false;
      if (!signal.aborted) { setBusy(false); reload(); }
    }
  }
  async function reconcile() {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    const signal = lifetime.current!.signal;
    try {
      for (const receipt of pending) {
        const result = await checkReceipt(receipt.requestId, actor.receiptScope, signal);
        if (signal.aborted) break;
        if (result.needsReview) setError('暂未查到有效回执，请保留请求编号。');
        else recordResult(receipt, result);
      }
    } finally {
      running.current = false;
      if (!signal.aborted) { setBusy(false); reload(); }
    }
  }
  return <section className="assembly-workbench space-y-4 text-sm">
    <div className="assembly-head"><h2 className="text-lg font-semibold">{supply ? '选择供货电芯' : '选择装配组件'}</h2>
      <button type="button" className="work-secondary" disabled={busy || loading} onClick={() => {setError(''); reload();}}><RefreshCw size={15}/>{loading ? '刷新中…' : '刷新清单'}</button></div>
    {error && <p role="alert">{error}</p>}
    <fieldset disabled={busy || loading || pending.length > 0} className="min-w-0 space-y-4">
      <label className="block">目标{ supply ? '模组' : '模组或 PACK' }
        <select className="mt-1 w-full rounded-lg border border-line bg-white p-2" value={parentId}
          onChange={e => { clearSelection(); setParentId(e.target.value); }}>
          {!parents.length && <option value="">{loading ? '读取中…' : '没有可编辑的目标'}</option>}
          {parents.map(p => <option key={p.id} value={p.id}>{p.id} · {p.type} · v{p.assemblyVersion}</option>)}
        </select></label>
      {parent && <>
        <div className="assembly-path" key={parent.id} aria-label="本次组件流向">
          <div>{parent.type === 'PACK' ? <Layers/> : <BatteryMedium/>}
            <span>{parent.type === 'PACK' ? '模组' : '电芯'}<small>已选 {added.length} 件</small></span>
          </div>
          <span className="assembly-path-line" data-active={added.length > 0} aria-hidden="true"><ArrowRight/></span>
          <div>{parent.type === 'PACK' ? <Package/> : <Layers/>}
            <span>{parent.type === 'PACK' ? '电池包' : '模组'}<small>当前版本 v{parent.assemblyVersion}</small></span>
          </div>
        </div>
        {!supply && <div className="rounded-lg border border-line p-3"><div className="flex items-center justify-between gap-2">
          <strong>当前清单 · {parent.children?.length ?? 0} 件</strong>
          {!!parent.children?.length && <button type="button" className="assembly-edit" aria-pressed={editing} onClick={() => {setEditing(!editing);setRemoved([]);}}>
            {editing ? '取消移除' : '换件或拆解'}</button>}</div>
          <PagedRecords key={parent.id} items={parent.children ?? []} label="当前清单分页">
            {items => items.map(id => <div key={id} className="mt-2 break-all font-mono">{editing
              ? <label><input type="checkbox" checked={removed.includes(id)} onChange={() => setRemoved(toggle(removed,id))}/> 移除 {id}</label> : id}</div>)}
          </PagedRecords>
        </div>}
        <label className="block">查找组件
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="资产编号、24 位编码或生产批次"
            className="mt-1 w-full rounded-lg border border-line p-2" /></label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label><input type="checkbox" checked={unavailable} onChange={e => setUnavailable(e.target.checked)}/> 显示不可用组件及原因</label>
          <button type="button" className="font-semibold text-brand" disabled={!available.length}
            onClick={() => setAdded(prev => [...new Set([...prev, ...available.map(r => r.asset.id)])])}>
            勾选本次匹配的 {available.length} 件
          </button>
        </div>
        <PagedRecords key={JSON.stringify([parent.id, keyword, unavailable])} items={rows} label="备选组件分页" size={4}>
          {visible => (
            <div ref={candidateList} className="work-list relative divide-y divide-line rounded border border-line">
              {visible.map(({asset,reason}) => <label key={asset.id} data-asset={asset.id} data-row-key={asset.id} className="flex items-center gap-3 px-3 py-2">
                <input type="checkbox" disabled={Boolean(reason)} checked={added.includes(asset.id)} onChange={() => setAdded(toggle(added,asset.id))}/>
                <span className="min-w-0 flex-1"><b className="block break-all font-mono">{asset.id}</b>
                <small>{asset.code} · {asset.batchId || '无独立批次'}</small>
                {asset.registeredAt && <small>登记于 {asset.registeredAt}</small>}</span>
                {reason && <span className="assembly-reason">{reason}</span>}</label>)}
              {!rows.length && <div className="work-filter-empty" role="status">
                {matches.length ? <>
                  <span>匹配的 {matches.length} 件组件均不可用。</span>
                  <button type="button" onClick={() => setUnavailable(true)}>查看不可用原因</button>
                </> : keyword ? <>
                  <span>未找到匹配的组件。</span>
                  <button type="button" onClick={() => setQuery('')}>清除搜索</button>
                </> : <span>此目标下暂无组件。</span>}
              </div>}
            </div>
          )}
        </PagedRecords>
        {!!added.length && <details className="work-disclosure rounded border border-line p-2"><summary>查看已选的 {added.length} 件</summary>
          <PagedRecords items={added} label="已选组件分页">
            {items => <ul className="mt-2 space-y-1">{items.map(id => <li key={id} className="flex justify-between gap-2">
              <span className="break-all font-mono">{id}</span>
              <button type="button" aria-label={`取消选择 ${id}`} onClick={() => setAdded(prev => prev.filter(a => a !== id))}>取消</button>
            </li>)}</ul>}
          </PagedRecords>
        </details>}
        <div className="assembly-footer">
          {supply ? <p className="assembly-selected" role="status">已选 <strong>{added.length}</strong> 个电芯</p> :
            <dl className="assembly-balance" aria-label="清单变更预览" aria-live="polite">
              {[['保留',delta.retained.length],['新增',delta.added.length],['移除',delta.removed.length],['提交后',delta.children.length]].map(([label,count])=>
                <div key={label}><dt>{label}</dt><dd key={count}>{count}<small> 件</small></dd></div>)}
            </dl>}
          {!supply && delta.children.length > 1000 && <p role="alert">单个装配清单最多容纳 1000 件。</p>}
          <button type="button" onClick={() => void execute()} disabled={(!added.length && !removed.length) || (!supply && delta.children.length > 1000)}
            className="work-primary w-full">
            {busy ? '等待服务端回执…' : supply ? '授权所选电芯' : '提交清单变更'}</button>
        </div>
      </>}
    </fieldset>
    {receipts.length > 0 && <div aria-live="polite"><strong>操作回执</strong>
      {receipts.map(r => <p key={r.requestId} className="my-2 break-all">{r.item} · {r.stage === 'ledger-verified' ? '账本已核验' : r.stage === 'not-started' ? '尚未发送' : r.stage === 'unknown' ? '结果待核对' : r.stage}
        {r.detail && ' · ' + r.detail}<small className="block font-mono">{r.requestId}{r.txId && ' · ' + r.txId}</small></p>)}
      {pending.length > 0 && <button type="button" disabled={busy} onClick={() => void reconcile()}>核对未完成回执</button>}</div>}
  </section>;
}
