import type { Asset } from './types.js';
import type { AuthenticatedActor } from './types.js';
import { Database } from './database.js';
import { FabricService } from './gateway.js';

export interface AssemblyEdge { id: string; parentId: string; childId: string; activeFrom: string; activeTo: string | null; revision: number; txId: string; fromBlock?: string; toBlock?: string }
export function affectedPacks(cells: Asset[], assets: Asset[], edges: AssemblyEdge[], history: boolean) {
  const byId = new Map(assets.map(a => [a.id,a]));
  const parents = new Map<string, AssemblyEdge[]>();
  for (const edge of edges) {
    if (!history && edge.activeTo !== null) continue;
    const list = parents.get(edge.childId) ?? []; list.push(edge); parents.set(edge.childId,list);
  }
  const paths: { cellId: string; moduleId: string; packId: string; edgeIds: string[]; historical: boolean }[] = [];
  const uncertainPaths: typeof paths = [];
  for (const cell of cells) for (const moduleEdge of parents.get(cell.id) ?? []) {
    if (byId.get(moduleEdge.parentId)?.type !== 'MODULE') continue;
    for (const packEdge of parents.get(moduleEdge.parentId) ?? []) {
      if (byId.get(packEdge.parentId)?.type !== 'PACK') continue;
      const from = Math.max(Date.parse(moduleEdge.activeFrom),Date.parse(packEdge.activeFrom));
      const to = Math.min(moduleEdge.activeTo === null ? Infinity : Date.parse(moduleEdge.activeTo),packEdge.activeTo === null ? Infinity : Date.parse(packEdge.activeTo));
      const path = {cellId:cell.id,moduleId:moduleEdge.parentId,packId:packEdge.parentId,edgeIds:[moduleEdge.id,packEdge.id],historical:moduleEdge.activeTo!==null||packEdge.activeTo!==null};
      // Block order takes precedence over the client-supplied transaction time.
      if (moduleEdge.fromBlock && packEdge.fromBlock && (!moduleEdge.activeTo || moduleEdge.toBlock) && (!packEdge.activeTo || packEdge.toBlock)) {
        const laterStart = BigInt(moduleEdge.fromBlock) > BigInt(packEdge.fromBlock) ? BigInt(moduleEdge.fromBlock) : BigInt(packEdge.fromBlock);
        const ends = [moduleEdge.toBlock, packEdge.toBlock].filter((v): v is string => Boolean(v)).map(v => BigInt(v));
        if (ends.some(end => end < laterStart)) continue;
        if (ends.some(end => end === laterStart)) { uncertainPaths.push(path); continue; }
      } else {
        if (from > to) continue;
        if (from === to || !Number.isFinite(from) || Number.isNaN(to)) { uncertainPaths.push(path); continue; }
      }
      paths.push(path);
    }
  }
  paths.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b),'en'));
  return { packIds:[...new Set(paths.map(p=>p.packId))].sort(),paths,uncertainPaths };
}

export class TraceService {
  constructor(private readonly db: Database,private readonly fabric: FabricService,private readonly channel: string) {}
  async batch(actor: AuthenticatedActor,batchId: string) {
    const client = await this.db.pool.connect();
    let assets: Asset[], edges: AssemblyEdge[], cursor: {next_block:string;updated_at:Date} | undefined;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const indexed = await client.query<{body:Asset}>('SELECT body FROM asset_index');
      assets = indexed.rows.map(r=>r.body);
      const edgeRows = await client.query<{body:AssemblyEdge; from_block:string|null; latest_block:string}>(
        `SELECT s.body, e.block_number::text AS from_block, s.block_number::text AS latest_block FROM state_index s
         LEFT JOIN LATERAL (SELECT block_number FROM ledger_events WHERE channel=$1 AND tx_id=s.body->>'txId' LIMIT 1) e ON TRUE
         WHERE s.state_key LIKE 'edge:%'`, [this.channel]);
      edges = edgeRows.rows.map(r=>({...r.body,fromBlock:r.from_block ?? undefined,toBlock:r.body.activeTo ? r.latest_block : undefined}));
      const cursorRows = await client.query<{next_block:string;updated_at:Date}>('SELECT next_block,updated_at FROM index_cursors WHERE channel=$1',[this.channel]);
      cursor = cursorRows.rows[0];
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    const cells = assets.filter(a=>a.type==='CELL'&&a.batchId===batchId);
    const current = affectedPacks(cells,assets,edges,false), historical = affectedPacks(cells,assets,edges,true);
    const packs = [];
    for (const id of historical.packIds) packs.push(await this.fabric.query<Asset>(actor.identity,'asset',id));
    const ledgerHeight = await this.fabric.height(actor.identity);
    const next = BigInt(cursor?.next_block??'0');
    return {batchId,current,historical,packs,source:'FABRIC_REBUILDABLE_INDEX',indexedBlock:next>0n?(next-1n).toString():null,
      ledgerHeight:ledgerHeight.toString(),stale:next<ledgerHeight,updatedAt:cursor?.updated_at??null};
  }
}
