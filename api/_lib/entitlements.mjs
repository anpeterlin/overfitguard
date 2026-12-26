// What does this person have right now? Asks Stripe, instead of inferring it from one webhook event.
//
// Stripe does not guarantee event order and retries for days, so an event is only a hint that something
// changed. Trusting its payload could switch Pro off for a paying customer: a late "created/incomplete"
// after "active", or the cancellation of an old subscription after they bought a new one.
const API = 'https://api.stripe.com/v1';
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
  const customerId = (typeof o.customer === 'string' ? o.customer : o.customer?.id) || null;
  // A charge carries the cardholder's billing email, which may not be the account's: prefer the customer.
  const rawEmail = event.type === 'charge.refunded'
    ? (customerId ? null : o.billing_details?.email || o.receipt_email || null)
    : o.customer_details?.email || o.customer_email || o.metadata?.email || null;
  return rawEmail || customerId ? { email: lower(rawEmail), rawEmail, customerId } : null;
}

export function addMonths(sec, months) {
  const d = new Date(sec * 1000);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() !== day) d.setUTCDate(0);   // Feb 29 + 12 months is Feb 28
  return Math.floor(d.getTime() / 1000);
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
    else if (s.status === 'past_due') grants.push({ plan, status: 'past_due', until: periodStart(s) + PAST_DUE_GRACE_DAYS * DAY });
  }
  for (const p of purchases) {
    const plan = p.metadata?.plan;
    if (p.mode !== 'payment' || p.payment_status !== 'paid' || (plan !== 'pro' && plan !== 'team')) continue;
    if (p.payment_intent?.latest_charge?.refunded) continue;             // the policy: access ends on refund
    grants.push({ plan, status: 'active', until: addMonths(p.created, INCLUDED_PRO_MONTHS) });
  }
  const live = grants.filter((g) => g.until === null || g.until > nowSec);
  if (!live.length) return { pro: false, plan: 'pro', status: 'canceled', until: null };
  live.sort((a, b) => (b.plan === 'team') - (a.plan === 'team')
    || (a.until === null ? -1 : b.until === null ? 1 : b.until - a.until));
  return { pro: true, ...live[0] };
}

/**
 * Look the person up in Stripe. Throws if Stripe can't answer.
 * @returns {Promise<{email:(string|null), pro:boolean, plan:string, status:string, until:(number|null)}>}
 */
export async function lookupEntitlement({ secretKey, email, rawEmail, customerId, nowSec, fetchImpl }) {
  if (!secretKey) throw new Error('lookupEntitlement requires secretKey');
  const doFetch = fetchImpl || globalThis.fetch;
  async function get(path, params) {
    const r = await doFetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${secretKey}` } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body?.error?.message || `stripe ${path} failed (${r.status})`);
    return body;
  }

  const customers = new Map();
  if (customerId) {
    const c = await get(`/customers/${encodeURIComponent(customerId)}`, { 'expand[]': 'subscriptions' });
    if (!c.deleted) { customers.set(c.id, c); if (!email) { email = lower(c.email); rawEmail = c.email; } }
  }
  if (!email) return { email: null, pro: false, plan: 'pro', status: 'canceled', until: null };

  const purchases = [];
  for (const e of new Set([email, rawEmail || email])) {                 // Stripe keeps the case the buyer typed
    const found = await get('/customers', { email: e, limit: '100', 'expand[]': 'data.subscriptions' });
    (found.data || []).forEach((c) => customers.set(c.id, c));
    const sessions = await get('/checkout/sessions', { 'customer_details[email]': e, status: 'complete', limit: '100', 'expand[]': 'data.payment_intent.latest_charge' });
    purchases.push(...(sessions.data || []));
  }
  const subscriptions = [...customers.values()].flatMap((c) => c.subscriptions?.data || []);
  return { email, ...decideEntitlement({ subscriptions, purchases, nowSec: nowSec ?? Math.floor(Date.now() / 1000) }) };
}
