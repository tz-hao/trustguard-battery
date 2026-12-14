'use client';

import { Check } from 'lucide-react';
import { formatDateTime, formatServiceAge } from '@/lib/types';
import type { disposition } from '@/lib/dossier';

/**
 * Semi-Circular SOH Health Gauge for Battery Identity Workbench
 */
export function SohGaugeCard({
  sohPct,
  allowed,
  unavailableLabel,
  cycleCount,
  measuredAt,
}: {
  sohPct: number | null | undefined;
  allowed: boolean;
  unavailableLabel: string;
  cycleCount?: number | null;
  measuredAt?: string | null;
}) {
  const hasVal = allowed && typeof sohPct === 'number' && Number.isFinite(sohPct);
  if (!hasVal) {
    return <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line py-3 text-sm">
      <span className="font-semibold">电池健康状态</span>
      <span className="text-ink-secondary">{allowed ? '暂无快照' : unavailableLabel}</span>
      {allowed && typeof cycleCount === 'number' && <span className="w-full">循环次数 {cycleCount} 次</span>}
    </div>;
  }
  const clamped = Math.max(0, Math.min(100, sohPct));
  const r = 46;
  const halfCirc = Math.PI * r;
  const filled = (clamped / 100) * halfCirc;
  const status = clamped >= 85
      ? { label: '健康优良', color: '#149672', pill: 'bg-success/12 text-success' }
      : clamped >= 70
        ? { label: '轻度衰减', color: '#d99422', pill: 'bg-warning/15 text-[#a86e0c]' }
        : { label: '建议梯次/退役', color: '#dc4c4c', pill: 'bg-danger/12 text-danger' };

  return (
    <div className="subtle-surface flex items-center justify-between gap-3 p-3.5">
      <div className="relative h-[74px] w-[124px] shrink-0">
        <svg viewBox="0 0 120 72" className="h-full w-full overflow-visible" aria-hidden="true">
          <path
            d="M 14 60 A 46 46 0 0 1 106 60"
            fill="none"
            stroke="#dce4ee"
            strokeWidth="10"
            strokeLinecap="round"
          />
          {clamped > 0 && (
            <path
              d="M 14 60 A 46 46 0 0 1 106 60"
              fill="none"
              stroke={status.color}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={`${filled} ${halfCirc}`}
            />
          )}
        </svg>
        <div className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center">
          <div className="kpi-value text-lg font-bold text-ink">{clamped.toFixed(1)}%</div>
          <div className="text-[10px] font-medium text-ink-muted">SOH 健康度</div>
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-1.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="font-bold text-ink">电池健康状态</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${status.pill}`}>{status.label}</span>
        </div>
        <div className="flex items-center justify-between text-[11px] text-ink-secondary">
          <span>循环次数</span>
          <span className="mono font-semibold text-ink">
            {typeof cycleCount === 'number' ? `${cycleCount} 次` : '—'}
          </span>
        </div>
        {measuredAt && (
          <div className="text-xs text-ink-secondary">最近采集 {formatDateTime(measuredAt)}</div>
        )}
      </div>
    </div>
  );
}

/**
 * Service Age vs Design Life Ruler + 5-Stage Lifecycle Milestone Track
 */
export function ServiceLifeBar({
  serviceAge,
  designLifeMonths,
  outcome,
  manufacturedAt,
  installedAt,
  firstUseAt,
  retiredAt,
}: {
  serviceAge: { years: number; months: number; days: number } | null;
  designLifeMonths: number | null;
  outcome: ReturnType<typeof disposition>;
  manufacturedAt?: string | null;
  installedAt?: string | null;
  firstUseAt?: string | null;
  retiredAt?: string | null;
}) {
  const usedMonths = serviceAge ? serviceAge.years*12 + serviceAge.months + serviceAge.days/30 : 0;
  const ratio = serviceAge && designLifeMonths && designLifeMonths>0 ? usedMonths/designLifeMonths : null;
  const percentage = ratio === null ? '' : ratio > 0 && ratio < .01 ? '<1%' : Math.round(ratio*100)+'%';

  const milestones = [
    { key: 'mfg', label: '制造', done: Boolean(manufacturedAt) },
    { key: 'inst', label: '装车', done: Boolean(installedAt) },
    { key: 'use', label: '首用', done: Boolean(firstUseAt) },
    { key: 'ret', label: '退役', done: Boolean(retiredAt) },
    { key: 'end', label: outcome === 'echelon' ? '梯次利用' : '报废', done: outcome === 'echelon' || outcome === 'scrapped' },
  ];

  return (
    <div className="subtle-surface space-y-3 p-3.5 text-xs">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-1.5">
          <span className="font-semibold text-ink">服役进度 / 设计寿命</span>
          <span className="text-right font-semibold tabular-nums text-[#116b62]">
            {!designLifeMonths ? '未设定设计寿命' : !serviceAge ? '暂无服役时长'
              : `${formatServiceAge(serviceAge)} / ${designLifeMonths} 个月（${percentage}）`}
          </span>
        </div>
        {ratio!==null && <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-line">
          <div className={`h-full rounded-full motion-safe:transition-[width] ${ratio>=.85?'bg-warning':'bg-teal'}`}
            style={{width:Math.min(100,ratio*100)+'%',minWidth:ratio>0?2:0}}/>
        </div>}
      </div>

      <div role="list" aria-label="服役里程碑" className="relative grid grid-cols-5 gap-1 pt-1">
        <div className="pointer-events-none absolute top-[13px] right-[10%] left-[10%] h-0.5 bg-line" />
        {milestones.map(m => (
          <div key={m.key} role="listitem" aria-label={m.label + (m.done ? '，已记录' : '，未记录')}
            className="relative z-10 flex flex-col items-center gap-1 text-center">
            <span
              className={`flex h-4 w-4 items-center justify-center rounded-full border text-[9px] font-bold ${
                m.done
                  ? 'border-teal bg-teal text-white'
                  : 'border-line bg-white text-ink-muted'
              }`}
            >
              {m.done && <Check size={11} strokeWidth={3} aria-hidden="true"/>}
            </span>
            <span className={`text-[10px] font-medium ${m.done ? 'text-ink' : 'text-ink-muted'}`}>{m.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
