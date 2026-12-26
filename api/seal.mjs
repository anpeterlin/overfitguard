// /api/seal: seals for the paid backtest support file (see _lib/supportfile.mjs).
//   GET  ?id=sf_…   public: is this seal ours? Returns only the fingerprint, the date and the signature.
//   GET  ?offer=1   public: is the file on sale, and for how much?
//   GET             signed in: my purchases and the files saved under them
//   POST {sha256, strategy}   signed in: sign the fingerprint of a finished file
import { jwksUrlFor, verifySupabaseJwt } from './_lib/auth.mjs';
import { canonicalJson, publicKeyFingerprint, publicKeyForKeyId, publicKeysFromEnv, signingKeyFromEnv, signRecord, verifyCanonical } from './_lib/attest.mjs';
import { requestTimestamp, sha256Hex } from './_lib/timestamp.mjs';
import { coverageFor } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { boundTo, choosePurchase, makeSealId, MAX_FILES, onSale, PRICE_CENTS, sealRecord, sealStoreConfigured, sealStoreFromEnv, TOOLS } from './_lib/supportfile.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

/** @param deps - test injection: { env, store, verify, purchases, signer, requestTimestamp, now } */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, method = (req.method || 'GET').toUpperCase();
  const q = req.query || Object.fromEntries(new URL(req.url || '/', 'http://x').searchParams);
  const down = () => res.status(503).json({ error: 'We couldn\u2019t reach our records just now. Please try again in a minute.' });
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (method !== 'GET' && method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  if (method === 'GET' && q.offer) return res.status(200).json({ on_sale: onSale(env), price_cents: PRICE_CENTS });

  const configured = deps.store || sealStoreConfigured(env);
  if (!configured) return down();
  const store = deps.store || sealStoreFromEnv(env);

  if (method === 'GET' && q.id) {
    if (res.setHeader) res.setHeader('Access-Control-Allow-Origin', '*');
    let row; try { row = await store.getById(String(q.id)); } catch { return down(); }
    if (!row) return res.status(404).json({ valid: false, error: 'seal not found' });
    const key = publicKeyForKeyId(row.key_id, env); if (!key) return down();
    const pem = publicKeysFromEnv(env)[row.key_id];
    return res.status(200).json({ valid: verifyCanonical(row.canonical, row.signature, key), seal: JSON.parse(row.canonical), signature: row.signature,
      public_key: pem, fingerprint: publicKeyFingerprint(pem), timestamp: row.timestamp || null, timestamp_tsa: row.timestamp_tsa || null });
  }

  const h = req.headers.authorization || req.headers.Authorization || '';
  const who = await (deps.verify || ((t) => verifySupabaseJwt(t, { jwksUrl: jwksUrlFor(env.SUPABASE_URL) })))(h.startsWith('Bearer ') ? h.slice(7) : null).catch(() => null);
  if (!who || !who.email) return res.status(401).json({ error: 'unauthenticated' });
  const email = String(who.email).trim().toLowerCase(), now = deps.now ? new Date(deps.now) : new Date();
  let purchases, files;
  try {
    purchases = await (deps.purchases || ((e) => coverageFor({ env, db: dbFrom(env), email: e, nowSec: Math.floor(now / 1000) })))(email);
    files = await store.listFor(email, purchases.map((p) => p.id));        // what a colleague saved also counts towards the purchase
  } catch (e) { console.error('seal: lookup failed', e && e.message); return down(); }

  if (method === 'GET') {
    return res.status(200).json({ email, purchases: purchases.map((p) => ({ until: day(p.until), strategy: (boundTo(files, p.id)[0] || {}).strategy_key || null })),
      files: files.filter((f) => f.email === email).map((f) => ({ id: f.id, sha256: f.sha256, issued_at: f.issued_at, strategy: f.strategy_key })) });
  }

  let b = {}; try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}; } catch { /* refused below */ }
  if (!HEX64.test(b.sha256) || !HEX64.test(b.strategy)) return res.status(400).json({ error: 'a file fingerprint and a strategy key are required' });
  const p = choosePurchase(purchases, files, b.strategy);
  if (!p) return res.status(402).json({ error: purchases.length ? 'Your purchase covers a different strategy. Each strategy needs its own.' : 'no purchase', other: purchases.length > 0 });
  if (files.filter((f) => f.purchase_id === p.id).length >= MAX_FILES) return res.status(429).json({ error: 'This purchase has reached its file limit. Write to support@overfitguard.com.' });
  const signer = deps.signer || signingKeyFromEnv(env);
  if (!signer) return res.status(503).json({ error: 'signing is not configured' });

  const record = sealRecord({ id: makeSealId(), sha256: b.sha256, issued_at: now.toISOString(), key_id: signer.keyId });
  const canonical = canonicalJson(record), signature = signRecord(record, signer.privateKey);
  let ts = null;                                                    // an outside clock's word for the date; never blocks a save
  try { ts = await (deps.requestTimestamp || requestTimestamp)(sha256Hex(canonical), env.ATTEST_TSAS ? { tsas: env.ATTEST_TSAS.split(',').map((s) => s.trim()).filter(Boolean) } : {}); } catch { ts = null; }
  try {
    await store.create({ id: record.id, email, purchase_id: p.id, strategy_key: b.strategy, sha256: b.sha256, issued_at: record.issued_at, key_id: record.key_id,
      canonical, signature, timestamp: ts ? ts.token : null, timestamp_tsa: ts ? ts.tsa : null, tool: TOOLS.includes(b.tool) ? b.tool : null });
  } catch { return down(); }
  return res.status(200).json({ seal: record, signature, timestamp: ts ? ts.token : null, timestamp_tsa: ts ? ts.tsa : null, until: day(p.until) });
}
