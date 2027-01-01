// POST /api/lead — receive a question from /for-managers and persist it to
// Supabase, then (best-effort) email the owner. Obeloro's contact form uses it too. Public (no auth): prospects aren't signed in.
// Hardened like /api/log-client-error: small body cap, strict field allow-list + length caps,
// and a honeypot. Unlike the error logger, this returns a real success/failure to the client so
// the form can confirm — a prospect needs to know their request went through.
import { sanitizeLeadPayload, insertLead, notifyLead } from './_lib/lead.mjs';
import { brandOf } from './_lib/brand.mjs';
import { deliver, emailLimit, emailsToday, SHARE } from './_lib/email.mjs';
import { messageReceived } from './_lib/letters.mjs';
import { dbFrom } from './_lib/db.mjs';
import { allowVisitor, countRecent, leadDecision } from './_lib/ratelimit.mjs';
import { emailHash, inboxOf } from './_lib/signin.mjs';

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } };

async function readJson(req) {
  if (req.body != null && typeof req.body === 'object') return req.body; // platform pre-parsed
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 16 * 1024) return null; // oversized — drop
    chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return null; }
}

/**
 * @param deps - test injection: { env, body, insert, notify, count } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const env = deps.env || process.env;
  const raw = deps.body !== undefined ? deps.body : await readJson(req);
  if (raw == null) return res.status(400).json({ error: 'bad_request' });

  const decision = sanitizeLeadPayload(raw);
  if (decision.spam) return res.status(200).json({ ok: true });       // silently accept bots
  if (decision.error) return res.status(400).json({ error: decision.error });

  const url = env.SUPABASE_URL, serviceKey = env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) {
    console.error('[lead] not configured: SUPABASE_URL / SUPABASE_SERVICE_KEY missing');
    return res.status(503).json({ error: 'not_configured' });
  }

  const email_hash = emailHash(inboxOf(decision.row.email), serviceKey);
  if (!(await allowVisitor({ db: deps.db || dbFrom(env, deps.fetchImpl), env, req, kind: 'lead', email_hash }))) return res.status(429).json({ error: 'rate_limited' });
  // Abuse ceiling (see _lib/ratelimit.mjs). Fails open: a lookup failure never blocks a prospect.
  const count = deps.count || countRecent;
  const [sameEmail, total, sameInbox, sent] = await Promise.all([
    count({ url, serviceKey, table: 'leads', minutes: 60, eq: { email: decision.row.email } }),
    count({ url, serviceKey, table: 'leads', minutes: 60 }),
    count({ url, serviceKey, table: 'signin_requests', minutes: 60, eq: { kind: 'lead', email_hash }, fetchImpl: deps.fetchImpl }),       // this message is one of them
    emailsToday({ env, count, fetchImpl: deps.fetchImpl }),
  ]);
  const limit = leadDecision({ sameEmail, total });
  if (!limit.allow) return res.status(429).json({ error: 'rate_limited' });

  try {
    const insert = deps.insert || insertLead;
    await insert({ url, serviceKey, row: decision.row });
  } catch (e) {
    // Log loudly: a silent failure here means real prospects see an error and we never know.
    // (No PII in the log line — only the error message, e.g. "supabase insert failed: 401".)
    console.error('[lead] store failed:', e && e.message ? e.message : String(e));
    return res.status(502).json({ error: 'store_failed' });           // let the client retry
  }

  // Best-effort notification — must never fail the request. Messages are kept in `leads` in any case, and shown to the owner on /admin:
  // a flood of them must not use up the day's emails, which customers need to sign in.
  const share = (s) => sent == null || sent < emailLimit(env) * s;
  if (limit.notify && share(SHARE.stranger)) {
    try { await (deps.notify || notifyLead)({ env, row: decision.row, brand: brandOf(req), fetchImpl: deps.fetchImpl }); } catch { /* ignore */ }
    // Tell the sender it arrived. Only once an hour per address, not at all when we can't count, and nothing they typed is repeated back.
    if (env.RESEND_API_KEY && sameEmail === 0 && !(sameInbox > 1) && share(SHARE.confirm)) try { await (deps.confirm || ((m) => deliver(env, { fetchImpl: deps.fetchImpl, ...m })))({ kind: 'message received', to: decision.row.email, ...messageReceived({ brand: brandOf(req) }) }); } catch { /* ignore */ }
  }

  return res.status(200).json({ ok: true });
}
