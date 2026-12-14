import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { loadAiConfig } from './deepseek.js';
import { AiService } from './ai.js';
import type { Database } from './database.js';
import type { FabricService } from './gateway.js';

test('configuration is disabled by default and validates bounds before use', () => {
  const defaults = loadAiConfig({ DEEPSEEK_API_KEY_FILE: '/missing' });
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.apiKey, '');
  assert.equal(defaults.model, 'deepseek-flash');
  for (const [name, values] of Object.entries({
    TRUSTGUARD_AI_TIMEOUT_MS: ['999', '60001', 'NaN'], TRUSTGUARD_AI_MAX_TOKENS: ['255', '4097', '256.1'],
    DEEPSEEK_MODEL: ['', 'bad model', 'a'.repeat(81)], DEEPSEEK_API_KEY: ['short', 'x'.repeat(4097), 'invalid value'],
    DEEPSEEK_API_KEY_FILE: ['/missing'],
  })) {
    for (const value of values) {
      assert.throws(() => loadAiConfig({ TRUSTGUARD_AI_ENABLED: 'true', [name]: value }), (e: unknown) => {
        assert(e instanceof HttpException);
        assert.deepEqual(e.getResponse(), { code: 'AI_CONFIGURATION_INVALID' });
        return true;
      });
    }
  }
});

test('status advertises batch investigation only, with no credential or connectivity claims', () => {
  const env: NodeJS.ProcessEnv = { TRUSTGUARD_AI_ALLOW_REAL_DATA: 'true' };
  const service = new AiService({} as Database, {} as FabricService, () => loadAiConfig(env));
  assert.equal(service.status().reason, 'AI_DISABLED');
  env.TRUSTGUARD_AI_ENABLED = 'true';
  assert.equal(service.status().reason, 'AI_NOT_CONFIGURED');
  env.DEEPSEEK_API_KEY = randomUUID();
  const status = service.status();
  assert(!JSON.stringify(status).includes(env.DEEPSEEK_API_KEY));
  assert.equal(status.available, true);
  assert.equal(status.connectivityVerified, false);
  assert.equal(status.realDataAllowed, false);
  assert.deepEqual(status.tasks, ['batch_investigation']);
  env.DEEPSEEK_MODEL = 'invalid model';
  assert.equal(service.status().reason, 'AI_CONFIGURATION_INVALID');
  assert.equal(service.status().available, false);
});
