import { readFileSync } from 'node:fs';
import { HttpException } from '@nestjs/common';
import { Database } from './database.js';
import { FabricService, InvalidLedgerTransaction } from './gateway.js';
import { canonicalJson, fingerprint, sha256 } from './config.js';
import type { AuthenticatedActor, LedgerActor, Command, LedgerResult, TransactionStage } from './types.js';

interface RequestRow {
  payload_hash: string; stage: TransactionStage; tx_id: string | null;
  result: LedgerResult | null; block_number: string | null; error_code: string | null;
}
const receiptColumns = 'payload_hash,stage,tx_id,result,block_number,error_code';
const ledgerErrors = ['FORBIDDEN', 'UNAUTHENTICATED', 'INVALID_INPUT', 'INVALID_ID', 'INVALID_HASH', 'INVALID_TIME', 'INVALID_DATE',
  'CODE_FORMAT', 'CODE_PRODUCT', 'CODE_CHEMISTRY_UNVERIFIED', 'CODE_CHEMISTRY', 'CODE_DATE', 'CODE_DATE_MISMATCH', 'CODE_SERIAL', 'ALREADY_EXISTS', 'NOT_FOUND', 'VERSION_CONFLICT',
  'RETEST_REQUIRED', 'QUALITY_GATE', 'EMPTY_ASSEMBLY', 'INVALID_ASSEMBLY', 'DUPLICATE_BINDING', 'SUPPLY_REQUIRED', 'INVALID_SUPPLY',
  'RISK_BINDING', 'RISK_SIGNATURE', 'RISK_EXPIRED', 'RISK_SIGNER', 'INVALID_RISK', 'APPROVALS_MISSING',
  'STALE_APPROVAL', 'DUPLICATE_APPROVAL', 'RELEASE_EXPIRED', 'INVALID_STATE', 'TERMINAL_STATE', 'INVALID_TRANSFER',
  'TRANSFER_EXPIRED', 'TRANSFER_PENDING', 'STALE_TRANSFER', 'INVALID_TRANSFER_STATE', 'UNSAFE_POLICY', 'STALE_POLICY', 'STANDARD_NOT_VERIFIED',
  'IDEMPOTENCY_CONFLICT', 'INVALID_MAKER', 'INVALID_BATCH','INVALID_CORRECTION','STALE_CORRECTION','CORRECTION_EXPIRED','CHRONOLOGY_INVALID'];

export function safeErrorCode(error: unknown): string {
  const object = error as { message?: string; details?: { message?: string }[] };
  const messages = [object?.message, ...(object?.details ?? []).map(d => d.message)].filter(Boolean).join(' ');
  return ledgerErrors.find(code => messages.includes(`${code}:`)) ?? 'DEPENDENCY_UNAVAILABLE';
}

type ReceiptActor = LedgerActor & Pick<AuthenticatedActor, 'workspace' | 'taskAsset'>;

// One certificate can serve several workspaces or asset-specific tasks.
// Keep this binding in the local request journal only, outside the command
// sent to Fabric and its idempotency hash. Older rows carry no binding.
function receiptScope(actor: ReceiptActor) {
  return actor.taskAsset ? sha256(JSON.stringify([actor.workspace, actor.taskAsset])) : actor.workspace;
}

export class TransactionService {
  constructor(private readonly db: Database, private readonly fabric: FabricService) {}
  private payloadHash(command:Command){
    const intent=command.action==='RequestRelease'?{...command,data:{id:command.data.id,packId:command.data.packId}}:command;
    return sha256(canonicalJson(intent));
  }
  private async lookup(actor: ReceiptActor, requestId: string): Promise<RequestRow | undefined> {
    const { rows } = await this.db.pool.query<RequestRow & {receipt_scope: string | null}>(
      `SELECT ${receiptColumns},command->>'receiptScope' AS receipt_scope
       FROM transaction_requests WHERE actor_hash=$1 AND request_id=$2`, [actor.actorHash, requestId]);
    if (rows[0]?.receipt_scope != null && rows[0].receipt_scope !== receiptScope(actor)) {
      throw new HttpException({ code: 'NOT_FOUND' }, 404);
    }
    return rows[0];
  }
  private response(requestId: string, row?: RequestRow) {
    if (!row) throw new HttpException({ code: 'NOT_FOUND' }, 404);
    return { requestId, txId: row.tx_id, stage: row.stage, completed: row.stage === 'ledger-verified',
      result: row.result, blockNumber: row.block_number, errorCode: row.error_code };
  }
  async replay(actor: ReceiptActor, command: Command) {
    const row = await this.lookup(actor, command.requestId);
    if (!row) return null;
    if (row.payload_hash !== this.payloadHash(command)) throw new HttpException({ code: 'IDEMPOTENCY_CONFLICT' }, 409);
    return this.response(command.requestId, row);
  }
  private async update(actor: ReceiptActor, requestId: string, stage: TransactionStage, txId?: string, result?: LedgerResult, block?: string, code?: string) {
    // A concurrent status check may already have verified the block while submit was waiting.
    const { rows } = await this.db.pool.query<RequestRow>(`UPDATE transaction_requests SET stage=$3,
      tx_id=COALESCE($4,tx_id), result=COALESCE($5::jsonb,result), block_number=COALESCE($6::numeric,block_number),
      error_code=$7,updated_at=now() WHERE actor_hash=$1 AND request_id=$2
      AND stage NOT IN ('ledger-verified','invalid','rejected') RETURNING ${receiptColumns}`,
    [actor.actorHash, requestId, stage, txId ?? null, result ? JSON.stringify(result) : null, block ?? null, code ?? null]);
    return this.response(requestId, rows[0] ?? await this.lookup(actor, requestId));
  }
  private async verify(actor: ReceiptActor, requestId: string, txId: string) {
    try {
      const verified = await this.fabric.verifyCommitted(actor.identity, txId, requestId);
      return this.update(actor, requestId, 'ledger-verified', txId, verified.result, verified.blockNumber);
    } catch (error) {
      if (!(error instanceof InvalidLedgerTransaction)) throw error;
      return this.update(actor, requestId, 'invalid', txId, undefined, error.blockNumber, 'INVALID_LEDGER_TRANSACTION');
    }
  }
  async execute(actor: ReceiptActor, command: Command) {
    const { requestId } = command;
    const inserted = await this.db.pool.query(`INSERT INTO transaction_requests(actor_hash,request_id,payload_hash,command,stage)
      VALUES($1,$2,$3,$4::jsonb,'built') ON CONFLICT DO NOTHING RETURNING request_id`,
    [actor.actorHash, requestId, this.payloadHash(command), JSON.stringify({ ...command, receiptScope: receiptScope(actor) })]);
    if (!inserted.rowCount) {
      const previous = await this.replay(actor, command);
      if (!previous) throw new HttpException({ code: 'NOT_FOUND' }, 404);
      return previous;
    }
    let submitted = false;
    let txId: string | undefined;
    try {
      const proposal = await this.fabric.proposal(actor.identity, command);
      txId = proposal.getTransactionId();
      await this.update(actor, requestId, 'built', txId);
      const transaction = await proposal.endorse();
      await this.update(actor, requestId, 'endorsed');
      // Persist uncertainty before sending. Never replay after a crash or timeout.
      const pending = await this.update(actor, requestId, 'submitted');
      if (pending.stage !== 'submitted') return pending;
      submitted = true;
      const status = await (await transaction.submit()).getStatus();
      const block = status.blockNumber.toString();
      if (!status.successful || status.code !== 0) {
        return this.update(actor, requestId, 'invalid', txId, undefined, block, 'INVALID_LEDGER_TRANSACTION');
      }
      const committed = await this.update(actor, requestId, 'committed', txId, undefined, block);
      if (committed.stage !== 'committed') return committed;
      return await this.verify(actor, requestId, txId);
    } catch (error) {
      return this.update(actor, requestId, submitted ? 'unknown' : 'rejected', txId, undefined, undefined, safeErrorCode(error));
    }
  }
  async inspectionStatus(actor: ReceiptActor, requestId: string) {
    if (actor.workspace !== 'business' || actor.taskAsset || actor.identity.mspId !== 'LabOrgMSP' ||
        actor.identity.role !== 'inspector' || !/^cmd-ui-ins-[0-9a-f]{8}(?:-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?$/.test(requestId))
      throw new HttpException({ code: 'NOT_FOUND' }, 404);
    const uploadId = 'up-' + requestId.slice(4);
    const signer = fingerprint(readFileSync(actor.identity.certificateFile));
    // An upload can survive an interrupted hand-off. A command with a different
    // scope or report binding must never be paired just because its number matches.
    const {rows:[row]} = await this.db.pool.query<RequestRow & {linked:boolean}>(`
      SELECT ${receiptColumns}, t.request_id IS NOT NULL AS linked
        FROM reports r LEFT JOIN transaction_requests t ON t.actor_hash=$1 AND t.request_id=$2
       WHERE r.owner_msp=$3 AND r.signer_fingerprint=$4 AND r.request_id=$5
         AND (t.request_id IS NULL OR (
           t.command->>'receiptScope'='business'
           AND t.command->>'action' IN ('SubmitInspection','SubmitBatchInspection','CompleteRetest')
           AND t.command->'data'->>'id'=r.id AND t.command->'data'->>'assetId'=r.asset_id
           AND t.command->'data'->>'version'=CAST(r.version AS text)
           AND t.command->'data'->>'reportHash'=r.plaintext_hash
           AND t.command->'data'->>'sourceHash'=r.source_hash))`,
      [actor.actorHash,requestId,actor.identity.mspId,signer,uploadId]);
    if (!row) throw new HttpException({code:'NOT_FOUND'},404);
    if (!row.linked) return {requestId, completed:false, reportStored:true};
    return {...await this.resolveStatus(actor, requestId, row, true), reportStored:true};
  }
  async status(actor: ReceiptActor, requestId: string, reconcile = true) {
    return this.resolveStatus(actor, requestId, await this.lookup(actor, requestId), reconcile);
  }
  private async resolveStatus(actor: ReceiptActor, requestId: string, row: RequestRow | undefined, reconcile: boolean) {
    if (reconcile && row?.tx_id && ['submitted', 'committed', 'unknown', 'endorsed'].includes(row.stage)) {
      try { return await this.verify(actor, requestId, row.tx_id); }
      catch { /* An absent or unreachable block is not proof of failure. */ }
    }
    return this.response(requestId, row);
  }
}
