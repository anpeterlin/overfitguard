// POST /api/email-events: Resend tells us when an email we sent bounced or was marked as spam. We mark it in email_log, so
// the owner hears about it the next morning and can reach the customer another way. Signed by Resend (the Svix scheme).
import crypto from 'node:crypto';
import { dbFrom } from './_lib/db.mjs';

export const config = { api: { bodyParser: false } };
const BAD = { 'email.bounced': 'bounced', 'email.complained': 'marked as spam', 'email.failed': 'failed', 'email.suppressed': 'not sent: this address bounced before' };

/** Pure. Signature over "id.time.body", with a secret that looks like whsec_<base64>. Older than 5 minutes is refused. */
export function signedByResend({ raw, headers = {}, secret, nowSec = Math.floor(Date.now() / 1000) }) {
  const id = headers['svix-id'], at = headers['svix-timestamp'], given = String(headers['svix-signature'] || '');
  if (!secret || !id || !/^\d+$/.test(at || '') || Math.abs(nowSec - Number(at)) > 300) return false;
  const want = crypto.createHmac('sha256', Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${raw}`).digest();
  return given.split(' ').some((s) => { const got = Buffer.from(s.replace(/^v1,/, ''), 'base64'); return s.startsWith('v1,') && got.length === want.length && crypto.timingSafeEqual(got, want); });
}

/** @param deps - test injection: { env, rawBody, fetchImpl, nowSec } */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const env = deps.env || process.env; let raw = deps.rawBody;
  if (raw == null) { const parts = []; let size = 0; for await (const c of req) { size += c.length; if (size > 256 * 1024) return res.status(413).json({ error: 'too large' }); parts.push(Buffer.from(c)); } raw = Buffer.concat(parts).toString('utf8'); }
  if (!signedByResend({ raw, headers: req.headers, secret: env.RESEND_WEBHOOK_SECRET, nowSec: deps.nowSec })) return res.status(401).json({ error: 'invalid signature' });
  let e; try { e = JSON.parse(raw); } catch { return res.status(400).json({ error: 'invalid json' }); }
  const what = BAD[e.type], id = e.data?.email_id, db = dbFrom(env, deps.fetchImpl);
  if (!what || !/^[\w-]{10,80}$/.test(id || '') || !db) return res.status(200).json({ ok: true, ignored: true });
  const why = String(e.data.bounce?.message || e.data.failed?.reason || '').replace(/\S+@\S+/g, 'the address').replace(/\s+/g, ' ').slice(0, 150);
  try {
    // The news can be quicker than our own note of the email. Then ask Resend to call again; after 10 minutes, it is one we don't keep a note of.
    const known = (await db.select('email_log', { resend_id: `eq.${id}`, select: 'id', limit: '1' })).length > 0, age = (deps.nowSec ?? Date.now() / 1000) - Date.parse(e.created_at || e.data.created_at) / 1000;
    if (!known) return age > 600 ? res.status(200).json({ ok: true, ignored: true }) : res.status(500).json({ error: 'try again' });
    await db.update('email_log', { resend_id: `eq.${id}` }, { ok: false, error: why ? `${what}: ${why}` : what }); } catch (x) { console.error('[email-events]', x && x.message); return res.status(500).json({ error: 'try again' }); }
  return res.status(200).json({ ok: true });
}
