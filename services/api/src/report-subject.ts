import type { Database } from './database.js';
import type {AuthenticatedActor, ClientIdentity} from './types.js';
import type {FabricService} from './gateway.js';
export function reportSubject(fabric: FabricService, identity: ClientIdentity, subject: string) {
  const batch = subject.startsWith('batch:');
  return fabric.query<{inspectionVersion:number; holderMSP:string}>(identity, batch ? 'batchStatus' : 'asset', batch ? subject.slice(6) : subject);
}

// The holder shortcut is a hint only. Download and the key broker repeat the live checks.
export const isReportReader = (role: string) =>
  ['inspector', 'manufacturer', 'custodian', 'operator', 'auditor'].includes(role);

export interface InspectionReference {
  id: string; assetId: string; version: number; signerMSP: string; reportHash: string; sourceHash: string;
}

interface ReportMetadata {
  id: string; asset_id: string; version: number; owner_msp: string; plaintext_hash: string;
  source_hash: string; expires_at: Date | null;
}

export async function withHolderReadAccess(
  actor: AuthenticatedActor, assetId: string, inspections: InspectionReference[],
  fabric: FabricService, db: Database,
) {
  if (!inspections?.length) return [];
  const {identity} = actor;
  const hidden = () => inspections.map(item => ({...item, reportAccess: null}));
  if (actor.workspace !== 'business' || !isReportReader(identity.role) ||
      (actor.taskAsset && actor.taskAsset !== assetId)) return hidden();
  try {
    const asset = await reportSubject(fabric, identity, assetId);
    if (asset.holderMSP !== identity.mspId) return hidden();

    // One metadata lookup for the dossier. Absence of a separate grant is handled
    // exactly as in FileService.download. Only this organization's grant applies.
    const {rows} = await db.pool.query<ReportMetadata>(`
      SELECT r.id,r.asset_id,r.version,r.owner_msp,r.plaintext_hash,r.source_hash,g.expires_at
        FROM reports r LEFT JOIN report_grants g
          ON g.report_id = r.id AND g.grantee_msp = $2
       WHERE r.asset_id = $1 AND r.id = ANY($3::text[])
         AND (g.report_id IS NULL OR (g.revoked_at IS NULL AND g.expires_at > now()))`,
      [assetId, identity.mspId, inspections.map(item => item.id)]);
    const byId = new Map(rows.map(row => [row.id, row]));
    return inspections.map(item => {
      const row = byId.get(item.id);
      const matches = row && item.assetId === assetId && row.asset_id === assetId &&
        row.owner_msp === item.signerMSP && row.version === item.version &&
        row.plaintext_hash === item.reportHash && row.source_hash === item.sourceHash;
      return {...item, reportAccess: matches ? {readable: true, expiresAt: row.expires_at?.toISOString() ?? null} : null};
    });
  } catch {
    // Missing access metadata must not suppress independently readable ledger history.
    return hidden();
  }
}
