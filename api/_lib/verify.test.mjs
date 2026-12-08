// Tests for the PUBLIC /api/verify endpoint.
// Run: node --test api/_lib/verify.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import {
  attestationRecord, canonicalJson, generateSigningKeyPair, MemoryAttestationStore, signRecord,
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

test('verify: an unknown key_id cannot be validated (valid:false)', async () => {
  const { store, env, id } = fixture();
  store.byId.get(id).key_id = 'k_unknown';
  const res = mockRes();
  await verifyHandler({ method: 'GET', query: { id } }, res, { env, store });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.valid, false);
  assert.equal(res.body.public_key, null);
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
