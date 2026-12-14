import { HttpException } from '@nestjs/common';
import { readFileSync } from 'node:fs';

export interface AiConfig { enabled: boolean; apiKey: string; model: string; timeoutMs: number; maxTokens: number }
export function aiError(code: string, status = 503): HttpException { return new HttpException({ code }, status); }

export function loadAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const enabled = env.TRUSTGUARD_AI_ENABLED === 'true';
  const model = env.DEEPSEEK_MODEL ?? 'deepseek-flash';
  const timeoutMs = Number(env.TRUSTGUARD_AI_TIMEOUT_MS ?? 30000);
  const maxTokens = Number(env.TRUSTGUARD_AI_MAX_TOKENS ?? 2500);
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(model) || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000
      || !Number.isInteger(maxTokens) || maxTokens < 256 || maxTokens > 4096) throw aiError('AI_CONFIGURATION_INVALID');
  let apiKey = env.DEEPSEEK_API_KEY?.trim() ?? '';
  if (enabled && !apiKey && env.DEEPSEEK_API_KEY_FILE) {
    try {
      const bytes = readFileSync(env.DEEPSEEK_API_KEY_FILE);
      if (bytes.length > 4096) throw new Error();
      apiKey = bytes.toString('utf8').trim();
    } catch { throw aiError('AI_CONFIGURATION_INVALID'); }
  }
  if (apiKey && (!/^[\x21-\x7e]{8,4096}$/.test(apiKey))) throw aiError('AI_CONFIGURATION_INVALID');
  return { enabled, apiKey, model, timeoutMs, maxTokens };
}
