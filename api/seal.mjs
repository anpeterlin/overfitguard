// /api/seal: seals for the paid backtest support file (see _lib/supportfile.mjs).
//   GET  ?id=sf_…   public: is this seal ours? Returns the signed record, the signature and the outside timestamp.
//   GET  ?offer=1   public: is the file on sale, and for how much?
//   GET             signed in: my purchases and the files saved under them
//   POST {sha256, strategy}   signed in: sign the fingerprint of a finished file
import { AWAY, callerOf } from './_lib/auth.mjs';
import { canonicalJson, publicKeyFingerprint, publicKeyForKeyId, publicKeysFromEnv, signingKeyFromEnv, signRecord, verifyCanonical } from './_lib/attest.mjs';
import { brandOf } from './_lib/brand.mjs';
import { granted, requestTimestamp, sha256Hex } from './_lib/timestamp.mjs';
import { coverageFor } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { localDay } from './_lib/letters.mjs';
import { areaOf, choosePurchase, FEE_TOOLS, FIRM_KEY, makeSealId, MAX_FILES, OBELORO_SEAL, obeloroOnSale, onSale, PRICE_CENTS, sealRecord, sealStoreConfigured, sealStoreFromEnv, SEAL_VERSION, strategyOf, TOOLS } from './_lib/supportfile.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
const day = localDay;

/** @param deps - test injection: { env, store, verify, purchases, signer, requestTimestamp, now } */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, method = (req.method || 'GET').toUpperCase();
  const q = req.query || Object.fromEntries(new URL(req.url || '/', 'http://x').searchParams);
  const obeloro = brandOf(req).key === 'obeloro', down = () => res.status(503).json({ error: 'We couldn\u2019t reach our records just now. Please try again in a minute.' });
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (method !== 'GET' && method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  if (method === 'GET' && q.offer) return res.status(200).json({ on_sale: obeloro ? obeloroOnSale(env) : onSale(env), price_cents: PRICE_CENTS });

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
      public_key: pem, fingerprint: publicKeyFingerprint(pem), timestamp: row.timestamp || null, timestamp_tsa: row.timestamp_tsa || null,
      ...(row.timestamp ? { timestamp_granted: granted(row.timestamp, sha256Hex(row.canonical)) } : {}) });       // before December 2026 a refusal could be saved as a timestamp
  }

  let who; try { who = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!who) return res.status(401).json({ error: 'unauthenticated' });
  const email = String(who.email).trim().toLowerCase(), now = deps.now ? new Date(deps.now) : new Date();
  let purchases, files, rules; const idsOf = (l) => l.flatMap((p) => [p.id, ...(p.renews || [])]);
  try {
    purchases = await (deps.purchases || ((e) => coverageFor({ env, db: dbFrom(env), email: e, nowSec: Math.floor(now / 1000) })))(email);
    [files, rules] = await Promise.all([store.listFor(email, idsOf(purchases)), store.rulesFor(idsOf(purchases))]);        // what a colleague saved also counts towards the purchase
  } catch (e) { console.error('seal: lookup failed', e && e.message); return down(); }

  if (method === 'GET') {
    return res.status(200).json({ email, purchases: purchases.map((p) => ({ until: day(p.until), strategy: strategyOf(p, rules), covers: p.covers || ['strategy', 'fees'] })),
      files: files.filter((f) => f.email === email).map((f) => ({ id: f.id, sha256: f.sha256, issued_at: f.issued_at, strategy: f.strategy_key })) });
  }

  let b = {}; try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}; } catch { /* refused below */ }
  if (!HEX64.test(b.sha256) || !HEX64.test(b.strategy)) return res.status(400).json({ error: 'a file fingerprint and a strategy key are required' });
  const area = areaOf(b.strategy); if (TOOLS.includes(b.tool) && FEE_TOOLS.includes(b.tool) !== (area === 'fees')) return res.status(400).json({ error: 'this file and this key don\u2019t belong together' });
  const fit = purchases.filter((p) => !p.covers || p.covers.includes(area)).length > 0;
  const none = () => res.status(402).json({ error: fit ? 'Your purchase covers a different strategy. Each strategy needs its own.' : !purchases.length ? 'no purchase' : area === 'fees' ? 'Your Adviser toolkit covers the strategy tools. Fee files need the Obeloro toolkit, at www.obeloro.com.' : 'Your Obeloro toolkit covers the fee tools. Strategy files need the Adviser toolkit, at www.overfitguard.com.', other: fit });
  let p = choosePurchase(purchases, rules, b.strategy); if (!p) return none();
  let saved; try { saved = await store.countFor(p.id); } catch { return down(); }
  if (saved >= MAX_FILES) return res.status(429).json({ error: 'This purchase has reached its file limit. Write to support@overfitguard.com.' });
  const signer = deps.signer || signingKeyFromEnv(env);
  if (!signer) return res.status(503).json({ error: 'signing is not configured' });

  // The first file for a strategy ties the purchase to it. Someone else at the firm may have done that a moment ago: then look again.
  try {
    for (let i = 0; b.strategy !== FIRM_KEY && strategyOf(p, rules) === null; i++) {
      if (await store.bind(p.id, b.strategy)) break;
      rules = await store.rulesFor(idsOf(purchases)); p = choosePurchase(purchases, rules, b.strategy); if (!p || i > 5) return none();
    }
  } catch (e) { console.error('seal: rule failed', e && e.message); return down(); }

  const record = sealRecord({ id: makeSealId(), sha256: b.sha256, issued_at: now.toISOString(), key_id: signer.keyId, v: obeloro ? OBELORO_SEAL : SEAL_VERSION });
  const canonical = canonicalJson(record), signature = signRecord(record, signer.privateKey);
  let ts = null;                                                    // an outside clock's word for the date; never blocks a save
  try { ts = await (deps.requestTimestamp || requestTimestamp)(sha256Hex(canonical), env.ATTEST_TSAS ? { tsas: env.ATTEST_TSAS.split(',').map((s) => s.trim()).filter(Boolean) } : {}); } catch { ts = null; }
  try {
    await store.create({ id: record.id, email, purchase_id: p.id, strategy_key: b.strategy, sha256: b.sha256, issued_at: record.issued_at, key_id: record.key_id,
      canonical, signature, timestamp: ts ? ts.token : null, timestamp_tsa: ts ? ts.tsa : null, tool: TOOLS.includes(b.tool) ? b.tool : null });
  } catch { return down(); }
  return res.status(200).json({ seal: record, signature, timestamp: ts ? ts.token : null, timestamp_tsa: ts ? ts.tsa : null, until: day(p.until) });
}
