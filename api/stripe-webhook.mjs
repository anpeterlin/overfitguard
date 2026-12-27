// POST /api/stripe-webhook — Stripe webhook receiver.
// Verifies the `Stripe-Signature` over the RAW body, then asks Stripe what that person has now and
// stores the answer (see _lib/entitlements.mjs for why the event itself is not trusted). bodyParser is disabled so we read the exact raw bytes the signature was computed over.
import { knownAs, leftUs, stripeGet } from './_lib/coverage.mjs';
import { lastDay } from './_lib/dates.mjs';
import { dbFrom } from './_lib/db.mjs';
import { entitlementFromStripeEvent, verifyStripeSignature } from './_lib/stripe.mjs';
import { INCLUDED_PRO_MONTHS, lookupEntitlement, subjectFromEvent } from './_lib/entitlements.mjs';
import { announceChange, whatWasPaid } from './_lib/lifecycle.mjs';
import { announceSale } from './_lib/sale.mjs';
import { storeFromEnv } from './_lib/store.mjs';

export const config = { api: { bodyParser: false }, maxDuration: 60 };

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param deps - test injection: { env, store, db, rawBody, lookup, wait, announce, change, fetchImpl } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const env = deps.env || process.env;
  const secret = env.STRIPE_WEBHOOK_SECRET;
  const raw = deps.rawBody != null ? deps.rawBody : await readRawBody(req);
  const signature = req.headers['stripe-signature'] || req.headers['Stripe-Signature'];

  if (!verifyStripeSignature(raw, signature, secret)) {
    return res.status(401).json({ error: 'invalid signature' });
  }

  let event;
  try { event = JSON.parse(raw); } catch { return res.status(400).json({ error: 'invalid json' }); }

  const lost = (step, e) => { console.error(`stripe-webhook: ${step} failed:`, event.type, e && e.message); return res.status(500).json({ error: `${step} failed` }); };   // Stripe tries again, for three days

  // Access first, then email: a mail service that hangs must not keep a paying customer out.
  let out = { ok: true, ignored: true }, about = {};
  try { out = await settleAccess({ env, event, deps, about }); } catch (e) { return lost('access', e); }
  // Emails that already went out are not repeated (see sendAll), so asking Stripe to try again is safe.
  const mail = await Promise.all([(deps.announce || announceSale)({ env, event, ...about, fetchImpl: deps.fetchImpl, wait: deps.wait }), (deps.change || (deps.announce ? async () => {} : announceChange))({ env, event, ...about, fetchImpl: deps.fetchImpl, wait: deps.wait })]);
  if (mail.some((m) => m && m.failed)) return lost('email', new Error('will try again'));
  return res.status(200).json(out);
}

/** Stores who has Pro. Notes in `about` what the emails need: is the order closed, is the person gone, which subscriptions charge them again. */
async function settleAccess({ env, event, deps, about }) {
  const db = deps.db || dbFrom(env, deps.fetchImpl), o = event.data?.object || {}, secretKey = env.STRIPE_SECRET_KEY;
  const left = await leftUs(db, o); about.closed = left.closed ? Date.parse(left.closed.created_at) || 0 : null;
  const buyer = o.customer_details?.email || o.customer_email || o.metadata?.email || o.billing_details?.email || o.receipt_email;
  about.gone = await left.gone(buyer);
  // They deleted their account, and now they have paid for something new: they are a customer again. An order from before was closed by the deletion.
  if (db && about.gone && !left.closed && buyer && /^checkout\.session\.(completed|async_payment_succeeded)$/.test(event.type) && o.payment_status !== 'unpaid') { await db.insertNew('accounts', { email: String(buyer).trim().toLowerCase() }); about.gone = false; }
  // The 12 months of a bank payment start on the day it arrived. Stripe's own lists don't keep that day.
  if (db && event.type === 'checkout.session.async_payment_succeeded' && o.id) await db.insertNew('bank_payments', { purchase_id: o.id, paid_at: new Date((event.created || Math.floor(Date.now() / 1000)) * 1000).toISOString() });
  // Note how the buyer typed their address: Stripe finds their payments only by that spelling.
  if (db && !about.gone && /^checkout\.session\.(completed|async_payment_succeeded)$/.test(event.type)) {
    const spelling = String(o.customer_details?.email || o.customer_email || '').trim().slice(0, 254);
    if (spelling) await db.insertNew('buyers', { email: spelling.toLowerCase(), spelling, customer_id: (typeof o.customer === 'string' ? o.customer : o.customer?.id) || '' });
  }
  // A dispute names only the payment, so look up whose it was.
  if (/^charge\.dispute\.(created|closed)$/.test(event.type)) {
    const charge = typeof o.charge === 'string' ? o.charge : o.charge?.id; if (!charge) return { ok: true, ignored: true };
    event = { type: 'charge.refunded', data: { object: await stripeGet(secretKey, `/charges/${encodeURIComponent(charge)}`, '', deps.fetchImpl) } };
  }
  // A charge without a customer carries the cardholder's address. The checkout has the one they bought with.
  if (event.type === 'charge.refunded' && !event.data.object.customer && !event.data.object.metadata?.email) { const { to } = await whatWasPaid({ secretKey, charge: event.data.object, fetchImpl: deps.fetchImpl }); if (to) event = { ...event, data: { object: { ...event.data.object, billing_details: { email: to } } } }; }
  const subject = subjectFromEvent(event);
  if (!subject) return { ok: true, ignored: true };

  const store = deps.store || storeFromEnv(env);
  const lookup = deps.lookup || (async (who) => lookupEntitlement({ secretKey, db, fetchImpl: deps.fetchImpl, ...who, ...(who.email ? await knownAs(db, who.email) : {}) }));
  const wait = deps.wait || ((ms) => new Promise((done) => setTimeout(done, ms)));
  let ent = null;
  try {
    ent = await lookup(subject);
    // Several events arrive at once around a purchase. Before taking access away, look again, so a
    // reading from a moment before activation can't overwrite one from a moment after.
    if (!ent.pro) { await wait(1500); ent = await lookup(subject); }
  } catch (e) {
    // Stripe can't be read. The event alone is good enough to give access, never to take it away: it may be about an old subscription.
    const fallback = entitlementFromStripeEvent(event);
    if (!fallback || !fallback.pro) throw e;
    console.error('stripe-webhook: lookup failed, using the event alone:', event.type, e && e.message);
    const bought = event.data.object;
    ent = { ...fallback, until: bought.mode === 'payment' && bought.created ? lastDay(bought.created, INCLUDED_PRO_MONTHS) : null };
  }
  if (!ent.email) return { ok: true, ignored: true };
  about.renewing = ent.renewing || [];
  if (await left.gone(ent.email)) return { ok: true, ignored: true };            // they deleted their account: don't write their address down again

  // Nothing to record for someone who has never had access (e.g. an unpaid checkout).
  if (!ent.pro && !(await store.get(ent.email))) return { ok: true, email: ent.email, pro: false };
  await store.set(ent.email, { ...ent, pro_until: ent.until ? new Date(ent.until * 1000).toISOString() : null });
  return { ok: true, email: ent.email, pro: ent.pro };
}
