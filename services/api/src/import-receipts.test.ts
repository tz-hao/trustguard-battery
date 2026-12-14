import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { inTransaction, type Database } from './database.js';
import type { FabricService } from './gateway.js';
import { HealthService } from './health.js';
import { importReceipt } from './import-receipts.js';
import type { InternalClient } from './internal-client.js';
import type { AuthenticatedActor } from './types.js';

// Exercise real inserts, conflicts and rollbacks. SQLite has no PostgreSQL advisory locks.
function store(db: DatabaseSync) {
  db.exec(`CREATE TABLE import_receipts(actor_hash TEXT, request_id TEXT, payload_hash TEXT, result TEXT,
      PRIMARY KEY(actor_hash,request_id));
    CREATE TABLE health_snapshots(id TEXT PRIMARY KEY, asset_id TEXT, measured_at TEXT, source_hash TEXT, body TEXT, signer_msp TEXT)`);
  const client = {
    async query(sql: string, params: string[] = []) {
      if (sql.includes('pg_advisory_xact_lock')) return;
      const values: string[] = [];
      const stmt = db.prepare(sql.replace(/::jsonb/g, '').replace(/\$(\d+)/g, (_, n) => {
        values.push(params[Number(n) - 1]);
        return '?';
      }));
      if (!sql.startsWith('SELECT')) return {rowCount: stmt.run(...values).changes};
      const rows = stmt.all(...values);
      for (const row of rows) if (typeof row.result === 'string') row.result = JSON.parse(row.result);
      return {rows, rowCount:rows.length};
    },
    release() {},
  };
  return { pool: { query:client.query, connect:async () => client } } as unknown as Database;
}

test('failed rollback discards the connection without hiding the write error', async () => {
  const failure = new Error('write failed');
  let discarded = false;
  const pool = {connect: async () => ({
    async query(sql: string) { if (sql === 'ROLLBACK') throw new Error('disconnected'); },
    release(destroy: boolean) { discarded = destroy; },
  })} as unknown as Database['pool'];
  await assert.rejects(inTransaction(pool, async () => { throw failure; }), err => err === failure);
  assert.equal(discarded, true);
});

test('a receipt is atomic with its write and a late duplicate cannot run the write twice', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const data = store(db);
  const receipt = importReceipt(data, 'actor', 'id', 'digest');
  assert.equal(await receipt.previous(), undefined);
  await assert.rejects(receipt.commit(async client => {
    await client.query("INSERT INTO health_snapshots(id) VALUES('partial')");
    throw new Error('interrupted');
  }), /interrupted/);
  assert.equal(db.prepare('SELECT id FROM health_snapshots').get(), undefined);
  assert.equal(await receipt.previous(), undefined);
  const result = await receipt.commit(async () => ({stored:true}));
  assert.deepEqual(await receipt.commit(async () => assert.fail('duplicate write')), result);
  assert.deepEqual(await receipt.previous(), {requestId:'id',stored:true});
  const other = importReceipt(data, 'actor', 'id', 'other');
  await assert.rejects(other.previous(), {status:409});
  await assert.rejects(other.commit(async () => assert.fail('conflicting write')), {status:409});
  assert.equal(await importReceipt(data, 'other', 'id', 'other').previous(), undefined);
});

test('snapshot collisions and stale success receipts must agree with the stored asset and source', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let validations = 0;
  const health = new HealthService(store(db),
    {query:async () => ({simulation:true,manufacturedAt:'2026-01-01'})} as unknown as FabricService,
    {post:async () => { validations++; return {sourceHash:'verified'}; }} as unknown as InternalClient);
  const actor = {actorHash:'lab',identity:{role:'inspector',mspId:'LabOrgMSP'}} as AuthenticatedActor;
  const input = {requestId:'one',id:'snapshot',sourceId:'fixture',assetId:'cell',measuredAt:'2026-04-01T00:00:00Z',
    sohBasisPoints:9000,cycleCount:42,simulation:true,signature:'fixture'};
  const saved = await health.ingest(actor, input);
  assert.deepEqual(await health.ingest(actor, input), saved);
  assert.equal(validations, 1);
  await health.ingest(actor, {...input, requestId:'two'});
  await assert.rejects(health.ingest(actor, {...input, requestId:'three', assetId:'other'}), {status:409});
  assert.equal(db.prepare('SELECT count(*) AS n FROM import_receipts').get()?.n, 2);
  db.exec("UPDATE health_snapshots SET source_hash='other'");
  await assert.rejects(health.ingest(actor, input), {status:409});
  await assert.rejects(health.ingest(actor, {...input, requestId:'four'}), {status:409});
  assert.equal(db.prepare('SELECT count(*) AS n FROM import_receipts').get()?.n, 2);
});
