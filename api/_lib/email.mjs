// Shared layout and sender for the emails we send ourselves (sign-in, purchase welcome, sale notice).
import crypto from 'node:crypto';
import { BRANDS } from './brand.mjs';
import { dbFrom } from './db.mjs';
import { timedFetch } from './net.mjs';
import { countRecent } from './ratelimit.mjs';

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const ADDRESS = 'Overfitguard, LLC, 1710 Keller Parkway #2501, Keller, TX 76248';
export const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const button = (href, label, color = BRANDS.overfitguard.color) => `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${color};border-radius:9px"><a href="${href}" style="display:inline-block;padding:13px 24px;${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${label}</a></td></tr></table>`;

const HEAD = {
  overfitguard: `<span style="display:inline-block;width:14px;height:14px;background:#e2a13c;border-radius:4px"></span></td><td style="padding-left:9px;${FONT};font-size:16px;font-weight:700;color:#141a21">OverfitGuard</td>`,
  obeloro: `<span style="font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:24px;font-weight:700;color:#9a7118">&divide;</span></td><td style="padding-left:8px;font-family:Georgia,'Times New Roman',serif;font-size:19px;font-weight:700;color:#141a21">Obeloro</td>`,
};
/** `body` is trusted HTML: escape anything a person typed before passing it in. */
export function layout({ title, preview, body, brand = BRANDS.overfitguard }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#eef1f4">
<div style="display:none;max-height:0;overflow:hidden">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #d6dde4;border-radius:14px"><tr><td style="padding:28px 28px 24px;${FONT};color:#141a21;font-size:15px;line-height:1.55">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td valign="middle" style="font-size:0;line-height:0">${HEAD[brand.key]}</tr></table>
<h1 style="margin:22px 0 8px;font-size:21px;line-height:1.3;color:#141a21">${title}</h1>
${body}
</td></tr></table>
<p style="margin:16px 0 0;${FONT};font-size:12px;line-height:1.5;color:#5b6773">${brand.key === 'obeloro' ? 'Obeloro is run by ' : ''}Overfitguard, LLC &middot; 1710 Keller Parkway #2501, Keller, TX 76248<br>Questions? Reply to this email.</p>
</td></tr></table></body></html>`;
}

/** Gives back Resend's number for the email. Throws on failure, with `status`. `idempotencyKey` makes a repeat within 24 hours a no-op at Resend. */
export async function sendEmail({ key, from = BRANDS.overfitguard.from, to, replyTo = 'support@overfitguard.com', subject, text, html, idempotencyKey, fetchImpl = timedFetch }) {
  const r = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ from, to, reply_to: replyTo, subject, text, ...(html ? { html } : {}) }),
  });
  if (r.status === 409 && idempotencyKey) return null;  // Resend already has this one: a repeat with, say, a new invoice link
  if (!r.ok) throw Object.assign(new Error(`resend failed: ${r.status}`), { status: r.status });
  return (await Promise.resolve().then(() => r.json()).catch(() => null))?.id || null;
}

const link = (u, t, color) => `<a href="${u}" style="color:${color}">${t}</a>`;
/**
 * One letter, as text and HTML, from the same words. Everything passed in is escaped. brand: whose letter it is; every one is sent from our one address.
 * parts: a string is a paragraph; {rows:[[k,v]]} a small table; {list:[..]} bullets; {button:[url,label]}; {links:[[url,label]]}; {small:'..'} fine print
 */
export function compose({ subject, title, preview, parts, brand = BRANDS.overfitguard }) {
  const text = [title], html = [];
  for (const p of parts.filter(Boolean)) {
    if (typeof p === 'string') { text.push(p); html.push(`<p style="margin:0 0 14px">${escapeHtml(p)}</p>`); }
    else if (p.rows) { text.push(p.rows.map(([k, v]) => `${k}: ${v}`).join('\n')); html.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d6dde4;border-radius:9px;background:#f6f8fa;margin:0 0 16px">${p.rows.map(([k, v]) => `<tr><td style="padding:8px 14px;font-size:14px;color:#5b6773;vertical-align:top;width:38%">${escapeHtml(k)}</td><td style="padding:8px 14px;font-size:14px;font-weight:700;vertical-align:top;word-break:break-word">${escapeHtml(v)}</td></tr>`).join('')}</table>`); }
    else if (p.list) { text.push(p.list.map((t) => `- ${t}`).join('\n')); html.push(`<ul style="margin:0 0 16px;padding-left:20px">${p.list.map((t) => `<li style="margin:0 0 6px">${escapeHtml(t)}</li>`).join('')}</ul>`); }
    else if (p.button) { text.push(`${p.button[1]}: ${p.button[0]}`); html.push(`<div style="margin:0 0 16px">${button(escapeHtml(p.button[0]), escapeHtml(p.button[1]), brand.color)}</div>`); }
    else if (p.links) { text.push(p.links.map(([u, t]) => `${t}: ${u}`).join('\n')); html.push(`<p style="margin:0 0 14px">${p.links.map(([u, t]) => link(escapeHtml(u), escapeHtml(t), brand.color)).join('<br>')}</p>`); }
    else if (p.small) { text.push(p.small); html.push(`<p style="margin:0 0 10px;font-size:13px;color:#5b6773">${escapeHtml(p.small)}</p>`); }
  }
  return { subject, ...(brand.key === 'obeloro' ? { from: brand.from } : {}), text: `${text.join('\n\n')}\n\n${brand.key === 'obeloro' ? 'Obeloro is run by ' : ''}${ADDRESS}\nQuestions? Reply to this email.`, html: layout({ title: escapeHtml(title), preview: escapeHtml(preview), body: html.join('\n'), brand }) };
}

const keyCode = (k) => crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 40);      // keys can hold an address
/** Has the email with this key gone out before? Resend forgets after a day; Stripe repeats an event for three. */
export async function alreadySent(env, idempotencyKey, fetchImpl) {
  const db = dbFrom(env, fetchImpl); if (!db || !idempotencyKey) return false;
  return (await db.select('email_log', { key: `eq.${keyCode(idempotencyKey)}`, ok: 'is.true', select: 'id', limit: '1' })).length > 0;
}
/** Sends, and notes in email_log what kind of email went to whom and whether it was accepted. Never the contents. Resend tells
 *  /api/email-events later if it bounced. final: false = the caller will try again, so a failure isn't one yet.
 *  gone: they deleted their account, and we said we would keep no record that holds their address. */
export async function deliver(env, { kind, fetchImpl, final = true, gone = false, ...mail }) {
  let error = null, resend_id = null;
  try { resend_id = await sendEmail({ key: env.RESEND_API_KEY, fetchImpl, ...mail }); } catch (e) { error = e; }
  const db = dbFrom(env, fetchImpl);
  if (db && (!error || final)) await db.insert('email_log', { to_email: gone ? 'deleted' : String(mail.to).toLowerCase(), kind, ok: !error, error: error ? String(error.message).slice(0, 200) : null, key: mail.idempotencyKey ? keyCode(mail.idempotencyKey) : null, resend_id }).catch(() => {});
  if (error) throw error;
}
/** How many emails a day our plan at Resend allows. One setting: raise EMAIL_DAILY_LIMIT when the plan is upgraded. */
export const emailLimit = (env) => { const n = Number(env.EMAIL_DAILY_LIMIT); return Number.isFinite(n) && n >= 1 ? n : 100; };
/** Who may use how much of a day's emails. Strangers can fill the first part only, so that customers can always sign in and get their receipts.
 *  confirm: "we got your message"; stranger: sign-in for an address we don't know, and notices of messages; known: sign-in for one we do; device: sign-in on a browser used before, so that receipts still go out. alert: the owner hears. */
export const SHARE = { confirm: 0.4, stranger: 0.6, alert: 0.6, known: 0.85, device: 0.95 };
/** Emails sent in the last 24 hours, or null when we can't count. */
export const emailsToday = ({ env, now, fetchImpl, count = countRecent }) => count({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY, table: 'email_log', minutes: 1440, now, fetchImpl });
export const ownerOf = (env) => env.LEAD_NOTIFY_EMAIL || 'support@overfitguard.com';
