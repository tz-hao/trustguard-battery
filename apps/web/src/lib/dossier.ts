import type { BatteryAssetView } from '@/lib/types';

// Lookup accepts the chaincode's original code and its optional echelon suffix.
// New-product registration still requires exactly 24 characters.
export const batteryLookupPattern = '[A-Za-z0-9]{24}(?:[Tt][A-Za-z0-9]{1,6})?';
const lookupCode = new RegExp('^' + batteryLookupPattern + '$');
export function isBatteryLookupCode(value: string) {
  return lookupCode.test(value.trim());
}

// PROCESSED covers both scrap and second-life reuse. Only mark an outcome
// when the dossier contains the corresponding evidence.
export function disposition(asset?: BatteryAssetView | null) {
  if (!asset || asset.state !== 'PROCESSED') return null;
  if (asset.echelonCode && !asset.scrappedAt) return 'echelon';
  if (asset.scrappedAt && !asset.echelonCode) return 'scrapped';
  return 'unverified';
}

const eventOrder = ['installedAt', 'firstUseAt', 'retiredAt', 'recyclingReceivedAt', 'scrappedAt'] as const;
type EventField = typeof eventOrder[number];

// The ledger accepts UTC to the second and orders events by business time.
export function eventTimeError(asset: BatteryAssetView, field: EventField, value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString().replace('.000Z', 'Z') !== value || value.includes('.')) {
    return '请用 UTC 时间，例如 2025-01-01T08:00:00Z';
  }
  if (time > Date.now()) return '事件时间不能晚于当前时间';
  if (time < Date.parse(asset.manufacturedAt)) return '事件时间不能早于制造日期';
  const index = eventOrder.indexOf(field);
  for (const [i, key] of eventOrder.entries()) {
    const other = asset[key];
    if (other && i < index && time < Date.parse(other)) return '时间早于上一项已登记的事件';
    if (other && i > index && time > Date.parse(other)) return '时间晚于下一项已登记的事件';
  }
  return '';
}
