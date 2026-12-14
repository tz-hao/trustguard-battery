import type { BatteryAssetView } from './types';

export interface TransferRecord {
  id: string;
  packId: string;
  fromMSP: string;
  toMSP: string;
  receiptHash: string;
  state: string;
  createdTx?: string;
  sentTx?: string;
  acceptedTx?: string;
  committedTx?: string;
  cancelledTx?: string;
  assetVersion: number;
  expiresAt: string;
  senderId: string;
  receiverId?: string;
  txId: string;
  blockNumber: string;
  pack: BatteryAssetView | null;
}

// Expiry ends the signing window. The on-chain reservation is released only on cancellation.
export function transferStatus(tr: Pick<TransferRecord, 'state' | 'expiresAt'>, now: number) {
  if (!['CREATED','SENT','ACCEPTED'].includes(tr.state)) return tr.state;
  return Date.parse(tr.expiresAt) <= now ? 'EXPIRED' : tr.state;
}

export function transferIssue(tr: TransferRecord, now: number) {
  if (transferStatus(tr, now) === 'EXPIRED') return '交接已过期，持有方未变。取消原单后，转出方可重新发起。';
  if (!Number.isFinite(Date.parse(tr.expiresAt))) return '有效期未核实，请刷新交接单。';
  const { pack } = tr;
  if (!pack || pack.id !== tr.packId || !Number.isSafeInteger(pack.version))
    return '未核实当前电池包版本，请刷新交接单。';
  if (pack.version !== tr.assetVersion || pack.holderMSP !== tr.fromMSP)
    return '电池包版本或持有方已变化，请核对后取消原单。';
  return '';
}
