// /api/transparency — PUBLIC, unauthenticated. The complete, tamper-evident log of every Verified
// Report OverfitGuard has signed.
//   GET /api/transparency
// Returns the full list of issued attestations (public summary fields only — never email or raw
// returns), a SHA-256 hash chain over them (so anyone can recompute the head and confirm nothing was
// altered, removed, or reordered), and a signed checkpoint of the current head (so a reader can confirm
// the log is genuinely ours and anchor it for later comparison). See web/transparency.html for the
// human page and the verify-it-yourself recipe.
import {
  attestationStoreConfigured, attestationStoreFromEnv, publicKeyFingerprint, publicKeysFromEnv, signingKeyFromEnv,
} from './_lib/attest.mjs';
import { buildLog, checkpointRecord, signCheckpoint } from './_lib/transparency.mjs';

// Out-of-origin copy of the signing keys (see KEYS.md); lets a verifier cross-check the checkpoint key.
const KEYS_SOURCE = 'https://github.com/anpeterlin/overfitguard/blob/main/.well-known/attest-keys.json';
const MAX_ENTRIES = 20000;

/**
 * @param deps - test injection: { env, store, signer, now } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  if (res.setHeader) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=60');
  }
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET') return res.status(405).json({ error: 'method not allowed' });

  // An outage must never read as an answer: signing an empty log would be signed proof that we erased it.
  const unavailable = () => {
    if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'temporarily unavailable' });
  };
  if (!deps.store && !attestationStoreConfigured(env)) return unavailable();
  const store = deps.store || attestationStoreFromEnv(env);
  let rows;
  try { rows = await store.listAll(MAX_ENTRIES + 1); } catch { return unavailable(); }
  const truncated = rows.length > MAX_ENTRIES;
  if (truncated) rows = rows.slice(0, MAX_ENTRIES);

  const log = buildLog(rows);
  const generated_at = (deps.now || (() => new Date().toISOString()))();

  // Sign the checkpoint (count + head + time) so a reader knows the head is genuinely ours and can
  // anchor it. Best-effort: if no signing key is configured, the log is still fully recomputable.
  const signer = deps.signer || signingKeyFromEnv(env);
  const keyId = signer ? signer.keyId : (env.ATTEST_KEY_ID || null);
  const checkpoint = { log_version: log.log_version, count: log.count, head: log.head, generated_at, key_id: keyId, signature: null };
  if (signer) {
    checkpoint.signature = signCheckpoint(
      checkpointRecord({ count: log.count, head: log.head, generated_at, key_id: signer.keyId }),
      signer.privateKey,
    );
  }

  const publicKeyPem = keyId ? (publicKeysFromEnv(env)[keyId] || null) : null;
  return res.status(200).json({
    log_version: log.log_version,
    alg: log.alg,
    seed: log.seed,
    count: log.count,
    head: log.head,
    truncated,
    checkpoint,
    // The key the checkpoint is signed with + how to cross-check it out-of-origin.
    public_key: publicKeyPem,
    fingerprint_alg: 'sha256-spki',
    fingerprint: publicKeyPem ? publicKeyFingerprint(publicKeyPem) : null,
    keys_source: env.ATTEST_KEYS_SOURCE || KEYS_SOURCE,
    entries: log.entries,
  });
}
