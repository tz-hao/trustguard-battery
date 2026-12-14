import type { BatteryAssetView } from './types';

export type InspectionState = Pick<BatteryAssetView, 'inspectionVersion' | 'quality' | 'retestPending'> & { state?: string };
export type Retest = { version: number; proposer: string; proposedTx: string; completedTx?: string };
export const inspectionRequestId = /^cmd-ui-ins-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const inspectionResults = ['QC_PASSED', 'QC_REJECTED', 'REVIEW_REQUIRED'] as const;
export type InspectionResult = typeof inspectionResults[number];

// The asset list has a pending flag. A detailed read supplies the actual proposal.
// The ledger still verifies the inspector's identity and the final version.
export function inspectionIssue(current: InspectionState, result: InspectionResult,
  proposal: Retest | null = null, retest = !!proposal) {
  const version = current.inspectionVersion;
  if (current.state === 'PROCESSED') return {code:'TERMINAL_STATE', reason:'已处理终态'};
  if (!Number.isSafeInteger(version) || version < 0 || !current.quality ||
      (proposal && (proposal.version !== version || !version || proposal.completedTx || !proposal.proposedTx)))
    return {code:'VERSION_CONFLICT', reason:'质检版本不一致，请重新读取报告。'};
  if (retest && !proposal) return {code:'RETEST_REQUIRED', reason:'当前版本没有复检提议'};
  if (!retest && (current.retestPending || proposal)) return {code:'RETEST_REQUIRED', reason:'独立复检待完成'};
  if (!retest && result === 'QC_PASSED' && version > 0 && ['QC_REJECTED','REVIEW_REQUIRED'].includes(current.quality))
    return {code:'RETEST_REQUIRED', reason:'恢复合格须走独立复检'};
}
