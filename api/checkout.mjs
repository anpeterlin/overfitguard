// POST /api/checkout — start a Stripe Checkout Session.
// Buyers sign in first: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`, and we use the caller's email. So what is
// paid for always has an account to go to, nobody can pay twice unseen, and a stranger learns nothing about an address.
import { AWAY, callerOf } from './_lib/auth.mjs';
import { areasOf, BRANDS, isOpen, overlaps } from './_lib/brand.mjs';
import { completedSessions, customersOf, EARLY_DAYS, isLive, knownAs, left, rulesFor, subscriptionsOf, toolkitPurchases } from './_lib/coverage.mjs';
import { daysUntil, localDay } from './_lib/dates.mjs';
import { dbFrom } from './_lib/db.mjs';
import { allowVisitor } from './_lib/ratelimit.mjs';
import { createCheckoutSession, createObeloroSession, createSupportFileSession, onlyOneOpen } from './_lib/stripe.mjs';
import { FEE_TOOLS, obeloroOnSale, onSale, PRICE_CENTS, strategyOf } from './_lib/supportfile.mjs';
import { storeFromEnv } from './_lib/store.mjs';
import { baseUrlFrom } from './_lib/baseurl.mjs';

// Return URLs come from baseUrlFrom(), which honors the Origin header only for our own hosts
// (otherwise a forged Origin would turn Stripe into an open redirect). See _lib/baseurl.mjs.

const PAGE = { track: 'track-record-check', sheet: 'fact-sheet', fees: 'fee-check', billing: 'fee-billing', year: 'fee-year', account: 'account' };
const TEAM = 'The Team plan is not on sale.';

/**
 * @param deps - test injection: { env, verify, createSession, createSupportFileSession, createObeloroSession, customers, oneOpen, store, db, bought, fetchImpl } (all optional; production passes none).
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

  const brand = Object.values(BRANDS).find((b) => b.plan === plan);           // the toolkit they ask for, if it is one

  let who = null;
  try { who = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!who && plan === 'team') return res.status(410).json({ error: TEAM });
  if (!who) return res.status(brand || !body.email ? 401 : 409).json({ error: brand || !body.email ? 'unauthenticated' : 'sign_in_first' });
  const email = String(who.email);
  // What they pay for needs an account. The browser makes one at the first sign-in, but that request can fail.
  if (db) await db.insertNew('accounts', { email: email.trim().toLowerCase() }).catch((e) => console.error('checkout: account', e && e.message));

  const secretKey = env.STRIPE_SECRET_KEY;

  if (brand) {
    const fees = brand.key === 'obeloro', covers = areasOf(brand, env), page = body.page;
    if (!fees && isOpen(env) && FEE_TOOLS.includes(page)) return res.status(409).json({ error: 'The fee tools have moved to www.obeloro.com. This toolkit no longer covers them, so nothing was charged. Please open the tool there.' });
    if (!(fees ? obeloroOnSale(env) : onSale(env))) return res.status(503).json({ error: 'This isn\u2019t on sale yet.' });
    // Someone whose bank payment is still on its way must not pay twice, nor someone whose toolkit already covers what this page is for. If we can't tell, sell.
    try {
      const bought = await (deps.bought || (async () => completedSessions({ secretKey, db, emails: (await knownAs(db, email)).emails, fetchImpl: deps.fetchImpl })))(), nowSec = Math.floor(Date.now() / 1000), all = toolkitPurchases(bought, nowSec);
      if (all.some((p) => p.state === 'processing' && overlaps(p.covers, covers))) return res.status(409).json({ error: 'Your bank payment for the toolkit is on its way. It usually takes up to 4 business days, and we email you when it arrives.' });
      const kits = all.filter((p) => p.state === 'active' && covers.some((a) => left(p, a))), long = (p) => daysUntil(p.until, nowSec) > EARLY_DAYS;
      if (kits.some(long)) {
        // Another strategy needs its own purchase, so a page for one strategy sells as long as each toolkit is tied to one. The account page renews in the last 60 days.
        const rules = db ? await rulesFor(db, kits.flatMap((p) => [p.id, ...p.renews])) : [], open = kits.filter((p) => !rules.some((r) => r.purchase_id === p.id && r.closed));
        const have = page === 'account' ? open.every(long) && open[0] : open.find((p) => long(p) && (FEE_TOOLS.includes(page) || fees || strategyOf(p, rules) === null));
        if (have) return res.status(409).json({ covered: true, error: fees ? `You already have the fee tools, until ${localDay(have.until)}. You were not charged. In the last ${EARLY_DAYS} days you can add 12 months on your account page.` : `You already have the Adviser toolkit, until ${localDay(have.until)}. You were not charged. In its last ${EARLY_DAYS} days you can add 12 months on your account page. Another strategy needs its own toolkit: buy it on the page where you save its file.` });
      }
    } catch (e) { console.error('checkout: earlier orders', e && e.message); }
    const base = `${baseUrlFrom(req, env, brand)}/${fees && !FEE_TOOLS.includes(page) && page !== 'account' ? 'fee-check' : PAGE[page] || 'proof'}`;
    try {
      const order = { secretKey, priceCents: PRICE_CENTS, email, renew: page === 'account', successUrl: `${base}?paid=1`, cancelUrl: `${base}?paid=0`, automaticTax: env.STRIPE_AUTOMATIC_TAX === 'true', fetchImpl: deps.fetchImpl };
      const s = fees ? await (deps.createObeloroSession || createObeloroSession)(order) : await (deps.createSupportFileSession || createSupportFileSession)({ ...order, priceId: env.STRIPE_PRICE_SUPPORT_FILE, covers: isOpen(env) ? 'strategy' : null });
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
  if (plan === 'team') return res.status(410).json({ error: TEAM });      // its seats were never built; old Team subscriptions still work
  if (!secretKey || !priceId) return res.status(503).json({ error: 'checkout not configured' });

  // Never sell a second subscription. Our own database being away doesn't stop a sale; Stripe is asked in any case.
  try {
    const have = await (deps.store || storeFromEnv(env)).get(email);
    if (have && have.pro) return res.status(409).json({ error: 'already_pro' });
  } catch { /* checkout still works without it */ }
  let customerId = null;
  try {
    const known = await knownAs(db, email).catch(() => ({ emails: [email], customers: [] })), people = await (deps.customers || customersOf)({ secretKey, ...known, fetchImpl: deps.fetchImpl }), live = subscriptionsOf(people).filter(isLive);
    if (live.length) return res.status(409).json({ error: live.some((s) => s.status === 'active' || s.status === 'trialing') ? 'already_pro' : 'You already have a subscription, but its last payment didn\u2019t go through. Open \u201cManage my subscription\u201d on your account page to pay, use another card or cancel it.' });
    customerId = people.find((c) => String(c.email || '').trim().toLowerCase() === email.trim().toLowerCase())?.id || null;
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
