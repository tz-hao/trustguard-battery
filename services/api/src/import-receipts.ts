import { HttpException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { inTransaction, type Database } from './database.js';

// The early read avoids redoing validation on a replay. The second read under
// the request lock also protects two callers that both missed the first read.
export function importReceipt(db: Database, actorHash: string, requestId: string, payloadHash: string) {
  async function find(client: Pick<PoolClient, 'query'>) {
    const { rows: [prior] } = await client.query<{ payload_hash: string; result: Record<string, unknown> }>(
      'SELECT payload_hash,result FROM import_receipts WHERE actor_hash=$1 AND request_id=$2', [actorHash,requestId]);
    if (prior && prior.payload_hash !== payloadHash) throw new HttpException({code:'IDEMPOTENCY_CONFLICT'},409);
    return prior?.result;
  }

  return {
    previous: () => find(db.pool),
    commit: (write: (client: PoolClient) => Promise<Record<string, unknown>>) => inTransaction(db.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actorHash + ':' + requestId]);
      const prior = await find(client);
      if (prior) return prior;
      const result = { ...await write(client), requestId };
      await client.query('INSERT INTO import_receipts(actor_hash,request_id,payload_hash,result) VALUES($1,$2,$3,$4::jsonb)',
        [actorHash,requestId,payloadHash,JSON.stringify(result)]);
      return result;
    }),
  };
}
