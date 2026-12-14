import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { encryptReport, decryptReport, signPermit, verifyPermit, permitReady } from './cryptography.js';
import { sha256 } from './config.js';
import { HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { putReportObject } from './files.js';

test('AEAD roundtrip over different binary sizes; nonce uniqueness', () => {
  const nonces = new Set<string>();
  for (const size of [0, 1, 15, 16, 17, 255, 1024, 65536]) {
    const plaintext = randomBytes(size), key = randomBytes(32);
    const binding = { id: 'report-1', assetId: 'cell-1', plaintextHash: sha256(plaintext), version: 1 };
    const encrypted = encryptReport(plaintext, key, binding);
    assert.deepEqual(decryptReport(encrypted, key, binding), plaintext);
    assert(!nonces.has(encrypted.nonce)); nonces.add(encrypted.nonce);
  }
});
test('tampering with bytes, binding, auth tag or key cannot yield plaintext', () => {
  const plaintext = Buffer.from('simulated confidential report'), key = randomBytes(32);
  const binding = { id: 'report-1', assetId: 'cell-1', plaintextHash: sha256(plaintext), version: 1 };
  const encrypted = encryptReport(plaintext, key, binding);
  const changed = Buffer.from(encrypted.ciphertext); changed[0] ^= 1;
  assert.throws(() => decryptReport({ ...encrypted, ciphertext: changed }, key, binding));
  assert.throws(() => decryptReport(encrypted, key, { ...binding, assetId: 'another-cell' }));
  assert.throws(() => decryptReport(encrypted, randomBytes(32), binding));
  assert.throws(() => decryptReport({ ...encrypted, authTag: randomBytes(16).toString('base64') }, key, binding));
});
test('short clock lead waits for the signed instant without widening the permit window', async () => {
  const {privateKey,publicKey} = generateKeyPairSync('ed25519');
  const at = Date.parse('2026-12-12T00:00:00Z');
  const claims = {reportId:'isolated',actorMSP:'LabOrgMSP',actorRole:'inspector',nonce:'unique',
    issuedAt:new Date(at).toISOString(),expiresAt:new Date(at+15000).toISOString()};
  const {signature} = signPermit(claims,privateKey);
  let now = at-600;
  const waits:number[] = [];
  const wait = async(ms:number) => { waits.push(ms); now+=ms; };
  assert.equal(verifyPermit(claims,signature,publicKey,now),false);
  assert.equal(await permitReady(claims,signature,publicKey,()=>now,wait),true);
  assert.deepEqual(waits,[600]);
  now=at-10;
  assert.equal(await permitReady(claims,signature,publicKey,()=>now,async()=>{}),false);
  assert.equal(await permitReady({...claims,reportId:'other'},signature,publicKey,()=>now,wait),false);
  now=at-3000;
  assert.equal(await permitReady(claims,signature,publicKey,()=>now,wait),false);
  now=at+15000;
  assert.equal(await permitReady(claims,signature,publicKey,()=>now,wait),false);
  assert.deepEqual(waits,[600]);
});

test('key permit binds target, identity and expiration', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const claims = { reportId: 'r1', actorMSP: 'LabOrgMSP', actorRole: 'inspector', nonce: 'one-use', issuedAt: '2026-11-15T12:00:00Z', expiresAt: '2026-11-15T12:00:30Z' };
  const permit = signPermit(claims, privateKey);
  const now = Date.parse('2026-11-15T12:00:01Z');
  assert(verifyPermit(claims, permit.signature, publicKey, now));
  assert(!verifyPermit({ ...claims, reportId: 'r2' }, permit.signature, publicKey, now));
  assert(!verifyPermit(claims, permit.signature, publicKey, now + 30000));
  assert(!verifyPermit({ ...claims, expiresAt: '2026-11-15T12:02:00Z' }, permit.signature, publicKey, now));
});

test('a lost upload reply requires the exact ciphertext checksum and length, with no second PUT', async () => {
  const data = randomBytes(64);
  const report = encryptReport(data, randomBytes(32), {id:'test',assetId:'cell',version:1,plaintextHash:sha256(data)});
  const location = {Bucket:'local',Key:'one-object'};
  const original = new Error('upload interrupted');
  const checksum = Buffer.from(report.ciphertextHash, 'hex').toString('base64');
  const match = {ChecksumSHA256:checksum,ContentLength:report.ciphertext.length};
  for (const proof of [match, {...match,ChecksumSHA256:'other'}, {...match,ContentLength:0}, {}, null]) {
    const calls: string[] = [];
    const client = {send:async (cmd: PutObjectCommand | HeadObjectCommand) => {
      calls.push(cmd.constructor.name);
      assert.equal(cmd.input.Key, location.Key);
      assert.equal(cmd.input.Bucket, location.Bucket);
      if (cmd instanceof PutObjectCommand) {
        assert.equal(cmd.input.ChecksumSHA256, checksum);
        throw original;
      }
      assert.equal(cmd.input.ChecksumMode, 'ENABLED');
      if (!proof) throw new Error('storage unavailable');
      return proof;
    }} as unknown as S3Client;
    const attempt = putReportObject(client, location, report);
    if (proof === match) assert.equal((await attempt)?.error, original);
    else await assert.rejects(attempt, err => err === original);
    assert.deepEqual(calls, ['PutObjectCommand','HeadObjectCommand']);
  }
});
