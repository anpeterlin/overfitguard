// POST /api/stripe-webhook — Stripe webhook receiver.
// Verifies the `Stripe-Signature` over the RAW body, then asks Stripe what that person has now and
// stores the answer (see _lib/entitlements.mjs for why the event itself is not trusted). bodyParser is disabled so we read the exact raw bytes the signature was computed over.
import { entitlementFromStripeEvent, verifyStripeSignature } from './_lib/stripe.mjs';
import { addMonths, INCLUDED_PRO_MONTHS, lookupEntitlement, subjectFromEvent } from './_lib/entitlements.mjs';
import { announceChange } from './_lib/lifecycle.mjs';
import { announceSale } from './_lib/sale.mjs';
import { storeFromEnv } from './_lib/store.mjs';

export const config = { api: { bodyParser: false } };

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param deps - test injection: { env, store, rawBody, lookup, wait, announce } (all optional; production passes none).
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

  // Email the customer and the owner. Never throws: access must not depend on email.
  await Promise.all([(deps.announce || announceSale)({ env, event }), (deps.change || (deps.announce ? async () => {} : announceChange))({ env, event })]);

  const subject = subjectFromEvent(event);
  if (!subject) return res.status(200).json({ ok: true, ignored: true });

  const store = deps.store || storeFromEnv(env);
  const lookup = deps.lookup || ((who) => lookupEntitlement({ secretKey: env.STRIPE_SECRET_KEY, ...who }));
  const wait = deps.wait || ((ms) => new Promise((done) => setTimeout(done, ms)));
  let ent = null;
  try {
    ent = await lookup(subject);
    // Several events arrive at once around a purchase. Before taking access away, look again, so a
    // reading from a moment before activation can't overwrite one from a moment after.
    if (!ent.pro) { await wait(1500); ent = await lookup(subject); }
  } catch (e) {
    console.error('stripe-webhook: lookup failed, using the event alone:', event.type, e && e.message);
    const fallback = entitlementFromStripeEvent(event);
    if (!fallback) return res.status(500).json({ error: 'stripe lookup failed' });   // Stripe will retry
    const bought = event.data.object;
    ent = { ...fallback, until: bought.mode === 'payment' && bought.created ? addMonths(bought.created, INCLUDED_PRO_MONTHS) : null };
  }
  if (!ent.email) return res.status(200).json({ ok: true, ignored: true });

  // Nothing to record for someone who has never had access (e.g. an unpaid checkout).
  if (!ent.pro && !(await store.get(ent.email))) return res.status(200).json({ ok: true, email: ent.email, pro: false });
  await store.set(ent.email, { ...ent, pro_until: ent.until ? new Date(ent.until * 1000).toISOString() : null });
  return res.status(200).json({ ok: true, email: ent.email, pro: ent.pro });
}
