// POST /api/checkout — start a Stripe Checkout Session.
// Two paths, both bind the session to a single email so the webhook's entitlement mapping is reliable:
//   1. Signed in: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`; we
//      verify it and use the caller's email (this path is unchanged and takes precedence).
//   2. Pay-first (no session): the browser sends {email} in the body. Stripe PREFILLS that email
//      read-only and collects payment, so the email that pays == the email we stamp == the entitlement
//      key. No account is required before paying; the buyer signs in with this email afterward to use
//      Pro. Accepting an unauthenticated email is safe: paying only ever grants Pro to that same email
//      (keyed on the webhook), never free access, and Stripe confirms it on its hosted page.
import { AWAY, callerOf } from './_lib/auth.mjs';
import { completedSessions, customersOf, isLive, knownAs, subscriptionsOf, toolkitPurchases } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { allowVisitor } from './_lib/ratelimit.mjs';
import { isKnown } from './_lib/signin.mjs';
import { createCheckoutSession, createSupportFileSession, onlyOneOpen } from './_lib/stripe.mjs';
import { onSale, PLAN as SUPPORT_FILE, PRICE_CENTS } from './_lib/supportfile.mjs';
import { storeFromEnv } from './_lib/store.mjs';
import { baseUrlFrom } from './_lib/baseurl.mjs';

// Return URLs come from baseUrlFrom(), which honors the Origin header only for our own hosts
// (otherwise a forged Origin would turn Stripe into an open redirect). See _lib/baseurl.mjs.

/**
 * @param deps - test injection: { env, verify, createSession, createSupportFileSession, customers, oneOpen, store, db, bought, fetchImpl } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const env = deps.env || process.env;
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  const db = deps.db || dbFrom(env, deps.fetchImpl);
  if (!(await allowVisitor({ db, env, req, kind: 'checkout' }))) return res.status(429).json({ error: 'Too many tries. Please wait a while and try again.' });

  // Parse the body once: {plan} (which tier) and, for the pay-first path, {email}.
  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { body = {}; }
  const plan = (body && typeof body.plan === 'string') ? body.plan : 'pro_annual';

  // Resolve the buyer's email. A valid signed-in session wins (trusted); otherwise accept a well-formed
  // email from the body (pay-first). Only the body email is lowercased, to keep the signed-in path's
  // behavior byte-identical; the webhook lowercases for entitlement keying regardless.
  let email = null, who = null;
  try { who = await callerOf(req, env, deps.verify); } catch { if (plan === SUPPORT_FILE) return res.status(503).json({ error: AWAY }); }
  if (who) email = String(who.email);
  if (!email) {
    const be = body && typeof body.email === 'string' ? body.email.trim() : '';
    if (be.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(be)) email = be.toLowerCase();
  }
  if (!email) return res.status(401).json({ error: 'unauthenticated' });

  const secretKey = env.STRIPE_SECRET_KEY;

  if (plan === SUPPORT_FILE) {
    if (!onSale(env)) return res.status(503).json({ error: 'This isn\u2019t on sale yet.' });
    if (!who) return res.status(401).json({ error: 'unauthenticated' });      // the file is saved to an account, so sign in first
    // Someone whose bank payment is still on its way must not pay twice. If we can't tell, sell.
    try {
      const bought = await (deps.bought || (async () => completedSessions({ secretKey, db, emails: (await knownAs(db, email)).emails, fetchImpl: deps.fetchImpl })))();
      if (toolkitPurchases(bought, Math.floor(Date.now() / 1000)).some((p) => p.state === 'processing')) return res.status(409).json({ error: 'Your bank payment for the toolkit is on its way. It usually takes up to 4 business days, and we email you when it arrives.' });
    } catch (e) { console.error('checkout: earlier orders', e && e.message); }
    const base = `${baseUrlFrom(req, env)}/${{ track: 'track-record-check', sheet: 'fact-sheet', fees: 'fee-check', billing: 'fee-billing', year: 'fee-year', account: 'account' }[body.page] || 'proof'}`;
    try {
      const s = await (deps.createSupportFileSession || createSupportFileSession)({ secretKey, priceId: env.STRIPE_PRICE_SUPPORT_FILE, priceCents: PRICE_CENTS, email, renew: body.page === 'account',
        successUrl: `${base}?paid=1`, cancelUrl: `${base}?paid=0`, automaticTax: env.STRIPE_AUTOMATIC_TAX === 'true' });
      return s && s.url ? res.status(200).json({ url: s.url }) : res.status(502).json({ error: 'no checkout url' });
    } catch (e) {
      console.error('checkout: support file', e && e.message);
      return res.status(502).json({ error: 'Checkout didn\u2019t start. Please try again.' });
    }
  }

  // Map the plan to a configured Stripe price. Unknown/absent plan falls back to the legacy single
  // price (STRIPE_PRICE_ID), so this stays backward-compatible until the tiered prices are configured.
  const priceByPlan = {
    pro_annual: env.STRIPE_PRICE_PRO_ANNUAL,
    pro_monthly: env.STRIPE_PRICE_PRO_MONTHLY,
  };
  const priceId = priceByPlan[plan] || env.STRIPE_PRICE_ID;
  if (plan === 'team') return res.status(410).json({ error: 'The Team plan is not on sale.' });      // its seats were never built; old Team subscriptions still work
  if (!secretKey || !priceId) return res.status(503).json({ error: 'checkout not configured' });

  // Never sell a second subscription. Someone signed out whom we already know signs in first: the answer is the same for every such
  // address, so it doesn't say who has Pro. Our own database being away doesn't stop a sale; Stripe is asked in any case.
  const signInFirst = () => res.status(409).json({ error: 'sign_in_first' });
  try {
    const have = await (deps.store || storeFromEnv(env)).get(email);
    if (have && have.pro) return who ? res.status(409).json({ error: 'already_pro' }) : signInFirst();
    if (!who && await isKnown({ db, env, email })) return signInFirst();
  } catch { /* checkout still works without it */ }
  let customerId = null;
  try {
    const known = await knownAs(db, email).catch(() => ({ emails: [email], customers: [] })), people = await (deps.customers || customersOf)({ secretKey, ...known, fetchImpl: deps.fetchImpl }), live = subscriptionsOf(people).filter(isLive);
    if (live.length) return !who ? signInFirst() : res.status(409).json({ error: live.some((s) => s.status === 'active' || s.status === 'trialing') ? 'already_pro' : 'You already have a subscription, but its last payment didn\u2019t go through. Open \u201cManage my subscription\u201d on your account page to pay, use another card or cancel it.' });
    if (who) customerId = people.find((c) => String(c.email || '').trim().toLowerCase() === email.trim().toLowerCase())?.id || null;
  } catch (e) {
    console.error('checkout: subscriptions', e && e.message);
    return res.status(502).json({ error: 'Checkout didn\u2019t start. Please try again.' });
  }

  const base = baseUrlFrom(req, env);
  const createSession = deps.createSession || createCheckoutSession;
  try {
    let session = await createSession({
      secretKey,
      priceId,
      plan: 'pro',
      email,
      ...(customerId ? { customerId } : {}),
      successUrl: `${base}/web/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}/web/?checkout=cancel`,
      automaticTax: env.STRIPE_AUTOMATIC_TAX === 'true',
    });
    if (!session || !session.url) return res.status(502).json({ error: 'no checkout url' });
    try { session = await (deps.oneOpen || onlyOneOpen)({ secretKey, email, session, fetchImpl: deps.fetchImpl }); } catch (e) { console.error('checkout: other open pages', e && e.message); }     // the webhook tells the owner if two are ever paid
    return res.status(200).json({ url: session.url });
  } catch (e) {
    console.error('checkout:', e && e.message);
    return res.status(502).json({ error: 'Checkout didn\u2019t start. Please try again.' });
  }
}
