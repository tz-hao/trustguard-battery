import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpException } from '@nestjs/common';
import { AiService } from './ai.js';
import { canonicalJson, sha256 } from './config.js';
import { loadAiConfig } from './deepseek.js';
import type { AiRow } from './ai-store.js';
import type { Database } from './database.js';
import type { FabricService } from './gateway.js';
import type { AuthenticatedActor } from './types.js';

function actor(role = 'operator', mspId = 'PackOrgMSP') {
  return { actorHash: 'owner', identity: { role, mspId } } as AuthenticatedActor;
}
function fixture(type = 'PACK', onLookup?: (asset: { holderMSP: string }) => void) {
  const asset = { id: 'asset-1', holderMSP: 'PackOrgMSP', type, version: 1 };
  const policy = { version: 1 };
  const snapshot = { hash: 'initial' };
  const row: AiRow = {
    request_id: 'old-1', asset_id: asset.id, state: 'completed', error_code: null, created_at: new Date(),
    result: { policyVersion: 1, snapshotHash: type === 'PACK' ? snapshot.hash : sha256(canonicalJson(asset)) },
  };
  const reads: string[] = [];
  const db = { pool: { async query(_sql: string, [owner, key]: string[]) {
    reads.push('history');
    onLookup?.(asset);
    return { rows: owner === 'owner' && [row.request_id, row.asset_id].includes(key) ? [row] : [] };
  } } } as unknown as Database;
  const fabric = { async query(_id: unknown, kind: string) {
    reads.push(kind);
    if (kind === 'asset') return asset;
    if (kind === 'snapshot') return snapshot;
    if (kind === 'policy') return policy;
    throw new Error('unexpected query');
  } } as unknown as FabricService;
  return { service: new AiService(db, fabric, () => loadAiConfig({})), asset, policy, snapshot, row, reads };
}
const denied = (status: number) => (e: unknown) => e instanceof HttpException && e.getStatus() === status;

test('latest reads one personal record between two custody checks and reports stale evidence', async () => {
  const { service, asset, reads, row, snapshot, policy } = fixture();
  const { latest } = await service.latest(actor(), asset.id);
  assert.deepEqual(reads, ['asset', 'history', 'asset', 'snapshot', 'policy']);
  assert.deepEqual(latest, { requestId: row.request_id, assetId: asset.id, completed: true,
    state: 'completed', advisoryOnly: true, errorCode: null, result: row.result, stale: false });
  assert.deepEqual(await service.get(actor(), row.request_id), latest);
  snapshot.hash = 'changed';
  assert.equal((await service.latest(actor(), asset.id)).latest?.stale, true);
  snapshot.hash = 'initial';
  policy.version++;
  assert.equal((await service.get(actor(), row.request_id)).stale, true);
});

test('cell evidence uses the current canonical asset without requesting a pack snapshot', async () => {
  const { service, asset, row, reads } = fixture('CELL');
  assert.equal((await service.get(actor(), row.request_id)).stale, false);
  asset.version++;
  assert.equal((await service.latest(actor(), asset.id)).latest?.stale, true);
  assert(!reads.includes('snapshot'));
});

test('a different requester receives no history even when entitled to see the asset', async () => {
  const { service, asset, row } = fixture();
  const other = { ...actor(), actorHash: 'other' };
  assert.deepEqual(await service.latest(other, asset.id), { latest: null });
  await assert.rejects(service.get(other, row.request_id), denied(404));
});

test('wrong organization, lab operator and viewer cannot read records or probe their existence by asset', async () => {
  const { service, asset, row, reads } = fixture();
  for (const principal of [actor('operator', 'UseOrgMSP'), actor('operator', 'LabOrgMSP'), actor('viewer')]) {
    await assert.rejects(service.latest(principal, asset.id), denied(403));
    assert(!reads.includes('history'));
  }
  for (const role of ['inspector', 'auditor']) {
    assert.equal((await service.get(actor(role, 'LabOrgMSP'), row.request_id)).completed, true);
  }
  asset.holderMSP = 'UseOrgMSP';
  await assert.rejects(service.get(actor(), row.request_id), denied(403));
});

test('transfer during the database lookup prevents disclosure', async () => {
  const { service, asset, reads } = fixture('PACK', current => { current.holderMSP = 'UseOrgMSP'; });
  await assert.rejects(service.latest(actor(), asset.id), denied(403));
  assert.deepEqual(reads, ['asset', 'history', 'asset']);
});

test('unfinished and failed rows never retry or disclose partial output', async () => {
  const { service, row, reads } = fixture();
  for (const state of ['running', 'interrupted', 'failed'] as const) {
    row.state = state === 'interrupted' ? 'running' : state;
    row.created_at = new Date(Date.now() - (state === 'interrupted' ? 121000 : 0));
    row.error_code = state === 'failed' ? 'AI_TIMEOUT' : null;
    const view = await service.get(actor(), row.request_id);
    assert.equal(view.state, state);
    assert.equal(view.completed, false);
    assert.equal(view.errorCode, state === 'interrupted' ? 'AI_INTERRUPTED_NO_AUTOMATIC_RETRY' : row.error_code);
    assert(!('result' in view));
  }
  assert.deepEqual(reads, ['history', 'asset', 'history', 'asset', 'history', 'asset']);
});

test('invalid identifiers stop before any lookup', async () => {
  const { service, reads } = fixture();
  await assert.rejects(service.get(actor(), 'bad/id'), { name: 'ZodError' });
  await assert.rejects(service.latest(actor(), 'a'.repeat(97)), { name: 'ZodError' });
  assert.deepEqual(reads, []);
});
