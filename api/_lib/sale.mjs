// What happens the moment someone pays: the owner hears about it, and a Manager Verification buyer gets a
// welcome email with the next steps. The review is done in writing: there are no calls.
import { coversOf, toolkitBrand } from './brand.mjs';
import { completedSessions, knownAs, MONTHS, toolkitPurchases } from './coverage.mjs';
import { dbFrom } from './db.mjs';
import { ADDRESS, alreadySent, button, deliver, escapeHtml, layout, ownerOf } from './email.mjs';
import { lastDay } from './dates.mjs';
import { bankPending, paidAfterClosing, toolkitPurchase } from './letters.mjs';
import { confirmationEmail, termsOf } from './renewals.mjs';
import { timedFetch } from './net.mjs';
import { cleanText } from './text.mjs';

export const REVIEW_DAYS = 5;
const APP_URL = 'https://www.overfitguard.com/web/';
const SIGNIN_URL = 'https://www.overfitguard.com/web/?signin=1';
const REFUND_URL = 'https://www.overfitguard.com/web/refund.html';
const clean = (v, n = 120) => cleanText(v, n);

const DONE = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'];   // the second: a bank payment cleared days later
/** A completed purchase, or null for every other event (including a checkout that hasn't been paid). */
export function saleFromEvent(event) {
  if (!DONE.includes(event?.type)) return null;
  const o = event.data?.object || {};
  return o.payment_status === 'paid' || o.payment_status === 'no_payment_required' ? orderOf(o) : null;
}
/** The facts of a checkout session that our emails use. */
export function orderOf(o) {
  const names = o.collected_information || {};
  const offer = clean(o.metadata?.offer), cd = o.customer_details || {};
  const verification = /^manager_verification/.test(offer);
  const brand = toolkitBrand(o.metadata), support = !!brand;
  return {
    id: clean(o.id), verification, support, ...(support ? { brand, covers: coversOf(o.metadata) } : {}),
    what: verification ? 'Manager Verification' : support ? brand.product : o.metadata?.plan === 'team' ? 'Team plan' : o.mode === 'subscription' ? 'Pro plan' : 'One-time payment',
    email: clean(cd.email || o.customer_email, 200),
    // When we ask for the firm's name, Stripe puts it in `name` too: don't greet a company as a person.
    name: clean(names.individual_name || cd.individual_name || (cd.name && cd.name !== (names.business_name || cd.business_name) ? cd.name : '')),
    firm: clean(names.business_name || cd.business_name),
    amount: new Intl.NumberFormat('en-US', { style: 'currency', currency: (o.currency || 'usd').toUpperCase() }).format((o.amount_total || 0) / 100),
    subscription: clean(typeof o.subscription === 'string' ? o.subscription : o.subscription?.id),
    created: o.created || Math.floor(Date.now() / 1000), invoice: clean(typeof o.invoice === 'string' ? o.invoice : o.invoice?.id),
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
    : 'Nothing to do. Their access turned on automatically, and they were emailed how to start.'}
${s.payment ? `
Payment in Stripe: https://dashboard.stripe.com/payments/${s.payment}` : ''}

All customers: https://www.overfitguard.com/admin`.trim(),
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

async function subscriptionTerms({ id, secretKey, fetchImpl = timedFetch }) {
  const get = (q) => fetchImpl(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(id)}${q}`, { headers: { Authorization: `Bearer ${secretKey}` } }); let r = await get('?expand[]=discounts'); if (r.status === 400) r = await get('');
  if (!r.ok) throw new Error(`stripe subscription failed: ${r.status}`);
  const terms = termsOf(await r.json());
  if (!terms) throw new Error('subscription has no readable terms');
  return terms;
}

/** The invoice links, so the buyer has them whatever Stripe's own email settings are. Missing links never hold up the email. */
async function invoiceLinks({ id, secretKey, fetchImpl = timedFetch }) {
  if (!id || !secretKey) return {};
  try { const r = await fetchImpl(`https://api.stripe.com/v1/invoices/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${secretKey}` } }); if (!r.ok) return {}; const b = await r.json(); return { receipt: b.hosted_invoice_url || null, pdf: b.invoice_pdf || null }; } catch { return {}; }
}

/** When a purchase ends. One bought just before the last ended starts when that one ends. */
async function coveredUntil({ env, sale, fetchImpl }) {
  const secretKey = env.STRIPE_SECRET_KEY, db = dbFrom(env, fetchImpl), plain = lastDay(sale.arrived || sale.created, MONTHS); if (!secretKey) return plain;
  try { return toolkitPurchases(await completedSessions({ secretKey, db, emails: (await knownAs(db, sale.email)).emails, fetchImpl }), sale.created).find((p) => p.id === sale.id)?.until || plain; } catch { return plain; }
}

/** To the owner: money came in for an order that was closed. */
export const refundNeeded = (s) => ({ subject: `ACT NOW: refund ${s.amount}, paid after the account was deleted`,
  text: `A bank payment of ${s.amount} for ${s.what} arrived after its buyer deleted their account. The order was closed, so they get nothing for it. We told them you will refund the whole amount.\n\nRefund it in Stripe: https://dashboard.stripe.com/${s.payment ? `payments/${s.payment}` : 'payments'}\n\nAll customers: https://www.overfitguard.com/admin` });

/** Never throws. Stripe repeats events, so each email is keyed to the purchase and goes out once.
 *  closed: when this order was closed, if it was (epoch ms). gone: the buyer deleted their account. */
export async function announceSale({ env = {}, event, closed = null, gone = false, fetchImpl, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let sale = null, waiting = null;
  try {
    sale = saleFromEvent(event); const o = event?.data?.object;
    if (!sale && event?.type === 'checkout.session.completed' && o?.mode === 'payment' && o.payment_status === 'unpaid') waiting = orderOf(o);
  } catch { /* an odd payload must not block access */ }
  if (!env.RESEND_API_KEY) return { sent: 0, failed: 0 };
  const late = event?.type === 'checkout.session.async_payment_succeeded', jobs = [];
  if (sale && late) sale.arrived = event.created || Math.floor(Date.now() / 1000);
  if (sale && closed != null) {                                             // paid before it was closed: they had what they paid for, and there is nothing to say
    if (late && closed <= sale.arrived * 1000) { jobs.push({ kind: 'owner: refund needed', to: ownerOf(env), idempotencyKey: `sale-closed-owner-${sale.id}`, ...refundNeeded(sale) }); if (sale.email) jobs.push({ kind: 'paid after closing', to: sale.email, gone, idempotencyKey: `sale-closed-${sale.id}`, ...paidAfterClosing(sale) }); }
    return sendAll({ env, jobs, fetchImpl, wait });
  }
  if (waiting && waiting.email) jobs.push({ kind: 'bank payment pending', to: waiting.email, gone, idempotencyKey: `sale-waiting-${waiting.id}`, ...bankPending(waiting) });
  if (sale) jobs.push({ kind: 'owner: sale', to: ownerOf(env), replyTo: sale.email || ownerOf({}), idempotencyKey: `sale-owner-${sale.id}`, ...ownerEmail(sale) });
  if (sale?.verification && sale.email) jobs.push({ kind: 'verification: next steps', to: sale.email, gone, idempotencyKey: `sale-welcome-${sale.id}`, ...welcomeEmail(sale) });
  if (sale?.support && sale.email) jobs.push({ kind: 'toolkit: receipt', to: sale.email, gone, idempotencyKey: `sale-support-${sale.id}`,
    make: async () => { const secretKey = env.STRIPE_SECRET_KEY, [until, links] = await Promise.all([coveredUntil({ env, sale, fetchImpl }), invoiceLinks({ id: sale.invoice, secretKey, fetchImpl })]); return toolkitPurchase({ ...sale, until, ...links }); } });
  if (sale?.subscription && sale.email) {   // the renewal terms, in a form they can keep
    jobs.push({ kind: 'subscription: terms', to: sale.email, gone, idempotencyKey: `sale-terms-${sale.id}`,
      make: async () => confirmationEmail({ paid: sale.amount, terms: await subscriptionTerms({ id: sale.subscription, secretKey: env.STRIPE_SECRET_KEY, fetchImpl }) }) });
  }
  return sendAll({ env, jobs, fetchImpl, wait });
}

/** Three tries each. -> {sent, failed}. `failed` counts the ones worth trying again later: not an address the email service
 *  refuses, which would fail for ever. An email that never goes out is in email_log, on the admin page and in the owner's daily alert. */
export async function sendAll({ env, jobs, fetchImpl, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const results = await Promise.all(jobs.map(async ({ make, ...job }) => {
    if (await alreadySent(env, job.idempotencyKey, fetchImpl).catch(() => false)) return 'before';
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await deliver(env, { fetchImpl, final: attempt === 2, ...job, ...(make ? await make() : {}) }); return 'sent'; }
      catch (e) {
        const refused = e?.status >= 400 && e.status < 500 && ![401, 403, 408, 429].includes(e.status);
        if (attempt === 2) { console.error('[email]', job.kind, e && e.message); return refused ? 'refused' : 'failed'; }
        await wait(400 * (attempt + 1));
      }
    }
  }));
  return { sent: results.filter((r) => r === 'sent').length, failed: results.filter((r) => r === 'failed').length };
}
