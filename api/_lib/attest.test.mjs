// Tests for Verified Report attestations: crypto helpers, the store, and the /api/attest handler.
// Run: node --test api/_lib/attest.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import {
  ATTESTATION_VERSION, attestationRecord, canonicalJson, generateSigningKeyPair,
  isAttestableVerdict, makeAttestationId, MemoryAttestationStore, recordFromRow,
  sanitizeAsserted, sanitizeAttestInput, scopeForVersion, signRecord, signingKeyFromEnv, tokenTime, verifyRecord,
} from './attest.mjs';
import OG from '../../web/overfitguard.js';
import { recomputeForAttestation } from './recompute.mjs';
import attestHandler from '../attest.mjs';

const HEX64 = 'a'.repeat(64);
// What the page sends for six monthly returns; tests that stub the recompute only need this to be in order.
const monthEnds = (n, y = 2018) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, i + 1, 0)).toISOString().slice(0, 10));
const SENT = { returns: [0.01, 0.02, 0.03, 0.01, -0.01, 0.02], dates: monthEnds(6, 2024), ppy: 12, n_trials: 1, period_start: '2024-01-31', period_end: '2024-06-30', read: { column: 'Net return', rows: null, from: 'returns', unused: 0 } };

const mockRes = () => ({
  statusCode: 0, body: null,
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
});
const verify = (t) => (t ? { email: t } : null);           // stub JWT verifier keyed on the raw token
const entitlements = (proEmails) => ({                      // stub entitlement store
  get: async (email) => (proEmails.has(String(email).toLowerCase()) ? { pro: true, plan: 'pro' } : { pro: false, plan: 'free' }),
});

test('canonicalJson is key-order independent and stable', () => {
  const a = canonicalJson({ b: 1, a: { y: 2, x: 3 } });
  const b = canonicalJson({ a: { x: 3, y: 2 }, b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":{"x":3,"y":2},"b":1}');
});

test('sign/verify round-trips; any tamper fails', () => {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const priv = crypto.createPrivateKey(privateKeyPem);
  const pub = crypto.createPublicKey(publicKeyPem);
  const rec = attestationRecord({ id: 'og_x', verdict: 'LIKELY_REAL', metrics: { dsr: 0.98 }, commitment: HEX64, issued_at: '2026-01-01T00:00:00.000Z', key_id: 'k1' });
  const sig = signRecord(rec, priv);
  assert.ok(verifyRecord(rec, sig, pub));
  assert.equal(verifyRecord({ ...rec, verdict: 'FAILS_OUT_OF_SAMPLE' }, sig, pub), false); // field tamper
  const tampered = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);                             // flip 1st char
  assert.equal(verifyRecord(rec, tampered, pub), false);                                     // sig tamper
  const other = crypto.createPublicKey(generateSigningKeyPair().publicKeyPem);
  assert.equal(verifyRecord(rec, sig, other), false);                                        // wrong key
});

test('attestationRecord carries no email, a scope, and reconstructs from a row', () => {
  const rec = attestationRecord({ id: 'og_1', verdict: 'LIKELY_REAL', metrics: { dsr: 1, in_sharpe: 2, oos_sharpe: 1.5, n_periods: 2600, n_trials: 300, periods_per_year: 252 }, commitment: HEX64, issued_at: 't', key_id: 'k1' });
  assert.equal(rec.v, ATTESTATION_VERSION);
  assert.equal(ATTESTATION_VERSION, 6);
  assert.equal('email' in rec, false);
  assert.equal(rec.scope, scopeForVersion(6));                       // scope is bound into the record
  assert.ok(/does not verify that the returns are genuine or complete, or that none were changed or left out before/.test(rec.scope));
  for (const s of ['had already seen this result', 'had chosen the dates to suit it', 'had audited other versions before', 'The issuer paid OverfitGuard']) assert.ok(rec.scope.includes(s), s);
  // Signed text is permanent: once any report carries a version's scope, change it only by adding a version.
  assert.equal(crypto.createHash('sha256').update(scopeForVersion(2)).digest('hex').slice(0, 16), '361ee4f8dc5d8152');
  assert.equal(crypto.createHash('sha256').update(scopeForVersion(3)).digest('hex').slice(0, 16), 'a877a1f2d1d6ac48');
  assert.equal(crypto.createHash('sha256').update(scopeForVersion(4)).digest('hex').slice(0, 16), '10939a3cbaa60319');
  assert.equal(crypto.createHash('sha256').update(scopeForVersion(5)).digest('hex').slice(0, 16), '6c8e67e9693945e8');
  // Version 6 is version 5 with these changes and nothing else.
  assert.equal(scopeForVersion(6), scopeForVersion(5).replace('with the final 35% of the record scored separately)', 'with the last part of the record, 35% but never fewer than 30 returns, scored separately)').replace('had used the final 35% when', 'had used that last part when')
    .replace('at the stated periods per year.', 'at the stated periods per year. They are measured against zero: no interest rate or benchmark was taken off.'));
  assert.equal(crypto.createHash('sha256').update(scopeForVersion(6)).digest('hex').slice(0, 16), 'dc4df2803f7b00b9');
  assert.equal('asserted' in rec, false);                            // none supplied → omitted
  assert.deepEqual(Object.keys(rec.metrics).sort(), ['dsr', 'in_sharpe', 'n_last', 'n_periods', 'n_trials', 'oos_sharpe', 'periods_per_year']);
  // A row reconstructs identically (used for display + as the verify fallback).
  assert.deepEqual(recordFromRow({ v: 6, id: 'og_1', verdict: 'LIKELY_REAL', dsr: 1, in_sharpe: 2, oos_sharpe: 1.5, n_periods: 2600, n_trials: 300, periods_per_year: 252, commitment: HEX64, issued_at: 't', key_id: 'k1' }), rec);
});

test('legacy v1 rows reconstruct WITHOUT a scope (backward compatible)', () => {
  const rec = recordFromRow({ id: 'og_old', verdict: 'LIKELY_REAL', dsr: 1, in_sharpe: 2, oos_sharpe: 1.5, n_periods: 2600, n_trials: 300, commitment: HEX64, issued_at: 't', key_id: 'k1' });
  assert.equal(rec.v, 1);                                            // no v column → treated as v1
  assert.equal('scope' in rec, false);
  assert.equal('asserted' in rec, false);
});

test('sanitizeAsserted: issuer identity/dates coerced; reversed dates swapped; empty → null', () => {
  assert.equal(sanitizeAsserted({}), null);
  assert.equal(sanitizeAsserted({ subject: '   ' }), null);
  const a = sanitizeAsserted({ subject: '  Acme\tMomentum\n ', period_start: '2019-01-01', period_end: '2024-12-31' });
  assert.deepEqual(a, { subject: 'Acme Momentum', period_start: '2019-01-01', period_end: '2024-12-31' });
  assert.equal(sanitizeAsserted({ period_start: '2019-13-99' }), null);     // invalid date rejected
  const swapped = sanitizeAsserted({ period_start: '2024-12-31', period_end: '2019-01-01' });
  assert.deepEqual(swapped, { subject: null, period_start: '2019-01-01', period_end: '2024-12-31' });
  assert.equal(sanitizeAsserted({ subject: 'x'.repeat(500) }).subject.length, 120); // length-capped
});

test('asserted identity/dates are bound into the signature (tamper fails) and are self-labeled', () => {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const priv = crypto.createPrivateKey(privateKeyPem);
  const pub = crypto.createPublicKey(publicKeyPem);
  const asserted = sanitizeAsserted({ subject: 'Acme Momentum', period_start: '2019-01-01', period_end: '2024-12-31' });
  const rec = attestationRecord({ id: 'og_a', verdict: 'LIKELY_REAL', metrics: { dsr: 0.98 }, commitment: HEX64, asserted, issued_at: 't', key_id: 'k1' });
  assert.deepEqual(rec.asserted, asserted);
  const sig = signRecord(rec, priv);
  assert.ok(verifyRecord(rec, sig, pub));
  // Changing a bound identity/date field breaks the signature — it can't be swapped after issuance.
  assert.equal(verifyRecord({ ...rec, asserted: { ...rec.asserted, subject: 'Other Fund' } }, sig, pub), false);
  assert.equal(verifyRecord({ ...rec, asserted: { ...rec.asserted, period_end: '2025-06-30' } }, sig, pub), false);
  // A row with identity/date columns reconstructs the same signed record.
  assert.deepEqual(
    recordFromRow({ v: 6, id: 'og_a', verdict: 'LIKELY_REAL', dsr: 0.98, in_sharpe: null, oos_sharpe: null, n_periods: null, n_trials: null, commitment: HEX64, issued_at: 't', key_id: 'k1', subject: 'Acme Momentum', period_start: '2019-01-01', period_end: '2024-12-31' }),
    rec,
  );
});

test('sanitizeAttestInput: requires verdict + a 64-hex commitment, coerces metrics', () => {
  const ok = sanitizeAttestInput({ verdict: 'LIKELY_REAL', commitment: HEX64.toUpperCase(), dsr: '0.9', n_periods: '2600', returns: [1, 2, 3], email: 'x@y.com' });
  assert.equal(ok.verdict, 'LIKELY_REAL');
  assert.equal(ok.commitment, HEX64);                 // lowercased
  assert.equal(ok.metrics.dsr, 0.9);
  assert.equal(ok.metrics.n_periods, 2600);
  assert.equal('returns' in ok, false);               // raw returns never pass through
  assert.equal(sanitizeAttestInput({ verdict: 'LIKELY_REAL' }), null);                 // no commitment
  assert.equal(sanitizeAttestInput({ commitment: HEX64 }), null);                      // no verdict
  assert.equal(sanitizeAttestInput({ verdict: 'LIKELY_REAL', commitment: 'xyz' }), null); // bad commitment
});

test('isAttestableVerdict: only LIKELY_REAL', () => {
  assert.ok(isAttestableVerdict('LIKELY_REAL'));
  for (const v of ['FAILS_OUT_OF_SAMPLE', 'SURVIVES_DEFLATION_BUT_DECAYS_OOS', 'LIKELY_OVERFIT', 'INCONCLUSIVE', '', null]) {
    assert.equal(isAttestableVerdict(v), false);
  }
});

test('signingKeyFromEnv: loads PEM literal and base64; null when absent/garbage', () => {
  const { privateKeyPem } = generateSigningKeyPair();
  assert.ok(signingKeyFromEnv({ ATTEST_SIGNING_KEY: privateKeyPem, ATTEST_KEY_ID: 'kA' }).keyId === 'kA');
  const b64 = Buffer.from(privateKeyPem, 'utf8').toString('base64');
  assert.ok(signingKeyFromEnv({ ATTEST_SIGNING_KEY: b64 }).privateKey);                 // base64 form
  assert.equal(signingKeyFromEnv({}), null);                                            // unconfigured
  assert.equal(signingKeyFromEnv({ ATTEST_SIGNING_KEY: 'not-a-key' }), null);           // garbage
});

test('makeAttestationId: prefixed + unguessable + unique', () => {
  const a = makeAttestationId(); const b = makeAttestationId();
  assert.match(a, /^og_[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});

test('MemoryAttestationStore: create / getById / listByEmail (per-email, newest first)', async () => {
  const s = new MemoryAttestationStore();
  await s.create({ id: 'og_1', email: 'A@B.com', verdict: 'LIKELY_REAL', commitment: HEX64, signature: 's1', key_id: 'k1', issued_at: 't1' });
  await s.create({ id: 'og_2', email: 'a@b.com', verdict: 'LIKELY_REAL', commitment: HEX64, signature: 's2', key_id: 'k1', issued_at: 't2' });
  assert.equal((await s.getById('og_1')).signature, 's1');
  assert.equal(await s.getById('missing'), null);
  const rows = await s.listByEmail('a@b.com');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, 'og_2');                   // newest first
  assert.equal((await s.listByEmail('other@x.com')).length, 0);
});

test('handler POST: recomputes server-side, ignores client claims, issues a verifiable email-free attestation', async () => {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const signer = { privateKey: crypto.createPrivateKey(privateKeyPem), keyId: 'k1' };
  const store = new MemoryAttestationStore();
  // The server recompute returns the authoritative facts; the client body below LIES about the verdict.
  const recompute = () => ({ verdict: 'LIKELY_REAL', metrics: { dsr: 0.991, in_sharpe: 2.1, oos_sharpe: 1.8, n_periods: 2600, n_trials: 300, periods_per_year: 252 }, commitment: HEX64 });
  const res = mockRes();
  await attestHandler(
    { method: 'POST', headers: { authorization: 'Bearer pro@fund.com' }, body: { ...SENT, n_trials: 300, verdict: 'FAILS_OUT_OF_SAMPLE', dsr: 0.1, commitment: 'f'.repeat(64) } },
    res,
    { env: { PUBLIC_BASE_URL: 'https://overfitguard.com' }, store, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer, recompute, requestTimestamp: async () => null },
  );
  assert.equal(res.statusCode, 200);
  assert.match(res.body.id, /^og_[0-9a-f]{32}$/);
  assert.equal(res.body.verify_url, `https://overfitguard.com/verify/${res.body.id}`);
  // The signed record uses the SERVER-recomputed facts, not the client's lie.
  assert.equal(res.body.attestation.verdict, 'LIKELY_REAL');
  assert.equal(res.body.attestation.metrics.dsr, 0.991);
  assert.equal(res.body.attestation.commitment, HEX64);
  assert.ok(verifyRecord(res.body.attestation, res.body.signature, crypto.createPublicKey(publicKeyPem)));
  assert.equal('email' in res.body.attestation, false);
  const stored = await store.getById(res.body.id);
  assert.equal(stored.email, 'pro@fund.com');
  assert.equal(stored.signature, res.body.signature);
  assert.equal('returns' in stored, false);            // raw returns are never persisted
  assert.ok(typeof stored.canonical === 'string' && stored.canonical.length > 0); // exact signed bytes kept
});

test('handler POST: binds issuer-asserted identity/dates into the signed record and persists them', async () => {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const signer = { privateKey: crypto.createPrivateKey(privateKeyPem), keyId: 'k1' };
  const store = new MemoryAttestationStore();
  const recompute = () => ({ verdict: 'LIKELY_REAL', metrics: { dsr: 0.98, in_sharpe: 2.3, oos_sharpe: 1.8, n_periods: 1510, n_trials: 150, periods_per_year: 252 }, commitment: HEX64 });
  const res = mockRes();
  await attestHandler(
    { method: 'POST', headers: { authorization: 'Bearer pro@fund.com' },
      body: { ...SENT, n_trials: 150, subject: 'Acme Capital — Momentum' } },
    res,
    { env: {}, store, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer, recompute, requestTimestamp: async () => null },
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.attestation.asserted, { subject: 'Acme Capital — Momentum', period_start: '2024-01-31', period_end: '2024-06-30', submitted: { column: 'Net return', from: 'returns', text: ['The returns come from a column that the issuer headed “Net return”.', 'They were submitted as returns.'] } });
  assert.ok(res.body.attestation.scope.includes('not independently verified'));
  assert.equal(res.body.attestation.v, 6);
  assert.ok(verifyRecord(res.body.attestation, res.body.signature, crypto.createPublicKey(publicKeyPem)));
  const stored = await store.getById(res.body.id);
  assert.equal(stored.subject, 'Acme Capital — Momentum');
  assert.equal(stored.period_start, '2024-01-31');
  assert.equal(stored.v, 6);
});

test('handler POST: what the issuer says about days without trading is signed as their statement; what a client writes there is not', async () => {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair(), signer = { privateKey: crypto.createPrivateKey(privateKeyPem), keyId: 'k1' }, store = new MemoryAttestationStore(), dates = [];
  for (let d = Date.UTC(2023, 0, 2); d <= Date.UTC(2023, 11, 29); d += 864e5) if (new Date(d).getUTCDay() % 6 || new Date(d).getUTCDate() === 8) dates.push(new Date(d).toISOString().slice(0, 10));
  const returns = dates.map((_, i) => 0.0004 + 0.012 * Math.sin(i * 12.9898) * Math.cos(i * 4.137)), recompute = () => ({ verdict: 'LIKELY_REAL', metrics: { dsr: 0.98, in_sharpe: 2.3, oos_sharpe: 1.8, n_periods: returns.length, n_trials: 1, periods_per_year: 252 }, commitment: HEX64 });
  const post = async (more) => { const res = mockRes(); await attestHandler({ method: 'POST', headers: { authorization: 'Bearer pro@fund.com' }, body: { returns, dates, n_trials: 1, ppy: 252, period_start: dates[0], period_end: dates.at(-1), days: ['We are the best.'], submitted: { text: ['We are the best.'] }, read: SENT.read, ...more } }, res, { env: {}, store, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer, recompute, requestTimestamp: async () => null }); return res; };
  const no = await post({}); assert.equal(no.statusCode, 400); assert.match(no.body.error, /when its market looks closed/);
  const n = Number(/has a return on (\d+) days/.exec(no.body.error)[1]);
  for (const open of [true, { n: 1, first: '2023-01-08' }, { n, first: '2023-01-09' }]) assert.equal((await post({ said: { open } })).statusCode, 400, JSON.stringify(open));      // an answer to another question
  const yes = await post({ said: { open: { n, first: '2023-01-08' } } }); assert.equal(yes.statusCode, 200, JSON.stringify(yes.body)); assert.ok(!('days' in yes.body.attestation.asserted));
  const text = yes.body.attestation.asserted.submitted.text; assert.equal(text.length, 3); assert.match(text[2], /^The file has a return on \d+ days when its market looks closed: Sun, Jan 8, 2023; .* The issuer says the account was open then\.$/); assert.ok(!JSON.stringify(yes.body).includes('We are the best'));
  assert.ok(verifyRecord(yes.body.attestation, yes.body.signature, crypto.createPublicKey(publicKeyPem))); const again = recordFromRow(await store.getById(yes.body.id)); assert.deepEqual(again, yes.body.attestation); assert.ok(verifyRecord(again, yes.body.signature, crypto.createPublicKey(publicKeyPem)));
});

test('handler POST: attaches an RFC 3161 timestamp when available, and is best-effort when not', async () => {
  const signer = { privateKey: crypto.createPrivateKey(generateSigningKeyPair().privateKeyPem), keyId: 'k1' };
  const recompute = () => ({ verdict: 'LIKELY_REAL', metrics: { dsr: 0.98, n_periods: 252, periods_per_year: 252 }, commitment: HEX64 });
  const base = { env: {}, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer, recompute };
  const body = { method: 'POST', headers: { authorization: 'Bearer pro@fund.com' }, body: SENT };

  // (a) TSA returns a token → it's stored and returned, keyed to the signed bytes.
  let store = new MemoryAttestationStore();
  let res = mockRes();
  const seen = { digest: null };
  const requestTimestamp = async (digest) => { seen.digest = digest; return { token: 'VFNU', tsa: 'http://timestamp.digicert.com', digest }; };
  await attestHandler(body, res, { ...base, store, requestTimestamp });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.timestamp, 'VFNU');
  assert.equal(res.body.timestamp_tsa, 'http://timestamp.digicert.com');
  assert.match(seen.digest, /^[0-9a-f]{64}$/);                   // we timestamp the sha256 of the canonical bytes
  const stored = await store.getById(res.body.id);
  assert.equal(stored.timestamp, 'VFNU');

  // (b) Every TSA fails → issuance STILL succeeds, with a null timestamp (best-effort, never blocks).
  store = new MemoryAttestationStore();
  res = mockRes();
  await attestHandler(body, res, { ...base, store, requestTimestamp: async () => null });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.timestamp, null);
  assert.ok(res.body.id);

  // (c) The timestamp step throwing does not break issuance either.
  store = new MemoryAttestationStore();
  res = mockRes();
  await attestHandler(body, res, { ...base, store, requestTimestamp: async () => { throw new Error('tsa boom'); } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.timestamp, null);
});

test('handler POST: a forged pass is rejected — the server-recomputed verdict governs (422, nothing stored)', async () => {
  const signer = { privateKey: crypto.createPrivateKey(generateSigningKeyPair().privateKeyPem), keyId: 'k1' };
  const store = new MemoryAttestationStore();
  const recompute = () => ({ verdict: 'FAILS_OUT_OF_SAMPLE', metrics: {}, commitment: HEX64 }); // server says FAIL
  const res = mockRes();
  await attestHandler(
    { method: 'POST', headers: { authorization: 'Bearer pro@fund.com' }, body: { ...SENT, verdict: 'LIKELY_REAL' } }, // client claims a pass
    res, { env: {}, store, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer, recompute });
  assert.equal(res.statusCode, 422);
  assert.equal((await store.listByEmail('pro@fund.com')).length, 0);
});

test('handler POST: gates — 401 no token, 403 free user, 400 no/invalid returns, 503 no signer', async () => {
  const store = new MemoryAttestationStore();
  const signer = { privateKey: crypto.createPrivateKey(generateSigningKeyPair().privateKeyPem), keyId: 'k1' };
  const passRecompute = () => ({ verdict: 'LIKELY_REAL', metrics: {}, commitment: HEX64 });
  const throwRecompute = () => { throw new Error('returns required'); };
  const call = async (headers, body, extra = {}) => {
    const res = mockRes();
    await attestHandler({ method: 'POST', headers, body }, res, { env: {}, store, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer, recompute: passRecompute, ...extra });
    return res;
  };
  assert.equal((await call({}, {})).statusCode, 401);                                                     // no token
  assert.equal((await call({ authorization: 'Bearer free@x.com' }, { returns: [1, 2, 3] })).statusCode, 403); // not paid
  assert.equal((await call({ authorization: 'Bearer pro@fund.com' }, {}, { recompute: throwRecompute })).statusCode, 400); // no/invalid returns
  assert.equal((await call({ authorization: 'Bearer pro@fund.com' }, SENT, { signer: null })).statusCode, 503); // signing unconfigured
});

test('handler GET: lists the caller\'s attestations with verify_url + signature and no email', async () => {
  const store = new MemoryAttestationStore();
  await store.create({ id: 'og_1', email: 'pro@fund.com', verdict: 'LIKELY_REAL', dsr: 0.9, commitment: HEX64, signature: 's1', key_id: 'k1', issued_at: 't1' });
  const res = mockRes();
  await attestHandler({ method: 'GET', headers: { authorization: 'Bearer pro@fund.com' } }, res, { env: {}, store, verify });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.attestations.length, 1);
  const a = res.body.attestations[0];
  assert.equal(a.id, 'og_1');
  assert.equal(a.signature, 's1');
  assert.equal(a.verify_url, 'https://overfitguard.com/verify/og_1');
  assert.equal('email' in a, false);
  // isolated per email
  const res2 = mockRes();
  await attestHandler({ method: 'GET', headers: { authorization: 'Bearer other@x.com' } }, res2, { env: {}, store, verify });
  assert.equal(res2.body.attestations.length, 0);
});

test('handler GET says it is unavailable, not empty, when the store throws', async () => {
  const store = { listByEmail: async () => { throw new Error('db down'); } };
  const res = mockRes();
  await attestHandler({ method: 'GET', headers: { authorization: 'Bearer a@b.com' } }, res, { env: {}, store, verify });
  assert.equal(res.statusCode, 503);
  assert.ok(!('attestations' in res.body));
});

test('handler: 405 for other methods', async () => {
  const res = mockRes();
  await attestHandler({ method: 'PUT', headers: { authorization: 'Bearer a@b.com' } }, res, { env: {}, store: new MemoryAttestationStore(), verify });
  assert.equal(res.statusCode, 405);
});

// ---- the whole paid flow, with the real recompute ----
const edgeSeries = (n) => { let a = 5; const u = () => (a = (a * 16807) % 2147483647) / 2147483647; return Array.from({ length: n }, () => 0.012 + 0.02 * (u() + u() + u() - 1.5)); };
async function issue(body) {
  const { privateKeyPem, publicKeyPem } = generateSigningKeyPair();
  const store = new MemoryAttestationStore(), res = mockRes();
  await attestHandler({ method: 'POST', headers: { authorization: 'Bearer pro@fund.com' }, body: { dates: monthEnds(84), read: SENT.read, period_start: '2018-01-31', period_end: '2024-12-31', ...body } }, res,
    { env: {}, store, entitlements: entitlements(new Set(['pro@fund.com'])), verify, signer: { privateKey: crypto.createPrivateKey(privateKeyPem), keyId: 'k1' }, requestTimestamp: async () => null });
  return { res, store, pub: crypto.createPublicKey(publicKeyPem) };
}

test('the signed Sharpe cannot be inflated through the return frequency, and the report states it', async () => {
  const returns = edgeSeries(84);
  for (const ppy of [1e6, 365, 0, -12, '1e9', null, undefined]) {
    const { res, store } = await issue({ returns, n_trials: 1, ppy });
    assert.equal(res.statusCode, 400, String(ppy)); assert.match(res.body.error, /daily, weekly or monthly/); assert.equal(store.byId.size, 0);
  }
  const { res, store, pub } = await issue({ returns, n_trials: 1, ppy: 12 });
  assert.equal(res.statusCode, 200); assert.equal(res.body.attestation.metrics.periods_per_year, 12);
  assert.ok(verifyRecord(res.body.attestation, res.body.signature, pub));
  const row = await store.getById(res.body.id);
  assert.deepEqual(recordFromRow(row), res.body.attestation);
});

test('stated dates must fit the number of returns: seven years of monthly data cannot pass as daily', async () => {
  const dates = { period_start: '2018-01-31', period_end: '2024-12-31' }, returns = edgeSeries(84);
  const wrong = (await issue({ returns, n_trials: 1, ppy: 252, ...dates })).res;
  assert.equal(wrong.statusCode, 400); assert.match(wrong.body.error, /dates and the return frequency don\u2019t match/);
  assert.equal((await issue({ returns, n_trials: 1, ppy: 12, ...dates })).res.statusCode, 200);
});

test('the sealed data goes to the issuer once, hashes to the commitment, and is never stored', async () => {
  const { res, store } = await issue({ returns: edgeSeries(84), n_trials: 1, ppy: 12 });
  assert.equal(crypto.createHash('sha256').update(res.body.sealed_data).digest('hex'), res.body.attestation.commitment);
  const d = JSON.parse(res.body.sealed_data); assert.equal(d.returns.length, 84); assert.deepEqual(d.dates, monthEnds(84));
  assert.ok(!JSON.stringify(await store.getById(res.body.id)).includes(String(d.returns[70])));
  // Whoever is shown that file can work the whole result out again with the public engine.
  const again = OG.validate(d.returns, { nTrials: d.trials, periodsPerYear: d.ppy }), m = res.body.attestation.metrics;
  assert.deepEqual([again.verdict, again.deflatedSharpe, again.outOfSampleSharpe, again.inSampleSharpe], [res.body.attestation.verdict, m.dsr, m.oos_sharpe, m.in_sharpe]);
});

test('two records that differ only before the final 35%, or only in the trial count, have different fingerprints', () => {
  const a = edgeSeries(84), b = a.map((x, i) => (i < 20 ? x - 0.02 : x)), f = (r, n = 1) => recomputeForAttestation(r, { nTrials: n, ppy: 12 }).commitment;
  assert.notEqual(f(a), f(b)); assert.notEqual(f(a), f(a, 50)); assert.equal(f(a), f([...a]));
});

test('a report needs both dates, and shows what was signed even if a stored copy of a figure is changed', async () => {
  const some = await issue({ returns: edgeSeries(84), n_trials: 1, ppy: 12, period_start: undefined }); assert.equal(some.res.statusCode, 400); assert.match(some.res.body.error, /first and last date/);
  const { res, store } = await issue({ returns: edgeSeries(84), n_trials: 1, ppy: 12, subject: 'Acme' }), row = await store.getById(res.body.id);
  assert.deepEqual(recordFromRow({ ...row, subject: 'Someone Else Fund LP', oos_sharpe: 9.99, n_trials: 1e6, issued_at: '2019-01-01' }), res.body.attestation);
});

test('the time shown for a timestamp is the timestamping service\u2019s own', () => {
  assert.equal(tokenTime(Buffer.concat([Buffer.from([0x30, 0x82, 2, 1, 7, 0x18, 0x0f]), Buffer.from('20261209123810Z'), Buffer.from([0x17, 0x0d]), Buffer.from('300101000000Z')]).toString('base64')), '2026-12-09T12:38:10Z');
  assert.equal(tokenTime('VFNU'), null); assert.equal(tokenTime(null), null);
});

test('a name for a report loses characters nobody can see, such as the ones that turn text around', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../attest.mjs', import.meta.url), 'utf8')), { cleanText } = await import('./text.mjs');
  assert.equal(cleanText('Vanguard\u202e dnuF\u200b'), 'Vanguard dnuF'); assert.ok(/subject: cleanText\(body\.subject\)/.test(src));
});
