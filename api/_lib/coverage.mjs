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

/** Pure: Stripe sessions in, every toolkit purchase out, oldest first: {id, created, until, state, renewed, session}.
 *  state: active | ended | refunded | disputed | processing (a bank payment that hasn't cleared). */
export function toolkitPurchases(sessions, nowSec) {
  const seen = new Set(), all = (sessions || []).filter((s) => s.mode === 'payment' && s.metadata?.plan === PLAN && !seen.has(s.id) && seen.add(s.id))
    .sort((a, b) => a.created - b.created).map((s) => ({ id: s.id, created: s.created, buyer: buyerOf(s), session: s }));
  const open = [];
  for (const p of all) {
    const c = chargeOf(p.session);
    p.until = addMonths(p.created, MONTHS); p.renewed = false;
    if (p.session.payment_status !== 'paid') { p.state = 'processing'; continue; }
    if (c?.refunded) { p.state = 'refunded'; continue; }
    if (c?.disputed) { p.state = 'disputed'; continue; }
    const before = open.filter((o) => o.buyer === p.buyer && !o.renewed && o.until > p.created - EARLY_DAYS * DAY && o.until - p.created <= EARLY_DAYS * DAY).sort((a, b) => a.until - b.until)[0];
    if (before) { before.renewed = true; if (before.until > p.created) p.until = addMonths(before.until, MONTHS); }
    p.state = p.until > nowSec ? 'active' : 'ended'; open.push(p);
  }
  return all;
}

export async function stripeGet(secretKey, path, params, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl(`${API}${path}?${params}`, { headers: { Authorization: `Bearer ${secretKey}` } }), b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b?.error?.message || `stripe ${path} failed (${r.status})`);
  return b;
}
/** Every page of completed checkouts. `email` narrows it to one buyer; Stripe keeps the capitals the buyer typed, so both spellings are tried. */
export async function completedSessions({ secretKey, email, since, expand = ['data.payment_intent.latest_charge'], status = 'complete', max = 40, fetchImpl }) {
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
  return all;
}

/** Purchases this person may use right now: their own, ones shared with them, and free access. Oldest-ending first. */
export async function coverageFor({ env, db, email, nowSec = Math.floor(Date.now() / 1000), fetchImpl }) {
  const me = lower(email), shared = db ? await db.select('firm_people', { person_email: `eq.${me}`, select: 'owner_email' }) : [];
  const owners = [...new Set(shared.map((r) => r.owner_email))].slice(0, 10), who = [me, ...owners];
  const [lists, grants] = await Promise.all([
    Promise.all(who.map((e, i) => completedSessions({ secretKey: env.STRIPE_SECRET_KEY, email: i ? e : email, fetchImpl }))),
    db ? db.select('toolkit_grants', { email: `in.(${who.map((e) => `"${e.replace(/["\\]/g, '')}"`).join(',')})`, select: 'id,email,created_at,until' }) : []]);
  const out = [];
  lists.forEach((l, i) => toolkitPurchases(l, nowSec).filter((p) => p.state === 'active').forEach((p) => out.push({ id: p.id, until: p.until, owner: who[i], mine: i === 0, renewed: p.renewed })));
  grants.forEach((g) => { const until = Math.floor(Date.parse(g.until) / 1000); if (until > nowSec) out.push({ id: g.id, until, owner: g.email, mine: g.email === me, free: true }); });
  return out.sort((a, b) => a.until - b.until);
}
