import { z } from 'zod';
import { Database } from './database.js';
import { FabricService } from './gateway.js';
import { canonicalJson, sha256 } from './config.js';
import { loadAiConfig, aiError, type AiConfig } from './deepseek.js';
import { AiStore, type AiRow } from './ai-store.js';
import type { Asset, AuthenticatedActor } from './types.js';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/);
const roles = new Set(['manufacturer', 'operator', 'custodian', 'inspector', 'auditor', 'approver', 'release']);

export class AiService {
  private readonly store: AiStore;
  constructor(db: Database, private readonly fabric: FabricService, private readonly configuration: () => AiConfig = loadAiConfig) {
    this.store = new AiStore(db);
  }
  status() {
    try {
      const c = this.configuration();
      return { provider: 'deepseek', model: c.model, enabled: c.enabled, configured: Boolean(c.apiKey),
        available: c.enabled && Boolean(c.apiKey), connectivityVerified: false,
        reason: !c.enabled ? 'AI_DISABLED' : !c.apiKey ? 'AI_NOT_CONFIGURED' : null,
        tasks: ['batch_investigation'], advisoryOnly: true, realDataAllowed: false,
        dailyLimit: null };
    } catch { return { provider: 'deepseek', available: false, reason: 'AI_CONFIGURATION_INVALID', connectivityVerified: false, advisoryOnly: true }; }
  }
  private async authorize(actor: AuthenticatedActor, assetId: string) {
    if (!roles.has(actor.identity.role)) throw aiError('FORBIDDEN', 403);
    const asset = await this.fabric.query<Asset>(actor.identity, 'asset', assetId);
    const laboratory = actor.identity.mspId === 'LabOrgMSP' && ['inspector','auditor'].includes(actor.identity.role);
    if (!laboratory && asset.holderMSP !== actor.identity.mspId) throw aiError('FORBIDDEN', 403);
    return asset;
  }
  private async view(actor: AuthenticatedActor, row: AiRow) {
    const asset = await this.authorize(actor, row.asset_id);
    const interrupted = row.state === 'running' && Date.now() - new Date(row.created_at).valueOf() > 120000;
    const response: Record<string, unknown> = { requestId: row.request_id, assetId: row.asset_id,
      state: interrupted ? 'interrupted' : row.state, completed: row.state === 'completed', advisoryOnly: true,
      errorCode: interrupted ? 'AI_INTERRUPTED_NO_AUTOMATIC_RETRY' : row.error_code };
    if (row.state === 'completed' && row.result) {
      const snapshotHash = asset.type === 'PACK' ? (await this.fabric.query<{hash: string}>(actor.identity,'snapshot',asset.id)).hash : sha256(canonicalJson(asset));
      const policy = await this.fabric.query<{version: number}>(actor.identity,'policy');
      response.result = row.result;
      response.stale = row.result.snapshotHash !== snapshotHash || row.result.policyVersion !== policy.version;
    }
    return response;
  }
  async get(actor: AuthenticatedActor, requestId: string) {
    const row = await this.store.get(actor.actorHash, id.parse(requestId));
    if (!row) throw aiError('NOT_FOUND', 404);
    return this.view(actor, row);
  }
  async latest(actor: AuthenticatedActor, assetId: string) {
    await this.authorize(actor, id.parse(assetId));
    const row = await this.store.latest(actor.actorHash, assetId);
    if (!row) return { latest: null };
    id.parse(row.request_id);
    // Recheck current custody in view even if it changed during the lookup.
    return { latest: await this.view(actor, row) };
  }
}
