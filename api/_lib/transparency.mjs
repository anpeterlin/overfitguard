// Public transparency log of issued Verified Reports.
//
// Every attestation OverfitGuard signs is listed publicly here. The list is published as a
// HASH CHAIN: each entry is hashed together with the one before it, so anyone can recompute the head from the
// published entries. On its own that shows only that the list agrees with its own head: we could rebuild both.
// The head is SIGNED, so whoever kept an earlier one can prove a later rewrite.
//
// This is a hash chain, NOT a Merkle tree / Rekor-style log — we claim exactly what it provides: a
// self-consistent, signed list. Completeness rests on us, or on someone who kept an earlier head. No PII is ever included:
// entries carry only what is already public on /verify (id, verdict, issued_at, key id, commitment, and
// any issuer-asserted subject) — never the owner's email, the signature's private half, or raw returns.
//
// No runtime dependencies — Node's built-in crypto does SHA-256 and Ed25519.
import crypto from 'node:crypto';
import { canonicalJson, recordFromRow } from './attest.mjs';

export const LOG_VERSION = 1;
// Domain-separation seed for the chain's genesis hash. Changing it would change every head, so it is
// fixed and published; a verifier uses this exact string.
export const LOG_SEED = 'overfitguard-transparency-log-v1';

const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The leaf hash for one row: SHA-256 of the EXACT canonical bytes that were signed (immune to DB
 *  round-tripping of doubles/timestamps), falling back to a reconstruction for any legacy row. */
export function leafHash(row = {}) {
  const canonical = (row.canonical != null && row.canonical !== '')
    ? row.canonical
    : canonicalJson(recordFromRow(row));
  return sha256hex(canonical);
}

/** Public, non-PII summary of one attestation row for the log listing. */
export function publicLogEntry(row = {}) {
  const rec = recordFromRow(row); // drops email + signature by construction
  return {
    id: rec.id,
    verdict: rec.verdict,
    issued_at: rec.issued_at,
    key_id: rec.key_id,
    commitment: rec.commitment,
    canonical: row.canonical || canonicalJson(rec),          // what was signed, so a reader can hash it and compare what the page shows
    subject: (rec.asserted && rec.asserted.subject) || null, // issuer-asserted, already public on /verify
    leaf: leafHash(row),
  };
}

/** The order in which reports were saved, so a new one always goes last and an earlier head stays in the chain. */
function orderRows(rows) {
  return [...rows].sort((a, b) => {
    const ta = String(a.created_at || a.issued_at || ''), tb = String(b.created_at || b.issued_at || '');
    if (ta !== tb) return ta < tb ? -1 : 1;
    const ia = String(a.id || ''), ib = String(b.id || '');
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
}

/**
 * Build the tamper-evident hash chain over all rows. The head covers EVERY returned entry:
 *   h_0 = SHA256(seed);  h_i = SHA256(h_{i-1} || leaf_i);  head = h_n.
 * Returns { log_version, seed, alg, count, head, entries:[{seq, ...publicLogEntry, chain}] }.
 */
export function buildLog(rows = [], { seed = LOG_SEED } = {}) {
  const ordered = orderRows(rows);
  const entries = [];
  let running = sha256hex(seed);
  for (const row of ordered) {
    const e = publicLogEntry(row);
    running = sha256hex(running + e.leaf);
    e.seq = entries.length;
    e.chain = running;
    entries.push(e);
  }
  return { log_version: LOG_VERSION, seed, alg: 'sha256-chain', count: entries.length, head: running, entries };
}

/** The canonical checkpoint record that gets signed (authenticity + a point-in-time anchor for the head). */
export function checkpointRecord({ count, head, generated_at, key_id }) {
  return { count, generated_at, head, key_id, log_version: LOG_VERSION };
}

/** Sign a checkpoint's canonical bytes with an Ed25519 private key → base64url signature. */
export function signCheckpoint(checkpoint, privateKey) {
  const data = Buffer.from(canonicalJson(checkpoint), 'utf8');
  return b64url(crypto.sign(null, data, privateKey));
}
