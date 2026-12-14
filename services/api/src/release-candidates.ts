import type { Asset } from './types.js';

type Issue = {kind: Asset['type'] | 'BATCH'; subject:string; reason:string};

export function releaseBlockers(...args: Parameters<typeof releaseAssessment>) {
  return releaseAssessment(...args).releaseBlockers;
}

export function releaseAssessment(pack: Asset, assets: Map<string, Asset>,
  batchReports: Map<string, {result:string; version:number}>, retests: Set<string>, activePacks: Set<string>) {
  const reasons = new Set<string>();
  const evidence = new Map<string, Issue>();
  function flag(reason:string, asset:Asset, batch=false) {
    reasons.add(reason);
    const kind = batch ? 'BATCH' : asset.type;
    const subject = batch ? asset.batchId : asset.id;
    if (subject) evidence.set(JSON.stringify([kind,subject,reason]), {kind,subject,reason});
  }
  if (pack.holderMSP !== 'PackOrgMSP') reasons.add('PACK 不在装配方保管');
  if (pack.state !== 'ASSEMBLED') reasons.add('PACK 未处于已装配状态');
  if (activePacks.has(pack.id)) reasons.add('已有有效审批申请');
  const visited = new Set<string>();
  let cells = 0;
  function inspect(a: Asset) {
    if (visited.has(a.id)) { reasons.add('谱系存在重复路径'); return; }
    visited.add(a.id);
    if (!a.inspectionVersion || a.quality !== 'QC_PASSED') flag('存在未通过最新质检的资产', a);
    if (['RETIRED','PROCESSED','RECEIVED_FOR_RECYCLING'].includes(a.state)) flag('组件已退役或已处理', a);
    if (retests.has(a.id + ':' + a.inspectionVersion)) flag('存在待复检资产', a);
    if (a.type === 'CELL') {
      cells++;
      const batch = batchReports.get(a.batchId ?? '');
      if (batch && batch.result !== 'QC_PASSED') flag('批次最新质检未通过', a, true);
      if (retests.has('batch:' + a.batchId + ':' + (batch?.version ?? 0))) flag('批次待复检', a, true);
      return;
    }
    if (!a.children?.length) flag('存在空装配', a);
    for (const child of a.children ?? []) {
      const component = assets.get(child);
      if (component) inspect(component);
      else reasons.add('索引缺少组件');
    }
  }
  inspect(pack);
  if (!cells) reasons.add('缺少电芯');
  return {releaseBlockers:[...reasons], releaseIssues:[...evidence.values()]};
}
