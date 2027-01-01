// POST /api/signin {email, page?, devices?}: email a one-time sign-in link and code (see _lib/signin.mjs). Public.
// The answer doesn't say whether an account exists, except that on a day when strangers have used up their share of our emails, an address we
// don't know is refused and one we do know is not. On 5xx the browser falls back to Supabase's own email,
// so a problem here can't lock anyone out.
import { cleanEmail, createSigninToken, deviceCode, emailHash, isKnown, sendSigninEmail, signinDecision, signinUrl, inboxOf } from './_lib/signin.mjs';
import { brandOf } from './_lib/brand.mjs';
import { emailLimit, emailsToday } from './_lib/email.mjs';
import { dbFrom } from './_lib/db.mjs';
import { visitorCode } from './_lib/ratelimit.mjs';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

/** @param deps - test injection: { env, fetchImpl, db, now } (production passes none). */
export default async function handler(req, res, deps = {}) {
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  // JSON only: a plain cross-site form can't send it, so other sites can't make visitors request emails.
  if (!/^application\/json\b/i.test((req.headers && req.headers['content-type']) || '')) return res.status(415).json({ error: 'json required' });
  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); } catch { body = null; }
  const email = cleanEmail(body && body.email);
  if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });

  const env = deps.env || process.env;
  const url = env.SUPABASE_URL, serviceKey = env.SUPABASE_SERVICE_KEY, key = env.RESEND_API_KEY;
  if (!url || !serviceKey || !key) return res.status(503).json({ error: 'unavailable' });

  const fetchImpl = deps.fetchImpl, now = deps.now || Date.now(), db = deps.db || dbFrom(env, fetchImpl), table = 'signin_requests';
  const email_hash = emailHash(inboxOf(email), serviceKey), ip_hash = visitorCode(req, serviceKey), device = Array.isArray(body.devices) && body.devices.slice(0, 10).includes(deviceCode(email, serviceKey));
  let row = null;
  try {
    // Write first, then look at who was before us: many requests at the same moment can't all think they are the first.
    row = await db.add(table, { email_hash, ip_hash, kind: device ? 'device' : 'signin' });
    const past = (hours, x = {}) => db.select(table, { kind: 'in.(signin,device)', created_at: `gte.${new Date(now - hours * 3600e3).toISOString()}`, id: `lt.${row.id}`, ...x, select: 'email_hash,ip_hash,created_at,kind' });
    const [before, today, hereList, sent, known] = await Promise.all([past(1), past(24, { email_hash: `eq.${email_hash}` }), ip_hash ? past(24, { ip_hash: `eq.${ip_hash}` }) : [], emailsToday({ env, now, fetchImpl }), isKnown({ db, env, email })]);
    const decision = signinDecision({ before, today, sent, limit: emailLimit(env), here: hereList.length, known, device, email_hash, ip_hash, now });
    if (decision.do !== 'send') {
      await db.update(table, { id: `eq.${row.id}` }, { kind: 'refused' });          // a refused request uses up nobody's turn
      if (decision.do === 'recent') return res.status(200).json({ sent: false, code: true, recent: true, minutes: decision.minutes });
      return res.status(429).json({ error: { wait: 'rate limit', visitor: 'visitor' }[decision.do] || 'busy' });           // never a 5xx: the browser would fall back to a mailer that uses the same daily limit
    }
    const { tokenHash, code } = await createSigninToken({ url, serviceKey, email, fetchImpl });
    const brand = brandOf(req);          // its address is fixed in the code, never taken from the request: this link carries a credential
    await sendSigninEmail({ env, to: email, link: signinUrl(brand.site, tokenHash, body.page), code, brand, fetchImpl });
  } catch (e) {
    console.error('[signin]', e && e.message ? e.message : 'failed');   // status only, never the address or token
    if (row) await db.update(table, { id: `eq.${row.id}` }, { kind: 'refused' }).catch(() => {});          // nothing reached the inbox
    return res.status(502).json({ error: 'unavailable' });
  }
  return res.status(200).json({ sent: true, code: true });
}
