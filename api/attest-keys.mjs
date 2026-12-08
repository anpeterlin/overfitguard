// /api/attest-keys — PUBLIC. Returns the Ed25519 public keys OverfitGuard signs Verified Reports
// with, as { keys: { key_id: pem, ... } }, so anyone can verify an attestation independently (and so
// a rotated-away key stays available to verify older reports). No secrets are exposed — public keys
// only.
// Key transparency: the same keys and their SHA-256 (SPKI) fingerprints are committed out-of-origin to
// the public git repo (`transparency.source`). That endpoint and this one have different, independently
// witnessed trust roots (the repo's commit history is archived by third parties), so a verifier who
// compares the two detects any key substitution by a compromised server. `fingerprints` makes the
// cross-check a hash comparison rather than a byte-for-byte PEM diff.
import { publicKeysFromEnv, keyFingerprintsFromEnv } from './_lib/attest.mjs';

// The out-of-origin copy lives here; the anchor is the repo's commit history (+ its archives), not this
// URL. Overridable via env for forks/self-hosting.
const KEYS_SOURCE = 'https://github.com/anpeterlin/overfitguard/blob/main/.well-known/attest-keys.json';

export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  if (res.setHeader) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=300');
  }
  if ((req.method || 'GET').toUpperCase() !== 'GET') {
    return res.status(405).json({ error: 'method not allowed' });
  }
  const keys = publicKeysFromEnv(env);
  // Label each key so a verifier can tell a production signing key from a sample/demo one.
  const key_kinds = {};
  for (const id of Object.keys(keys)) key_kinds[id] = /^demo/i.test(id) ? 'sample' : 'production';
  return res.status(200).json({
    algorithm: 'Ed25519',
    keys,
    key_kinds,
    fingerprint_alg: 'sha256-spki',
    fingerprints: keyFingerprintsFromEnv(env),
    transparency: {
      source: env.ATTEST_KEYS_SOURCE || KEYS_SOURCE,
      note: 'Cross-check these fingerprints against the out-of-origin copy committed to the public repo; a mismatch means the key was substituted.',
    },
  });
}
