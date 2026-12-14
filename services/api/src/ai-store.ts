import { Database } from './database.js';

export interface AiRow {
  request_id: string; asset_id: string;
  state: 'running' | 'completed' | 'failed'; result: Record<string, unknown> | null;
  error_code: string | null; created_at: Date;
}

const columns = 'request_id,asset_id,state,result,error_code,created_at';

export class AiStore {
  constructor(private readonly db: Database) {}

  async get(actor: string, request: string) {
    return (await this.db.pool.query<AiRow>(
      `SELECT ${columns} FROM ai_analyses WHERE actor_hash=$1 AND request_id=$2`, [actor, request])).rows[0];
  }

  async latest(actor: string, asset: string) {
    return (await this.db.pool.query<AiRow>(
      `SELECT ${columns} FROM ai_analyses WHERE actor_hash=$1 AND asset_id=$2
       ORDER BY created_at DESC,request_id DESC LIMIT 1`, [actor, asset])).rows[0];
  }
}
