// What happens the moment someone pays: the owner hears about it, and a Manager Verification buyer gets a
// welcome email with the next steps. The review is done in writing: there are no calls.
import { ADDRESS, button, escapeHtml, layout, sendEmail } from './email.mjs';
import { confirmationEmail, termsOf } from './renewals.mjs';

export const REVIEW_DAYS = 5;
const APP_URL = 'https://www.overfitguard.com/web/';
const SIGNIN_URL = 'https://www.overfitguard.com/web/?signin=1';
const REFUND_URL = 'https://www.overfitguard.com/web/refund.html';
const OWNER = 'support@overfitguard.com';
const clean = (v, n = 120) => (v == null ? '' : String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n));

/** A completed purchase, or null for every other event (including a checkout that hasn't been paid). */
export function saleFromEvent(event) {
  if (event?.type !== 'checkout.session.completed') return null;
  const o = event.data?.object || {};
  if (o.payment_status !== 'paid' && o.payment_status !== 'no_payment_required') return null;
  const names = o.collected_information || {};
  const offer = clean(o.metadata?.offer), cd = o.customer_details || {};
  const verification = /^manager_verification/.test(offer);
  const support = o.metadata?.plan === 'support_file';
  return {
    id: clean(o.id), verification, support,
    what: verification ? 'Manager Verification' : support ? 'Adviser toolkit' : o.metadata?.plan === 'team' ? 'Team plan' : o.mode === 'subscription' ? 'Pro plan' : 'One-time payment',
    email: clean(cd.email || o.customer_email, 200),
    name: clean(names.individual_name || cd.individual_name || cd.name),
    firm: clean(names.business_name || cd.business_name),
    amount: new Intl.NumberFormat('en-US', { style: 'currency', currency: (o.currency || 'usd').toUpperCase() }).format((o.amount_total || 0) / 100),
    subscription: clean(typeof o.subscription === 'string' ? o.subscription : o.subscription?.id),
    payment: clean(typeof o.payment_intent === 'string' ? o.payment_intent : o.payment_intent?.id),
  };
}

export function ownerEmail(s) {
  const who = s.firm || s.name || s.email || 'unknown buyer';
  return {
    subject: `New sale: ${s.what}, ${s.amount} (${who})`,
    text: `${s.what}: ${s.amount}

Name: ${s.name || 'not given'}
Firm: ${s.firm || 'not given'}
Email: ${s.email || 'not given'}

${s.verification
    ? `Nothing to do yet. We just emailed them to send two things to support@overfitguard.com: the report they
download from the free audit, and a short note of what they tested.
When both arrive, the written review is due within ${REVIEW_DAYS} business days.
Reply to this email to write to them.`
    : 'Nothing to do. Their access turned on automatically.'}
${s.payment ? `
Payment in Stripe: https://dashboard.stripe.com/payments/${s.payment}` : ''}`.trim(),
  };
}

export function welcomeEmail(s) {
  const hello = s.name ? `Hello ${s.name},` : 'Hello,';
  const ready = [
    'The report you download from the audit.',
    'A short note of the settings you tried and the ranges you searched.',
  ];
  const text = `Your Manager Verification: next steps

${hello}

Thank you. Your payment of ${s.amount} is confirmed.

1. Run the free audit on your returns after all costs, daily, weekly or monthly (at least 60 periods). Leave out interest earned on cash:
${APP_URL}

2. Reply to this email with:
- ${ready.join('\n- ')}
Please don't send your returns, code, trading rules or positions.

3. We send your written review within ${REVIEW_DAYS} business days. There are no calls to schedule. Please wait for it before you issue your Verified Report. After you issue it, reply with its link and we email you your allocator packet.

Your 12 months of Pro is included. Sign in with this email address:
${SIGNIN_URL}

Refunds: a full refund on request before we send your written review, or within 14 days after we send it if your strategy does not pass.
${REFUND_URL}

${ADDRESS}
Questions? Reply to this email.`;
  const h = (n, t) => `<p style="margin:24px 0 6px;font-weight:700">${n}. ${t}</p>`;
  const link = (u, t) => `<a href="${u}" style="color:#8f5609">${t}</a>`;
  const html = layout({
    title: 'Your Manager Verification: next steps', preview: 'Payment confirmed. Two things to send us for your written review.',
    body: `<p style="margin:0 0 12px">${escapeHtml(hello)}</p>
<p style="margin:0">Thank you. Your payment of ${escapeHtml(s.amount)} is confirmed.</p>
${h(1, 'Run the free audit')}
<p style="margin:0">Use your returns after all costs, daily, weekly or monthly (at least 60 periods). Leave out interest earned on cash.</p>
<div style="margin:10px 0 10px">${button(APP_URL, 'Open the audit')}</div>
${h(2, 'Reply to this email with')}
<ul style="margin:0;padding-left:20px">${ready.map((r) => `<li style="margin:0 0 6px">${r}</li>`).join('')}</ul>
<p style="margin:6px 0 0;font-size:13px;color:#5b6773">Please don't send your returns, code, trading rules or positions.</p>
${h(3, 'Get your written review')}
<p style="margin:0">We send it within ${REVIEW_DAYS} business days. There are no calls to schedule. Please wait for it before you issue your Verified Report. After you issue it, reply with its link and we email you your allocator packet.</p>
<p style="margin:16px 0 0">Your 12 months of Pro is included. ${link(SIGNIN_URL, 'Sign in')} with this email address.</p>
<p style="margin:24px 0 0;font-size:13px;color:#5b6773">Refunds: a full refund on request before we send your written review, or within 14 days after we send it if your strategy does not pass. ${link(REFUND_URL, 'Refund policy')}.</p>`,
  });
  return { subject: 'Your Manager Verification: what to send us', text, html };
}

export function supportFileEmail(s) {
  const hello = s.name ? `Hello ${s.name},` : 'Hello,';
  const steps = ['Add your file on the page and fix anything it flags.', `Sign in with this address${s.email ? ` (${s.email})` : ''} and save your files.`, 'Keep what you save with the files you added. We don\u2019t have a copy.'];
  const pages = [['Check client fees', '/fee-check'], ['Make a fact sheet', '/fact-sheet'], ['Check the returns in an ad', '/track-record-check'], ['Check a backtest', '/proof']].map(([t, p]) => [t, `https://www.overfitguard.com${p}`]);
  const about = 'Your purchase covers fee checks for your firm, and one strategy in the other tools. You can save new files for 12 months. This was one payment. It does not renew.';
  return { subject: 'Your purchase: how to save your files',
    text: `${hello}\n\nThank you. Your payment of ${s.amount} is confirmed.\n\n${steps.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n${pages.map(([t, u]) => `${t}: ${u}`).join('\n')}\n\n${about}\nRefund policy: ${REFUND_URL}\n\n${ADDRESS}\nQuestions? Reply to this email.`,
    html: layout({ title: 'Thank you for your purchase', preview: 'Payment confirmed. Here is how to save your files.',
      body: `<p style="margin:0 0 12px">${escapeHtml(hello)}</p><p style="margin:0">Thank you. Your payment of ${escapeHtml(s.amount)} is confirmed.</p>
<ol style="margin:16px 0;padding-left:20px">${steps.map((t) => `<li style="margin:0 0 6px">${escapeHtml(t)}</li>`).join('')}</ol>
${button(pages[0][1], pages[0][0])}
<p style="margin:14px 0 0">Or <a href="${pages[1][1]}" style="color:#8f5609">make a fact sheet</a>, <a href="${pages[2][1]}" style="color:#8f5609">check the returns in an ad</a> or <a href="${pages[3][1]}" style="color:#8f5609">check a backtest</a>.</p>
<p style="margin:18px 0 0">${about}</p><p style="margin:14px 0 0;font-size:13px;color:#5b6773"><a href="${REFUND_URL}" style="color:#8f5609">Refund policy</a></p>` }) };
}

async function subscriptionTerms({ id, secretKey, fetchImpl = globalThis.fetch }) {
  const r = await fetchImpl(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${secretKey}` } });
  if (!r.ok) throw new Error(`stripe subscription failed: ${r.status}`);
  const terms = termsOf(await r.json());
  if (!terms) throw new Error('subscription has no readable terms');
  return terms;
}

/** Never throws. Stripe repeats events, so each email is keyed to the purchase and goes out once. */
export async function announceSale({ env = {}, event, fetchImpl, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let sale = null;
  try { sale = saleFromEvent(event); } catch { /* an odd payload must not block access */ }
  if (!sale || !env.RESEND_API_KEY) return { sent: 0 };
  const jobs = [{ to: env.LEAD_NOTIFY_EMAIL || OWNER, replyTo: sale.email || OWNER, idempotencyKey: `sale-owner-${sale.id}`, ...ownerEmail(sale) }];
  if (sale.verification && sale.email) jobs.push({ to: sale.email, idempotencyKey: `sale-welcome-${sale.id}`, ...welcomeEmail(sale) });
  if (sale.support && sale.email) jobs.push({ to: sale.email, idempotencyKey: `sale-support-${sale.id}`, ...supportFileEmail(sale) });
  if (sale.subscription && sale.email) {   // the renewal terms, in a form they can keep
    jobs.push({ to: sale.email, idempotencyKey: `sale-terms-${sale.id}`,
      make: async () => confirmationEmail({ paid: sale.amount, terms: await subscriptionTerms({ id: sale.subscription, secretKey: env.STRIPE_SECRET_KEY, fetchImpl }) }) });
  }
  const results = await Promise.all(jobs.map(async ({ make, ...job }) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await sendEmail({ key: env.RESEND_API_KEY, fetchImpl, ...job, ...(make ? await make() : {}) }); return true; }
      catch (e) { if (attempt === 2) console.error('[sale]', job.idempotencyKey, e && e.message); else await wait(400 * (attempt + 1)); }
    }
    return false;
  }));
  return { sent: results.filter(Boolean).length };
}
