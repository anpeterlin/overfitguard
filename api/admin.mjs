// /api/admin: the owner's view of the business. Everything is read from Stripe and our own tables, so there is
// nothing to keep in step by hand. Only addresses in ADMIN_EMAILS, signed in by emailed code or link, may call it.
//   GET                                      everything the admin page shows
//   POST {action:'grant', email, months, note}   give free Adviser toolkit access
//   POST {action:'revoke', id}                   take it back
import { jwksUrlFor, verifySupabaseJwt } from './_lib/auth.mjs';
import { dbFrom } from './_lib/db.mjs';
import { overview } from './_lib/overview.mjs';
import { addMonths } from './_lib/entitlements.mjs';
import { cleanEmail } from './_lib/signin.mjs';

const admins = (env) => String(env.ADMIN_EMAILS || 'support@overfitguard.com').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
/** The address must be listed, and the sign-in must have come through that inbox: never a password. */
export function isAdmin(env, who) {
  const how = Array.isArray(who?.amr) ? who.amr.map((a) => (typeof a === 'string' ? a : a?.method)) : [];
  return !!who?.email && admins(env).includes(String(who.email).trim().toLowerCase()) && how.length > 0 && how.every((m) => ['otp', 'magiclink', 'email', 'token_refresh'].includes(m));
}

/** @param deps - test injection: { env, verify, fetchImpl, db, now } */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, method = (req.method || 'GET').toUpperCase(), now = deps.now || Date.now();
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (method !== 'GET' && method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const h = req.headers.authorization || req.headers.Authorization || '';
  const who = await (deps.verify || ((t) => verifySupabaseJwt(t, { jwksUrl: jwksUrlFor(env.SUPABASE_URL) })))(h.startsWith('Bearer ') ? h.slice(7) : null).catch(() => null);
  if (!who || !who.email) return res.status(401).json({ error: 'unauthenticated' });
  if (!isAdmin(env, who)) return res.status(403).json({ error: 'This page is for the owner of OverfitGuard.' });
  const db = deps.db || dbFrom(env, deps.fetchImpl);
  if (!db) return res.status(503).json({ error: 'not configured' });
  try {
    if (method === 'GET') return res.status(200).json(await overview({ env, db, now, fetchImpl: deps.fetchImpl }));
    let b = {}; try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}; } catch { /* refused below */ }
    if (b.action === 'grant') {
      const email = cleanEmail(b.email), months = Number(b.months); if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
      if (!Number.isInteger(months) || months < 1 || months > 24) return res.status(400).json({ error: 'Choose 1 to 24 months.' });
      await db.insert('toolkit_grants', { email, until: new Date(addMonths(Math.floor(now / 1000), months) * 1000).toISOString(), note: String(b.note || '').slice(0, 200) || null });
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'revoke') { if (!/^grant_[0-9a-f]{32}$/.test(b.id)) return res.status(400).json({ error: 'unknown grant' }); await db.update('toolkit_grants', { id: `eq.${b.id}` }, { until: new Date(now).toISOString() }); return res.status(200).json({ ok: true }); }
    return res.status(400).json({ error: 'unknown action' });
  } catch (e) { console.error('admin:', e && e.message); return res.status(503).json({ error: `Couldn\u2019t load this: ${e && e.message}` }); }
}
