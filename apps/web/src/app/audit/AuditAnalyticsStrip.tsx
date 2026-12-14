import { formatActionLabel } from '@/lib/types';

/**
 * Audit Anchor Ring + Dual-Color Outcome Timeline Bars (/audit)
 */
export function AuditAnalyticsStrip({
  totalLogs,
  anchoredLogs,
  transactions,
  selectedAction,
  onAction,
}: {
  selectedAction?: string;
  onAction?: (action:string) => void;
  totalLogs: number;
  anchoredLogs: number;
  transactions: { action: string; stage: string }[];
}) {
  const anchorPct = totalLogs > 0 ? Math.round((anchoredLogs / totalLogs) * 100) : 0;
  const r = 24;
  const c = 2 * Math.PI * r;

  // Group transactions by action (top 6 actions) for dual-color bars
  const actionMap = new Map<string, { ok: number; rejected: number }>();
  for (const tx of transactions) {
    const entry = actionMap.get(tx.action) ?? { ok: 0, rejected: 0 };
    if (tx.stage === 'rejected' || tx.stage === 'invalid') entry.rejected += 1;
    else if (tx.stage === 'ledger-verified') entry.ok += 1;
    else continue;
    actionMap.set(tx.action, entry);
  }
  const topActions = Array.from(actionMap.entries())
    .map(([action, counts]) => ({ action, ...counts, total: counts.ok + counts.rejected }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);
  const maxVal = Math.max(1, ...topActions.map(a => a.total));

  return (
    <div className="audit-charts">
      <div className="flex items-center gap-4">
        <div className="relative h-16 w-16 shrink-0">
          <svg viewBox="0 0 60 60" className="h-full w-full -rotate-90" aria-hidden="true">
            <circle cx="30" cy="30" r={r} fill="none" stroke="#dce4ee" strokeWidth="6" />
            <circle
              cx="30"
              cy="30"
              r={r}
              fill="none"
              stroke="#149672"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${(anchorPct / 100) * c} ${c}`}
            />
          </svg>
          <span className="mono absolute inset-0 flex items-center justify-center text-xs font-bold text-ink">
            {totalLogs ? anchorPct+'%' : '—'}
          </span>
        </div>
        <div className="min-w-0 text-xs">
          <div className="font-bold text-ink">安全日志上链锚定率</div>
          <div className="mono mt-1 text-ink-secondary">
            已锚定 <strong className="text-success">{anchoredLogs}</strong> / 共 {totalLogs} 条
          </div>
          <div className="mt-1 text-[11px] text-ink-muted">Ed25519 摘要批次周期性写入区块链账本</div>
        </div>
      </div>

      <div className="min-w-0">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-ink">交易动作分布{onAction && <small className="ml-2 font-normal text-ink-secondary">点选查看交易</small>}</span>
          <div className="flex items-center gap-3 text-[11px] text-ink-secondary">
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-success" />通过/上链</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-danger" />拦截/拒绝</span>
          </div>
        </div>
        {topActions.length === 0 ? (
          <div className="py-4 text-center text-xs text-ink-muted">暂无交易记录分布</div>
        ) : topActions.length<=3 ? (
          <div className="grid gap-2">
            {topActions.map(item=><button key={item.action} className="audit-action audit-action-wide"
              type="button" aria-pressed={selectedAction===item.action} disabled={!onAction}
              onClick={()=>onAction?.(item.action===selectedAction?'':item.action)}>
              <span>{formatActionLabel(item.action)}</span><small>已核验 {item.ok} 笔 · 拒绝 {item.rejected} 笔</small>
              <span className="flex h-2 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                <span className="bg-success" style={{width:100*item.ok/maxVal+'%'}}/>
                <span className="bg-danger" style={{width:100*item.rejected/maxVal+'%'}}/>
              </span>
            </button>)}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {topActions.map(item => {
              const okH = Math.round((item.ok / maxVal) * 56);
              const rejH = Math.round((item.rejected / maxVal) * 56);
              return (
                <button type="button" key={item.action} disabled={!onAction}
                  aria-label={formatActionLabel(item.action)+'，已核验 '+item.ok+' 笔，拒绝 '+item.rejected+' 笔'}
                  aria-pressed={item.action===selectedAction} onClick={()=>onAction?.(item.action===selectedAction?'':item.action)}
                  className="audit-action flex min-w-0 flex-col items-center">
                  <div className="flex h-16 items-end gap-1.5">
                    <div
                      title={`通过 ${item.ok}`}
                      className="w-4 rounded-t-md bg-success"
                      style={{ height: `${item.ok ? Math.max(3,okH) : 0}px` }}
                    />
                    <div
                      title={`拦截 ${item.rejected}`}
                      className="w-4 rounded-t-md bg-danger"
                      style={{ height: `${item.rejected ? Math.max(3,rejH) : 0}px` }}
                    />
                  </div>
                  <div className="mono mt-1.5 max-w-full truncate text-[10px] font-semibold text-ink-secondary" title={item.action}>
                    {formatActionLabel(item.action)}
                  </div>
                  <div className="mono text-[10px] text-ink-muted">
                    <span className="text-success">{item.ok}</span> / <span className="text-danger">{item.rejected}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
