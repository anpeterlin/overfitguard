// POST /api/signin {email}: email a one-time sign-in link and code (see _lib/signin.mjs). Public.
// The answer never says whether an account exists. On 5xx the browser falls back to Supabase's own email,
// so a problem here can't lock anyone out.
import { cleanEmail, createSigninToken, emailHash, sendSigninEmail, signinDecision, signinUrl } from './_lib/signin.mjs';
import { insertLead as insertRow } from './_lib/lead.mjs';
import { countRecent } from './_lib/ratelimit.mjs';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };
const SITE = 'https://www.overfitguard.com';   // fixed, never taken from the request: this URL carries a credential

/** @param deps - test injection: { env, fetchImpl, count, insert } (production passes none). */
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

  const count = deps.count || countRecent, insert = deps.insert || insertRow, fetchImpl = deps.fetchImpl;
  const email_hash = emailHash(email, serviceKey), table = 'signin_requests';
  const [minute, hour, total] = await Promise.all([
    count({ url, serviceKey, table, minutes: 1, eq: { email_hash } }),
    count({ url, serviceKey, table, minutes: 60, eq: { email_hash } }),
    count({ url, serviceKey, table, minutes: 60 }),
  ]);
  const decision = signinDecision({ minute, hour, total });
  if (decision === 'wait') return res.status(429).json({ error: 'rate limit' });
  if (decision === 'defer') return res.status(503).json({ error: 'unavailable' });

  try {
    await insert({ url, serviceKey, table, row: { email_hash } });   // no record, no email: the limits depend on it
    const { tokenHash, code } = await createSigninToken({ url, serviceKey, email, fetchImpl });
    await sendSigninEmail({ env, to: email, link: signinUrl(SITE, tokenHash, body.page), code, fetchImpl });
  } catch (e) {
    console.error('[signin]', e && e.message ? e.message : 'failed');   // status only, never the address or token
    return res.status(502).json({ error: 'unavailable' });
  }
  return res.status(200).json({ sent: true, code: true });
}
