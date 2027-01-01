// What each adviser toolkit purchase covers, and until when. Stripe is the record of who paid; the database adds
// free access given by the owner and the people a buyer lets use the purchase.
import { coversOf, grantCovers, toolkitBrand } from './brand.mjs';
import { daysUntil, lastDay } from './dates.mjs';
import { timedFetch } from './net.mjs';

export const PLAN = 'support_file';
export const MONTHS = 12;
export const EARLY_DAYS = 60;          // buying again this close to the end adds 12 months to the end, so nobody loses time
export const PEOPLE_MAX = 4;           // besides the buyer
const API = 'https://api.stripe.com/v1', DAY = 86400, BANK_DAYS = 10;
const lower = (e) => String(e || '').trim().toLowerCase();
export const buyerOf = (s) => lower(s.customer_details?.email || s.customer_email);
export const chargeOf = (s) => (s.payment_intent && s.payment_intent.latest_charge) || s.first_charge || null;

/** Pure: Stripe sessions in, every toolkit purchase out, oldest first: {id, brand, covers, created, until, state, carried, renewed, renews}.
 *  covers: 'strategy' (OverfitGuard's tools), 'fees' (Obeloro's), or both for a toolkit sold before Obeloro opened. A renewal carries on
 *  only what both purchases cover: `carried` lists what a later purchase has taken over, `renewed` says it was everything.
 *  state: active | ended | refunded | disputed | processing (a bank payment that hasn't cleared) | failed (one that never will).
 *  Only "Add 12 months" on the account page renews: it carries on from the purchase that ends first, with its strategy
 *  (`renews` lists the ones it follows). A purchase made anywhere else is a new one, for another strategy, and starts at once.
 *  `until` is the last second of the last day, in Chicago. */
export function toolkitPurchases(sessions, nowSec) {
  const seen = new Set(), all = (sessions || []).filter((s) => s.mode === 'payment' && toolkitBrand(s.metadata) && !seen.has(s.id) && seen.add(s.id))
    .sort((a, b) => a.created - b.created).map((s) => ({ id: s.id, brand: toolkitBrand(s.metadata).key, covers: coversOf(s.metadata), carried: [], created: s.created, buyer: buyerOf(s), session: s }));
  const open = [];
  for (const p of all) {
    const c = chargeOf(p.session), pi = p.session.payment_intent;
    // The 12 months start when the money arrives. For a bank payment that is days after the order; if we have no note of the day, we allow plenty.
    const paid = p.session.paid_at || p.created + (byBank(p.session) ? BANK_DAYS * DAY : 0); p.until = lastDay(paid, MONTHS); p.renewed = false; p.renews = [];
    if (!['paid', 'no_payment_required'].includes(p.session.payment_status)) { p.state = pi && ['requires_payment_method', 'canceled'].includes(pi.status) ? 'failed' : 'processing'; continue; }
    if (c?.refunded) { p.state = 'refunded'; continue; }
    if (c?.disputed && !p.session.dispute_over) { p.state = 'disputed'; continue; }
    const before = p.session.metadata.renew === 'true' ? open.filter((o) => o.buyer === p.buyer && p.covers.some((a) => left(o, a)) && o.until > p.created && daysUntil(o.until, p.created) <= EARLY_DAYS).sort((a, b) => a.until - b.until)[0] : null;
    if (before) { before.carried = before.covers.filter((a) => before.carried.includes(a) || p.covers.includes(a)); before.renewed = before.carried.length === before.covers.length; p.renews = [before.id, ...before.renews]; p.until = lastDay(Math.max(before.until, paid), MONTHS); }
    p.state = p.until > nowSec ? 'active' : 'ended'; open.push(p);
  }
  return all;
}

/** Does this purchase cover that, without a later one having taken it over? */
export const left = (p, area) => (p.covers || BOTH).includes(area) && !(p.carried || (p.renewed ? BOTH : [])).includes(area);
const BOTH = ['strategy', 'fees'];
const byBank = (s) => chargeOf(s)?.payment_method_details?.type === 'us_bank_account';

/** Stripe keeps an address exactly as the buyer typed it and finds it only that way. The webhook notes each spelling and customer number. */
export async function knownAs(db, email) {
  const me = lower(email), rows = db ? await db.select('buyers', { email: `eq.${me}`, select: 'spelling,customer_id' }) : [];
  return { emails: [...new Set([me, String(email || '').trim(), ...rows.map((r) => r.spelling)])].filter(Boolean), customers: [...new Set(rows.map((r) => r.customer_id).filter(Boolean))] };
}

export async function stripeGet(secretKey, path, params, fetchImpl = timedFetch) {
  const r = await fetchImpl(`${API}${path}?${params}`, { headers: { Authorization: `Bearer ${secretKey}` } }), b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b?.error?.message || `stripe ${path} failed (${r.status})`), { status: r.status });
  return b;
}
/** Stripe marks a charge "disputed" for good, even after the customer's bank drops it or we win. Ask how each one stands.
 *  If Stripe can't say just now, throw: guessing would take away, or give, access. If our key may never read disputes (403), waiting won't help:
 *  such a payment then counts as disputed (dispute_over is null, not false), and one of them doesn't stop the daily job for everybody. */
async function settleDisputes({ secretKey, sessions, fetchImpl }) {
  await Promise.all(sessions.filter((s) => chargeOf(s)?.disputed && (s.payment_intent?.id || chargeOf(s).payment_intent)).map(async (s) => {
    const l = (await stripeGet(secretKey, '/disputes', new URLSearchParams({ payment_intent: s.payment_intent?.id || chargeOf(s).payment_intent, limit: '10' }), fetchImpl).catch((e) => { if (e.status !== 403) throw e; console.error('[disputes] the Stripe key may not read disputes'); return { data: null }; })).data; s.dispute_over = l === null ? null : (l || []).length > 0 && l.every((d) => ['won', 'warning_closed', 'prevented'].includes(d.status));
  }));
  return sessions;
}
/** Stripe's list says when a bank payment was started, not when it arrived. The webhook notes that day (bank_payments); put it on the session. */
async function withArrivals(db, sessions) {
  const ids = [...new Set(sessions.filter(byBank).map((s) => s.id))].filter((i) => /^[A-Za-z0-9_]+$/.test(i)); if (!db) return sessions;
  for (let i = 0; i < ids.length; i += 100) { const at = Object.fromEntries((await db.select('bank_payments', { purchase_id: `in.(${ids.slice(i, i + 100).join(',')})`, select: 'purchase_id,paid_at' })).map((r) => [r.purchase_id, Math.floor(Date.parse(r.paid_at) / 1000)])); sessions.forEach((s) => { if (at[s.id]) s.paid_at = at[s.id]; }); }
  return sessions;
}
/** Every page of completed checkouts. `email` narrows it to one buyer; Stripe keeps the capitals the buyer typed, so both spellings are tried. */
export async function completedSessions({ secretKey, db, email, emails, since, expand = ['data.payment_intent.latest_charge'], status = 'complete', max = 200, fetchImpl }) {
  if (!secretKey) throw new Error('completedSessions requires secretKey');
  const all = [];
  for (const e of emails ? new Set(emails) : email ? new Set([lower(email), String(email).trim()]) : [null]) {
    for (let after = null, page = 0; page < max; page++) {
      const q = new URLSearchParams({ status, limit: '100' });
      if (e) q.set('customer_details[email]', e); if (since) q.set('created[gte]', String(since)); if (after) q.set('starting_after', after);
      expand.forEach((x) => q.append('expand[]', x));
      const b = await stripeGet(secretKey, '/checkout/sessions', q, fetchImpl), l = b.data || [];
      all.push(...l); if (!b.has_more || !l.length) break; after = l[l.length - 1].id;
    }
  }
  return withArrivals(db, await settleDisputes({ secretKey, sessions: all, fetchImpl }));
}

/** Stripe doesn't say on a subscription's checkout what became of its first payment, so a refund would go unseen. Looks it up. Later payments are renewals. */
export async function withFirstCharges({ secretKey, sessions, fetchImpl }) {
  const subs = sessions.filter((s) => s.mode === 'subscription' && s.customer && s.amount_total > 0); if (!subs.length) return sessions;
  const who = [...new Set(subs.map((s) => s.customer?.id || s.customer))], since = String(Math.min(...subs.map((s) => s.created))), charges = [];
  for (const c of who.length > 5 ? [null] : who) for (let after = null, page = 0; page < 200; page++) {
    const q = new URLSearchParams({ limit: '100', 'created[gte]': since }); if (c) q.set('customer', c); if (after) q.set('starting_after', after);
    const b = await stripeGet(secretKey, '/charges', q, fetchImpl), l = b.data || []; charges.push(...l); if (!b.has_more || !l.length) break; after = l[l.length - 1].id;
  }
  // a checkout stays open for a day, and is paid at its end
  subs.forEach((s) => { const c = s.customer?.id || s.customer; s.first_charge = charges.filter((x) => x.customer === c && x.status === 'succeeded' && x.created >= s.created && x.created <= s.created + DAY + 3600).sort((x, y) => x.created - y.created)[0] || null; });
  await settleDisputes({ secretKey, sessions: subs.filter((s) => s.first_charge), fetchImpl }); return sessions;
}

/** Every Stripe customer record this person has, with its subscriptions. */
export async function customersOf({ secretKey, emails = [], customers = [], fetchImpl }) {
  const all = new Map(), sub = 'subscriptions';
  await Promise.all([...[...new Set(emails)].map(async (e) => { ((await stripeGet(secretKey, '/customers', new URLSearchParams([['email', e], ['limit', '100'], ['expand[]', `data.${sub}`]]), fetchImpl)).data || []).forEach((c) => all.set(c.id, c)); }),
    ...customers.map(async (id) => { const c = await stripeGet(secretKey, `/customers/${encodeURIComponent(id)}`, new URLSearchParams([['expand[]', sub]]), fetchImpl); if (!c.deleted) all.set(c.id, c); })]);
  return [...all.values()];
}

/** Every subscription on these customer records, each once. */
export const subscriptionsOf = (people) => [...new Map(people.flatMap((c) => c.subscriptions?.data || []).map((s, i) => [s.id || i, s])).values()];
/** Not over: it charges again, or runs to the end of a period. */
export const isLive = (s) => ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(s.status);
/** Would this one still charge the customer? An account can't be deleted while one would. */
export const chargesAgain = (s) => isLive(s) && s.status !== 'paused' && !s.cancel_at_period_end && !s.cancel_at;

/** Purchases this person may use right now: their own, ones shared with them, and free access. Oldest-ending first. */
export async function coverageFor({ env, db, email, nowSec = Math.floor(Date.now() / 1000), fetchImpl }) {
  const me = lower(email), shared = db ? await db.select('firm_people', { person_email: `eq.${me}`, removed_at: 'is.null', select: 'owner_email' }) : [];
  const owners = [...new Set(shared.map((r) => r.owner_email))].slice(0, 10), who = [me, ...owners];
  const [lists, grants] = await Promise.all([
    Promise.all(who.map(async (e, i) => completedSessions({ secretKey: env.STRIPE_SECRET_KEY, db, emails: (await knownAs(db, i ? e : email)).emails, fetchImpl }))),
    db ? db.select('toolkit_grants', { email: `in.(${who.map((e) => `"${e.replace(/["\\]/g, '')}"`).join(',')})`, select: 'id,email,created_at,until,note' }) : []]);
  const out = [];
  lists.forEach((l, i) => toolkitPurchases(l, nowSec).filter((p) => p.state === 'active').forEach((p) => out.push({ id: p.id, until: p.until, owner: who[i], mine: i === 0, renewed: p.renewed, renews: p.renews, covers: p.covers, carried: p.carried })));
  grants.forEach((g) => { const until = Math.floor(Date.parse(g.until) / 1000); if (until > nowSec) out.push({ id: g.id, until, owner: g.email, mine: g.email === me, free: true, covers: grantCovers(g.note), carried: [] }); });
  const closed = new Set((await rulesFor(db, out.map((p) => p.id))).filter((r) => r.closed).map((r) => r.purchase_id));
  return out.filter((p) => !closed.has(p.id)).sort((a, b) => a.until - b.until);
}
/** What we remember about purchases: the one strategy each covers, and the ones closed because their buyer deleted the account. */
export async function rulesFor(db, ids) {
  const safe = [...new Set(ids)].filter((i) => /^[A-Za-z0-9_]+$/.test(i)); if (!db || !safe.length) return [];
  return db.select('purchase_rules', { purchase_id: `in.(${safe.join(',')})`, select: 'purchase_id,strategy_key,closed,created_at' });
}
/** Has the person this Stripe object is about deleted their account? Deleting marks their purchases, payments and customer numbers as closed.
 *  -> {closed: this very order was closed, or null; gone(email): they are marked, and have not signed up again} */
export async function leftUs(db, o) {
  const idOf = (v) => (typeof v === 'string' ? v : v?.id), marks = (await rulesFor(db, [o?.id, o?.customer, o?.payment_intent].map(idOf).filter(Boolean))).filter((r) => r.closed);
  return { closed: marks.find((r) => r.purchase_id === o.id) || null, gone: async (email) => marks.length > 0 && !(email && (await db.select('accounts', { email: `eq.${lower(email)}`, select: 'email', limit: '1' })).length) };
}
