// GET /api/health: is the service up? With ?deep=1 it also asks the database and Stripe, and checks that the daily job
// ran. Answers only yes or no for each part. UptimeRobot looks for "ok":true.
import { canonicalJson, publicKeyForKeyId, signingKeyFromEnv, signRecord, verifyCanonical } from './_lib/attest.mjs';
import { stripeGet } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { missingSettings } from './_lib/overview.mjs';
import { onSale } from './_lib/supportfile.mjs';

/** A seal nobody can check is worthless, so sign something and check it with the key we publish. */
function sealsWork(env) {
  try { const s = signingKeyFromEnv(env), r = { test: 'health' }; return !!s && verifyCanonical(canonicalJson(r), signRecord(r, s.privateKey), publicKeyForKeyId(s.keyId, env)); } catch { return false; }
}

let last = null;                                    // one real look a minute, however often it is called
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, q = req.query || Object.fromEntries(new URL(req.url || '/', 'http://x').searchParams), now = deps.now || Date.now();
  if (!q.deep) return res.status(200).json({ ok: true, service: 'overfitguard-backend' });
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (!deps.env && last && now - last.at < 60000) return res.status(last.parts.ok ? 200 : 503).json(last.parts);
  const yes = (p) => Promise.resolve(p).then((v) => v !== false, () => false), db = dbFrom(env, deps.fetchImpl);
  const [database, stripe] = await Promise.all([
    yes(db ? db.select('renewal_notices', { select: 'key', key: 'like.ran:*', order: 'key.desc', limit: '1' }) : false).then(async (ok) => ({ ok, ran: ok ? (await db.select('renewal_notices', { select: 'key', key: 'like.ran:*', order: 'key.desc', limit: '1' }).catch(() => []))[0]?.key?.slice(4) : null })),
    yes(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_SUPPORT_FILE ? stripeGet(env.STRIPE_SECRET_KEY, `/prices/${encodeURIComponent(env.STRIPE_PRICE_SUPPORT_FILE)}`, '', deps.fetchImpl).then((p) => p.active === true) : false)]);
  const parts = { database: database.ok, payments: stripe, on_sale: onSale(env), settings: missingSettings(env).length === 0, seals: sealsWork(env), daily_job: !!database.ran && now - Date.parse(`${database.ran}T15:17:00Z`) < 50 * 3600 * 1000 };
  const out = { ok: Object.values(parts).every(Boolean), ...parts }; if (!deps.env) last = { at: now, parts: out };
  return res.status(out.ok ? 200 : 503).json(out);
}
