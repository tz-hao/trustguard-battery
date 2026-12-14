import {
  CHEMISTRY_LABELS, PRODUCT_TYPE_LABELS, QUALITY_LABELS, formatActionLabel, formatDateTime,
  formatServiceAge, orgName, type BatteryAssetView, type HealthDataView,
} from '@/lib/types';

export function ProofLink({ field, children, available = true }: { field: string; children: React.ReactNode; available?: boolean }) {
  if (!available) return <>{children}</>;
  return (
    <button
      type="button"
      aria-controls={'proof-' + field}
      className="cursor-pointer text-left underline decoration-brand/40 decoration-dotted underline-offset-3 transition hover:text-brand hover:decoration-brand"
      onClick={() => {
        const container = document.getElementById('field-evidence-drawer');
        const proof = document.getElementById('proof-' + field);
        if (!(container instanceof HTMLDetailsElement) || !(proof instanceof HTMLDetailsElement)) return;
        container.open = true;
        proof.open = true;
        proof.querySelector('summary')?.focus({ preventScroll: true });
        proof.scrollIntoView({ block: 'center' });
      }}
    >
      {children}
    </button>
  );
}

const identityFields = [
  ['code', '电池编码'],
  ['type', '产品类型'],
  ['model', '型号'],
  ['makerCode', '生产厂商'],
  ['chemistry', '材料体系'],
  ['batchId', '生产批次'],
  ['manufacturedAt', '生产日期'],
  ['holderMSP', '当前持有方'],
  ['quality', '有效质检状态'],
  ['state', '生命周期状态'],
  ['parentId', '装配关系'],
] as const;

const lifecycleFields = [
  ['installedAt', '装车日期'],
  ['firstUseAt', '首次投用日期'],
  ['serviceAge', '已使用年限'],
  ['designLifeMonths', '设计寿命'],
  ['retiredAt', '实际退役日期'],
  ['recyclingReceivedAt', '回收接收日期'],
  ['scrappedAt', '实际报废日期'],
] as const;

type ProofField = typeof identityFields[number] | typeof lifecycleFields[number];

function fieldText(asset: BatteryAssetView, key: ProofField[0]) {
  const value = asset[key];
  if (value == null || value === '') return '未记录';
  switch (key) {
    case 'serviceAge': return formatServiceAge(asset.serviceAge);
    case 'designLifeMonths': return `${value} 个月`;
    case 'quality': return QUALITY_LABELS[asset.quality]?.label ?? asset.quality;
    case 'state': return asset.statusLabel || asset.state;
    case 'makerCode': return asset.makerName || asset.makerCode;
    case 'holderMSP': return orgName(asset.holderMSP);
    case 'type': return PRODUCT_TYPE_LABELS[asset.type] ?? asset.type;
    case 'chemistry': return CHEMISTRY_LABELS[asset.chemistry] ?? asset.chemistry;
    default: return key.endsWith('At') && key !== 'manufacturedAt' ? formatDateTime(String(value)) : String(value);
  }
}

export function FieldEvidence({
  asset,
  history,
  historyStatus,
  health,
}: {
  asset: BatteryAssetView;
  history: { txId: string; at: string; actorMSP?: string; action?: string; value: BatteryAssetView | null }[];
  historyStatus?: number | null;
  health?: { allowed: boolean; status?: number; data?: HealthDataView };
}) {
  const ordered = history
    .filter(row => row.value && row.value.version <= asset.version)
    .sort((a, b) => a.value!.version - b.value!.version);

  function renderField([key, label]: ProofField) {
    const field = key === 'serviceAge' ? 'firstUseAt' : key;
    const value = asset[field];
    const event = ordered
      .filter(
        (row, i) =>
          row.value![field] === value &&
          (row.value!.version === 1 ||
            (i > 0 && ordered[i - 1].value!.version + 1 === row.value!.version && ordered[i - 1].value![field] !== value)),
      )
      .at(-1);
    const hash =
      field === 'designLifeMonths'
        ? asset.specSourceHash
        : field === 'makerCode'
          ? asset.makerSource?.sourceHash
          : field === 'manufacturedAt'
            ? asset.manufactureSourceHash
            : undefined;
    const display = fieldText(asset, key);
    return (
      <details key={key} id={`proof-${key}`} className="work-disclosure">
        <summary className="min-h-10 font-medium hover:text-brand">
          <span className="shrink-0">{label}</span>
          <span className="ml-auto text-right font-normal text-ink-secondary">{display}</span>
        </summary>
        <div className="mb-2 space-y-1 rounded-md bg-subtle p-3 text-ink-secondary">
          {hash && <p>来源摘要 <code>{hash}</code></p>}
          {value == null || value === '' ? <p>暂无已确认记录</p> : (
            <>
              {key === 'serviceAge'
                ? <p>首次投用 {formatDateTime(asset.firstUseAt)}{asset.asOf && ` · 统计至 ${formatDateTime(asset.asOf)}`}（北京时间）</p>
                : display !== String(value) && <p>原始值 <code>{String(value)}</code></p>}
              {historyStatus ? <p>暂时无法读取历史凭证，请在链上记录中重试。</p>
                : event ? (
                  <>
                    <p className="font-medium text-ink">
                      {event.actorMSP ? orgName(event.actorMSP) : '签发机构未记录'} · {formatActionLabel(event.action || '资产变更')}
                    </p>
                    <p>{formatDateTime(event.at)} · Fabric 版本 {event.value!.version}</p>
                    <p>交易 <code>{event.txId}</code></p>
                  </>
                ) : <p>可用历史未包含字段写入事件</p>}
            </>
          )}
        </div>
      </details>
    );
  }

  const snapshot = health?.allowed ? health.data : undefined;
  const healthStatus = health?.allowed ? null : health?.status === 401 ? '登录失效' : '读取失败';
  const withHistory = historyStatus !== 403;
  if (!withHistory && !health) return null;
  const healthFields = [
    ['sohPct', 'SOH 健康度', snapshot?.sohPct == null ? '未记录' : `${snapshot.sohPct}%`],
    ['cycleCount', '循环次数', snapshot?.cycleCount == null ? '未记录' : `${snapshot.cycleCount} 次`],
    ['remainingLifeEstimate', '剩余寿命', '暂无预测'],
    ['plannedScrapAt', '预计报废日期', '暂无预测'],
  ] as const;

  return (
    <details id="field-evidence-drawer" className="card-surface work-disclosure px-4 py-2" aria-label="逐字段证据">
      <summary className="min-h-10 font-semibold text-ink hover:text-brand">字段来源与链上凭证</summary>
      <div className={`grid gap-x-8 pb-2 text-sm [overflow-wrap:anywhere] ${withHistory ? 'lg:grid-cols-2' : ''}`}>
        {withHistory && <div className="min-w-0 divide-y divide-line/70">
          <h3 className="py-2 text-sm font-semibold text-ink-secondary">生产与归属</h3>
          {identityFields.map(renderField)}
        </div>}
        <div className="min-w-0 divide-y divide-line/70">
          <h3 className="py-2 text-sm font-semibold text-ink-secondary">{!health ? '服役记录' : withHistory ? '服役与健康' : '健康记录'}</h3>
          {withHistory && lifecycleFields.map(renderField)}
          {health && healthFields.map(([key, label, value]) => (
            <details id={`proof-${key}`} key={key} className="work-disclosure">
              <summary className="min-h-10 font-medium hover:text-brand">
                <span className="shrink-0">{label}</span>
                <span className="ml-auto text-right font-normal text-ink-secondary">{healthStatus ?? value}</span>
              </summary>
              <div className="mb-2 space-y-1 rounded-md bg-subtle p-3 text-ink-secondary">
                {!health?.allowed ? (
                  <p>{health.status === 401 ? '登录已失效，请重新登录。' : '健康证据暂时无法读取'}</p>
                ) : key === 'remainingLifeEstimate' || key === 'plannedScrapAt' ? (
                  <p>暂无经过验证的寿命预测模型</p>
                ) : health.data?.sourceHash ? (
                  <>
                    <p>签名健康快照 · {formatDateTime(health.data.measuredAt)}</p>
                    <p>来源摘要 <code>{health.data.sourceHash}</code></p>
                  </>
                ) : (
                  <p>暂无签名健康快照</p>
                )}
              </div>
            </details>
          ))}
        </div>
      </div>
    </details>
  );
}
