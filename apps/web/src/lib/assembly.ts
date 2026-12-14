import type { BatteryAssetView as Asset } from './types';

export function editableParent(asset: Asset) {
  return asset.type !== 'CELL' && !asset.parentId && asset.holderMSP === 'PackOrgMSP'
    && ['REGISTERED', 'ASSEMBLED'].includes(asset.state);
}

export function candidateReason(child: Asset, parent: Asset, supply: boolean) {
  if (!editableParent(parent)) return '目标装配清单已锁定';
  if (child.type !== (parent.type === 'PACK' ? 'MODULE' : 'CELL')) return '层级不符';
  if (child.parentId) return child.parentId === parent.id ? '已经装入本件' : '已被其他父件占用';
  if (child.chemistry !== parent.chemistry) return '材料体系不符';
  if (!['REGISTERED', 'ASSEMBLED'].includes(child.state)) return '生命周期不允许装配';
  if (child.type === 'MODULE') return child.holderMSP === 'PackOrgMSP' ? '' : '模组持有方不符';
  if (child.supplyParentId === undefined) return '供货授权尚未核实';
  if (supply) {
    if (child.makerMSP !== 'CellOrgMSP' || child.state !== 'REGISTERED') return '非本企待供货电芯';
    if (child.supplyParentId === parent.id) return '已经授权给本模组';
    if (child.supplyParentId) return '已有其他目标授权';
    return '';
  }
  return child.supplyParentId === parent.id ? '' : '缺少本模组供货授权';
}

export function assemblyDelta(existing: string[], additions: string[], removals: string[]) {
  const removed = existing.filter(id => removals.includes(id));
  const retained = existing.filter(id => !removals.includes(id));
  const added = [...new Set(additions)].filter(id => !existing.includes(id));
  return { retained, removed, added, children: [...retained, ...added] };
}
