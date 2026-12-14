'use client';

import React, { useMemo, useState } from 'react';
import { Wrench } from 'lucide-react';
import {
  LifecycleBadge,
  OrgBadge,
  SectionHeader,
  TxResultBanner,
  type CommandResultState,
} from '@/components/Badges';
import { useIdentity } from '@/components/IdentityProvider';
import type { BatteryAssetView, PublicIdentity } from '@/lib/types';
import { scanRequestId } from '@/lib/scan-request-id';
import { eventTimeError } from '@/lib/dossier';
import { digestSha256Hex } from '@/lib/browser-digest';
import { useCommandReceipt } from '@/lib/use-command-receipt';
import { submitWithReceipt } from '@/lib/commands';

interface LifecycleEventOption {
  value: string;
  label: string;
  requiredRole: 'operator' | 'recycler';
  allowedOrgs: string[];
  validStates: string[];
  field: Parameters<typeof eventTimeError>[1];
}

const LIFECYCLE_EVENTS: LifecycleEventOption[] = [
  {
    value: 'installations',
    field: 'installedAt',
    label: '装车登记',
    requiredRole: 'operator',
    allowedOrgs: ['PackOrgMSP'],
    validStates: ['RELEASED'],
  },
  {
    value: 'first-use',
    field: 'firstUseAt',
    label: '首次投入使用',
    requiredRole: 'operator',
    allowedOrgs: ['PackOrgMSP'],
    validStates: ['INSTALLED'],
  },
  {
    value: 'retirements',
    field: 'retiredAt',
    label: '退役登记',
    requiredRole: 'operator',
    allowedOrgs: ['PackOrgMSP', 'CellOrgMSP'],
    validStates: ['RELEASED', 'INSTALLED', 'IN_USE'],
  },
  {
    value: 'recycling-receipts',
    field: 'recyclingReceivedAt',
    label: '回收接收确认',
    requiredRole: 'recycler',
    allowedOrgs: ['RecycleOrgMSP'],
    validStates: ['RETIRED'],
  },
  {
    value: 'scrap-confirmations',
    field: 'scrappedAt',
    label: '正式报废确认',
    requiredRole: 'recycler',
    allowedOrgs: ['RecycleOrgMSP'],
    validStates: ['RECEIVED_FOR_RECYCLING'],
  },
];

function lifecycleEvents(actor: PublicIdentity | null, pack: BatteryAssetView) {
  if (!actor || actor.workspace !== 'business' || actor.mspId !== pack.holderMSP ||
      pack.type !== 'PACK' || (actor.taskAsset && actor.taskAsset !== pack.id)) return [];
  return LIFECYCLE_EVENTS.filter(event => {
    if (actor.role !== event.requiredRole || !event.allowedOrgs.includes(actor.mspId) ||
        !event.validStates.includes(pack.state) || pack[event.field]) return false;
    if (event.field === 'firstUseAt' && !pack.installedAt) return false;
    if (event.field === 'installedAt' || event.field === 'firstUseAt') return pack.quality === 'QC_PASSED' && !pack.retestPending;
    if (event.field === 'recyclingReceivedAt') return !!pack.retiredAt;
    if (event.field === 'scrappedAt') return !!pack.recyclingReceivedAt && !!pack.retiredAt && !pack.echelonAssetId;
    return true;
  });
}

function mayReuse(actor: PublicIdentity | null, pack: BatteryAssetView) {
  return actor?.workspace === 'business' && !actor.taskAsset && actor.role === 'recycler' &&
    actor.mspId === 'RecycleOrgMSP' && pack.holderMSP === actor.mspId && pack.type === 'PACK' &&
    (pack.state === 'RECEIVED_FOR_RECYCLING' || pack.state === 'RETIRED') &&
    !pack.scrappedAt && !pack.echelonAssetId && !pack.echelonCode;
}

export function hasLifecycleTask(actor: PublicIdentity | null, pack: BatteryAssetView) {
  return lifecycleEvents(actor, pack).length > 0 || mayReuse(actor, pack);
}

type LifecycleAction = 'event' | 'echelon' | null;

interface LifecycleProps {
  currentBattery: BatteryAssetView;
  allAssets: BatteryAssetView[];
  pendingCode: string;
  error: string;
  loading: boolean;
  onSelectBattery: (code: string) => void;
  onEventCommitted: (targetCode: string) => Promise<void>;
}

export function LifecycleEventCard({
  currentBattery, allAssets, pendingCode, error, loading, onSelectBattery, onEventCommitted,
}: LifecycleProps) {
  const { actor } = useIdentity();
  const [packFilter, setPackFilter] = useState('');
  const [action, setAction] = useState<LifecycleAction>(null);
  const command = useCommandReceipt({ data: currentBattery, scope: currentBattery.code, unavailable: !!pendingCode || loading });
  const busy = command.busy && !command.banner.checking ? action : null;
  function send(kind: LifecycleAction, target: string, submit: () => Promise<CommandResultState>) {
    setAction(kind);
    return command.submit(submit, {
      onVerified: () => onEventCommitted(target),
      visible: battery => kind === 'echelon'
        ? battery.code === target && (battery.originAssetId === currentBattery.id || battery.originCode === currentBattery.code)
        : battery.id === currentBattery.id && battery.version > currentBattery.version,
    });
  }
  const packs = useMemo(() => {
    const items = allAssets.filter(a => a.type === 'PACK');
    if (currentBattery.type === 'PACK') {
      const index = items.findIndex(p => p.id === currentBattery.id);
      if (index === -1) items.unshift(currentBattery);
      else items[index] = currentBattery;
    }
    return items.filter(pack => hasLifecycleTask(actor, pack));
  }, [actor, allAssets, currentBattery]);

  const query = packFilter.trim().toLowerCase();
  const matches = query ? packs.filter(p =>
    `${p.id} ${p.code} ${p.state} ${p.statusLabel} ${p.holderMSP}`.toLowerCase().includes(query)) : packs;
  const selected = packs.find(p => p.code === (pendingCode || currentBattery.code));
  if (!packs.length && !command.banner.result && !command.busy && !error) return null;
  return (
    <div className="card-surface min-w-0 space-y-3 p-5 text-xs">
      <SectionHeader
        title={actor?.role === 'recycler' ? '退役电池回收处理' : '生命周期登记'}
        subtitle={packs.length ? (actor?.taskAsset ? '本次仅办理指定电池包的退役登记' : '本企业当前可办理的电池包') : undefined}
        icon={<Wrench className="h-4 w-4 text-brand" />}
      />

      {packs.length > 0 && <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="lifecycle-target-pack" className="font-semibold text-ink-secondary">
            目标电池包（{query ? `匹配 ${matches.length}` : `共 ${packs.length}`} 个）
          </label>
          {(packs.length > 5 || packFilter) && (
            <input
              type="search"
              value={packFilter}
              onChange={e => setPackFilter(e.target.value)}
              placeholder="筛选 ID / 状态..."
              aria-label="筛选可推进生命周期的电池包"
              className="w-36 max-w-full rounded-md border border-line bg-canvas px-2 py-0.5 text-xs outline-none focus:border-brand focus:bg-white"
            />
          )}
        </div>
        <select
          id="lifecycle-target-pack"
          aria-label="选择推进生命周期的电池"
          value={selected?.id ?? ''}
          onChange={e => {
            const chosen = packs.find(p => p.id === e.target.value);
            if (!chosen) return;
            onSelectBattery(chosen.code);
          }}
          disabled={command.busy || loading || !packs.length}
          className="mono w-full min-w-0 rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
        >
          {!selected && <option value="" disabled>请选择本企业待办理的电池包</option>}
          {selected && !matches.includes(selected) && (
            <option value={selected.id} disabled>当前 · {selected.id}</option>
          )}
          {matches.map(p => (
            <option key={p.id} value={p.id}>
              {p.id} · {p.statusLabel || p.state} · 持有: {p.holderMSP.replace('MSP', '')}
            </option>
          ))}
        </select>
        {query && !matches.length && <p role="status">未找到匹配的电池包，请修改或清空筛选条件。</p>}
        {selected && (
          <div role="status" className="subtle-surface flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
            {pendingCode ? <span>正在读取电池包档案…</span> : <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-ink-secondary">当前状态</span>
                <LifecycleBadge state={selected.state} label={selected.statusLabel} />
                <OrgBadge mspId={selected.holderMSP} />
              </div>
              <span className="mono text-ink-secondary">v{selected.version}</span>
            </>}
          </div>
        )}
      </div>}
      {selected && currentBattery.type === 'PACK' && (
        <LifecycleActions key={`${currentBattery.id}:${currentBattery.version}`} targetBattery={currentBattery}
          reading={command.blocked} busy={busy} send={send} />
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div aria-live="polite"><TxResultBanner {...command.banner} /></div>
      {command.waiting && !command.busy && <button type="button" className="work-secondary"
        disabled={loading || !!pendingCode} onClick={() => void onEventCommitted(currentBattery.code)}>重新读取生命周期记录</button>}
    </div>
  );
}

function LifecycleActions({targetBattery, reading, busy, send}: {
  targetBattery: BatteryAssetView;
  reading: boolean;
  busy: LifecycleAction;
  send: (kind: LifecycleAction, target: string, submit: () => Promise<CommandResultState>) => Promise<unknown>;
}) {
  const { actor, loading: identityLoading, switching } = useIdentity();
  const [eventResource, setEventResource] = useState<string | null>(null);
  const [eventAt, setEventAt] = useState('');
  const submitting = busy === 'event';
  const events = lifecycleEvents(actor, targetBattery);
  const eventMeta = events.find(e => e.value === eventResource) ?? events[0];
  const selectedEvent = eventMeta?.value;
  const timeError = eventAt.trim() && eventMeta ? eventTimeError(targetBattery, eventMeta.field, eventAt.trim()) : '';
  // Keep the selected event in place. A failed component must never select retirement instead.
  const qualityBlocked = (selectedEvent === 'installations' || selectedEvent === 'first-use') &&
    !!targetBattery.componentQualityAlerts?.length;
  const blocked = reading || busy || identityLoading || switching || !eventMeta || timeError || qualityBlocked;

  const [confirmScrap, setConfirmScrap] = useState(false);
  const [echelonOpen, setEchelonOpen] = useState(false);
  const [echelonModel, setEchelonModel] = useState('ECH-ESS-50KWH');
  const [echelonReportHash, setEchelonReportHash] = useState('');
  const echelonSubmitting = busy === 'echelon';
  const digestJob = React.useRef(0);
  const [digestNote, setDigestNote] = useState('');
  const normalizedHash = echelonReportHash.trim().toLowerCase();
  const echelonHashValid = /^[a-f0-9]{64}$/.test(normalizedHash);
  const model = echelonModel.trim();
  const modelIssue = !model ? '请填写梯次重组型号' :
    new TextEncoder().encode(model).byteLength > 64 ? '型号不能超过 64 字节，请缩短后再提交。' : '';

  async function calculateReportHash(file?: File) {
    const job = ++digestJob.current;
    setEchelonReportHash('');
    setDigestNote('正在计算报告摘要…');
    try {
      const bytes = file ? await file.arrayBuffer() :
        new TextEncoder().encode(`echelon:${targetBattery.id}:${targetBattery.code}:${Date.now()}`);
      const digest = await digestSha256Hex(bytes);
      if (digestJob.current !== job) return;
      setEchelonReportHash(digest);
      setDigestNote('');
    } catch {
      if (digestJob.current === job) setDigestNote('摘要计算未完成，请重新选文件或手动填写。');
    }
  }

  const canRegisterEchelon = mayReuse(actor, targetBattery);

  async function submitEchelonRegistration(e: React.FormEvent) {
    e.preventDefault();
    if (reading || switching || identityLoading || !actor || !canRegisterEchelon || busy || modelIssue || !echelonHashValid) return;
    const echelonCode = `${targetBattery.code}T01`;
    // Preserve the existing short format while respecting the ledger's 96-character ID limit.
    const echelonId = targetBattery.id.length <= 87
      ? `ech-${targetBattery.id}-${Date.now().toString(36).slice(-4)}` : 'ech-' + scanRequestId();
    await send('echelon', echelonCode, () => submitWithReceipt('commands/echelon-assets', actor, {
      data: {
        id: echelonId, originAssetId: targetBattery.id, code: echelonCode,
        model, reportHash: normalizedHash,
      },
    }, {
      success: `梯次利用新码 ${echelonCode} 已登记并与原码关联上链`,
      failure: '梯次利用登记未完成',
    }));
  }

  async function submitLifecycleEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!actor || blocked) return;
    if (selectedEvent === 'scrap-confirmations' && !confirmScrap) {
      setConfirmScrap(true);
      return;
    }
    setConfirmScrap(false);
    await send('event', targetBattery.code, () => submitWithReceipt(`commands/${selectedEvent}`, actor, {
      data: { assetId: targetBattery.id, at: eventAt.trim() || undefined },
    }, {
      success: `${targetBattery.id} 生命周期事件已验证上链`,
      failure: `生命周期事件未完成（目标：${targetBattery.id}）`,
      forbidden: `当前身份 ${actor.name} 无权提交此事件，请核对岗位及持有方。`,
    }));
  }

  return (
    <fieldset className="min-w-0" disabled={reading || Boolean(busy)}>
      {eventMeta && !echelonOpen && <form onSubmit={e => void submitLifecycleEvent(e)} className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="lifecycle-event-select" className="block font-semibold text-ink-secondary">
            推进事件类型
          </label>
          <select
            id="lifecycle-event-select"
            aria-label="生命周期事件"
            value={selectedEvent}
            onChange={e => { setConfirmScrap(false); setEventResource(e.target.value); }}
            disabled={submitting}
            className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
          >
            {events.map(ev => (
              <option key={ev.value} value={ev.value}>
                {ev.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="lifecycle-event-time" className="block font-semibold text-ink-secondary">
            事件时间（UTC，留空默认使用服务端当前时间）
          </label>
          <input
            id="lifecycle-event-time"
            type="text"
            aria-label="事件时间（UTC）"
            placeholder="留空使用提交时间，或填写 YYYY-MM-DDTHH:mm:ssZ"
            disabled={submitting}
            value={eventAt}
            onChange={e => { setConfirmScrap(false); setEventAt(e.target.value); }}
            aria-invalid={!!timeError}
            aria-describedby={timeError ? 'lifecycle-time-error' : undefined}
            className="mono w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/15"
          />
        </div>

        {qualityBlocked && <p role="status" className="text-danger">存在未通过最新质检的组件，请先核对质检记录。</p>}
        {timeError && <p id="lifecycle-time-error" role="status" className="text-danger">{timeError}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={Boolean(blocked)}
            className={`flex-1 cursor-pointer rounded-lg py-2.5 text-xs font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50 ${
              confirmScrap && selectedEvent === 'scrap-confirmations'
                ? 'bg-danger hover:bg-red-700'
                : 'bg-navy-900 hover:bg-navy-800'
            }`}
          >
            {submitting
              ? '链码背书提交中...'
              : confirmScrap && selectedEvent === 'scrap-confirmations'
                ? '再次点击确认正式报废（终态不可逆）'
                    : `以 ${actor?.name ?? '当前身份'} 提交事件`}
          </button>
          {confirmScrap && selectedEvent === 'scrap-confirmations' && (
            <button
              type="button"
              onClick={() => setConfirmScrap(false)}
              className="cursor-pointer rounded-lg border border-line bg-white px-3 py-2.5 text-xs font-semibold text-ink-secondary hover:bg-subtle"
            >
              取消
            </button>
          )}
        </div>
      </form>}

      {canRegisterEchelon && (
        <div className="mt-3 rounded-xl border border-teal/30 bg-teal/[0.05] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-navy-900">退役电池合规转梯次利用（保留原码关联）</span>
            <button
              type="button"
              aria-expanded={echelonOpen}
              onClick={() => { setConfirmScrap(false); setEchelonOpen(v => !v); }}
              className="cursor-pointer rounded-lg border border-teal/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal hover:bg-teal/10"
            >
              {echelonOpen ? '收起登记' : '登记梯次利用新码'}
            </button>
          </div>
          {echelonOpen && (
            <form onSubmit={submitEchelonRegistration} className="mt-2.5 space-y-2 border-t border-teal/20 pt-2.5">
              <div className="mono text-[11px] text-ink-secondary">
                拟生成梯次编码：<strong className="text-ink">{targetBattery.code}T01</strong>
              </div>
              <input
                type="text"
                aria-label="梯次重组型号" aria-invalid={!!modelIssue}
                value={echelonModel}
                onChange={e => setEchelonModel(e.target.value)}
                placeholder="梯次重组型号（如 ECH-ESS-50KWH）"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink"
              />
              {modelIssue && <p role="status" className="text-danger">{modelIssue}</p>}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <span className="font-semibold text-ink-secondary">梯次检测评估报告 SHA-256</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void calculateReportHash()}
                      className="cursor-pointer rounded border border-brand/30 bg-brand/8 px-2 py-0.5 font-semibold text-brand hover:bg-brand/15"
                    >
                      生成演示摘要
                    </button>
                    <label className="cursor-pointer rounded border border-line bg-white px-2 py-0.5 font-medium text-ink-secondary hover:border-brand/40 hover:text-ink">
                      文件计算
                      <input type="file" className="sr-only" onChange={e => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void calculateReportHash(file);
                      }} />
                    </label>
                  </div>
                </div>
                <input
                  type="text"
                  value={echelonReportHash}
                  aria-label="梯次检测评估报告 SHA-256"
                  onChange={e => {
                    digestJob.current++;
                    setDigestNote('');
                    setEchelonReportHash(e.target.value);
                  }}
                  placeholder="输入或计算 64 位 SHA-256 评估报告摘要"
                  className="mono w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[11px] text-ink"
                />
                {digestNote && <p role="status" className="text-ink-secondary">{digestNote}</p>}
              </div>
              <button
                type="submit"
                disabled={echelonSubmitting || !!modelIssue || !echelonHashValid}
                className="work-primary w-full"
              >
                {echelonSubmitting ? '上链中...' : echelonHashValid ? '提交梯次利用新旧码关联' : '请先填写或计算 64 位评估报告摘要'}
              </button>
            </form>
          )}
        </div>
      )}
    </fieldset>
  );
}
