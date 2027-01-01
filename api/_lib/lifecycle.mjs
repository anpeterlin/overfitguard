// What we email after the sale: refunds, cancellations, payments that fail, disputes. One Stripe event in, jobs out.
import { toolkitBrand } from './brand.mjs';
import { chargesAgain, customersOf, stripeGet, subscriptionsOf } from './coverage.mjs';
import { ownerOf } from './email.mjs';
import { bankFailed, cancelled, money, paymentFailed, refunded } from './letters.mjs';
import { orderOf, sendAll } from './sale.mjs';

const id = (v) => (typeof v === 'string' ? v : v?.id) || '', dash = (path) => `https://dashboard.stripe.com/${path}`;
const planOf = (o) => (o.metadata?.plan === 'team' ? 'OverfitGuard Team' : 'OverfitGuard Pro');
const productOf = (o) => (toolkitBrand(o.metadata) ? `the ${toolkitBrand(o.metadata).product}` : /^manager_verification/.test(o.metadata?.offer || '') ? 'your Manager Verification' : null);

/** What was refunded? The charge often doesn't say: a payment link's details are on its checkout session, and a subscription's on its
 *  invoice. -> {what, to} for a one-time purchase, {subscription, running, to} for a subscription, {} when Stripe has neither. Throws when Stripe can't answer. */
export async function whatWasPaid({ secretKey, charge, fetchImpl }) {
  if (!secretKey || productOf(charge)) return {};
  const pi = id(charge.payment_intent), get = (path, params) => stripeGet(secretKey, path, new URLSearchParams(params), fetchImpl).catch((e) => { if (e.status >= 400 && e.status < 500 && e.status !== 429) return null; throw e; });
  const s = pi ? (await get('/checkout/sessions', { payment_intent: pi, limit: '1' }))?.data?.[0] : null;
  if (s && s.mode === 'payment') return { what: productOf(s) || 'your purchase', brand: toolkitBrand(s.metadata), to: s.customer_details?.email || s.customer_email || null };
  const inv = id(charge.invoice) ? await get(`/invoices/${encodeURIComponent(id(charge.invoice))}`, {}) : pi ? (await get('/invoice_payments', [['payment[type]', 'payment_intent'], ['payment[payment_intent]', pi], ['expand[]', 'data.invoice']]))?.data?.[0]?.invoice : null;
  const from = id(inv?.subscription || inv?.parent?.subscription_details?.subscription), cus = id(charge.customer);
  if (from) { const sub = await get(`/subscriptions/${encodeURIComponent(from)}`, {}); return { subscription: from, running: sub ? chargesAgain(sub) : true, to: sub?.metadata?.email || null }; }
  if (!inv && cus) { const live = subscriptionsOf(await customersOf({ secretKey, customers: [cus], fetchImpl })).filter(chargesAgain); if (live.length) return { subscription: live[0].id, running: true, to: live[0].metadata?.email || null }; }
  return {};
}

/** To the owner: one person is being charged for two subscriptions. */
export const twoSubscriptions = (email, ids) => ({ kind: 'owner: two subscriptions', idempotencyKey: `two-subs-${[...ids].sort().join('-')}`, subject: `ACT NOW: ${email} has ${ids.length} subscriptions`,
  text: `${email} has ${ids.length} subscriptions that will each charge them again. One person needs only one. Cancel the extra in Stripe, and refund it if they paid twice:\n${ids.map((i) => dash(`subscriptions/${i}`)).join('\n')}\n\nThey were not emailed about this.` });

/** Pure. facts = what whatWasPaid found; gone = they deleted their account. -> [{kind, to, idempotencyKey, subject, text, html?}] */
export function jobsFor(event, env = {}, facts = {}, gone = false) {
  const o = event?.data?.object || {}, was = event?.data?.previous_attributes || {}, jobs = [], owner = ownerOf(env);
  const tell = (kind, key, subject, text) => jobs.push({ kind: `owner: ${kind}`, to: owner, idempotencyKey: `owner-${key}`, subject, text: `${text}\n\nAll customers: https://www.overfitguard.com/admin` });
  const customer = (kind, to, key, mail) => { if (to) jobs.push({ kind, to, idempotencyKey: key, ...(gone ? { gone } : {}), ...mail }); };
  switch (event?.type) {
    case 'checkout.session.async_payment_failed': {
      const s = orderOf(o); customer('bank payment failed', s.email, `bank-failed-${s.id}`, bankFailed(s));
      tell('bank payment failed', `bank-failed-${s.id}`, `Bank payment failed: ${s.what}, ${s.amount}`, `${s.email || 'A buyer'}'s bank didn't complete the payment. They were told how to try again. Nothing to do.`); break; }
    case 'charge.refunded': {
      const before = was.amount_refunded || 0, now = o.amount_refunded || 0, amount = money(now - before > 0 ? now - before : now, o.currency), full = !!o.refunded, what = productOf(o) || facts.what, to = o.metadata?.email || facts.to || o.billing_details?.email || o.receipt_email, cus = id(o.customer) ? `: ${dash(`customers/${id(o.customer)}`)}` : '.';
      customer('refund', to, `refund-${o.id}-${now}`, refunded({ amount, full, what, ends: !!what, subscription: !!facts.running, brand: toolkitBrand(o.metadata) || facts.brand || undefined }));
      tell('refund', `refund-${o.id}-${now}`, `Refund sent: ${amount} to ${to || 'a customer'}`, `${facts.subscription ? facts.running ? `This was a subscription payment. A refund doesn\u2019t stop a subscription: it keeps running and will charge them again. If they want to leave, cancel it in Stripe${cus}` : 'This was a subscription payment. The subscription has ended or is set to end, so it won\u2019t charge them again.' : !what ? `We couldn\u2019t tell what this payment was for. If it was for a subscription, the refund doesn\u2019t stop it: look in Stripe${cus}` : full ? 'The whole payment was refunded, so any access that came with it has ended.' : 'Part of the payment was refunded. Their access continues.'}\nThe customer was emailed.\n\nPayment: ${dash(`payments/${id(o.payment_intent) || o.id}`)}`); break; }
    case 'charge.dispute.created':
      tell('dispute', `dispute-${o.id}`, `ACT NOW: a customer disputed ${money(o.amount, o.currency)}`, `A customer asked their bank to reverse a payment. Reason given: ${String(o.reason || 'none').replace(/_/g, ' ')}.\n\nYou must answer in Stripe${o.evidence_details?.due_by ? ` by ${new Date(o.evidence_details.due_by * 1000).toISOString().slice(0, 10)}` : ''}, or you lose the money and a fee:\n${dash(`disputes/${o.id}`)}\n\nIf they bought a toolkit or a Manager Verification, their access has stopped while this is open. A subscription keeps running until you cancel it.`); break;
    case 'charge.dispute.closed':
      tell('dispute closed', `dispute-closed-${o.id}`, `Dispute ${['won', 'warning_closed', 'prevented'].includes(o.status) ? 'settled in your favor' : 'lost'}: ${money(o.amount, o.currency)}`, `${['won', 'warning_closed', 'prevented'].includes(o.status) ? 'You keep the money, and their access is back.' : 'The bank returned the money to the customer, and the access that came with it has ended.'} Nothing to do.\n\n${dash(`disputes/${o.id}`)}`); break;
    case 'invoice.payment_failed': {
      if (o.billing_reason === 'subscription_create') break;                    // they are still on the payment page, which tells them
      const amount = money(o.amount_due, o.currency), n = o.attempt_count || 1; if (!o.amount_due) break;
      customer('subscription payment failed', o.customer_email, `payfail-${o.id}-${n}`, paymentFailed({ amount, next: o.next_payment_attempt, url: o.hosted_invoice_url }));
      if (n === 1) tell('subscription payment failed', `payfail-${o.id}`, `A renewal payment failed: ${amount} (${o.customer_email || 'unknown'})`, 'The customer was emailed how to update their card. Stripe tries again by itself. Nothing to do.'); break; }
    case 'customer.subscription.updated': {
      const ending = o.cancel_at_period_end || o.cancel_at, started = ('cancel_at_period_end' in was && !was.cancel_at_period_end) || ('cancel_at' in was && !was.cancel_at); if (!ending || !started) break;
      const until = o.cancel_at || o.items?.data?.[0]?.current_period_end || o.current_period_end, to = o.metadata?.email; if (!until) break;
      customer('subscription cancelled', to, `cancel-${o.id}-${event.id || until}`, cancelled({ plan: planOf(o), until }));
      tell('cancellation', `cancel-${o.id}-${event.id || until}`, `Canceled: ${planOf(o)} (${to || 'unknown'})`, `They keep access until ${new Date(until * 1000).toISOString().slice(0, 10)}.${o.cancellation_details?.feedback ? `\nReason: ${o.cancellation_details.feedback.replace(/_/g, ' ')}` : ''}${o.cancellation_details?.comment ? `\nThey wrote: ${String(o.cancellation_details.comment).slice(0, 500)}` : ''}`); break; }
    case 'customer.subscription.deleted':
      if (['incomplete_expired', 'incomplete'].includes(o.status)) break;        // it never started
      customer('subscription ended', o.metadata?.email, `ended-${o.id}`, cancelled({ plan: planOf(o), ended: true })); break;
    default:
  }
  return jobs;
}

/** Never throws: an email problem must not make Stripe think the event failed, or block access. When Stripe can't say what was refunded,
 *  nothing is sent and `failed` asks for another try: a wrong letter can't be taken back. renewing: the buyer's subscriptions that charge again. */
export async function announceChange({ env = {}, event, gone = false, renewing = [], fetchImpl, wait }) {
  if (!env.RESEND_API_KEY) return { sent: 0, failed: 0 };
  let facts = {};
  if (event?.type === 'charge.refunded') try { facts = await whatWasPaid({ secretKey: env.STRIPE_SECRET_KEY, charge: event.data.object, fetchImpl }); } catch (e) { console.error('[lifecycle] refund', e && e.message); return { sent: 0, failed: 1 }; }
  let jobs = []; try { jobs = jobsFor(event, env, facts, gone); } catch (e) { console.error('[lifecycle]', event?.type, e && e.message); }
  const s = event?.data?.object; if (event?.type === 'checkout.session.completed' && s?.mode === 'subscription' && renewing.length > 1) jobs.push({ to: ownerOf(env), ...twoSubscriptions(s.customer_details?.email || s.customer_email || 'A customer', renewing) });
  return sendAll({ env, jobs, fetchImpl, wait });
}
