import test from 'node:test';
import assert from 'node:assert/strict';
import type { Database } from './database.js';
import type { FabricService } from './gateway.js';
import type { InternalClient } from './internal-client.js';
import type { AuthenticatedActor } from './types.js';
import { isActivePendingRelease, isActivePendingTransfer, OverviewService } from './overview.js';

test('dashboard pendingReleases excludes completed and expired releases or expired risk attestations', () => {
  const now = Date.parse('2026-11-25T10:00:00Z');
  assert.equal(
    isActivePendingRelease(
      { state: 'PENDING', expiresAt: '2026-11-25T10:10:00Z', risk: { expiresAt: '2026-11-25T10:05:00Z' } },
      now,
    ),
    true,
  );
  assert.equal(
    isActivePendingRelease(
      { state: 'PENDING', expiresAt: '2026-11-25T09:59:00Z', risk: { expiresAt: '2026-11-25T10:05:00Z' } },
      now,
    ),
    false,
  );
  assert.equal(
    isActivePendingRelease(
      { state: 'PENDING', expiresAt: '2026-11-25T10:10:00Z', risk: { expiresAt: '2026-11-25T09:55:00Z' } },
      now,
    ),
    false,
  );
  assert.equal(
    isActivePendingRelease(
      { state: 'COMPLETED', expiresAt: '2026-11-25T10:10:00Z', risk: { expiresAt: '2026-11-25T10:05:00Z' } },
      now,
    ),
    false,
  );
});

test('dashboard pendingTransfers excludes terminal and expired transfers', () => {
  const now = Date.parse('2026-11-25T10:00:00Z');
  assert.equal(isActivePendingTransfer({ state: 'SENT', expiresAt: '2026-11-25T10:30:00Z' }, now), true);
  assert.equal(isActivePendingTransfer({ state: 'SENT', expiresAt: '2026-11-25T09:59:00Z' }, now), false);
  assert.equal(isActivePendingTransfer({ state: 'COMMITTED', expiresAt: '2026-11-25T10:30:00Z' }, now), false);
  assert.equal(isActivePendingTransfer({ state: 'CANCELLED', expiresAt: '2026-11-25T10:30:00Z' }, now), false);
});

test('policy overview reads only the active policy, candidates and latest previews', async () => {
  const sql: string[] = [];
  const database = { pool: { query: async (query: string) => {
    sql.push(query);
    if (query.includes('policy-candidate:')) return { rows: [
      { body: { id: 'candidate', approvals: [] }, block_number: '9007199254740993', tx_id: 'tx' },
    ] };
    if (query.includes('FROM policy_previews')) return { rows: [{
      id: 'preview', policy_hash: 'p', base_version: '2', tests_hash: 't',
      passed: false, report: { tests: [] }, created_at: new Date('2026-11-25T10:00:00Z'),
    }] };
    throw new Error('unrelated data unavailable');
  } } } as unknown as Database;
  const reads: string[] = [];
  const fabric = { query: async (_: unknown, kind: string) => {
    reads.push(kind);
    return { version: 2 };
  } } as unknown as FabricService;
  const service = new OverviewService(database, fabric, {} as InternalClient, [], 'test');
  for (const role of ['admin', 'auditor']) {
    const actor = { identity: { role }, workspace: 'management' } as AuthenticatedActor;
    const result = await service.policies(actor);
    assert.deepEqual(result, {
      currentPolicy: { version: 2 },
      candidates: [{ id: 'candidate', approvals: [], blockNumber: '9007199254740993', txId: 'tx' }],
      previews: [{ id: 'preview', policyHash: 'p', baseVersion: '2', testsHash: 't',
        passed: false, report: { tests: [] }, createdAt: '2026-11-25T10:00:00.000Z' }],
    });
    assert.deepEqual(reads.splice(0), ['policy']);
    assert.equal(sql.length, 2);
    assert.match(sql.find(q => q.includes('FROM policy_previews'))!, /ORDER BY created_at DESC LIMIT 20/i);
    sql.length = 0;
  }
});

test('the release workspace keeps its policy but skips management-only data', async () => {
  const database = { pool: { query: async (sql: string) => {
    assert.doesNotMatch(sql, /policy-candidate:|policy_previews|FROM risk_results/i);
    return { rows: [] };
  } } } as unknown as Database;
  const fabric = { query: async () => ({ version: 2 }) } as unknown as FabricService;
  const service = new OverviewService(database, fabric, {} as InternalClient, [], 'test');
  for (const role of ['release', 'approver']) {
    const actor = { identity: { role, mspId: 'PackOrgMSP' }, workspace: 'business' } as AuthenticatedActor;
    assert.deepEqual(await service.releases(actor), {
      currentPolicy: { version: 2 }, releases: [], candidates: [], previews: [], riskResults: [], packs: [],
    });
  }
});

test('only confirmed policy changes remove a release from pending work', () => {
  const now = Date.parse('2026-11-25T10:00:00Z');
  const pending = {state:'PENDING', expiresAt:'2026-11-25T10:10:00Z', risk:{expiresAt:'2026-11-25T10:05:00Z'}};
  assert.equal(isActivePendingRelease({...pending,policyVersion:1}, now, 2), false);
  assert.equal(isActivePendingRelease({...pending,policyVersion:2}, now, 2), true);
  assert.equal(isActivePendingRelease({...pending,policyVersion:3}, now, 2), true);
  assert.equal(isActivePendingRelease(pending, now, 2), true);
  assert.equal(isActivePendingRelease({...pending,policyVersion:1}, now), true);
});
