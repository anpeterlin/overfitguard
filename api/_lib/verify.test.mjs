// Tests for the PUBLIC /api/verify endpoint.
// Run: node --test api/_lib/verify.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  attestationRecord, canonicalJson, generateSigningKeyPair, keyFingerprintsFromEnv,
  MemoryAttestationStore, publicKeyFingerprint, signRecord,
} from './attest.mjs';
import verifyHandler from '../verify.mjs';
import keysHandler from '../attest-keys.mjs';

const HEX64 = 'b'.repeat(64);

const mockRes = () => ({
  statusCode: 0, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
});

// Build a store holding one genuinely-signed attestation, plus the env that publishes its key.
function fixture() {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const priv = crypto.createPrivateKey(privateKeyPem);
  const id = 'og_' + 'a'.repeat(32);
  const issued_at = '2026-06-01T00:00:00.000Z';
  const record = attestationRecord({ id, verdict: 'LIKELY_REAL', metrics: { dsr: 0.98, in_sharpe: 2.4, oos_sharpe: 1.9, n_periods: 2600, n_trials: 300 }, commitment: HEX64, issued_at, key_id: 'k1' });
  const signature = signRecord(record, priv);
  const store = new MemoryAttestationStore();
  const row = {
    id, email: 'owner@fund.com', verdict: record.verdict,
    dsr: 0.98, in_sharpe: 2.4, oos_sharpe: 1.9, n_periods: 2600, n_trials: 300,
    commitment: HEX64, signature, key_id: 'k1', issued_at, created_at: issued_at,
    canonical: canonicalJson(record),           // the exact signed bytes, as stored at issue time
  };
  store.byId.set(id, row);
  const env = { ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: publicKeyPem };
  return { store, env, id, signature, record };
}

test('verify: 400 without an id', async () => {
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: {} }, res, { env: {}, store: new MemoryAttestationStore() });
  assert.equal(res.statusCode, 400);
});

test('verify: 404 for an unknown id', async () => {
  const { store, env } = fixture();
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: { id: 'og_nope' } }, res, { env, store });
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.valid, false);
});

test('verify: a genuine attestation is valid, email-free, independently re-checkable', async () => {
  const { store, env, id, signature } = fixture();
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: { id } }, res, { env, store });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.valid, true);
  assert.equal(res.body.signature, signature);
  assert.equal(res.body.attestation.verdict, 'LIKELY_REAL');
  assert.equal('email' in res.body.attestation, false);       // never leak the owner
  assert.ok(res.body.public_key.includes('BEGIN PUBLIC KEY'));
  // The key's fingerprint + its out-of-origin source accompany the record, so a verifier can detect
  // a substituted key by cross-checking against the committed repo copy.
  assert.equal(res.body.fingerprint_alg, 'sha256-spki');
  assert.equal(res.body.fingerprint, publicKeyFingerprint(res.body.public_key));
  assert.match(res.body.fingerprint, /^[0-9a-f]{64}$/);
  assert.match(res.body.keys_source, /github\.com\/.+attest-keys\.json/);
  assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
  // independent re-verification with the returned public key + canonical bytes
  assert.ok(crypto.verify(null, Buffer.from(res.body.canonical, 'utf8'),
    crypto.createPublicKey(res.body.public_key), Buffer.from(signature.replace(/-/g, '+').replace(/_/g, '/'), 'base64')));
});

test('verify: stays valid against the stored canonical even if typed columns drift (DB round-trip)', async () => {
  const { store, env, id } = fixture();
  // Simulate Postgres handing back doubles/timestamps in a slightly different textual form than signed.
  const row = store.byId.get(id);
  row.oos_sharpe = 1.8999999999999; row.issued_at = '2026-06-01T00:00:00+00:00';
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: { id } }, res, { env, store });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.valid, true);                 // verification used the stored canonical bytes
});

test('verify: a tampered signature reports valid:false but still returns the record', async () => {
  const { store, env, id } = fixture();
  const sig = store.byId.get(id).signature;      // flip the FIRST char (always significant bits)
  store.byId.get(id).signature = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: { id } }, res, { env, store });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.valid, false);
  assert.equal(res.body.attestation.id, id);
});

test('verify: an outage is never reported as "not found" or "invalid"', async () => {
  const { store, env, id } = fixture();
  const down = { getById: async () => { throw new Error('db down'); } };
  for (const deps of [{ env, store: down }, { env }]) {   // database down; database not configured
    const headers = {}, res = mockRes(); res.setHeader = (k, v) => { headers[k] = v; };
    await verifyHandler({ method: 'GET', query: { id } }, res, deps);
    assert.equal(res.statusCode, 503);
    assert.ok(!('valid' in res.body));
    assert.equal(headers['Cache-Control'], 'no-store');
  }
  assert.ok(store);
});

test('verify: an unknown key_id is our configuration problem, never a verdict', async () => {
  const { store, env, id } = fixture();
  store.byId.get(id).key_id = 'k_unknown';
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: { id } }, res, { env, store });
  assert.equal(res.statusCode, 503);
  assert.ok(!('valid' in res.body));
});

test('verify: reads id from the query string of req.url when req.query is absent', async () => {
  const { store, env, id } = fixture();
  const res = mockRes();
  await verifyHandler({ method: 'GET', url: `/api/verify?id=${id}` }, res, { env, store });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.valid, true);
});

test('verify: 405 for non-GET', async () => {
  const res = mockRes();
  await verifyHandler({ method: 'POST', query: { id: 'x' } }, res, { env: {}, store: new MemoryAttestationStore() });
  assert.equal(res.statusCode, 405);
});

test('attest-keys: serves the active + retired public keys for independent verification', async () => {
  const env = { ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: 'PEM1', ATTEST_PUBLIC_KEYS: JSON.stringify({ demo1: 'PEMD' }) };
  const res = mockRes();
  await keysHandler({ method: 'GET' }, res, { env });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.algorithm, 'Ed25519');
  assert.equal(res.body.keys.k1, 'PEM1');
  assert.equal(res.body.keys.demo1, 'PEMD');       // retired/demo keys stay available
  assert.equal(res.body.key_kinds.k1, 'production');
  assert.equal(res.body.key_kinds.demo1, 'sample');
  assert.equal(res.headers['Access-Control-Allow-Origin'], '*');
  const r2 = mockRes();
  await keysHandler({ method: 'POST' }, r2, { env });
  assert.equal(r2.statusCode, 405);
});

test('attest-keys: publishes SHA-256 fingerprints + an out-of-origin transparency source', async () => {
  const a = generateSigningKeyPair(), b = generateSigningKeyPair();
  const env = { ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: a.publicKeyPem, ATTEST_PUBLIC_KEYS: JSON.stringify({ demo1: b.publicKeyPem }) };
  const res = mockRes();
  await keysHandler({ method: 'GET' }, res, { env });
  assert.equal(res.body.fingerprint_alg, 'sha256-spki');
  assert.equal(res.body.fingerprints.k1, publicKeyFingerprint(a.publicKeyPem));
  assert.equal(res.body.fingerprints.demo1, publicKeyFingerprint(b.publicKeyPem));
  assert.match(res.body.fingerprints.k1, /^[0-9a-f]{64}$/);
  assert.match(res.body.transparency.source, /github\.com\/.+attest-keys\.json/);
});

test('publicKeyFingerprint: deterministic SHA-256 over the SPKI DER, PEM-whitespace-independent', () => {
  const { publicKeyPem } = generateSigningKeyPair();
  const fp = publicKeyFingerprint(publicKeyPem);
  assert.match(fp, /^[0-9a-f]{64}$/);
  // Re-serialize with different trailing whitespace → same fingerprint (it hashes the DER, not the text).
  assert.equal(publicKeyFingerprint(publicKeyPem.trim() + '\n\n'), fp);
  assert.equal(publicKeyFingerprint('not a key'), null);
  assert.deepEqual(keyFingerprintsFromEnv({ ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: publicKeyPem }), { k1: fp });
});

test('the committed out-of-origin KEYS file is self-consistent (fingerprint matches its own PEM)', () => {
  const p = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.well-known', 'attest-keys.json');
  const doc = JSON.parse(readFileSync(p, 'utf8'));
  assert.equal(doc.fingerprint_alg, 'sha256-spki');
  const ids = Object.keys(doc.keys);
  assert.ok(ids.length >= 1);
  for (const id of ids) {
    const k = doc.keys[id];
    assert.equal(publicKeyFingerprint(k.pem), k.spki_sha256, `fingerprint drift for ${id} in .well-known/attest-keys.json`);
    assert.ok(k.kind === 'production' || k.kind === 'sample');
  }
});
