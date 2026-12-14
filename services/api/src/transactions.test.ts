import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { AuthenticatedRequest } from './auth.js';
import { BatteryController } from './controller.js';
import { safeErrorCode, TransactionService } from './transactions.js';
import { InvalidLedgerTransaction, type FabricService } from './gateway.js';
import type { Database } from './database.js';
import type { Command, LedgerActor } from './types.js';

test('standard code rejections remain business errors through Fabric details', () => {
  for (const code of ['CODE_CHEMISTRY', 'CODE_DATE', 'CODE_DATE_MISMATCH', 'CODE_SERIAL']) {
    assert.equal(safeErrorCode({ message: 'endorsement failed', details: [{ message: `${code}: validation rejected` }] }), code);
  }
  assert.equal(safeErrorCode(new Error('transport down')), 'DEPENDENCY_UNAVAILABLE');
});

// Exercise the actual conditional UPDATE locally. Only casts and parameter syntax differ from PostgreSQL.
function store(db: DatabaseSync) {
  db.function('now', () => 0);
  db.exec(`CREATE TABLE transaction_requests (
    actor_hash TEXT, request_id TEXT, payload_hash TEXT, command TEXT, stage TEXT, tx_id TEXT,
    block_number TEXT, result TEXT, error_code TEXT, updated_at INTEGER, PRIMARY KEY(actor_hash, request_id))`);
  return { pool: { async query(sql: string, values: (string | null)[]) {
    const args: (string | null)[] = [];
    const local = sql.replace(/::(jsonb|numeric)/g, '').replace(/\$(\d+)/g, (_, n) => {
      args.push(values[Number(n) - 1]);
      return '?';
    });
    const rows = db.prepare(local).all(...args);
    return { rows, rowCount: rows.length };
  } } } as unknown as Database;
}

const actor = { actorHash: 'local', identity: {} } as LedgerActor;
const command: Command = { requestId: 'local-request', action: 'RegisterAsset', data: { id: 'test' } };

for (const stage of ['ledger-verified', 'invalid'] as const) {
  test(`a late submit timeout cannot overwrite ${stage} from a concurrent status check`, async t => {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    let submits = 0;
    let release!: () => void;
    let submitted!: () => void;
    const started = new Promise<void>(resolve => { submitted = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const fabric = {
      async proposal() {
        return {
          getTransactionId: () => 'test-tx',
          endorse: async () => ({
            async submit() {
              submits++;
              submitted();
              return { async getStatus() { await hold; throw new Error('timeout'); } };
            },
          }),
        };
      },
      async verifyCommitted() {
        if (stage === 'invalid') throw new InvalidLedgerTransaction('19', 11);
        return { blockNumber: '19', result: { requestId: command.requestId, txId: 'test-tx' } };
      },
    } as unknown as FabricService;
    const tx = new TransactionService(store(db), fabric);
    const original = tx.execute(actor, command);
    await Promise.race([started, original.then(() => assert.fail('submission exited before status check'))]);
    assert.equal((await tx.execute(actor, command)).stage, 'submitted');
    const checked = await tx.status(actor, command.requestId);
    release();
    assert.equal(checked.stage, stage);
    assert.equal(checked.completed, stage === 'ledger-verified');
    assert.equal(checked.blockNumber, '19');
    assert.deepEqual(await original, checked);
    assert.deepEqual(await tx.replay(actor, command), checked);
    await assert.rejects(tx.status({ ...actor, actorHash: 'other' }, command.requestId), { status: 404 });
    await assert.rejects(tx.execute(actor, { ...command, data: { id: 'different' } }), { status: 409 });
    assert.equal(submits, 1);
  });
}

test('receipt access follows the original workspace and task even with one certificate', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const proposals: Command[] = [];
  const service = new TransactionService(store(db), {
    async proposal(_: unknown, sent: Command) {
      proposals.push(sent);
      throw new Error('fixture stops before endorsement');
    },
  } as unknown as FabricService);
  const business = { ...actor, workspace:'business' as const };
  const management = { ...actor, workspace:'management' as const };
  const task = { ...business, taskAsset:'fixture-A' };
  for (const owner of [management, business, task]) {
    const cmd = { ...command, requestId: 'example-' + proposals.length };
    const receipt = await service.execute(owner, cmd);
    assert.equal(receipt.stage, 'rejected');
    assert.deepEqual(Object.keys(proposals.at(-1)!).sort(), ['action','data','requestId']);
    assert.deepEqual(await service.status({...owner}, cmd.requestId), receipt);
    assert.deepEqual(await service.execute({...owner}, cmd), receipt);
    for (const other of [management,business,task,{...business,taskAsset:'fixture-B'},actor]) {
      if (other === owner) continue;
      await assert.rejects(service.status(other, cmd.requestId), {status:404});
      await assert.rejects(service.replay(other, cmd), {status:404});
      await assert.rejects(service.execute(other, cmd), {status:404});
    }
  }
  assert.equal(proposals.length, 3);
  // Historical entries are not backfilled or assigned a speculative grant.
  const legacy = await service.execute(actor, command);
  assert.deepEqual(await service.status(business, command.requestId), legacy);
  assert.deepEqual(await service.replay(actor, command), legacy);
});

test('only explicit report queries use the inspection receipt', async () => {
  const requestId = 'cmd-ui-ins-1234abcd';
  const req = {actor:{...actor, workspace:'business'}} as AuthenticatedRequest;
  const ordinary = {requestId,completed:false,stage:'submitted'};
  const saved = {requestId,completed:false,reportStored:true};
  const controller = Object.assign(Object.create(BatteryController.prototype), {
    transactions:{status:async () => ordinary, inspectionStatus:async () => saved},
  }) as BatteryController;
  assert.deepEqual(await controller.transaction(req, requestId), ordinary);
  assert.deepEqual(await controller.transaction(req, requestId, 'other'), ordinary);
  assert.deepEqual(await controller.transaction(req, requestId, 'report'), saved);
});

test('report status rejects a different workspace, task, organization or role before data access', async () => {
  const owner = {actorHash:'local', workspace:'business', identity:{mspId:'LabOrgMSP',role:'inspector'}} as AuthenticatedRequest['actor'];
  const service = new TransactionService({} as Database, {} as FabricService);
  for (const change of [{workspace:'management' as const},{taskAsset:'restricted'},
    {identity:{...owner.identity,role:'auditor' as const}}, {identity:{...owner.identity,mspId:'PackOrgMSP' as const}}]) {
    await assert.rejects(service.inspectionStatus({...owner, ...change},'cmd-ui-ins-1234abcd'), {status:404});
  }
  await assert.rejects(service.inspectionStatus(owner,'unrelated'), {status:404});
});
