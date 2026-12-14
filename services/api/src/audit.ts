import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson, requiredEnv, sha256 } from './config.js';
import {writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import { Database } from './database.js';

export class AuditService {
  private readonly key: KeyObject;
  constructor(private readonly db: Database) {
    this.key = createPrivateKey(readFileSync(requiredEnv('TRUSTGUARD_AUDIT_KEY_FILE')));
    if (this.key.asymmetricKeyType !== 'ed25519') throw new Error('Audit signing key must be Ed25519');
  }
  async archiveLabDecision(actorHash:string, entry:{id:string;runId:string;actor:string;method?:string}) {
    if(!/^a[124568]$/.test(entry.id) || !/^lab-a[124568]-[0-9a-f-]{36}$/.test(entry.runId))
      throw new Error('INVALID_LAB_RECEIPT');
    // Hash the wire representation so Dates and omitted optionals match the browser's copy.
    const decision=JSON.parse(JSON.stringify(entry));
    const digest=sha256(canonicalJson(decision)), action='LAB_DECISION:'+entry.id.toUpperCase();
    await this.record(actorHash,entry.runId,action,digest);
    const {rows}=await this.db.pool.query(`SELECT id,created_at,evidence_hash,signature FROM security_logs
      WHERE actor_hash=$1 AND request_id=$2 AND action=$3 AND outcome=$4`,[actorHash,entry.runId,action,digest]);
    if(rows.length!==1)throw new Error('LAB_AUDIT_UNCONFIRMED');
    const row=rows[0],audit={row:String(row.id),issuedAt:row.created_at.toISOString(),actorHash,action,digest,hash:row.evidence_hash,signature:row.signature};
    const filePrefix=entry.id==='a4' && entry.method==='fabric-evaluate-a4-sender'?'lab-peer-a4-':
      entry.id==='a8' && entry.method==='fabric-evaluate-a8-simulation'?'lab-peer-simulation-':entry.method==='fabric-evaluate-empty'?'lab-empty-peer-':'lab-decision-';
    const file=path.join(path.dirname(requiredEnv('TRUSTGUARD_IDENTITIES_FILE')),
      filePrefix+requiredEnv('TRUSTGUARD_API_PORT')+'-'+entry.id+'.json');
    const temp=file+'.'+entry.runId+'.tmp';
    await writeFile(temp,JSON.stringify({decision,audit}),{mode:0o600});
    await rename(temp,file);
    return {...decision,auditRow:audit.row,receiptDigest:digest};
  }

  async record(actorHash: string, requestId: string | null, action: string, outcome: string) {
    const issuedAt=new Date().toISOString();
    const digest = sha256(canonicalJson({ actorHash, requestId, action, outcome,issuedAt }));
    const signature = sign(null, Buffer.from(digest, 'hex'), this.key).toString('base64');
    await this.db.pool.query(`INSERT INTO security_logs(actor_hash,request_id,action,outcome,evidence_hash,signature,created_at,signature_version) VALUES($1,$2,$3,$4,$5,$6,$7,2)`,
      [actorHash, requestId, action, outcome, digest, signature,issuedAt]);
  }
}
