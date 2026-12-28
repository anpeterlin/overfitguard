// Verified Report attestations: issue a signed, independently-verifiable record that a strategy
// PASSED a sealed out-of-sample audit. We persist and publish SUMMARIES ONLY — the verdict, a few
// metrics, and an opaque commitment hash of the sealed holdout — never the raw return series (which
// stay in the browser), and never the owner's email on the public record.
//
// Trust model: the attestation is signed with an Ed25519 private key held only on the server; anyone
// can verify it with the published public key. The server RE-RUNS the audit from the submitted returns
// (see api/attest.mjs + recompute.mjs) and derives the verdict/metrics/commitment ITSELF — the client
// cannot forge a passing verdict. The `commitment` is a SHA-256 fingerprint of the sealed out-of-sample
// segment (commit-reveal): it binds the attestation to a fixed holdout without revealing it, so a holder
// can later reveal the data to a counterparty who recomputes the hash and confirms the match.
//
// What the signature means (and doesn't): from v2 we bind a `scope` statement INTO the signed bytes and
// label issuer-supplied fields under `asserted`. The signature certifies only that OverfitGuard re-ran
// the stated computation on data the ISSUER submitted and obtained these results. It does NOT verify the
// returns are genuine, that a named strategy/fund exists, or that the figures reflect real trading. That
// scoping keeps the signed statement literally true even when an issuer misrepresents its inputs — which
// is the design's primary legal control (negligent-misrepresentation turns on falsity + reliance).
//
// No runtime dependencies — Node's built-in `crypto` does Ed25519 and SHA-256.
import crypto from 'node:crypto';
import { timedFetch } from './net.mjs';

export const ATTESTATION_VERSION = 6;   // 3 = states periods_per_year; 4 = the commitment covers the whole series, dates are required;
// 5 = every return has a date and the commitment covers the dates, and "asserted.submitted" says what the issuer sent in;
// 6 = the size of the last part is signed (metrics.n_last), and "notes" says in our words what a reader should know about the result

// The scope/disclaimer bound into the signed bytes, per version. APPEND-ONLY: never edit a published
// version's text — if the wording must change, add a new version and leave old ones intact, so every
// record's scope keeps matching the bytes that were signed. v1 predates this field (no scope).
export const SCOPE_BY_VERSION = {
  2: 'This Ed25519 signature certifies only that OverfitGuard re-ran the stated computation '
    + '(Deflated Sharpe Ratio with a sealed out-of-sample holdout) on a return series the issuer '
    + 'submitted, and obtained the stated results. It does not verify that the returns are genuine, '
    + 'that any named strategy or fund exists, or that the figures reflect real trading; fields under '
    + '"asserted" are supplied by the issuer and are not independently verified. OverfitGuard expresses '
    + 'no opinion, rating, endorsement, or investment advice, and intends no reliance by any allocator, '
    + 'investor, or other third party, who must independently verify the underlying track record.',
  3: 'This Ed25519 signature certifies only that OverfitGuard re-ran the stated computation '
    + '(Deflated Sharpe Ratio with a sealed out-of-sample holdout) on a return series the issuer '
    + 'submitted, and obtained the stated results. Sharpe ratios are annualized at the stated periods per '
    + 'year. It does not verify that the returns are genuine, that any named strategy or fund exists, or '
    + 'that the figures reflect real trading; the return frequency, the number of strategies tried and '
    + 'fields under "asserted" are supplied by the issuer and are not independently verified. It does not '
    + 'verify whether the issuer had already seen or used the held-out period when developing the strategy. '
    + 'OverfitGuard expresses no opinion, rating, endorsement, or investment advice, and intends no reliance by any '
    + 'allocator, investor, or other third party, who must independently verify the underlying track record.',
  4: 'This Ed25519 signature certifies only that OverfitGuard re-ran the stated computation '
    + '(Deflated Sharpe Ratio, with the final 35% of the record scored separately) on a return series the '
    + 'issuer submitted, and obtained the stated results. The commitment is a fingerprint of that whole '
    + 'series, its frequency and the number of strategies tried. Sharpe ratios are annualized at the stated '
    + 'periods per year. The signature does not verify that the returns are genuine, that any named strategy '
    + 'or fund exists, or that the figures reflect real trading; the return frequency, the number of '
    + 'strategies tried and fields under "asserted" are supplied by the issuer and are not independently '
    + 'verified. It does not verify whether the issuer had already seen this result, had used the final 35% '
    + 'when developing the strategy, had chosen the dates to suit it, or had audited other versions before '
    + 'asking for this report. The issuer paid OverfitGuard for the service that produced it. OverfitGuard '
    + 'expresses no opinion, rating, endorsement, or investment advice, and intends no reliance by any '
    + 'allocator, investor, or other third party, who must independently verify the underlying track record.',
  5: 'This Ed25519 signature certifies only that OverfitGuard re-ran the stated computation '
    + '(Deflated Sharpe Ratio, with the final 35% of the record scored separately) on a return series the '
    + 'issuer submitted, and obtained the stated results. The commitment is a fingerprint of that whole '
    + 'series with the date of each return, its frequency and the number of strategies tried. Sharpe ratios are annualized at the stated '
    + 'periods per year. The signature does not verify that the returns are genuine or complete, or that none were changed or left out '
    + 'before the issuer submitted them, that any named strategy '
    + 'or fund exists, or that the figures reflect real trading; the return frequency, the number of '
    + 'strategies tried and fields under "asserted" are supplied by the issuer and are not independently '
    + 'verified. It does not verify whether the issuer had already seen this result, had used the final 35% '
    + 'when developing the strategy, had chosen the dates to suit it, or had audited other versions before '
    + 'asking for this report. The issuer paid OverfitGuard for the service that produced it. OverfitGuard '
    + 'expresses no opinion, rating, endorsement, or investment advice, and intends no reliance by any '
    + 'allocator, investor, or other third party, who must independently verify the underlying track record.',
  6: 'This Ed25519 signature certifies only that OverfitGuard re-ran the stated computation '
    + '(Deflated Sharpe Ratio, with the last part of the record, 35% but never fewer than 30 returns, scored separately) on a return series the '
    + 'issuer submitted, and obtained the stated results. The commitment is a fingerprint of that whole '
    + 'series with the date of each return, its frequency and the number of strategies tried. Sharpe ratios are annualized at the stated '
    + 'periods per year. They are measured against zero: no interest rate or benchmark was taken off. The signature does not verify that the returns are genuine or complete, or that none were changed or left out '
    + 'before the issuer submitted them, that any named strategy '
    + 'or fund exists, or that the figures reflect real trading; the return frequency, the number of '
    + 'strategies tried and fields under "asserted" are supplied by the issuer and are not independently '
    + 'verified. It does not verify whether the issuer had already seen this result, had used that last part '
    + 'when developing the strategy, had chosen the dates to suit it, or had audited other versions before '
    + 'asking for this report. The issuer paid OverfitGuard for the service that produced it. OverfitGuard '
    + 'expresses no opinion, rating, endorsement, or investment advice, and intends no reliance by any '
    + 'allocator, investor, or other third party, who must independently verify the underlying track record.',
};
export function scopeForVersion(v) {
  return SCOPE_BY_VERSION[v] || null;
}

// Only an unambiguous out-of-sample pass may be attested. Other verdicts (decay, overfit,
// inconclusive, fail) are not something a manager should be able to stamp "Verified" on.
export const ATTESTABLE_VERDICTS = new Set(['LIKELY_REAL']);
export function isAttestableVerdict(v) {
  return typeof v === 'string' && ATTESTABLE_VERDICTS.has(v);
}

const low = (e) => String(e).toLowerCase();
const HEX64 = /^[0-9a-f]{64}$/i;

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlToBuf(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/** Deterministic JSON with recursively sorted object keys — the exact bytes we sign and re-verify. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** Validate + coerce the client's issue request. Returns {verdict, metrics, commitment} or null. */
export function sanitizeAttestInput(raw = {}) {
  const num = (x) => (x == null || !isFinite(Number(x)) ? null : Number(x));
  const int = (x) => (x == null || !isFinite(Number(x)) ? null : Math.trunc(Number(x)));
  const verdict = typeof raw.verdict === 'string' && raw.verdict.trim() ? raw.verdict.slice(0, 64) : null;
  const commitment = typeof raw.commitment === 'string' && HEX64.test(raw.commitment) ? raw.commitment.toLowerCase() : null;
  if (!verdict || !commitment) return null;
  return {
    verdict,
    commitment,
    metrics: {
      dsr: num(raw.dsr),
      in_sharpe: num(raw.in_sharpe),
      oos_sharpe: num(raw.oos_sharpe),
      n_periods: int(raw.n_periods),
      n_trials: int(raw.n_trials),
    },
  };
}

/**
 * Validate + coerce the issuer-asserted metadata (strategy/fund identity + track-record dates). These
 * are the ISSUER's own claims — we bind them so they can't be altered after signing, but we do not
 * verify them, and the `scope` statement + the `asserted` key name say so. Returns a normalized
 * {subject, period_start, period_end} or null when nothing usable was supplied (→ anonymous report).
 */
export function sanitizeAsserted(raw = {}) {
  const str = (x, max) => {
    if (typeof x !== 'string') return null;
    const s = x.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    return s || null;
  };
  const date = (x) => {
    if (typeof x !== 'string') return null;
    const s = x.trim().slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
  };
  const subject = str(raw.subject, 120);
  let period_start = date(raw.period_start);
  let period_end = date(raw.period_end);
  // Keep the period coherent: if both present and reversed, swap rather than sign nonsense.
  if (period_start && period_end && period_start > period_end) {
    const t = period_start; period_start = period_end; period_end = t;
  }
  if (!subject && !period_start && !period_end) return null;
  return { subject, period_start, period_end };
}

function assertedBlock(asserted) {
  if (!asserted) return null;
  const subject = asserted.subject ?? null;
  const period_start = asserted.period_start ?? null;
  const period_end = asserted.period_end ?? null;
  const days = Array.isArray(asserted.days) && asserted.days.length ? { days: asserted.days } : {};      // version 4: what the issuer said about days without trading
  const submitted = asserted.submitted ? { submitted: asserted.submitted } : {};      // from version 5: see checkSubmission in recompute.mjs
  if (!subject && !period_start && !period_end) return null;
  return { subject, period_start, period_end, ...days, ...submitted };
}

/** The canonical PUBLIC attestation record — what gets signed and what the verify page re-checks.
 *  Deliberately contains NO email / PII. From v2 it carries a signed `scope` statement and, when the
 *  issuer supplied them, an `asserted` block of their own (unverified) identity/date claims. */
export function attestationRecord({ v = ATTESTATION_VERSION, id, verdict, metrics = {}, commitment, asserted, issued_at, key_id, notes }) {
  const rec = {
    v,
    id,
    verdict,
    metrics: {
      dsr: metrics.dsr ?? null,
      in_sharpe: metrics.in_sharpe ?? null,
      oos_sharpe: metrics.oos_sharpe ?? null,
      n_periods: metrics.n_periods ?? null,
      n_trials: metrics.n_trials ?? null,
    },
    commitment,
    issued_at,
    key_id,
  };
  if (v >= 3) rec.metrics.periods_per_year = metrics.periods_per_year ?? null;
  if (v >= 6) { rec.metrics.n_last = metrics.n_last ?? null; if (Array.isArray(notes) && notes.length) rec.notes = notes; }
  const block = assertedBlock(asserted);
  if (block) rec.asserted = block;
  const scope = scopeForVersion(v);
  if (scope) rec.scope = scope;
  return rec;
}

/** Rebuild the public record from a flat stored row (drops email + signature). Reconstructs the exact
 *  record for the row's version, so it matches the canonical bytes that were signed. */
export function recordFromRow(row = {}) {
  // What was signed is the truth: the other columns are copies that could differ from it.
  if (row.canonical) { try { return JSON.parse(row.canonical); } catch { /* rebuilt below */ } }
  const v = Number(row.v) || 1;
  const asserted = sanitizeAsserted({
    subject: row.subject, period_start: row.period_start, period_end: row.period_end,
  });
  return attestationRecord({
    v,
    id: row.id,
    verdict: row.verdict,
    metrics: {
      dsr: row.dsr, in_sharpe: row.in_sharpe, oos_sharpe: row.oos_sharpe,
      n_periods: row.n_periods, n_trials: row.n_trials, periods_per_year: row.periods_per_year,
    },
    commitment: row.commitment,
    asserted,
    issued_at: row.issued_at,
    key_id: row.key_id,
  });
}

export function makeAttestationId() {
  return 'og_' + crypto.randomBytes(16).toString('hex');
}

/** Sign a record's canonical bytes with an Ed25519 private key → base64url signature. */
export function signRecord(record, privateKey) {
  const data = Buffer.from(canonicalJson(record), 'utf8');
  return b64url(crypto.sign(null, data, privateKey));
}

/** Verify a record's base64url signature against an Ed25519 public key. */
export function verifyRecord(record, signatureB64url, publicKey) {
  return verifyCanonical(canonicalJson(record), signatureB64url, publicKey);
}

/** Verify a base64url signature against the EXACT canonical bytes that were signed. Preferred for
 *  stored attestations, so verification never depends on how a DB round-trips doubles or timestamps. */
export function verifyCanonical(canonical, signatureB64url, publicKey) {
  try {
    return crypto.verify(null, Buffer.from(String(canonical), 'utf8'), publicKey, b64urlToBuf(signatureB64url));
  } catch {
    return false;
  }
}

/** When the timestamping service says it stamped the record: the first GeneralizedTime in its token. ISO string or null. */
export function tokenTime(token) {
  const m = /\x18[\x0d-\x17](\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z/.exec(Buffer.from(String(token || ''), 'base64').toString('latin1'));
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

/** Generate a fresh Ed25519 keypair as PEM strings (used by the key-provisioning step and tests). */
export function generateSigningKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

/**
 * Load the signing key from env. Accepts a PKCS#8 PEM in ATTEST_SIGNING_KEY, either literally (with
 * real newlines) or base64-encoded (how it's easiest to store as one env line). Returns
 * { privateKey, keyId } or null when unconfigured — the handler then reports "not configured"
 * rather than crashing.
 */
export function signingKeyFromEnv(env = process.env) {
  const raw = env.ATTEST_SIGNING_KEY;
  const keyId = env.ATTEST_KEY_ID || 'k1';
  if (!raw) return null;
  let pem = raw;
  if (!/-----BEGIN/.test(pem)) {
    try { pem = Buffer.from(raw, 'base64').toString('utf8'); } catch { return null; }
  }
  try {
    return { privateKey: crypto.createPrivateKey(pem), keyId };
  } catch {
    return null;
  }
}

/**
 * The public keys attestations may be verified against, as { keyId: pemString }. The active key is
 * ATTEST_KEY_ID → ATTEST_PUBLIC_KEY; retired keys can be added via ATTEST_PUBLIC_KEYS (a JSON map),
 * so attestations signed by an old key still verify after rotation.
 */
export function publicKeysFromEnv(env = process.env) {
  const keys = {};
  if (env.ATTEST_KEY_ID && env.ATTEST_PUBLIC_KEY) keys[env.ATTEST_KEY_ID] = env.ATTEST_PUBLIC_KEY;
  if (env.ATTEST_PUBLIC_KEYS) {
    try {
      const extra = JSON.parse(env.ATTEST_PUBLIC_KEYS);
      if (extra && typeof extra === 'object') Object.assign(keys, extra);
    } catch { /* ignore malformed override */ }
  }
  return keys;
}

/** Resolve a crypto public key object for a given key id, or null if unknown/invalid. */
export function publicKeyForKeyId(keyId, env = process.env) {
  const pem = publicKeysFromEnv(env)[keyId];
  if (!pem) return null;
  try { return crypto.createPublicKey(pem); } catch { return null; }
}

/**
 * The SHA-256 fingerprint of a public key, over its DER-encoded SubjectPublicKeyInfo (SPKI) — the
 * conventional key fingerprint, independent of PEM whitespace and reproducible with stock tools:
 *   openssl pkey -pubin -in key.pem -pubout -outform DER | openssl dgst -sha256
 * This is what a verifier cross-checks against the copy we publish out-of-origin (the KEYS file in the
 * public git repo), so a substituted key is detectable.
 */
export function publicKeyFingerprint(pem) {
  try {
    const der = crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' });
    return crypto.createHash('sha256').update(der).digest('hex');
  } catch {
    return null;
  }
}

/** { key_id: sha256-spki-hex } for every published key. */
export function keyFingerprintsFromEnv(env = process.env) {
  const out = {};
  for (const [id, pem] of Object.entries(publicKeysFromEnv(env))) {
    const fp = publicKeyFingerprint(pem);
    if (fp) out[id] = fp;
  }
  return out;
}

// ---- Stores ---------------------------------------------------------------------------------

const SELECT_COLS = 'id,created_at,verdict,dsr,in_sharpe,oos_sharpe,n_periods,n_trials,'
  + 'commitment,signature,key_id,issued_at,canonical,v,subject,period_start,period_end,'
  + 'timestamp,timestamp_tsa,periods_per_year';

export class MemoryAttestationStore {
  constructor() { this.byId = new Map(); this.byEmail = new Map(); }
  async create(record) {
    const stored = { ...record, created_at: record.created_at || new Date().toISOString() };
    this.byId.set(stored.id, stored);
    const k = low(stored.email);
    const arr = this.byEmail.get(k) || [];
    arr.unshift(stored);
    this.byEmail.set(k, arr);
    return stored;
  }
  async getById(id) { return this.byId.get(id) || null; }
  async listByEmail(email, limit = 50) { return (this.byEmail.get(low(email)) || []).slice(0, limit); }
  /** Every attestation (public transparency log). Order doesn't matter — buildLog re-sorts. */
  async listAll(limit = 1000) { return [...this.byId.values()].slice(0, limit); }
}

/**
 * Production store (Supabase PostgREST, service-role key — bypasses RLS).
 * Table (RLS on, no policies — only the service role reaches it):
 *   create table attestations (
 *     id text primary key, email text not null, created_at timestamptz default now(),
 *     verdict text not null, dsr double precision, in_sharpe double precision,
 *     oos_sharpe double precision, n_periods integer, n_trials integer,
 *     commitment text not null, signature text not null, key_id text not null,
 *     issued_at timestamptz not null, canonical text,
 *     v integer not null default 1,              -- attestation version (2 = scope + asserted block)
 *     periods_per_year integer,                  -- from v3
 *     subject text, period_start date, period_end date);  -- issuer-asserted, unverified
 */
export class SupabaseAttestationStore {
  constructor({ url, serviceKey, table = 'attestations', fetchImpl } = {}) {
    if (!url || !serviceKey) throw new Error('SupabaseAttestationStore requires url and serviceKey');
    this.url = url.replace(/\/+$/, '');
    this.key = serviceKey;
    this.table = table;
    this.fetch = fetchImpl || timedFetch;
  }
  _headers(extra = {}) {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', ...extra };
  }
  async create(record) {
    const r = await this.fetch(`${this.url}/rest/v1/${this.table}`, {
      method: 'POST',
      headers: this._headers({ Prefer: 'return=minimal' }),
      body: JSON.stringify(record),
    });
    if (!r.ok) throw new Error(`supabase attestation create failed: ${r.status}`);
    return record;
  }
  async getById(id) {
    const u = `${this.url}/rest/v1/${this.table}?id=eq.${encodeURIComponent(id)}`
      + `&select=${SELECT_COLS}&limit=1`;
    const r = await this.fetch(u, { headers: this._headers() });
    if (!r.ok) throw new Error(`supabase attestation get failed: ${r.status}`);
    const rows = await r.json();
    return rows[0] || null;
  }
  async listByEmail(email, limit = 50) {
    const u = `${this.url}/rest/v1/${this.table}?email=eq.${encodeURIComponent(low(email))}`
      + `&select=${SELECT_COLS}&order=created_at.desc&limit=${limit}`;
    const r = await this.fetch(u, { headers: this._headers() });
    if (!r.ok) throw new Error(`supabase attestation list failed: ${r.status}`);
    return await r.json();
  }
  /** Every attestation, public columns only (no email), for the transparency log. Ordered oldest-first
   *  so the chain is stable; buildLog re-sorts defensively anyway. */
  async listAll(limit = 1000) {
    const all = [];
    while (all.length < limit) {                 // the database gives at most 1,000 rows at a time
      const n = Math.min(1000, limit - all.length), u = `${this.url}/rest/v1/${this.table}`
        + `?select=${SELECT_COLS}&order=created_at.asc,id.asc&limit=${n}&offset=${all.length}`;
      const r = await this.fetch(u, { headers: this._headers() });
      if (!r.ok) throw new Error(`supabase attestation listAll failed: ${r.status}`);
      const l = await r.json(); all.push(...l); if (l.length < n) break;
    }
    return all;
  }
}

export const attestationStoreConfigured = (env = process.env) => !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY);
export function attestationStoreFromEnv(env = process.env) {
  if (attestationStoreConfigured(env)) {
    return new SupabaseAttestationStore({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY });
  }
  return new MemoryAttestationStore();
}
