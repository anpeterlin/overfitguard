// Shared layout and sender for the emails we send ourselves (sign-in, purchase welcome, sale notice).
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const ADDRESS = 'Overfitguard, LLC, 1710 Keller Parkway #2501, Keller, TX 76248';
export const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#8f5609;border-radius:9px"><a href="${href}" style="display:inline-block;padding:13px 24px;${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${label}</a></td></tr></table>`;

/** `body` is trusted HTML: escape anything a person typed before passing it in. */
export function layout({ title, preview, body }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#eef1f4">
<div style="display:none;max-height:0;overflow:hidden">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #d6dde4;border-radius:14px"><tr><td style="padding:28px 28px 24px;${FONT};color:#141a21;font-size:15px;line-height:1.55">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td valign="middle" style="font-size:0;line-height:0"><span style="display:inline-block;width:14px;height:14px;background:#e2a13c;border-radius:4px"></span></td><td style="padding-left:9px;${FONT};font-size:16px;font-weight:700;color:#141a21">OverfitGuard</td></tr></table>
<h1 style="margin:22px 0 8px;font-size:21px;line-height:1.3;color:#141a21">${title}</h1>
${body}
</td></tr></table>
<p style="margin:16px 0 0;${FONT};font-size:12px;line-height:1.5;color:#5b6773">Overfitguard, LLC &middot; 1710 Keller Parkway #2501, Keller, TX 76248<br>Questions? Reply to this email.</p>
</td></tr></table></body></html>`;
}

/** Throws on failure. `idempotencyKey` makes a repeat within 24 hours a no-op at Resend. */
export async function sendEmail({ key, from = 'OverfitGuard <noreply@overfitguard.com>', to, replyTo = 'support@overfitguard.com', subject, text, html, idempotencyKey, fetchImpl = globalThis.fetch }) {
  const r = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ from, to, reply_to: replyTo, subject, text, ...(html ? { html } : {}) }),
  });
  if (!r.ok) throw new Error(`resend failed: ${r.status}`);
}
