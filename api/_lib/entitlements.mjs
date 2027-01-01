// What does this person have right now? Asks Stripe, instead of inferring it from one webhook event.
//
// Stripe does not guarantee event order and retries for days, so an event is only a hint that something
// changed. Trusting its payload could switch Pro off for a paying customer: a late "created/incomplete"
// after "active", or the cancellation of an old subscription after they bought a new one.
import { toolkitBrand } from './brand.mjs';
import { chargesAgain, completedSessions, customersOf, stripeGet, subscriptionsOf } from './coverage.mjs';
import { endOfDay, lastDay } from './dates.mjs';
const TEAM_PRODUCT = 'prod_VkAP5qBcOpvuuh';
const DAY = 86400;
export const PAST_DUE_GRACE_DAYS = 21;   // Stripe is still retrying the card
export const INCLUDED_PRO_MONTHS = 12;   // Manager Verification includes 12 months of Pro

export const RELEVANT_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'customer.subscription.created',
  'customer.subscription.updated', 'customer.subscription.deleted', 'charge.refunded']);

const lower = (e) => (e ? String(e).trim().toLowerCase() : null);

/** Whose access might have changed? { email, rawEmail, customerId }, or null when the event is irrelevant. */
export function subjectFromEvent(event) {
  if (!event || !RELEVANT_EVENTS.has(event.type)) return null;
  const o = event.data?.object || {};
  if (toolkitBrand(o.metadata)) return null;                                 // a toolkit never includes Pro: its access is read from Stripe each time
  const customerId = (typeof o.customer === 'string' ? o.customer : o.customer?.id) || null;
  // A charge carries the cardholder's billing email, which may not be the account's: prefer the customer.
  const rawEmail = event.type === 'charge.refunded'
    ? (customerId ? null : o.billing_details?.email || o.receipt_email || null)
    : o.customer_details?.email || o.customer_email || o.metadata?.email || null;
  return rawEmail || customerId ? { email: lower(rawEmail), rawEmail, customerId } : null;
}

function periodStart(sub) {
  return Math.max(0, ...(sub.items?.data || []).map((i) => i.current_period_start || 0), sub.current_period_start || 0);
}
function isTeam(sub) {
  return sub.metadata?.plan === 'team' || (sub.items?.data || []).some((i) => i.price?.product === TEAM_PRODUCT);
}

/** Pure: Stripe facts in, entitlement out. `until` is epoch seconds, or null for "while subscribed". */
export function decideEntitlement({ subscriptions = [], purchases = [], nowSec }) {
  const grants = [];
  for (const s of subscriptions) {
    const plan = isTeam(s) ? 'team' : 'pro';
    if (s.status === 'active' || s.status === 'trialing') grants.push({ plan, status: s.status, until: null });
    else if (s.status === 'past_due') grants.push({ plan, status: 'past_due', until: endOfDay(periodStart(s) + PAST_DUE_GRACE_DAYS * DAY) });
  }
  for (const p of purchases) {
    const plan = p.metadata?.plan;
    if (p.mode !== 'payment' || !['paid', 'no_payment_required'].includes(p.payment_status) || (plan !== 'pro' && plan !== 'team')) continue;
    if (p.payment_intent?.latest_charge?.refunded) continue;             // the policy: access ends on refund
    if (p.payment_intent?.latest_charge?.disputed && !p.dispute_over) continue;   // off while the buyer's bank decides, and for good if we lose
    grants.push({ plan, status: 'active', until: lastDay(p.paid_at || p.created, INCLUDED_PRO_MONTHS) });
  }
  const live = grants.filter((g) => g.until === null || g.until > nowSec);
  if (!live.length) return { pro: false, plan: 'pro', status: 'canceled', until: null };
  live.sort((a, b) => (b.plan === 'team') - (a.plan === 'team')
    || (a.until === null ? -1 : b.until === null ? 1 : b.until - a.until));
  return { pro: true, ...live[0] };
}

/**
 * Look the person up in Stripe. Throws if Stripe can't answer. `emails` and `customers`: every spelling and customer number we know for them.
 * `renewing`: the subscriptions that will charge them again (more than one is a mistake). `customers`: their numbers. `lost`: until when Pro would have run, for each payment that was refunded or lost in a dispute.
 * @returns {Promise<{email:(string|null), pro:boolean, plan:string, status:string, until:(number|null), renewing?:string[], customers?:string[], lost?:number[]}>}
 */
export async function lookupEntitlement({ secretKey, db, email, rawEmail, customerId, emails = [], customers = [], nowSec, fetchImpl }) {
  if (!secretKey) throw new Error('lookupEntitlement requires secretKey');
  const found = new Map();
  if (customerId) {
    const c = await stripeGet(secretKey, `/customers/${encodeURIComponent(customerId)}`, new URLSearchParams([['expand[]', 'subscriptions']]), fetchImpl);
    if (!c.deleted) { found.set(c.id, c); if (!email) { email = lower(c.email); rawEmail = c.email; } }
  }
  if (!email) return { email: null, pro: false, plan: 'pro', status: 'canceled', until: null };
  const spellings = [...new Set([email, rawEmail || email, ...emails])];
  const [people, purchases] = await Promise.all([customersOf({ secretKey, emails: spellings, customers: customers.filter((c) => c !== customerId), fetchImpl }), completedSessions({ secretKey, db, emails: spellings, fetchImpl })]);
  people.forEach((c) => found.set(c.id, c));
  const subscriptions = subscriptionsOf([...found.values()]);
  return { email, renewing: subscriptions.filter(chargesAgain).map((s) => s.id), customers: [...found.keys()], lost: purchases.filter((p) => ['pro', 'team'].includes(p.metadata?.plan) && p.mode === 'payment' && (p.payment_intent?.latest_charge?.refunded || p.payment_intent?.latest_charge?.disputed && p.dispute_over === false)).map((p) => lastDay(p.paid_at || p.created, INCLUDED_PRO_MONTHS)), ...decideEntitlement({ subscriptions, purchases, nowSec: nowSec ?? Math.floor(Date.now() / 1000) }) };
}
