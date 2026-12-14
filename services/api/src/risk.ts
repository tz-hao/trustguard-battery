import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { Asset, AuthenticatedActor,ClientIdentity } from './types.js';
import { Database } from './database.js';
import { FabricService } from './gateway.js';
import { InternalClient } from './internal-client.js';
import { canonicalJson, sha256 } from './config.js';
import { verifyIssuance, type RiskAttestation } from './issuance-evidence.js';

interface ReleaseRecord {
  id: string; packId: string; snapshotHash: string; policyVersion: number; state: string;
  expiresAt: string; requiredOrgs: string[]; approvals: { msp: string }[]; risk: RiskAttestation;
}

interface MeasurementFinding {
  assetId: string; modelVersion: string; anomalyScore: number | null;
  reviewRequired: boolean; triggeredRules: string[];
}
function summarizeAnalysis(
  data: {quality:{results:MeasurementFinding[]}; operations:{triggeredRules:{rule:string}[]}},
  cellIds: string[],
) {
  const scope = new Set(cellIds);
  const measurements = data.quality.results.filter(m => scope.has(m.assetId)).map(m => ({
    assetId:m.assetId, modelVersion:m.modelVersion, score:m.anomalyScore, reasons:m.triggeredRules,
  }));
  const measured = new Set(measurements.map(m => m.assetId));
  return {
    measurements,
    operationRules:[...new Set(data.operations.triggeredRules.map(hit => hit.rule))],
    missingRecords:cellIds.filter(id => !measured.has(id)),
  };
}

export class RiskService {
  constructor(private readonly db: Database, private readonly fabric: FabricService, private readonly internal: InternalClient,private readonly identities:ClientIdentity[]=[] ) {}
  async assertAvailable(){
    try{
      const result=await this.internal.post<{ready:boolean}>(process.env.TRUSTGUARD_RISK_URL??'https://localhost:18000','/readiness',{});
      if(!result.ready)throw new Error('RISK_UNAVAILABLE');
    }catch{throw new HttpException({code:'RISK_UNAVAILABLE',message:'风控不可用，自动放行已暂停'},503);}
  }
  async reviewRelease(actor: AuthenticatedActor, id: string, reanalyze = false) {
    const identity = actor.identity;
    const denied = () => new HttpException({ code: 'RELEASE_REVIEW_FORBIDDEN' }, 403);
    const packOfficer = identity.mspId === 'PackOrgMSP' && identity.role === 'release';
    if (!packOfficer && identity.role !== 'approver') throw denied();
    const readScope = async () => {
      const release = await this.fabric.query<ReleaseRecord>(identity, 'release', id);
      const pack = await this.fabric.query<Asset>(identity, 'asset', release.packId);
      if (packOfficer ? pack.holderMSP !== identity.mspId :
        !release.requiredOrgs.includes(identity.mspId) || release.state !== 'PENDING' ||
        !(Date.parse(release.expiresAt) > Date.now() && Date.parse(release.risk.expiresAt) > Date.now()) || pack.holderMSP !== 'PackOrgMSP') throw denied();
      return { release, pack };
    };
    const { release, pack } = await readScope();
    const [policy, snapshot, stored] = await Promise.all([
      this.fabric.query<{ version: number; maxRiskSeconds: number; requiredOrgs:string[]; highRiskOrgs:string[]; riskKeys: Record<string, string> }>(identity, 'policy'),
      this.fabric.query<{hash:string; assets:Asset[]}>(identity, 'snapshot', pack.id),
      this.db.pool.query<{ issuance_evidence: string | null }>(
        'SELECT issuance_evidence FROM risk_results WHERE id=$1 AND request_id=$2 AND asset_id=$3',
        [release.risk.id, id, pack.id]),
    ]);
    const risk = release.risk;
    const sameSnapshot = snapshot.hash === release.snapshotHash && risk.snapshotHash === release.snapshotHash;
    const samePolicy = release.policyVersion === policy.version && risk.policyVersion === policy.version;
    // A participant's grant is for the application snapshot, never its replacement components.
    const scopedAssets = packOfficer || (sameSnapshot && samePolicy) ? snapshot.assets : [];
    const preimage = stored.rows[0]?.issuance_evidence ?? null;
    const verified = verifyIssuance(risk, policy.riskKeys[risk.signerId], preimage);
    const cellIds = scopedAssets.filter(a => a.type === 'CELL').map(a => a.id);
    const issuedFindings = preimage && verified.evidenceDigest === 'verified' && verified.signature === 'verified' && sameSnapshot
      ? summarizeAnalysis(JSON.parse(preimage), cellIds) : null;
    const reassessed = reanalyze && scopedAssets.length ? await this.analyzeCells(cellIds) : null;
    const currentAnalysis = reassessed ? summarizeAnalysis(reassessed, cellIds) : null;
    const qualityIssues = scopedAssets.length ? await this.qualityIssues(actor, scopedAssets) : null;
    const now = Date.now(), issued = Date.parse(risk.issuedAt), expires = Date.parse(risk.expiresAt);
    const expectedOrgs = risk.level === 'HIGH' ? policy.highRiskOrgs : policy.requiredOrgs;
    const expected = new Set(expectedOrgs);
    const required = new Set(release.requiredOrgs);
    const policyOrgsMatch = expected.size === required.size && [...expected].every(msp => required.has(msp));
    const result = {
      releaseWindowOpen: release.state === 'PENDING' && Date.parse(release.expiresAt) > now,
      packReady: pack.holderMSP === 'PackOrgMSP' && pack.state === 'ASSEMBLED', policyOrgsMatch,
      applicationId: id, assetId: pack.id, state: release.state, checkedAt: new Date(now).toISOString(),
      ...verified, issuedFindings, currentAnalysis, qualityIssues,
      sameSnapshot, samePolicy, boundToRequest: risk.requestId === id && risk.assetId === pack.id,
      validTime: issued <= now && now < expires && expires - issued <= policy.maxRiskSeconds * 1000,
      missingOrgs: release.requiredOrgs.filter(org => !release.approvals.some(a => a.msp === org)),
      components: scopedAssets.map(a => ({ id:a.id, type:a.type, quality:a.quality, inspectionVersion:a.inspectionVersion })),
    };
    const [current, finalSnapshot, finalPolicy] = await Promise.all([
      readScope(), this.fabric.query<{hash:string}>(identity, 'snapshot', pack.id),
      this.fabric.query<{version:number}>(identity, 'policy'),
    ]);
    if (canonicalJson(current.release) !== canonicalJson(release) || current.pack.version !== pack.version || finalSnapshot.hash !== snapshot.hash || finalPolicy.version !== policy.version || (!packOfficer && !(Date.parse(release.risk.expiresAt) > Date.now() && Date.parse(release.expiresAt) > Date.now()))) {
      throw new HttpException({ code: 'RELEASE_REVIEW_CHANGED' }, 409);
    }
    if (reassessed && stored.rows.length) {
      await this.db.pool.query(`INSERT INTO risk_reanalyses
        (id,actor_hash,attestation_id,snapshot_hash,policy_version,analysis_evidence,input_metadata)
        VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`, [randomUUID(), actor.actorHash, risk.id, snapshot.hash, policy.version,
        canonicalJson({snapshotHash:snapshot.hash,quality:reassessed.quality,operations:reassessed.operations}),
        JSON.stringify({asOf:reassessed.asOf,inputSourceHashes:reassessed.inputSourceHashes,cellIds})]);
    }
    return result;
  }
  private async qualityIssues(actor: AuthenticatedActor, assets: Asset[]) {
    const issues: {subject:string; code:string}[] = [];
    const add = (subject: string, code: string) => issues.push({subject, code});
    const batchIds = new Set<string>();
    if (!assets.some(a => a.type === 'CELL')) add('PACK', 'NO_CELLS');
    for (const asset of assets) {
      if (!asset.inspectionVersion || asset.quality !== 'QC_PASSED') add(asset.id, 'INSPECTION');
      if (asset.type !== 'CELL' && !asset.children?.length) add(asset.id, 'EMPTY_ASSEMBLY');
      if (['RETIRED','PROCESSED','RECEIVED_FOR_RECYCLING'].includes(asset.state)) add(asset.id, 'TERMINAL');
      if (asset.type === 'CELL' && asset.batchId) batchIds.add(asset.batchId);
    }
    const subjects = [...assets.map(a => a.id), ...Array.from(batchIds, id => 'batch:' + id)];
    // Bound peer concurrency for large assemblies.
    for (let i = 0; i < subjects.length; i += 8) {
      await Promise.all(subjects.slice(i, i + 8).map(async subject => {
        if (await this.fabric.query(actor.identity, 'retest', subject)) add(subject, 'RETEST_PENDING');
        if (subject.startsWith('batch:')) {
          const status = await this.fabric.query<{inspectionVersion:number; quality:string}>(actor.identity,'batchStatus',subject.slice(6));
          if (status.inspectionVersion > 0 && status.quality !== 'QC_PASSED') add(subject, 'BATCH_QUALITY');
        }
      }));
    }
    return issues.sort((a,b) => a.subject.localeCompare(b.subject) || a.code.localeCompare(b.code));
  }

  private async analyzeCells(cellIds: string[]) {
    const { rows } = await this.db.pool.query<{ body: Record<string, unknown> }>(`SELECT DISTINCT ON (asset_id) body FROM measurements
      WHERE asset_id=ANY($1::text[]) ORDER BY asset_id,created_at DESC`, [cellIds]);
    const base = process.env.TRUSTGUARD_RISK_URL ?? 'https://localhost:18000';
    try {
      const quality = rows.length ? await this.internal.post<{
        results: MeasurementFinding[];
      }>(base, '/quality/analyze', { measurements: rows.map(row => row.body) }) : { results: [] };
      const missingMeasurements = Math.max(0, cellIds.length - rows.length);
      const qualityReview = rows.length !== cellIds.length || quality.results.some(row => row.reviewRequired);
      const asOf = new Date().toISOString();
      const history = await this.db.pool.query<{actor_hash:string;command:{action:string;data:Record<string,unknown>};stage:string;created_at:Date}>(`SELECT actor_hash,command,stage,created_at
        FROM transaction_requests WHERE created_at>$1::timestamptz-interval '5 minutes' AND created_at<=$1::timestamptz ORDER BY created_at,request_id LIMIT 5000`,[asOf]);
      const ids=history.rows.filter(row=>['ApproveRelease','ApprovePolicy','ApproveLifecycleCorrection'].includes(row.command.action)).map(row=>row.command.data.id).filter((id):id is string=>typeof id==='string');
      const parents=ids.length?await this.db.pool.query<{actor_hash:string;command:{data:{id:string}};created_at:Date}>(`SELECT actor_hash,command,created_at FROM transaction_requests WHERE stage='ledger-verified'
        AND command->>'action' IN ('RequestRelease','ProposePolicy','ProposeLifecycleCorrection') AND command->'data'->>'id'=ANY($1::text[])`,[ids]):{rows:[]};
      const owners=new Map(this.identities.map(i=>[sha256(i.mspId+':'+i.clientFingerprint),i.mspId]));
      const requests=new Map(parents.rows.map(row=>[row.command.data.id,row]));
      const results=new Map<string,string>();
      const events=history.rows.flatMap(row=>{
        const org=owners.get(row.actor_hash);if(!org)return [];
        const parent=requests.get(String(row.command.data.id));
        const successful=row.stage==='ledger-verified';
        const previous=results.get(String(row.command.data.assetId));
        const reversal=successful&&row.command.action==='SubmitInspection'&&previous!==undefined&&previous!==row.command.data.result;
        if(successful&&row.command.action==='SubmitInspection')results.set(String(row.command.data.assetId),String(row.command.data.result));
        return [{action:row.command.action,at:row.created_at.toISOString(),actor_msp:org,rejected:['rejected','invalid'].includes(row.stage),report_reversal:reversal,
          target_msp:successful&&parent?owners.get(parent.actor_hash)??null:null,
          approval_latency_seconds:successful&&parent?Math.max(0,Math.floor((row.created_at.valueOf()-parent.created_at.valueOf())/1000)):null}];
      });
      const operations = await this.internal.post<{ reviewRequired: boolean; triggeredRules: { rule: string }[] }>(base, '/operations/analyze', {
        as_of: asOf, operations:events,
      });
      return {quality, operations, qualityReview, missingMeasurements, asOf, inputSourceHashes: rows.map(row => row.body.source_hash)};
    } catch {
      throw new HttpException({ code: 'RISK_ANALYSIS_UNAVAILABLE' }, 503);
    }
  }

  async forRelease(actor: AuthenticatedActor, releaseId: string, packId: string) {
    const snapshot = await this.fabric.query<{ hash: string; assets: { id: string; type: string }[] }>(actor.identity, 'snapshot', packId);
    const policy = await this.fabric.query<{ version: number; maxRiskSeconds: number }>(actor.identity, 'policy');
    const cellIds = snapshot.assets.filter(a => a.type === 'CELL').map(a => a.id);
    const {quality, operations, qualityReview, missingMeasurements, asOf, inputSourceHashes} = await this.analyzeCells(cellIds);
    const base = process.env.TRUSTGUARD_RISK_URL ?? 'https://localhost:18000';
    try {
      const issuanceEvidence = canonicalJson({ snapshotHash: snapshot.hash, quality, operations });
      const evidenceHash = sha256(issuanceEvidence);
      const attestation = await this.internal.post<Record<string, unknown> & { id: string }>(base, '/attestations', {
        requestId: releaseId, assetId: packId, snapshotHash: snapshot.hash, policyVersion: policy.version,
        quality_review_required: qualityReview, operation_review_required: operations.reviewRequired,
        evidenceHash, ttl_seconds: Math.min(policy.maxRiskSeconds, 300),
      });
      const review = {
        missingMeasurements,
        qualityRules: [...new Set(quality.results.flatMap(row => row.triggeredRules))],
        operationRules: [...new Set(operations.triggeredRules.map(row => row.rule))],
      };
      // The review summary stays off-chain. Submit exactly the signed attestation.
      if (attestation.evidenceHash !== evidenceHash) throw new Error('RISK_EVIDENCE_MISMATCH');
      const persisted = await this.db.pool.query<{issuance_evidence:string}>(`INSERT INTO risk_results
        (id,request_id,asset_id,snapshot_hash,policy_version,body,issuance_evidence,issuance_metadata)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb) RETURNING issuance_evidence`,
        [attestation.id, releaseId, packId, snapshot.hash, policy.version,
          JSON.stringify({ ...attestation, review }), issuanceEvidence, JSON.stringify({asOf,inputSourceHashes, cellIds, missingMeasurements})]);
      if (!persisted.rows[0] || sha256(persisted.rows[0].issuance_evidence) !== evidenceHash) throw new Error('RISK_EVIDENCE_NOT_STORED');
      return attestation;
    } catch {
      throw new HttpException({ code: 'RISK_UNAVAILABLE', message: '风控不可用，自动放行已暂停' }, 503);
    }
  }
}
