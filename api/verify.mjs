// /api/verify — PUBLIC, unauthenticated verification of a Verified Report attestation.
//   GET /api/verify?id=og_<hex>
// Given an attestation id, re-checks the Ed25519 signature against the published public key and
// returns the public record (verdict + metrics + commitment + issued_at — never the owner's email),
// whether the signature is valid, and the public key + canonical bytes so a skeptic can re-verify
// independently. No account needed; this is what an allocator / LP opens from the report's link.
import {
  attestationStoreConfigured, attestationStoreFromEnv, canonicalJson, publicKeyFingerprint, publicKeysFromEnv,
  publicKeyForKeyId, recordFromRow, tokenTime, verifyCanonical,
} from './_lib/attest.mjs';
import { sha256Hex } from './_lib/timestamp.mjs';

// Out-of-origin copy of the signing keys (see KEYS.md); lets a verifier cross-check the key.
const KEYS_SOURCE = 'https://github.com/anpeterlin/overfitguard/blob/main/.well-known/attest-keys.json';

/**
 * @param deps - test injection: { env, store } (both optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  // Public read of public data — allow cross-origin so anyone can verify from anywhere.
  if (res.setHeader) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=60');
  }
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET') return res.status(405).json({ error: 'method not allowed' });

  const id = (req.query && req.query.id)
    || (req.url && new URL(req.url, 'http://x').searchParams.get('id'))
    || null;
  if (!id) return res.status(400).json({ error: 'missing id' });

  // An outage must never read as an answer: "we can't check" is not "it doesn't exist".
  const unavailable = () => {
    if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'temporarily unavailable' });
  };
  if (!deps.store && !attestationStoreConfigured(env)) return unavailable();
  const store = deps.store || attestationStoreFromEnv(env);
  let row = null;
  try { row = await store.getById(String(id)); } catch { return unavailable(); }
  if (!row) return res.status(404).json({ valid: false, error: 'attestation not found' });

  const record = recordFromRow(row);
  // Verify against the EXACT bytes we signed (stored at issue time), falling back to a reconstruction
  // for any legacy row without them. This is immune to DB double/timestamp round-trip differences.
  const canonical = (row.canonical != null && row.canonical !== '') ? row.canonical : canonicalJson(record);
  const pubKey = publicKeyForKeyId(row.key_id, env);
  if (!pubKey) return unavailable();   // only we write rows, so an unknown key is our configuration, not a forgery
  const valid = verifyCanonical(canonical, row.signature, pubKey);

  const publicKeyPem = publicKeysFromEnv(env)[row.key_id] || null;
  return res.status(200).json({
    valid,
    attestation: { ...record, created_at: row.created_at },
    signature: row.signature,
    key_id: row.key_id,
    public_key: publicKeyPem,
    // Fingerprint + out-of-origin source so a verifier can cross-check the key (detect substitution).
    fingerprint_alg: 'sha256-spki',
    fingerprint: publicKeyPem ? publicKeyFingerprint(publicKeyPem) : null,
    keys_source: env.ATTEST_KEYS_SOURCE || KEYS_SOURCE,
    // Independent RFC 3161 timestamp over the canonical bytes (null if none was captured at issue). The
    // verifier checks it offline: openssl ts -verify -digest <timestamp_digest> -in token.tsr -CAfile …
    timestamp: row.timestamp || null,
    timestamp_tsa: row.timestamp_tsa || null,
    timestamp_time: tokenTime(row.timestamp),
    timestamp_digest: row.timestamp ? sha256Hex(canonical) : null,
    canonical,
  });
}
