import type { CommandResultState } from '@/components/Badges';
import type { PublicIdentity } from './types';
import { remember, onReceipt } from './pending-receipts';
import { inspectionRequestId } from './inspection';
import { scanRequestId } from '@/lib/scan-request-id';

type Endpoint = `commands/${string}` | 'imports/health' | 'release-request' | 'inspections';
type Titles = { success: string; failure: string; forbidden?: string };
type Receipt = Pick<CommandResultState, 'requestId' | 'txId' | 'stage' | 'blockNumber' | 'errorCode'> & {
  code?: string;
  completed?: boolean;
  stored?: boolean;
  reportStored?: boolean;
};

// A failed status lookup says nothing about the original submission.
async function readReceipt(response: Response | null, requestId: string, titles: Titles, endpoint?: Endpoint): Promise<CommandResultState> {
  const body: (Receipt & { command?: Receipt; reportUpload?: Receipt; error?: {code?: string} }) | null =
    response ? await response.json().catch(() => null) : null;
  // Uploading a report is only a prerequisite. Only its subcommand can prove ledger completion.
  const receipt = endpoint !== 'inspections' ? body : body?.command ??
    (response?.ok ? null : {code: body?.error?.code ?? body?.code});
  const matches = receipt?.requestId === requestId;
  const stored = inspectionRequestId.test(requestId) && (endpoint === 'inspections'
    ? body?.reportUpload?.stored === true && body.reportUpload.requestId === 'up-' + requestId.slice(4)
    : !endpoint && response?.ok && matches && receipt.reportStored === true);
  const report = stored ? { reportStored:true } : {};
  const stage = matches && typeof receipt.stage === 'string' ? receipt.stage : undefined;
  const reference = matches && response?.ok ? {
    requestId, stage,
    txId: typeof receipt.txId === 'string' ? receipt.txId : undefined,
    blockNumber: typeof receipt.blockNumber === 'string' ? receipt.blockNumber : undefined,
  } : { requestId };
  const needsTransactionId = !endpoint || endpoint === 'inspections' || endpoint.startsWith('commands/transfer-');
  const success = endpoint === 'imports/health'
    ? receipt?.stored === true
    : receipt?.completed === true && stage === 'ledger-verified' &&
      (!needsTransactionId || !!reference.txId);
  if (response?.ok && matches && success) return { ...reference, ok: true, title: titles.success };

  const code = receipt?.errorCode ?? receipt?.code;
  const preflight = endpoint && response && response.status >= 400 && response.status < 500 &&
    response.status !== 408 &&
    (matches || receipt?.requestId === undefined) && !receipt?.stage;
  if (preflight || (response?.ok && receipt?.completed !== true && (stage === 'rejected' || stage === 'invalid'))) {
    if (endpoint === 'inspections' && code === 'IDEMPOTENCY_CONFLICT') {
      return {requestId, ok:false, needsReview:true, title:'该单号正在处理或已有记录，请先核对原单。'};
    }
    return { ...reference, ...report, ok: false, errorCode: typeof code === 'string' ? code : preflight ? `HTTP_${response.status}` : undefined,
      title: code === 'IDEMPOTENCY_CONFLICT' ? '单号已用于其他操作，本次请求被拒绝。请核对原记录。'
        : code === 'SESSION_SCOPE_CHANGED' ? '操作身份已变更，请刷新后重新核对岗位。'
        : (code === 'FORBIDDEN' || response?.status === 403) && titles.forbidden ? titles.forbidden : titles.failure };
  }
  // Never display a foreign or contradictory transaction as verified.
  const pending = stage && ['built', 'endorsed', 'submitted', 'committed', 'unknown'].includes(stage);
  return { ...(pending ? reference : { requestId }), ...report, ok: false, needsReview: true,
    errorCode: !endpoint && response?.status === 404 && code === 'NOT_FOUND' ? 'NOT_FOUND' : undefined,
    title: !endpoint ? '尚未查到确定回执，请保留单号，稍后再核对。'
      : endpoint === 'imports/health' ? '未收到入库回执，请刷新档案核对健康快照。'
        : '未收到确定回执，请先按单号核对结果，避免重复提交。' };
}

function scopeHeaders(scope?: string): Record<string, string> {
  return scope ? { 'x-tg-receipt-scope': scope } : {};
}

export async function submitWithReceipt(
  endpoint: Endpoint,
  actor: PublicIdentity,
  payload: Record<string, unknown>,
  titles: Titles,
  requestId = endpoint === 'inspections' ? `cmd-ui-ins-${scanRequestId()}` : scanRequestId(),
  signal?: AbortSignal,
): Promise<CommandResultState> {
  const ledger = endpoint !== 'imports/health';
  const scope = actor.receiptScope;
  const finish = onReceipt(ledger ? scope : undefined, requestId);
  const saved = ledger && await remember(scope, endpoint, requestId, payload);
  if (saved === 'verified' || saved === 'blocked') return {
    ok: false, title: saved === 'verified'
      ? '原单已核验，本次未发送。请先刷新核对业务记录。'
      : '还有同类操作待核对，本次未发送。请先核对回执，必要时刷新页面找回单号。',
  };
  const response = await fetch('/api/bff/' + endpoint, {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', ...scopeHeaders(scope) },
    body: JSON.stringify({ ...payload, expectedActor:actor.name, requestId }),
  }).catch(() => null);
  const result = await readReceipt(response, requestId, titles, endpoint);
  if (saved === 'manual' && result.needsReview) result.title += ' 本标签页不能暂存，请在离开前记下单号。';
  return finish(result);
}

export async function checkReceipt(requestId: string, scope?: string, signal?: AbortSignal): Promise<CommandResultState> {
  const finish = onReceipt(scope, requestId);
  const detail = inspectionRequestId.test(requestId) ? '?include=report' : '';
  const response = await fetch('/api/bff/transactions/' + encodeURIComponent(requestId) + detail, {
    cache: 'no-store', headers: scopeHeaders(scope), signal,
  }).catch(() => null);
  const result = await readReceipt(response, requestId, {
    success: '原交易已通过账本核验。', failure: '原交易已被拒绝或判定为无效，请核对后再操作。',
  });
  return finish(result);
}
