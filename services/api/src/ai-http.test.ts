import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { AddressInfo } from 'node:net';
import { AiController } from './ai-controller.js';
import { AiService } from './ai.js';
import { loadAiConfig } from './deepseek.js';
import type { Database } from './database.js';
import type { FabricService } from './gateway.js';

// Local HTTP fixture only. Production uses mTLS. No model, network ledger or real history is needed.
test('retired chat always returns 410 and existing records remain readable with current rights', async () => {
  const row = { request_id: 'old-1', asset_id: 'pack-1', state: 'completed', error_code: null,
    result: { snapshotHash: 'old', policyVersion: 1, advisoryOnly: true } };
  let reads = 0;
  const db = { pool: { async query(sql: string, [owner, key]: string[]) {
    reads++;
    assert.match(sql, /^SELECT /);
    return { rows: owner === 'test-actor' && [row.request_id, row.asset_id].includes(key) ? [row] : [] };
  } } } as unknown as Database;
  const fabric = { async query(_id: unknown, kind: string) {
    if (kind === 'asset') return { id: row.asset_id, holderMSP: 'PackOrgMSP', type: 'PACK' };
    return kind === 'snapshot' ? { hash: 'current' } : { version: 1 };
  } } as unknown as FabricService;
  const service = new AiService(db, fabric, () => loadAiConfig({}));
  @Module({ controllers: [AiController], providers: [{ provide: AiService, useValue: service }] })
  class TestModule {}
  const app = await NestFactory.create<NestExpressApplication>(TestModule, { logger: false });
  app.use((req: { actor?: unknown; headers: Record<string, string> }, _res: unknown, next: () => void) => {
    req.actor = { actorHash: 'test-actor', identity: { mspId: 'PackOrgMSP', role: req.headers['test-role'] ?? 'operator' } };
    next();
  });
  await app.listen(0, '127.0.0.1');
  const base = 'http://127.0.0.1:' + (app.getHttpServer().address() as AddressInfo).port + '/api/v1/ai';
  try {
    const status = await fetch(base + '/status');
    assert.equal(status.status, 200);
    assert.equal((await status.json()).connectivityVerified, false);
    for (const body of [{}, { requestId: 'old-1', assetId: 'pack-1', task: 'trace_question', question: '历史依据' }]) {
      const response = await fetch(base + '/analyses', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 410);
      assert.deepEqual(await response.json(), { code: 'AI_CHAT_RETIRED' });
    }
    assert.equal(reads, 0);
    const record = await fetch(base + '/analyses/old-1');
    assert.equal(record.status, 200);
    const saved = await record.json();
    assert.equal(saved.stale, true);
    assert.deepEqual(saved.result, row.result);
    const latest = await fetch(base + '/assets/pack-1/latest');
    assert.equal(latest.status, 200);
    assert.deepEqual(await latest.json(), { latest: saved });
    assert.equal((await fetch(base + '/analyses/unknown')).status, 404);
    for (const route of ['/analyses/old-1', '/assets/pack-1/latest']) {
      assert.equal((await fetch(base + route, { headers: { 'test-role': 'viewer' } })).status, 403);
    }
    const spec = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('offline AI test').build());
    for (const path of ['/status', '/analyses', '/analyses/{requestId}', '/assets/{assetId}/latest']) assert(spec.paths['/api/v1/ai' + path]);
  } finally { await app.close(); }
});
