'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useExpiryClock } from '@/lib/use-expiry-clock';
import { useOverview } from '@/lib/use-overview';
import { transferIssue, type TransferRecord } from '@/lib/transfer-eligibility';
import { orgName, type BatteryAssetView } from '@/lib/types';
import { useToast } from './ToastProvider';
import { useIdentity } from './IdentityProvider';
import { PaginationBar } from './Visuals';

type TaskInbox = { transfers: TransferRecord[]; packs: BatteryAssetView[] };
const pageSize = 3;

export function AssetTaskRoles({currentId}: {currentId?: string}) {
  const {actor, switchActor, switching} = useIdentity();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const { notify } = useToast();
  const access = actor?.taskAccess;
  const {data, error, load} = useOverview<TaskInbox>('/api/bff/transfers', access ? actor?.name : undefined);
  const incoming = (data?.transfers ?? []).filter(t => access?.custodian && t.toMSP === actor?.mspId &&
    t.fromMSP !== t.toMSP && ['SENT','ACCEPTED'].includes(t.state));
  const now = useExpiryClock(incoming.map(t => t.expiresAt));
  if (!actor || !access || error === 401 || error === 403) return null;
  if (error !== null) return <p role="status" className="flex flex-wrap items-center gap-3 text-sm text-ink-secondary">
    本企业交接任务暂未读取。<button type="button" className="work-secondary" onClick={() => void load()}>重新读取</button>
  </p>;

  const held = (data?.packs ?? []).filter(pack => pack.type === 'PACK' && pack.holderMSP === actor.mspId &&
    !['PROCESSED','RECEIVED_FOR_RECYCLING'].includes(pack.state) &&
    (access.custodian || (access.operator && canOperate(pack))));
  const total = incoming.length + held.length;
  if (!total) return null;

  function canOperate(pack: BatteryAssetView) {
    return ['RELEASED','INSTALLED','IN_USE'].includes(pack.state) || (pack.state === 'RETIRED' && !!pack.retiredAt);
  }
  async function enter(name: string | undefined, assetId: string, transferId?: string) {
    if (!name || busy || switching) return;
    setBusy(true);
    try {
      await switchActor(name, {assetId, transferId});
      router.push(name === access?.operator ? '/identity' : '/transfers');
    } catch {
      notify({tone:'warning', title:'专项办理未打开', description:'请核对最新的交接单和持有方。'});
    } finally { setBusy(false); }
  }

  const pages = Math.ceil(total / pageSize);
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const rows = [
    ...incoming.slice(start, start + pageSize).map(tr => {
      const issue = transferIssue(tr, now);
      return { id: tr.packId, key: 'in-' + tr.id, label: orgName(tr.fromMSP) + ' 转入',
        description: issue || (tr.state === 'SENT' ? '待签收' : '已签收，待确认持有权'),
        actions: <button type="button" className="work-secondary" disabled={busy || switching}
          onClick={() => void enter(access.custodian, tr.packId, tr.id)}>
          {issue ? '核对异常交接' : tr.state === 'SENT' ? '办理签收' : '确认交接'}
        </button> };
    }),
    ...held.slice(Math.max(0, start - incoming.length), Math.max(0, start + pageSize - incoming.length)).map(pack => ({
      id: pack.id, key: 'held-' + pack.id, label: '本企业持有', description: pack.statusLabel || pack.state,
      actions: <>
        {access.custodian && <button type="button" className="work-secondary" disabled={busy || switching}
          onClick={() => void enter(access.custodian, pack.id)}>办理交接</button>}
        {access.operator && canOperate(pack) && <button type="button" className="work-secondary" disabled={busy || switching}
          onClick={() => void enter(access.operator, pack.id)}>{pack.state === 'RETIRED' ? '日期更正' : pack.installedAt || pack.firstUseAt ? '退役与日期更正' : '登记退役'}</button>}
      </>,
    })),
  ];

  return <details className="card-surface work-disclosure min-w-0 px-4 py-3" aria-label="本企业专项办理">
    <summary className="cursor-pointer font-semibold">本企业专项办理
      <span className="ml-3 inline-block text-sm font-normal text-ink-secondary">
        {[incoming.length ? `转入待处理 ${incoming.length}` : '', held.length ? `持有电池包 ${held.length}` : ''].filter(Boolean).join(' · ')}
      </span>
    </summary>
    <ul className="mt-3 divide-y divide-line border-t border-line">
      {rows.map(row => <li key={row.key}
        className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <strong className="mono">{row.id}</strong>
          {row.id === currentId && <span className="ml-2 text-xs text-teal">当前档案</span>}
          <p className="mt-1 text-sm text-ink-secondary">{row.label} · {row.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">{row.actions}</div>
      </li>)}
    </ul>
    {pages > 1 && <PaginationBar page={current} totalPages={pages} totalItems={total} onPageChange={setPage}/>}
  </details>;
}
