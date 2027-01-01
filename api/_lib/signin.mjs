// Our own sign-in email. Supabase still creates and checks the one-time token; we only deliver it, because
// its built-in email links straight to a single-use supabase.co URL that corporate mail scanners open (and
// so use up) before the customer does. Ours links to our own site, where a button press spends the token.
import crypto from 'node:crypto';
import { BRANDS } from './brand.mjs';
import { ADDRESS, button, deliver, layout, ownerOf, SHARE } from './email.mjs';
import { timedFetch } from './net.mjs';

const EMAIL_RE = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]{2,}$/;
export function cleanEmail(v) {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 200 && EMAIL_RE.test(e) ? e : null;
}

// Asking again from the same place soon after waits. Strangers can ask for someone's address, so what they do must neither fill that
// inbox nor keep its owner out: the more often one address was asked for today, the longer we leave between emails, and in between the
// owner can use the newest code, which is in their inbox. A browser that has signed in to the address before has turns of its own.
export const SIGNIN_LIMITS = { perMinute: 1, perHour: 6, perVisitorPerHour: 25, perVisitorPerDay: 40, newPerHour: 0.4 /* of a day's emails */ };
const gapMinutes = (today) => (today < 3 ? 0 : today < 12 ? 10 : 50);
/** Pure. before: requests accepted in the last hour, from anyone. today: those of the last 24 hours for this inbox. sent: emails of the
 *  last 24 hours, or null. here: how many this visitor asked for in the last 24 hours. known: we have this address. device: this browser has signed in to it before.
 *  -> {do: 'send' | 'wait' (they asked again too soon) | 'visitor' (too many from this internet address, whoever they are for: the same for addresses we know and don't) | 'recent' (use the newest code; `minutes` until we send another) | 'full' (today's emails for such addresses are used up)} */
export function signinDecision({ before = [], today = [], sent = null, limit = 100, here = 0, known = false, device = false, email_hash, ip_hash, now = Date.now() }) {
  const L = SIGNIN_LIMITS, own = (r) => r.kind === 'device', at = (r) => Date.parse(r.created_at), often = (l) => l.filter((r) => at(r) > now - 60e3).length >= L.perMinute || l.length >= L.perHour, mine = before.filter((r) => r.email_hash === email_hash);
  if (often(mine.filter((r) => (device ? own(r) : !own(r) && (r.ip_hash || null) === (ip_hash || null))))) return { do: 'wait' };
  if (ip_hash && (here >= L.perVisitorPerDay || before.filter((r) => r.ip_hash === ip_hash).length >= L.perVisitorPerHour)) return { do: 'visitor' };
  if (device) return { do: sent != null && sent >= limit * SHARE.device ? 'full' : 'send' };
  const asked = today.filter((r) => !own(r)), left = gapMinutes(asked.length) - (now - Math.max(0, ...asked.map(at))) / 60e3; if (left > 0) return { do: 'recent', minutes: Math.ceil(left) };
  if (sent != null && sent >= limit * (known ? SHARE.known : SHARE.stranger) || !known && before.filter((r) => !own(r)).length >= limit * L.newPerHour) return { do: 'full' };
  return { do: 'send' };
}
/** pat+1@firm.com and pat+2@firm.com arrive in one inbox, and so do p.at@gmail.com and pat@gmail.com: they share its limits. */
export const inboxOf = (email) => { const [name, host] = email.replace(/\+[^@]*@/, '@').split('@'); return /^(gmail|googlemail)\.com$/.test(host) ? `${name.replace(/\./g, '')}@gmail.com` : `${name}@${host}`; };

/** Given to a browser that has signed in, and kept there. It names nobody, and it opens nothing: it only gives that browser its own turns. */
export const deviceCode = (email, secret) => emailHash(`device:${inboxOf(email)}`, secret);
/** Do we have this address already: an account, a purchase, access, or a colleague's invitation? */
export async function isKnown({ db, env = {}, email }) {
  const e = String(email).trim().toLowerCase(); if (!db) return false;
  if ([ownerOf(env), ...String(env.ADMIN_EMAILS || '').split(',')].some((x) => x.trim().toLowerCase() === e)) return true;
  const has = async (table, col, x = {}) => (await db.select(table, { [col]: `eq.${e}`, ...x, select: col, limit: '1' })).length > 0;
  return (await Promise.all([has('accounts', 'email'), has('buyers', 'email'), has('entitlements', 'email'), has('toolkit_grants', 'email'), has('firm_people', 'person_email', { removed_at: 'is.null' })])).some(Boolean);
}

export const emailHash = (email, secret) => crypto.createHmac('sha256', String(secret)).update(email).digest('hex');

/** Ask Supabase for a one-time token without sending anything. Creates the account on first sign-in. */
export async function createSigninToken({ url, serviceKey, email, fetchImpl = timedFetch }) {
  const r = await fetchImpl(`${url.replace(/\/+$/, '')}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email }),
  });
  if (!r.ok) throw new Error(`generate_link failed: ${r.status}`);
  const d = await r.json();
  const p = d.properties || d;
  if (!/^[A-Za-z0-9_-]{20,}$/.test(p.hashed_token || '')) throw new Error('generate_link returned no token');
  return { tokenHash: p.hashed_token, code: /^\d{6,10}$/.test(p.email_otp || '') ? p.email_otp : null };
}

/** The token travels after the "#", so it never reaches a server log or a referrer header. */
export const signinUrl = (base, tokenHash, page) => `${base}${page === 'account' || base === BRANDS.obeloro.site ? '/account' : '/web/'}#signin=${tokenHash}`;

export function signinEmail({ link, code, brand = BRANDS.overfitguard }) {
  const name = brand.name, text = `Sign in to ${name}

Open this link, then press "Sign in":
${link}
${code ? `
Or type this code on the page where you asked to sign in:
${code}
` : ''}
The link and code work once and expire soon.
Didn't ask for this? You can ignore this email. Nobody can sign in without it, so please don't forward it.

${brand.key === 'obeloro' ? 'Obeloro is run by ' : ''}${ADDRESS}
Questions? Reply to this email.`;
  const html = layout({
    brand, title: `Sign in to ${name}`, preview: 'Your sign-in link and code. They work once and expire soon.',
    body: `<p style="margin:0 0 20px">Press the button, then confirm on our site.</p>
${button(link, 'Sign in', brand.color)}
${code ? `<p style="margin:24px 0 8px">Reading this on another device? Type this code on the page where you asked to sign in:</p>
<p style="margin:0;padding:12px 16px;background:#f6f8fa;border:1px solid #d6dde4;border-radius:9px;font-family:Menlo,Consolas,monospace;font-size:24px;font-weight:700;letter-spacing:5px;text-align:center;color:#141a21">${code}</p>` : ''}
<p style="margin:22px 0 0;font-size:13px;color:#5b6773">The link and code work once and expire soon. Didn&#39;t ask for this? You can ignore this email. Nobody can sign in without it, so please don&#39;t forward it.</p>`,
  });
  // The code makes every subject different, so mail apps don't stack a new email under an old, dead one.
  return { subject: code ? `${code} is your ${name} sign-in code` : `Sign in to ${name}`, ...(brand.key === 'obeloro' ? { from: brand.from } : {}), text, html };
}

export const sendSigninEmail = ({ env, to, link, code, brand, fetchImpl }) => deliver(env, { kind: 'sign-in code', to, fetchImpl, ...signinEmail({ link, code, brand }) });
