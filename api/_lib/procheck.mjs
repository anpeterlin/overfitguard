// Once a day: does what we store about Pro still agree with Stripe? Stripe tells us about changes, and stops trying after three days. If our
// server was down that long, Pro would otherwise stay on for ever.
import { knownAs } from './coverage.mjs';
import { lookupEntitlement } from './entitlements.mjs';

/** Goes through everyone who has Pro, the one checked longest ago first. -> notes for the owner. Throws when the list can't be read. */
export async function checkPro({ env, db, store, nowSec, fetchImpl, until = Infinity }) {
  const notes = [], rows = await db.select('entitlements', { pro: 'is.true', select: 'email,pro_until,plan,status', order: 'updated_at', limit: '500' });
  for (const r of rows) {
    if (Date.now() > until) break;                                           // the rest come first tomorrow
    if (r.pro_until && Date.parse(r.pro_until) <= nowSec * 1000) continue;   // it has ended by itself
    try {
      const ent = await lookupEntitlement({ secretKey: env.STRIPE_SECRET_KEY, db, email: r.email, nowSec, fetchImpl, ...(await knownAs(db, r.email)) });
      if (ent.renewing.length > 1) notes.push({ two: ent.renewing, email: r.email });
      if (ent.pro) await store.set(r.email, { ...ent, pro_until: ent.until ? new Date(ent.until * 1000).toISOString() : null });
      else if (ent.seen) { await store.set(r.email, { ...ent, pro_until: null }); notes.push({ key: `off-${nowSec}`, email: r.email, text: `${r.email} still had Pro here after it had ended in Stripe. It is off now.` }); }
      else notes.push({ key: 'unknown', email: r.email, text: `${r.email} has Pro here, but Stripe has no customer or payment with that address. It was left on.` });      // given by hand?
    } catch (e) { notes.push({ failed: `Pro check: ${e && e.message}` }); if (notes.filter((n) => n.failed).length >= 3) break; }
  }
  return notes;
}
