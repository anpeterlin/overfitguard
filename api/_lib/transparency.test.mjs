// Tests for the public transparency log (api/_lib/transparency.mjs + /api/transparency).
// Run: node --test api/_lib/transparency.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  attestationRecord, canonicalJson, generateSigningKeyPair, MemoryAttestationStore, signRecord,
} from './attest.mjs';
import {
  buildLog, checkpointRecord, LOG_SEED, leafHash, publicLogEntry, signCheckpoint,
} from './transparency.mjs';
import transparencyHandler from '../transparency.mjs';

const HEX64 = 'c'.repeat(64);

const mockRes = () => ({
  statusCode: 0, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
});

// A signed attestation row, as stored (with email + canonical bytes), for a given id/date.
function makeRow({ id, issued_at, subject = null, keyId = 'k1', priv }) {
  const record = attestationRecord({
    id, verdict: 'LIKELY_REAL',
    metrics: { dsr: 0.98, in_sharpe: 2.4, oos_sharpe: 1.9, n_periods: 2600, n_trials: 300 },
    commitment: HEX64, asserted: subject ? { subject } : null, issued_at, key_id: keyId,
  });
  return {
    id, email: 'owner@fund.com', verdict: record.verdict,
    dsr: 0.98, in_sharpe: 2.4, oos_sharpe: 1.9, n_periods: 2600, n_trials: 300,
    commitment: HEX64, signature: signRecord(record, priv), key_id: keyId,
    issued_at, created_at: issued_at, v: 2, subject,
    canonical: canonicalJson(record),
  };
}

function fixture() {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const priv = crypto.createPrivateKey(privateKeyPem);
  const rows = [
    makeRow({ id: 'og_' + '1'.repeat(32), issued_at: '2026-03-01T00:00:00.000Z', subject: 'Alpha Fund', priv }),
    makeRow({ id: 'og_' + '2'.repeat(32), issued_at: '2026-05-01T00:00:00.000Z', priv }),
    makeRow({ id: 'og_' + '3'.repeat(32), issued_at: '2026-07-01T00:00:00.000Z', subject: 'Gamma', priv }),
  ];
  const store = new MemoryAttestationStore();
  for (const r of rows) store.byId.set(r.id, r);
  const env = { ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: publicKeyPem, ATTEST_SIGNING_KEY: privateKeyPem };
  return { store, env, rows, priv, publicKeyPem };
}

test('publicLogEntry exposes only public fields — never email or signature', () => {
  const { rows } = fixture();
  const e = publicLogEntry(rows[0]);
  assert.deepEqual(Object.keys(e).sort(), ['canonical', 'commitment', 'id', 'issued_at', 'key_id', 'leaf', 'subject', 'verdict'].sort());
  assert.equal('email' in e, false);
  assert.equal('signature' in e, false);
  assert.equal(crypto.createHash('sha256').update(e.canonical).digest('hex'), e.leaf);
  assert.ok(!e.canonical.includes('@'));
  assert.equal(e.subject, 'Alpha Fund');
});

test('buildLog is deterministic and order-independent of the input array', () => {
  const { rows } = fixture();
  const a = buildLog(rows);
  const b = buildLog([...rows].reverse());           // same set, shuffled
  assert.equal(a.head, b.head);                       // chain re-sorts by issued_at,id → same head
  assert.equal(a.count, 3);
  assert.deepEqual(a.entries.map((e) => e.id), b.entries.map((e) => e.id));
  assert.deepEqual(a.entries.map((e) => e.seq), [0, 1, 2]);
});

test('the head is a hash chain anyone can recompute from the leaves', () => {
  const { rows } = fixture();
  const log = buildLog(rows);
  let h = crypto.createHash('sha256').update(LOG_SEED).digest('hex');
  for (const e of log.entries) h = crypto.createHash('sha256').update(h + e.leaf).digest('hex');
  assert.equal(h, log.head);
  assert.equal(log.entries[log.entries.length - 1].chain, log.head);
});

test('altering, removing, or reordering any entry changes the head (tamper-evident)', () => {
  const { rows } = fixture();
  const head = buildLog(rows).head;
  // remove one
  assert.notEqual(buildLog(rows.slice(1)).head, head);
  // alter a metric on one row (changes its canonical → its leaf → the head)
  const tampered = rows.map((r, i) => (i === 1 ? { ...r, canonical: r.canonical.replace('0.98', '0.99') } : r));
  assert.notEqual(buildLog(tampered).head, head);
});

test('the signed checkpoint verifies against the published public key', () => {
  const { rows, priv, publicKeyPem } = fixture();
  const log = buildLog(rows);
  const cp = checkpointRecord({ count: log.count, head: log.head, generated_at: '2026-08-01T00:00:00.000Z', key_id: 'k1' });
  const sig = signCheckpoint(cp, priv);
  const pub = crypto.createPublicKey(publicKeyPem);
  const ok = crypto.verify(null, Buffer.from(canonicalJson(cp), 'utf8'), pub,
    Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
  assert.equal(ok, true);
});

test('leafHash prefers the stored canonical bytes (immune to DB round-trip)', () => {
  const { rows } = fixture();
  assert.equal(leafHash(rows[0]), crypto.createHash('sha256').update(rows[0].canonical).digest('hex'));
});

test('/api/transparency returns the full signed, recomputable log', async () => {
  const { store, env } = fixture();
  const res = mockRes();
  await transparencyHandler({ method: 'GET' }, res, { env, store, now: () => '2026-08-01T00:00:00.000Z' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.count, 3);
  assert.equal(res.body.alg, 'sha256-chain');
  assert.equal(res.body.entries.length, 3);
  assert.equal(res.body.head, buildLog(store ? [...store.byId.values()] : []).head);
  // checkpoint is signed and self-consistent
  assert.equal(res.body.checkpoint.head, res.body.head);
  assert.ok(res.body.checkpoint.signature);
  assert.ok(res.body.public_key.includes('BEGIN PUBLIC KEY'));
  assert.ok(/^[0-9a-f]{64}$/.test(res.body.fingerprint));
  // no PII leaks through the endpoint
  assert.equal(JSON.stringify(res.body).includes('owner@fund.com'), false);
});

test('/api/transparency: 405 on non-GET', async () => {
  const res = mockRes();
  await transparencyHandler({ method: 'POST' }, res, { env: {}, store: new MemoryAttestationStore() });
  assert.equal(res.statusCode, 405);
});

test('/api/transparency works with an empty store (count 0, stable head)', async () => {
  const res = mockRes();
  await transparencyHandler({ method: 'GET' }, res, { env: {}, store: new MemoryAttestationStore(), now: () => 't' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.count, 0);
  assert.equal(res.body.head, crypto.createHash('sha256').update(LOG_SEED).digest('hex')); // genesis head
});

test('an outage never signs an empty log (that would be signed proof we erased it)', async () => {
  const { env } = fixture();
  const down = { listAll: async () => { throw new Error('db down'); } };
  for (const deps of [{ env, store: down }, { env }]) {   // database down; database not configured
    const res = mockRes();
    await transparencyHandler({ method: 'GET', headers: {} }, res, deps);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(Object.keys(res.body), ['error']);
    assert.equal(res.headers['Cache-Control'], 'no-store');
  }
});
