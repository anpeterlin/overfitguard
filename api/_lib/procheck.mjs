// Once a day: does what we store about Pro still agree with Stripe? Stripe tells us about changes, and stops trying after three days. If our
// server was down that long, Pro would otherwise stay on for ever, or never start.
import { knownAs, leftUs, stripeGet } from './coverage.mjs';
import { lookupEntitlement } from './entitlements.mjs';

const DAY = 86400e3, lower = (e) => String(e || '').trim().toLowerCase();

/** `active`: Stripe's running subscriptions, with their customer. Goes through everyone who has Pro, the one checked longest ago first, then through
 *  those who pay and don't have it. -> notes for the owner. Throws when a list can't be read. */
export async function checkPro({ env, db, store, nowSec, active = [], fetchImpl, until = Infinity }) {
  const notes = [], rows = await db.select('entitlements', { select: 'email,pro,pro_until,plan,status,updated_at', order: 'updated_at' }), secretKey = env.STRIPE_SECRET_KEY;
  const look = async (email) => lookupEntitlement({ secretKey, db, email, nowSec, fetchImpl, ...(await knownAs(db, email)) }), save = (email, ent) => store.set(email, { ...ent, pro_until: ent.until ? new Date(ent.until * 1000).toISOString() : null });
  const failed = (e) => { notes.push({ failed: `Pro check: ${e && e.message}` }); return notes.filter((n) => n.failed).length >= 3; }, late = () => Date.now() > until;
  /** Proof that it ended since we last wrote it down. Without proof it stays on: the owner may have given it by hand, or it was bought under another address. */
  const ended = async (r, ent) => {
    if (ent.lost.some((until) => Math.abs(until * 1000 - Date.parse(r.pro_until)) < DAY)) return true;      // this is the Pro that payment bought, not one given since
    for (const customer of ent.customers) if (((await stripeGet(secretKey, '/subscriptions', new URLSearchParams({ customer, status: 'all', limit: '100' }), fetchImpl)).data || []).some((s) => s.ended_at && s.ended_at * 1000 > Date.parse(r.updated_at))) return true;
    return false;
  };
  for (const r of rows.filter((x) => x.pro)) {
    if (late()) break;                                                       // the rest come first tomorrow
    if (r.pro_until && Date.parse(r.pro_until) <= nowSec * 1000) continue;   // it has ended by itself
    try {
      let ent = await look(r.email);
      if (ent.renewing.length > 1) notes.push({ two: ent.renewing, email: r.email });
      if (!ent.pro) {
        if (!(await ended(r, ent))) { notes.push({ key: 'unknown', email: r.email, text: `${r.email} has Pro here, but we found no payment for it in Stripe. It was left on. If you gave it, there is nothing to do.` }); continue; }
        ent = await look(r.email);                                           // they may have bought it again this very minute
        if (!ent.pro) notes.push({ key: `off-${nowSec}`, email: r.email, text: `${r.email} still had Pro here after it had ended in Stripe. It is off now.` });
      }
      await save(r.email, ent);
    } catch (e) { if (failed(e)) break; }
  }
  const has = new Set(rows.filter((r) => r.pro && !(r.pro_until && Date.parse(r.pro_until) <= nowSec * 1000)).map((r) => r.email));
  for (const s of active) {
    const email = lower(s.customer?.email); if (late()) break; if (!email || has.has(email)) continue; has.add(email);
    try {
      if (await (await leftUs(db, { id: s.id, customer: s.customer })).gone(email)) continue;       // they deleted their account
      const ent = await look(email); if (!ent.pro) continue;
      await save(email, ent); notes.push({ key: `on-${nowSec}`, email, text: `${email} pays for Pro, but didn\u2019t have it here. It is on now. Write to them if they had to wait.` });
    } catch (e) { if (failed(e)) break; }
  }
  return notes;
}
