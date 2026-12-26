// Our own sign-in email. Supabase still creates and checks the one-time token; we only deliver it, because
// its built-in email links straight to a single-use supabase.co URL that corporate mail scanners open (and
// so use up) before the customer does. Ours links to overfitguard.com, where a button press spends the token.
import crypto from 'node:crypto';
import { ADDRESS, button, deliver, layout } from './email.mjs';

const EMAIL_RE = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]{2,}$/;
export function cleanEmail(v) {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 200 && EMAIL_RE.test(e) ? e : null;
}

export const SIGNIN_LIMITS = { perEmailPerMinute: 1, perEmailPerHour: 6, globalPerHour: 100 };
/** 'send', 'wait' (this address asked too often) or 'defer' (unusual volume: let the caller use Supabase's own mailer). */
export function signinDecision({ minute, hour, total } = {}) {
  if (minute != null && minute >= SIGNIN_LIMITS.perEmailPerMinute) return 'wait';
  if (hour != null && hour >= SIGNIN_LIMITS.perEmailPerHour) return 'wait';
  if (total != null && total >= SIGNIN_LIMITS.globalPerHour) return 'defer';
  return 'send';
}

export const emailHash = (email, secret) => crypto.createHmac('sha256', String(secret)).update(email).digest('hex');

/** Ask Supabase for a one-time token without sending anything. Creates the account on first sign-in. */
export async function createSigninToken({ url, serviceKey, email, fetchImpl = globalThis.fetch }) {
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
export const signinUrl = (base, tokenHash, page) => `${base}${page === 'account' ? '/account' : '/web/'}#signin=${tokenHash}`;

export function signinEmail({ link, code }) {
  const text = `Sign in to OverfitGuard

Open this link, then press "Sign in":
${link}
${code ? `
Or type this code on the page where you asked to sign in:
${code}
` : ''}
The link and code work once and expire soon.
Didn't ask for this? You can ignore this email. Nobody can sign in without it, so please don't forward it.

${ADDRESS}
Questions? Reply to this email.`;
  const html = layout({
    title: 'Sign in to OverfitGuard', preview: 'Your sign-in link and code. They work once and expire soon.',
    body: `<p style="margin:0 0 20px">Press the button, then confirm on our site.</p>
${button(link, 'Sign in')}
${code ? `<p style="margin:24px 0 8px">Reading this on another device? Type this code on the page where you asked to sign in:</p>
<p style="margin:0;padding:12px 16px;background:#f6f8fa;border:1px solid #d6dde4;border-radius:9px;font-family:Menlo,Consolas,monospace;font-size:24px;font-weight:700;letter-spacing:5px;text-align:center;color:#141a21">${code}</p>` : ''}
<p style="margin:22px 0 0;font-size:13px;color:#5b6773">The link and code work once and expire soon. Didn&#39;t ask for this? You can ignore this email. Nobody can sign in without it, so please don&#39;t forward it.</p>`,
  });
  // The code makes every subject different, so mail apps don't stack a new email under an old, dead one.
  return { subject: code ? `${code} is your OverfitGuard sign-in code` : 'Sign in to OverfitGuard', text, html };
}

export const sendSigninEmail = ({ env, to, link, code, fetchImpl }) => deliver(env, { kind: 'sign-in code', to, fetchImpl, ...signinEmail({ link, code }) });
