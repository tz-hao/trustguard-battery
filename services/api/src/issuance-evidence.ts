import { createPublicKey, verify } from 'node:crypto';
import { sha256 } from './config.js';

export interface RiskAttestation {
  id: string; requestId: string; assetId: string; snapshotHash: string; policyVersion: number;
  modelVersion: string; level: string; evidenceHash: string; issuedAt: string; expiresAt: string;
  signerId: string; signature: string;
}

export function verifyIssuance(risk: RiskAttestation, encodedKey: string | undefined, preimage: string | null) {
  const evidenceDigest = preimage === null ? 'unavailable' :
    sha256(preimage) === risk.evidenceHash ? 'verified' : 'mismatch';
  if (!encodedKey) return { evidenceDigest, signature: 'untrusted-signer' };
  // The field order mirrors domain.Risk. JSONB does not preserve insertion order.
  const signed = JSON.stringify({
    id: risk.id, requestId: risk.requestId, assetId: risk.assetId, snapshotHash: risk.snapshotHash,
    policyVersion: risk.policyVersion, modelVersion: risk.modelVersion, level: risk.level,
    evidenceHash: risk.evidenceHash, issuedAt: risk.issuedAt, expiresAt: risk.expiresAt,
    signerId: risk.signerId, signature: '',
  });
  const rawKey = Buffer.from(encodedKey, 'base64');
  if (rawKey.length !== 32) return { evidenceDigest, signature: 'untrusted-signer' };
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: rawKey.toString('base64url') } });
  return { evidenceDigest, signature: verify(null, Buffer.from(signed), key, Buffer.from(risk.signature, 'base64')) ? 'verified' : 'invalid' };
}
