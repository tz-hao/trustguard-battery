import { Clock } from 'lucide-react';

/**
 * Compact Endorsement Progress Ring + Countdown Window Bar (/approvals)
 */
export function ApprovalRingProgress({
  approved,
  required,
}: {
  approved: number;
  required: number;
}) {
  const safeReq = Math.max(1, required);
  const ratio = Math.min(1, approved / safeReq);
  const r = 18;
  const c = 2 * Math.PI * r;
  const complete = approved >= safeReq;

  return (
    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
      <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="22" cy="22" r={r} fill="none" stroke="#dce4ee" strokeWidth="4.5" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke={complete ? '#149672' : '#2563eb'}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={`${ratio * c} ${c}`}
        />
      </svg>
      <span className="mono absolute text-[11px] font-bold text-ink">
        {approved}/{safeReq}
      </span>
    </div>
  );
}

export function WindowCountdownBar({deadline,riskFirst,windowSeconds,now}: {
  deadline: number;
  riskFirst: boolean;
  windowSeconds?: number;
  now: number;
}) {
  const remaining = Math.ceil((deadline - now) / 1000);
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  // A historical application may have a different policy. Only show a ratio for a known time limit.
  const fraction = windowSeconds && windowSeconds >= remaining ? remaining / windowSeconds : null;
  const urgent = fraction !== null ? fraction <= .25 : remaining <= 60;
  return (
    <div className="mt-2.5 space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-1 text-ink-secondary">
          <Clock className="h-3.5 w-3.5"/>
          {riskFirst ? '风险凭证剩余有效期' : '审批窗口剩余有效期'}
        </span>
        <span className={urgent ? 'mono font-semibold text-[#955a0c]' : 'mono font-semibold text-[#116b62]'}>
          {Math.floor(remaining/60)}分 {String(remaining%60).padStart(2,'0')}秒
        </span>
      </div>
      {fraction !== null && <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div className={`h-full rounded-full motion-safe:transition-[width] ${urgent ? 'bg-warning' : 'bg-teal'}`}
          style={{width: fraction*100+'%'}} />
      </div>}
    </div>
  );
}
