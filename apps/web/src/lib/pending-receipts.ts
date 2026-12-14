import { ALL_ROUTES, type RoutePath } from './permissions';
import { digestSha256Hex } from './browser-digest';
import type { CommandResultState } from '@/components/Badges';

// Only opaque UI-generated references belong in tab storage. Never copy a
// request body, account, asset, signature, transaction, or server response.
const reference = /^(?:(?:ui-|corr-sign-|cmd-ui-ins-)?[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|ui-tr-[0-9a-f]{24})$/;
const operation = /^(?:commands\/[a-z-]+|inspections|release-request)$/;

export interface Pending {
  route: RoutePath;
  target?: string;
  requestId: string;
  operation: string;
  observed: boolean;
}

function valid(row: Pending) {
  return typeof row?.requestId === 'string' && reference.test(row.requestId)
    && typeof row.operation === 'string' && operation.test(row.operation)
    && (row.target === undefined || (typeof row.target === 'string' && /^[a-f0-9]{32}$/.test(row.target)))
    && ALL_ROUTES.some(item => item.href === row.route)
    && typeof row.observed === 'boolean';
}

function key(scope: string) {
  return 'tg-receipts:' + scope;
}

export function pendingReceipts(scope: string): Pending[] {
  try {
    const rows = JSON.parse(sessionStorage.getItem(key(scope)) ?? '[]');
    return Array.isArray(rows) ? rows.filter(valid) : [];
  } catch { return []; }
}

function save(scope: string, rows: Pending[]) {
  try {
    if (rows.length) sessionStorage.setItem(key(scope), JSON.stringify(rows));
    else sessionStorage.removeItem(key(scope));
    return true;
  } catch { return false; }
}

// A late reply to a page that has already unmounted was never delivered
// to its user. Keep that number available, even after navigating back.
let view = 0;
export function leaveReceiptView() { view++; }

export function onReceipt(scope: string | undefined, requestId: string) {
  const started = view;
  return (result: CommandResultState) => {
    if (started === view || result.needsReview) settle(scope, requestId, result);
    return result;
  };
}

// A recovered success has no original form callback to refresh its list.
// Guard the old view until it is left or the user acknowledges that receipt.
const verified = new Map<Pending, string>();
export function keepVerified(scope: string, row: Pending) {
  verified.set(row, scope);
  return () => { verified.delete(row); };
}

async function targetFor(scope: string, payload: Record<string, unknown>) {
  const data = (payload.data ?? payload) as Record<string, unknown>;
  // Synthetic request/draft IDs change on retry. Prefer the stable subject.
  const id = data.assetId ?? data.packId ?? data.originAssetId ?? data.childId ?? data.parentId ?? data.subject ?? data.code ?? data.id;
  if (typeof id !== 'string' || !id) return;
  const bytes = new TextEncoder().encode(JSON.stringify([scope, id]));
  const hash = await digestSha256Hex(bytes).catch(() => null);
  return hash?.slice(0, 32);
}

export async function remember(scope: string | undefined, operation: string, requestId: string, payload: Record<string, unknown>) {
  const route = ALL_ROUTES.find(item => item.href === window.location.pathname)?.href;
  if (!scope || !route) return 'manual';
  const target = await targetFor(scope, payload);
  const row = {requestId, operation, route, target, observed: false};
  if (!valid(row)) return 'manual';
  // Without a trustworthy digest, never store a raw target or assume two
  // requests of this kind refer to different objects.
  const matches = (prev: Pending) => prev.operation === operation && (!prev.target || !target || prev.target === target);
  for (const [held, owner] of verified) if (owner === scope && matches(held)) return 'verified';
  const rows = pendingReceipts(scope);
  if (rows.some(matches)) return 'blocked';
  return save(scope, [...rows, row]) ? 'saved' : 'manual';
}

// Settle by the original local reference only. Late results cannot remove a
// newer submission. Once a ledger stage was seen, a later miss cannot undo it.
export function settle(scope: string | undefined, requestId: string, result?: CommandResultState) {
  if (!scope) return;
  const rows = pendingReceipts(scope);
  const row = rows.find(entry => entry.requestId === requestId);
  if (!row) return;
  if (!result?.needsReview) {
    if (result || !row.observed) save(scope, rows.filter(entry => entry !== row));
  } else if (result.stage && !row.observed) {
    row.observed = true;
    save(scope, rows);
  }
}
