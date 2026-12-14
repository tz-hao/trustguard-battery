import test from 'node:test';
import assert from 'node:assert/strict';
import { AiStore } from './ai-store.js';
import type { Database } from './database.js';

function store(query: (sql: string, values: string[]) => Promise<unknown>) {
  return new AiStore({ pool: { query } } as unknown as Database);
}

test('both history reads are scoped to the requester and exclude internal fields', async () => {
  const calls: string[] = [];
  const history = store(async (sql, [owner, key]) => {
    assert.match(sql, /^SELECT request_id,asset_id,state,result,error_code,created_at FROM ai_analyses WHERE actor_hash=\$1 AND /);
    assert.equal(owner, 'owner');
    calls.push(key);
    if (key === 'asset') assert.match(sql, /asset_id=\$2\s+ORDER BY created_at DESC,request_id DESC LIMIT 1$/);
    else assert.match(sql, /request_id=\$2$/);
    return { rows: [] };
  });
  assert.equal(await history.latest('owner', 'asset'), undefined);
  assert.equal(await history.get('owner', 'request'), undefined);
  assert.deepEqual(calls, ['asset', 'request']);
});

test('database failures stay distinct from an empty history', async () => {
  const failure = new Error('offline');
  const history = store(async () => { throw failure; });
  await assert.rejects(history.get('owner', 'request'), failure);
  await assert.rejects(history.latest('owner', 'asset'), failure);
});
