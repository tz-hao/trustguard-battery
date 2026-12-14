'use client';

import { PagedRecords } from '@/components/Visuals';

/**
 * Bullet Range Chart for Single Cell Quality Measurements (/inspections)
 */
export function MeasurementBulletGrid({ measurement, reference }: {
  measurement: { capacity_mah: number; resistance_uohm: number; voltage_mv: number; temperature_c: number };
  reference?: { count: number; features: Record<string, [number, number, number]> } | null;
}) {
  const specs = [
    ['capacity_mah', '放电容量', 'mAh'], ['resistance_uohm', '直流内阻', 'μΩ'],
    ['voltage_mv', '开路电压', 'mV'], ['temperature_c', '测试温度', '℃'],
  ] as const;

  return (
    <div>
      <dl className="measurement-values">
        {specs.map(([key, label, unit]) => {
          const value = measurement[key];
          const range = reference?.features[key];
          const [p5, median, p95] = range ?? [0, 0, 0];
          const low = Math.min(value, p5);
          const span = Math.max(value, p95) - low;
          const x = (n: number) => span ? (n - low) / span * 100 + '%' : '50%';
          return (
            <div key={key}>
              <dt>{label}</dt>
              <dd><strong className="mono">{value ?? '缺测'}</strong> {value != null && unit}</dd>
              {range && Number.isFinite(value) && <>
                <dd className="measurement-band" aria-hidden="true">
                  <span style={{left: x(p5), right: `calc(100% - ${x(p95)})`}} />
                  <i style={{left: x(value)}} />
                </dd>
                <dd>参考 {p5} – {p95} · 中位 {median}</dd>
              </>}
            </div>
          );
        })}
      </dl>
      {reference && <p className="mt-2 text-xs text-ink-secondary">同材料、型号及工况的 {reference.count} 条样本 · 参考区间 P5–P95</p>}
    </div>
  );
}

/**
 * Stacked Batch Yield Bars (/inspections)
 */
export function BatchYieldBars({
  batches, pendingBatches,
}: {
  pendingBatches?: string[];
  batches: { id: string; passed: number; review: number; rejected: number; total: number }[];
}) {
  if (batches.length === 0) return null;
  const review = batches.reduce((n,b)=>n+b.review,0);
  const rejected = batches.reduce((n,b)=>n+b.rejected,0);
  return (
    <details className="card-surface work-disclosure inspection-yield">
      <summary>
        <span>批次质检分布（{batches.length} 批）</span>
        <small>{!!pendingBatches?.length && <span>整批待复检 {pendingBatches.length} 批　</span>}电芯待复核 {review} 件　不合格 {rejected} 件</small>
      </summary>
      <PagedRecords items={batches} label="批次质检分布分页" size={6}>
        {visible=><div id="inspection-batches" className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map(b => {
            const total = Math.max(1, b.total);
            const pending = b.total - b.passed - b.review - b.rejected;
            const pPct = b.passed / total * 100;
            const rPct = b.review / total * 100;
            const xPct = b.rejected / total * 100;
            return (
              <div key={b.id} className="min-w-0 border-t border-line py-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="mono break-all font-semibold text-ink" title={b.id}>{b.id}</span>
                  <span className="shrink-0 font-semibold text-ink-secondary">共 {b.total} 件</span>
                </div>
                {pendingBatches?.includes(b.id) && <p className="mt-1 text-[#87580a]">整批待复检 · 下方为单体电芯结果</p>}
                <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  {pPct > 0 && <div className="bg-success" style={{ width: `${pPct}%` }} />}
                  {rPct > 0 && <div className="bg-warning" style={{ width: `${rPct}%` }} />}
                  {xPct > 0 && <div className="bg-danger" style={{ width: `${xPct}%` }} />}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-ink-secondary">
                  <span>合格 {b.passed}（{Math.round(pPct)}%）</span>
                  <span>复核 {b.review}</span>
                  <span className={b.rejected > 0 ? 'font-bold text-danger' : ''}>不合格 {b.rejected}</span>
                  {pending > 0 && <span>待检 {pending}</span>}
                </div>
              </div>
            );
          })}
        </div>}
      </PagedRecords>
    </details>
  );
}
