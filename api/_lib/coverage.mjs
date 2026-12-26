// What each adviser toolkit purchase covers, and until when. Stripe is the record of who paid; the database adds
// free access given by the owner and the people a buyer lets use the purchase.
import { addMonths } from './entitlements.mjs';

export const PLAN = 'support_file';
export const MONTHS = 12;
export const EARLY_DAYS = 60;          // buying again this close to the end adds 12 months to the end, so nobody loses time
export const PEOPLE_MAX = 4;           // besides the buyer
const API = 'https://api.stripe.com/v1', DAY = 86400;
const lower = (e) => String(e || '').trim().toLowerCase();
export const buyerOf = (s) => lower(s.customer_details?.email || s.customer_email);
export const chargeOf = (s) => (s.payment_intent && s.payment_intent.latest_charge) || null;

/** Pure: Stripe sessions in, every toolkit purchase out, oldest first: {id, created, until, state, renewed, renews}.
 *  state: active | ended | refunded | disputed | processing (a bank payment that hasn't cleared) | failed (one that never will).
 *  Only "Add 12 months" on the account page renews: it carries on from the purchase that ends first, with its strategy
 *  (`renews` lists the ones it follows). A purchase made anywhere else is a new one, for another strategy, and starts at once. */
export function toolkitPurchases(sessions, nowSec) {
  const seen = new Set(), all = (sessions || []).filter((s) => s.mode === 'payment' && s.metadata?.plan === PLAN && !seen.has(s.id) && seen.add(s.id))
    .sort((a, b) => a.created - b.created).map((s) => ({ id: s.id, created: s.created, buyer: buyerOf(s), session: s }));
  const open = [];
  for (const p of all) {
    const c = chargeOf(p.session), pi = p.session.payment_intent;
    p.until = addMonths(p.created, MONTHS); p.renewed = false; p.renews = [];
    if (p.session.payment_status !== 'paid') { p.state = pi && ['requires_payment_method', 'canceled'].includes(pi.status) ? 'failed' : 'processing'; continue; }
    if (c?.refunded) { p.state = 'refunded'; continue; }
    if (c?.disputed && !p.session.dispute_over) { p.state = 'disputed'; continue; }
    const before = p.session.metadata.renew === 'true' ? open.filter((o) => o.buyer === p.buyer && !o.renewed && o.until > p.created && o.until - p.created <= EARLY_DAYS * DAY).sort((a, b) => a.until - b.until)[0] : null;
    if (before) { before.renewed = true; p.renews = [before.id, ...before.renews]; p.until = addMonths(before.until, MONTHS); }
    p.state = p.until > nowSec ? 'active' : 'ended'; open.push(p);
  }
  return all;
}

export async function stripeGet(secretKey, path, params, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl(`${API}${path}?${params}`, { headers: { Authorization: `Bearer ${secretKey}` } }), b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b?.error?.message || `stripe ${path} failed (${r.status})`);
  return b;
}
/** Stripe marks a charge "disputed" for good, even after the customer's bank drops it or we win. Ask how each one stands. */
async function settleDisputes({ secretKey, sessions, fetchImpl }) {
  await Promise.all(sessions.filter((s) => chargeOf(s)?.disputed && s.payment_intent?.id).map(async (s) => {
    try { const l = (await stripeGet(secretKey, '/disputes', new URLSearchParams({ payment_intent: s.payment_intent.id, limit: '10' }), fetchImpl)).data || []; s.dispute_over = l.length > 0 && l.every((d) => ['won', 'warning_closed', 'prevented'].includes(d.status)); } catch { /* can't tell: treat it as open */ }
  }));
  return sessions;
}
/** Every page of completed checkouts. `email` narrows it to one buyer; Stripe keeps the capitals the buyer typed, so both spellings are tried. */
export async function completedSessions({ secretKey, email, since, expand = ['data.payment_intent.latest_charge'], status = 'complete', max = 200, fetchImpl }) {
  if (!secretKey) throw new Error('completedSessions requires secretKey');
  const all = [];
  for (const e of email ? new Set([lower(email), String(email).trim()]) : [null]) {
    for (let after = null, page = 0; page < max; page++) {
      const q = new URLSearchParams({ status, limit: '100' });
      if (e) q.set('customer_details[email]', e); if (since) q.set('created[gte]', String(since)); if (after) q.set('starting_after', after);
      expand.forEach((x) => q.append('expand[]', x));
      const b = await stripeGet(secretKey, '/checkout/sessions', q, fetchImpl), l = b.data || [];
      all.push(...l); if (!b.has_more || !l.length) break; after = l[l.length - 1].id;
    }
  }
  return settleDisputes({ secretKey, sessions: all, fetchImpl });
}

/** Subscriptions that would still charge this person: an account can't be deleted while one is running. */
export async function willChargeAgain({ secretKey, email, fetchImpl }) {
  const found = await stripeGet(secretKey, '/customers', new URLSearchParams([['email', lower(email)], ['limit', '100'], ['expand[]', 'data.subscriptions']]), fetchImpl);
  return (found.data || []).flatMap((c) => c.subscriptions?.data || []).some((s) => ['active', 'trialing', 'past_due', 'unpaid'].includes(s.status) && !s.cancel_at_period_end && !s.cancel_at);
}

/** Purchases this person may use right now: their own, ones shared with them, and free access. Oldest-ending first. */
export async function coverageFor({ env, db, email, nowSec = Math.floor(Date.now() / 1000), fetchImpl }) {
  const me = lower(email), shared = db ? await db.select('firm_people', { person_email: `eq.${me}`, removed_at: 'is.null', select: 'owner_email' }) : [];
  const owners = [...new Set(shared.map((r) => r.owner_email))].slice(0, 10), who = [me, ...owners];
  const [lists, grants] = await Promise.all([
    Promise.all(who.map((e, i) => completedSessions({ secretKey: env.STRIPE_SECRET_KEY, email: i ? e : email, fetchImpl }))),
    db ? db.select('toolkit_grants', { email: `in.(${who.map((e) => `"${e.replace(/["\\]/g, '')}"`).join(',')})`, select: 'id,email,created_at,until' }) : []]);
  const out = [];
  lists.forEach((l, i) => toolkitPurchases(l, nowSec).filter((p) => p.state === 'active').forEach((p) => out.push({ id: p.id, until: p.until, owner: who[i], mine: i === 0, renewed: p.renewed, renews: p.renews })));
  grants.forEach((g) => { const until = Math.floor(Date.parse(g.until) / 1000); if (until > nowSec) out.push({ id: g.id, until, owner: g.email, mine: g.email === me, free: true }); });
  return out.sort((a, b) => a.until - b.until);
}
