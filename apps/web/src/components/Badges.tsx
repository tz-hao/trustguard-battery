'use client';

import Link from 'next/link';
import { QRCodeSVG } from 'qrcode.react';
import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  Layers,
  Package,
  Recycle,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useToast } from '@/components/ToastProvider';
import { ERROR_DESCRIPTIONS, ORG_LABELS, QUALITY_LABELS, formatStageLabel } from '@/lib/types';

export function QualityBadge({ quality, pending = false }: { quality: string; pending?: boolean }) {
  if (pending) return <span className="inline-flex items-center gap-1 rounded-full border border-warning/35 bg-warning/10 px-2.5 py-0.5 text-xs font-semibold text-[#87580a]">
    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
    {quality === 'QC_PASSED' ? '上次合格 · 待复检' : quality === 'QC_REJECTED' ? '上次不合格 · 待复检' : '待复检'}
  </span>;
  const info = QUALITY_LABELS[quality] ?? { label: quality, tone: 'slate' as const };
  const styles = {
    emerald: 'bg-success/10 text-success border-success/30',
    rose: 'bg-danger/10 text-danger border-danger/30',
    amber: 'bg-warning/12 text-[#a86e0c] border-warning/35',
    slate: 'bg-subtle text-ink-secondary border-line',
  }[info.tone];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles}`}
    >
      {quality === 'QC_PASSED' && <CheckCircle2 className="h-3 w-3" />}
      {quality === 'QC_REJECTED' && <XCircle className="h-3 w-3" />}
      {quality === 'REVIEW_REQUIRED' && <AlertTriangle className="h-3 w-3" />}
      {info.label}
    </span>
  );
}

const lifecycleNames: Record<string,string> = {
  REGISTERED: '已建档', ASSEMBLED: '已装配', RELEASED: '已放行', INSTALLED: '已装车',
  IN_USE: '使用中', RETIRED: '已退役', RECEIVED_FOR_RECYCLING: '已回收入库', PROCESSED: '已处理',
};

export function LifecycleBadge({ state, label }: { state: string; label?: string }) {
  const color =
    state === 'IN_USE' || state === 'RELEASED'
      ? 'bg-brand/10 text-brand border-brand/25'
      : state === 'PROCESSED'
        ? 'bg-navy-900 text-white border-navy-900'
        : state === 'RETIRED' || state === 'RECEIVED_FOR_RECYCLING'
          ? 'bg-warning/12 text-[#a86e0c] border-warning/35'
          : state === 'INSTALLED'
            ? 'bg-teal/12 text-teal border-teal/30'
            : 'bg-subtle text-ink border-line';
  const Icon =
    state === 'IN_USE'
      ? Activity
      : state === 'PROCESSED'
        ? Ban
        : state === 'RETIRED' || state === 'RECEIVED_FOR_RECYCLING'
          ? Recycle
          : state === 'ASSEMBLED' || state === 'RELEASED' || state === 'INSTALLED'
            ? Layers
            : Package;
  return (
    <span
      title={state} className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${color}`}
    >
      <Icon className="h-3 w-3 opacity-80" />
      {label ?? lifecycleNames[state] ?? state}
    </span>
  );
}

const ORG_LIGHT: Record<string, string> = {
  CellOrgMSP: 'bg-brand/10 text-brand border-brand/25',
  PackOrgMSP: 'bg-teal/10 text-teal border-teal/25',
  LabOrgMSP: 'bg-info/10 text-[#1d5fa3] border-info/25',
  RecycleOrgMSP: 'bg-success/10 text-success border-success/25',
};

const ORG_DARK: Record<string, string> = {
  CellOrgMSP: 'bg-brand/20 text-blue-200 border-brand/40',
  PackOrgMSP: 'bg-teal/20 text-teal-200 border-teal/40',
  LabOrgMSP: 'bg-info/20 text-sky-200 border-info/40',
  RecycleOrgMSP: 'bg-success/20 text-emerald-200 border-success/40',
};

export function OrgBadge({ mspId, dark = false }: { mspId: string; dark?: boolean }) {
  const palette = dark ? ORG_DARK[mspId] : ORG_LIGHT[mspId];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
        palette ?? (dark ? 'border-slate-700 bg-slate-800 text-slate-200' : 'border-line bg-subtle text-ink')
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {ORG_LABELS[mspId]?.split(' ')[0] ?? mspId}
    </span>
  );
}

export function SourceTag({ source, dark = false }: { source: string; dark?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
        dark ? 'border-slate-700 bg-slate-800/80 text-slate-300' : 'border-line bg-subtle text-ink-secondary'
      }`}
    >
      <Info className="h-3 w-3 opacity-75" />
      {source}
    </span>
  );
}

export function DemoTag(props?: { label?: string }) {
  void props;
  return null;
}

export function StagePill({ stage }: { stage: string }) {
  const cls =
    stage === 'ledger-verified' || stage === 'VALID'
      ? 'border-success/30 bg-success/10 text-success'
      : stage === 'rejected' || stage === 'invalid'
        ? 'border-danger/30 bg-danger/10 text-danger'
        : stage === 'committed' || stage === 'endorsed'
          ? 'border-brand/30 bg-brand/10 text-brand'
          : 'border-warning/35 bg-warning/12 text-[#a86e0c]';
  return (
    <span title={stage} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      {stage === 'ledger-verified' || stage === 'VALID' ? (
        <CheckCircle2 className="h-3 w-3" />
      ) : stage === 'rejected' || stage === 'invalid' ? (
        <XCircle className="h-3 w-3" />
      ) : <Clock className="h-3 w-3" />}
      {stage === 'VALID' ? '交易有效' : formatStageLabel(stage)}
    </span>
  );
}

export function HashChip({
  value,
  label,
  head = 8,
  tail = 6,
  dark = false,
}: {
  value: string | null | undefined;
  label?: string;
  head?: number;
  tail?: number;
  dark?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const { notify } = useToast();
  if (!value) return <span className="mono text-[11px] text-ink-muted">—</span>;
  const shortened = value.length <= head + tail + 3 ? value : `${value.slice(0, head)}...${value.slice(-tail)}`;

  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      notify({tone: 'warning', title: '浏览器未允许复制'});
      return;
    }
    setCopied(true);
    notify({ tone: 'info', title: `${label ?? '哈希值'}已复制到剪贴板`, description: shortened });
    setTimeout(() => setCopied(false), 1400);
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`复制完整${label ?? '哈希值'}`}
      title={`点击复制完整值：${value}`}
      className={`mono inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] transition ${
        dark
          ? 'border-[#1e3a5c] bg-navy-950 text-slate-200 hover:border-info'
          : 'border-line bg-subtle text-ink hover:border-brand/40 hover:bg-blue-50/70'
      }`}
    >
      {label && <span className="text-[11px] opacity-65">{label}:</span>}
      <span>{shortened}</span>
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-2.5 w-2.5 opacity-55" />}
    </button>
  );
}

export function PageBanner({
  title,
  subtitle,
  right,
}: {
  code?: string;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <header className="work-page-heading">
      <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {right && <div className="work-heading-actions">{right}</div>}
    </header>
  );
}

export function SectionHeader({
  title,
  subtitle,
  icon,
  action,
  dark = false,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  dark?: boolean;
}) {
  return (
    <div className="work-section-heading mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className={`flex items-center gap-2 text-base font-semibold leading-snug tracking-tight ${dark ? 'text-white' : 'text-ink'}`}>
          {icon}
          <span>{title}</span>
        </h2>
        {subtitle && (
          <p className={`mt-1 text-sm leading-relaxed ${dark ? 'text-slate-400' : 'text-ink-secondary'}`}>{subtitle}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export function BatteryQrBadge({ code, size = 84 }: { code: string; size?: number }) {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return origin ? (
    <div className="rounded-xl border border-line bg-white p-1.5 shadow-2xs">
      <QRCodeSVG
        value={`${origin}/identity?code=${encodeURIComponent(code)}`}
        size={size}
        marginSize={4}
        level="M"
        title="扫描打开电池档案"
      />
    </div>
  ) : null;
}

export interface CommandResultState {
  ok: boolean;
  title: string;
  requestId?: string;
  txId?: string | null;
  stage?: string;
  blockNumber?: string | null;
  errorCode?: string | null;
  detail?: unknown;
  needsReview?: boolean;
  reportStored?: boolean;
  nextHref?: string;
  nextLabel?: string;
}

export function TxResultBanner({ result, onClose, onCheck, checking, hint, closeLabel }: {
  result: CommandResultState | null;
  onClose?: () => void;
  onCheck?: () => void;
  checking?: boolean;
  hint?: string;
  closeLabel?: string;
}) {
  if (!result) return null;
  const desc = result.errorCode ? ERROR_DESCRIPTIONS[result.errorCode] : undefined;
  return (
    <div
      role={result.ok ? 'status' : 'alert'}
      className={`animate-page-in rounded-xl border p-4 text-sm shadow-2xs ${
        result.ok
          ? 'border-success/35 bg-success/10 text-[#0c5e47]'
          : result.needsReview ? 'border-warning/35 bg-warning/10 text-[#805009]'
          : 'border-danger/35 bg-danger/10 text-[#8f2323]'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-48 items-start gap-2.5 [overflow-wrap:anywhere]">
          {result.ok ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
          ) : (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
          )}
          <div className="space-y-1.5">
            <div className="font-semibold">{result.title}</div>
            {result.reportStored && !result.ok && <div className="text-xs leading-relaxed">
              加密报告已保存。{result.needsReview ? '尚未确认签发结果，请核对原单，避免重复上传。' : '本次质检结论未生效，请核对报告版本。'}
            </div>}
            {hint && <div className="text-xs leading-relaxed">{hint}</div>}
            {desc && <div className="text-xs leading-relaxed opacity-90">{desc}</div>}
            <div className="mono flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-85">
              {result.stage && <span>状态: {formatStageLabel(result.stage)}</span>}
              {result.errorCode && <span>错误码: {result.errorCode}</span>}
              {result.blockNumber && <span>区块: #{result.blockNumber}</span>}
              {result.requestId && <span>单号: {result.requestId}</span>}
              {result.txId && <span>交易: {result.txId.slice(0, 18)}...</span>}
            </div>
            {result.ok && result.nextHref && result.nextLabel && (
              <div className="pt-1">
                <Link
                  href={result.nextHref}
                  className="inline-flex items-center gap-1 rounded-lg border border-success/40 bg-white px-3 py-1 text-xs font-semibold text-[#0c5e47] shadow-2xs transition hover:border-success hover:bg-success hover:text-white"
                >
                  <span>{result.nextLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </div>
        </div>
        {onCheck && (
          <button type="button" className="work-secondary shrink-0 text-xs" disabled={checking}
            onClick={onCheck}>{checking ? '正在核对…' : '按单号核对回执'}</button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 cursor-pointer text-xs font-semibold underline opacity-80 hover:opacity-100"
          >
            {closeLabel ?? (result.needsReview ? '我已核对结果' : '收起')}
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ title, subtitle, dark = false }: { title: string; subtitle?: string; dark?: boolean }) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center ${
        dark
          ? 'border-[#1e3a5c] bg-navy-950/60 text-slate-300'
          : 'border-line bg-subtle/50 text-ink'
      }`}
    >
      <div
        className={`mb-2.5 flex h-11 w-11 items-center justify-center rounded-full ${
          dark ? 'bg-white/5 text-slate-400' : 'bg-white text-ink-muted shadow-xs'
        }`}
      >
        <Clock className="h-5 w-5" />
      </div>
      <div className="text-sm font-semibold">{title}</div>
      {subtitle && (
        <div className={`mt-1 max-w-md text-xs ${dark ? 'text-slate-400' : 'text-ink-secondary'}`}>{subtitle}</div>
      )}
    </div>
  );
}

export function OverviewLoadNotice({
  loading,
  error,
  hasData,
  onRetry,
}: {
  loading: boolean;
  error: number | null;
  hasData: boolean;
  onRetry: () => void;
}) {
  if (error === null) {
    return loading && !hasData ? (
      <div role="status" className="card-surface space-y-3 p-5">
        <div className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
          <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
          正在加载记录…
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="skeleton-block h-16" />
          <div className="skeleton-block h-16" />
          <div className="skeleton-block h-16" />
        </div>
      </div>
    ) : null;
  }
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-ink"
    >
      <div>
        <strong>{error === 401 ? '登录已失效，请重新登录。'
          : error === 403 ? '访问范围已变化，请重新核对当前岗位。'
          : error === 429 ? '请求过于频繁（HTTP 429），请稍后重试。' : '记录加载失败，请重试。'}</strong>
        {hasData && <p className="mt-1 text-xs text-ink-secondary">当前显示上次成功加载的记录。</p>}
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="work-primary"
      >
        重试加载
      </button>
    </div>
  );
}
