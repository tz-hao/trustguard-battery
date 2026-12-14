'use client';

import { useEffect } from 'react';
import { ShieldAlert, Unlock } from 'lucide-react';
import { useOverview } from '@/lib/use-overview';
import { inspectionResults } from '@/lib/inspection';
import { formatDateTime } from '@/lib/types';
import { HashChip, OrgBadge, QualityBadge } from './Badges';
import { SlideDrawer } from './Visuals';
import { useIdentity } from './IdentityProvider';

export interface ReportSummary {
  id: string;
  assetId: string;
  ownerMSP: string;
  plaintextHash: string;
  version: number;
  sourceHash: string;
}

export function ReportDrawer({ report, onClose, onDenied }: {
  report: ReportSummary | null;
  onClose: () => void;
  onDenied: (id: string) => void;
}) {
  const {actor} = useIdentity();
  return (
    <SlideDrawer open={!!report} onClose={onClose}
      title={report ? `加密报告安全检视 · ${report.id}` : ''}
      subtitle={report ? `AES-GCM 密文 · 版本 v${report.version} · 请求身份 ${actor?.name ?? '—'}` : undefined}>
      {report && <ReportDetails key={report.id} report={report} onDenied={onDenied}/>}
    </SlideDrawer>
  );
}

function ReportDetails({ report, onDenied }: { report: ReportSummary; onDenied: (id: string) => void }) {
  const { actor } = useIdentity();
  const { data, error, loading, load } = useOverview<{ allowed: boolean; reportId?: string; content?: unknown }>(
    `/api/bff/reports/${encodeURIComponent(report.id)}/content`, actor?.name,
  );
  const denied = error === 403 || (error === null && data?.allowed === false);
  useEffect(() => { if (denied) onDenied(report.id); }, [denied, onDenied, report.id]);
  const metadata = data?.content && typeof data.content === 'object' ? data.content as Record<string, unknown> : null;
  const readable = error === null && data?.allowed === true && data.reportId === report.id &&
    data.content != null && (metadata?.assetId === undefined || metadata.assetId === report.assetId) &&
    (metadata?.version === undefined || metadata.version === report.version);
  const conclusion = readable && metadata?.assetId === report.assetId && metadata.version === report.version
    ? inspectionResults.find(result => result === metadata.result) : undefined;
  const original = readable && <pre className="mono max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-[#0B192C] p-4 text-xs text-emerald-300">
    {typeof data.content === 'string' ? data.content : JSON.stringify(data.content, null, 2)}
  </pre>;

  return (
    <div className="space-y-4 text-sm">
      {loading ? (
        <p role="status" className="subtle-surface p-4">正在核对报告权限并读取内容…</p>
      ) : denied ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-danger/35 bg-danger/10 p-4 text-danger">
          <ShieldAlert className="size-4 shrink-0" />访问被拦截（无权读取或授权已被撤回）
        </div>
      ) : readable ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {conclusion && <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-ink">检测结论</h3>
            <QualityBadge quality={conclusion}/>
          </div>}
          <span className="flex items-center gap-1.5 text-xs text-ink-secondary">
            <Unlock className="size-3.5" />报告已解密
          </span>
        </div>
      ) : (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
          <span>{error === 401 ? '登录已失效，请重新登录。' : error === 404 ? '未找到这份报告，请刷新台账。' : '报告读取失败，请稍后重试。'}</span>
          <button type="button" className="work-secondary" onClick={load}>重试读取</button>
        </div>
      )}

      {conclusion && typeof metadata?.note === 'string' && metadata.note.trim() &&
        <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink [overflow-wrap:anywhere]">{metadata.note}</p>}

      <div className="subtle-surface space-y-2 p-3.5">
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-[#64748B]">所属资产</span>
          <span className="mono break-all font-bold">{report.assetId}</span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-[#64748B]">签发机构</span>
          <OrgBadge mspId={report.ownerMSP} />
        </div>
        {conclusion && typeof metadata?.issuedAt === 'string' && Number.isFinite(Date.parse(metadata.issuedAt)) &&
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-ink-secondary">签发时间（北京时间）</span>
            <time className="mono" dateTime={metadata.issuedAt}>{formatDateTime(metadata.issuedAt)}</time>
          </div>}
        {conclusion && typeof metadata?.issuedBy === 'string' && metadata.issuedBy.trim() &&
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-ink-secondary">签发岗位</span>
            <span className="mono break-all">{metadata.issuedBy}</span>
          </div>}
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-[#64748B]">明文 SHA-256</span>
          <HashChip value={report.plaintextHash} />
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-[#64748B]">签名摘要</span>
          <HashChip value={report.sourceHash} />
        </div>
      </div>

      {conclusion ? <details className="work-disclosure">
        <summary className="mb-2 cursor-pointer font-semibold text-brand">查看报告原文</summary>
        {original}
      </details> : readable && <div>
        <h3 className="mb-1.5 font-semibold text-ink">报告内容</h3>
        {original}
      </div>}
    </div>
  );
}
