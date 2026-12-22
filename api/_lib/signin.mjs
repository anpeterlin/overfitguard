// Our own sign-in email. Supabase still creates and checks the one-time token; we only deliver it, because
// its built-in email links straight to a single-use supabase.co URL that corporate mail scanners open (and
// so use up) before the customer does. Ours links to overfitguard.com, where a button press spends the token.
import crypto from 'node:crypto';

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
export const signinUrl = (base, tokenHash) => `${base}/web/#signin=${tokenHash}`;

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

Overfitguard, LLC, 1710 Keller Parkway #2501, Keller, TX 76248
Questions? Reply to this email.`;
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Sign in to OverfitGuard</title></head>
<body style="margin:0;padding:0;background:#eef1f4">
<div style="display:none;max-height:0;overflow:hidden">Your sign-in link and code. They work once and expire soon.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #d6dde4;border-radius:14px"><tr><td style="padding:28px 28px 24px;${font};color:#141a21;font-size:15px;line-height:1.55">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td valign="middle" style="font-size:0;line-height:0"><span style="display:inline-block;width:14px;height:14px;background:#e2a13c;border-radius:4px"></span></td><td style="padding-left:9px;${font};font-size:16px;font-weight:700;color:#141a21">OverfitGuard</td></tr></table>
<h1 style="margin:22px 0 8px;font-size:21px;line-height:1.3;color:#141a21">Sign in to OverfitGuard</h1>
<p style="margin:0 0 20px">Press the button, then confirm on our site.</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#8f5609;border-radius:9px"><a href="${link}" style="display:inline-block;padding:13px 24px;${font};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">Sign in</a></td></tr></table>
${code ? `<p style="margin:24px 0 8px">Reading this on another device? Type this code on the page where you asked to sign in:</p>
<p style="margin:0;padding:12px 16px;background:#f6f8fa;border:1px solid #d6dde4;border-radius:9px;font-family:Menlo,Consolas,monospace;font-size:24px;font-weight:700;letter-spacing:5px;text-align:center;color:#141a21">${code}</p>` : ''}
<p style="margin:22px 0 0;font-size:13px;color:#5b6773">The link and code work once and expire soon. Didn&#39;t ask for this? You can ignore this email. Nobody can sign in without it, so please don&#39;t forward it.</p>
</td></tr></table>
<p style="margin:16px 0 0;${font};font-size:12px;line-height:1.5;color:#5b6773">Overfitguard, LLC &middot; 1710 Keller Parkway #2501, Keller, TX 76248<br>Questions? Reply to this email.</p>
</td></tr></table></body></html>`;
  // The code makes every subject different, so mail apps don't stack a new email under an old, dead one.
  return { subject: code ? `${code} is your OverfitGuard sign-in code` : 'Sign in to OverfitGuard', text, html };
}

export async function sendSigninEmail({ key, to, link, code, fetchImpl = globalThis.fetch }) {
  const r = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'OverfitGuard <noreply@overfitguard.com>', to, reply_to: 'support@overfitguard.com', ...signinEmail({ link, code }) }),
  });
  if (!r.ok) throw new Error(`resend failed: ${r.status}`);
}
