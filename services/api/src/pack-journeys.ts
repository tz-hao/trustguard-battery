import type {Pool} from 'pg';

// Only public ledger index fields enter the platform summary. Component evidence follows
// the current parent links. A transfer contributes custody evidence only after commit.
export async function readPackJourneys(pool: Pool, channel: string) {
  const {rows} = await pool.query(`
    WITH packs AS (
      SELECT id, code, body, block_number, row_number() OVER (ORDER BY block_number DESC,id) <= 12 AS recent FROM asset_index
      WHERE body->>'type'='PACK'
    ), modules AS (
      SELECT p.id AS pack, m.id, m.body FROM packs p
      JOIN asset_index m ON m.body->>'parentId'=p.id AND m.body->>'type'='MODULE'
    ), members AS (
      SELECT id AS pack, id, body FROM packs UNION ALL SELECT * FROM modules UNION ALL
      SELECT m.pack, c.id, c.body FROM modules m
      JOIN asset_index c ON c.body->>'parentId'=m.id AND c.body->>'type'='CELL'
    ), facts AS (
      SELECT m.pack, CASE WHEN e.payload->>'action'='RegisterEchelonAsset' THEN 'echelon'
        WHEN m.id=m.pack THEN 'register' ELSE 'source' END AS kind,
        CASE WHEN e.payload->>'action'='RegisterEchelonAsset' THEN 'RecycleOrgMSP' ELSE m.body->>'makerMSP' END AS org,
        NULL::text AS sender, m.id AS subject, e.tx_id, e.block_number
      FROM members m JOIN state_index code ON code.state_key='code:'||(m.body->>'code')
        AND code.body=to_jsonb(m.id)
      JOIN ledger_events e ON e.channel=$1 AND e.tx_id=code.tx_id
      WHERE m.id=m.pack OR m.body->>'type'='CELL'
      UNION ALL
      SELECT p.id, 'assembly', 'PackOrgMSP', NULL, s.body->>'childId', e.tx_id, e.block_number
      FROM packs p JOIN state_index s ON s.state_key LIKE 'edge:%' AND s.body->>'parentId'=p.id
        AND s.body->>'activeTo' IS NULL
      JOIN ledger_events e ON e.channel=$1 AND e.tx_id=s.body->>'txId'
        AND e.payload->>'action' IN ('ReplaceAssembly','ImportMES')
      UNION ALL
      SELECT m.pack, CASE WHEN m.id=m.pack THEN 'inspection' ELSE 'componentInspection' END,
        s.body->>'signerMSP', NULL, m.id, s.tx_id, s.block_number
      FROM members m JOIN state_index s ON s.state_key LIKE 'inspection:%' AND s.body->>'assetId'=m.id
      UNION ALL
      SELECT p.id, 'transfer', s.body->>'toMSP', s.body->>'fromMSP', s.body->>'id', s.tx_id, s.block_number
      FROM packs p JOIN state_index s ON s.state_key LIKE 'transfer:%'
        AND s.body->>'packId'=p.id AND s.body->>'state'='COMMITTED'
      UNION ALL
      SELECT p.id, CASE e.payload->>'action' WHEN 'ConfirmRecycling' THEN 'recycling' ELSE 'scrap' END,
        'RecycleOrgMSP', NULL, p.id, e.tx_id, e.block_number
      FROM packs p JOIN ledger_events e ON e.channel=$1 AND e.payload->>'resourceId'=p.id
        AND e.payload->>'action' IN ('ConfirmRecycling','RecordScrapConfirmation')
    ), ranked AS (
      SELECT *, row_number() OVER (
        PARTITION BY pack, kind, org, CASE WHEN kind='transfer' THEN subject END
        ORDER BY block_number, subject, tx_id
      ) AS ordinal FROM facts
    )
    SELECT p.id, p.code, p.recent, p.body->>'holderMSP' AS holder, p.body->'simulation' AS simulation,
      COALESCE(jsonb_agg(jsonb_build_object('kind',r.kind,'org',r.org,'sender',r.sender,
        'subject',r.subject,'block',r.block_number::text,'tx',r.tx_id)
        ORDER BY r.block_number, r.kind, r.subject) FILTER (WHERE r.kind IS NOT NULL),'[]'::jsonb) AS steps
    FROM packs p LEFT JOIN ranked r ON r.pack=p.id AND r.ordinal=1
    GROUP BY p.id,p.code,p.recent,p.body,p.block_number
    ORDER BY count(DISTINCT r.org) DESC, count(r.kind) DESC, p.block_number DESC, p.id`, [channel]);
  return rows;
}
