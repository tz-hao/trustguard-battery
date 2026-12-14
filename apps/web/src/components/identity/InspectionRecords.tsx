'use client';

import { useState } from 'react';
import { formatDateTime, type BatteryAssetView } from '@/lib/types';
import { canRequestHolderReports } from '@/lib/permissions';
import { useExpiryClock } from '@/lib/use-expiry-clock';
import { HashChip, OrgBadge, QualityBadge } from '../Badges';
import { useIdentity } from '../IdentityProvider';
import { ReportDrawer } from '../ReportDrawer';

export interface DossierInspection {
  id: string;
  assetId: string;
  version: number;
  result: string;
  signerMSP: string;
  at: string;
  reportHash: string;
  sourceHash: string;
  txId: string;
  reportAccess?: { readable: boolean; expiresAt: string | null } | null;
}

export function InspectionRecords({ asset, rows, onDenied }: {
  asset: BatteryAssetView;
  rows: DossierInspection[];
  onDenied: (id: string) => void;
}) {
  const {actor} = useIdentity();
  const [opened, setOpened] = useState<DossierInspection | null>(null);
  const now = useExpiryClock(rows.map(item => item.reportAccess?.expiresAt ?? undefined));
  function mayRead(item: DossierInspection, at: number) {
    const access = item.reportAccess;
    return access?.readable === true && canRequestHolderReports(actor, asset) &&
      item.assetId === asset.id && item.version > 0 && item.version <= asset.inspectionVersion &&
      !!item.sourceHash && !!item.reportHash &&
      (access.expiresAt === null || Date.parse(access.expiresAt) > at);
  }
  // A refreshed dossier, another page or an expired grant invalidates the open record.
  const current = opened && rows.includes(opened) && mayRead(opened, now) ? opened : null;
  return <>
    {rows.map(row => (
      <div key={row.id} className="subtle-surface flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono break-all font-bold text-ink">{row.id} (v{row.version})</span>
            <QualityBadge quality={row.result}/>
            <OrgBadge mspId={row.signerMSP}/>
          </div>
          <div className="flex flex-wrap gap-2">
            <HashChip value={row.reportHash} label="报告哈希"/>
            <HashChip value={row.txId} label="txId"/>
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:ml-auto sm:w-auto sm:flex-col sm:items-end sm:gap-1">
          <span className="mono text-xs text-ink-secondary">{formatDateTime(row.at)}</span>
          {mayRead(row, now) && <button type="button" className="work-secondary"
            aria-label={`解密读取第 ${row.version} 版检测报告`}
            onClick={() => { if (mayRead(row, Date.now())) setOpened(row); }}>
            解密读取
          </button>}
        </div>
      </div>
    ))}
    <ReportDrawer report={current && {
      id:current.id, assetId:current.assetId, version:current.version,
      ownerMSP:current.signerMSP, plaintextHash:current.reportHash, sourceHash:current.sourceHash,
    }} onClose={() => setOpened(null)} onDenied={onDenied}/>
  </>;
}
