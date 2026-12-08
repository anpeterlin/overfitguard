// /api/attest-keys — PUBLIC. Returns the Ed25519 public keys OverfitGuard signs Verified Reports
// with, as { keys: { key_id: pem, ... } }, so anyone can verify an attestation independently (and so
// a rotated-away key stays available to verify older reports). No secrets are exposed — public keys
// only.
import { publicKeysFromEnv } from './_lib/attest.mjs';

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
  return res.status(200).json({ algorithm: 'Ed25519', keys });
}
