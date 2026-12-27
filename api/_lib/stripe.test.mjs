// Tests for the Stripe webhook layer (signature verification + event → entitlement mapping).
// Run: node --test api/_lib/stripe.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import {
  createCheckoutSession, renewalConsent, createPortalSession, encodeStripeForm, entitlementFromStripeEvent,
  findStripeCustomerIdByEmail, verifyStripeSignature,
} from './stripe.mjs';
import { MemoryStore } from './store.mjs';
import stripeWebhookHandler from '../stripe-webhook.mjs';
import checkout from '../checkout.mjs';
const checkoutHandler = (req, res, deps = {}) => checkout(req, res, { customers: async () => [], oneOpen: async ({ session }) => session, ...deps });    // Stripe knows nobody here
import portalHandler from '../portal.mjs';

const SECRET = 'whsec_test_123';
const sign = (body, t, secret = SECRET) =>
  `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

const mockRes = () => ({
  statusCode: 0, body: null,
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
});

test('verifyStripeSignature: valid passes; tampered/wrong-secret/expired/malformed fail', () => {
  const now = 1_700_000_000;
  const body = JSON.stringify({ type: 'checkout.session.completed' });
  assert.equal(verifyStripeSignature(body, sign(body, now), SECRET, { nowSec: now }), true);
  // within tolerance (100s old)
  assert.equal(verifyStripeSignature(body, sign(body, now - 100), SECRET, { nowSec: now }), true);
  // tampered body
  assert.equal(verifyStripeSignature(body + 'x', sign(body, now), SECRET, { nowSec: now }), false);
  // wrong secret
  assert.equal(verifyStripeSignature(body, sign(body, now, 'whsec_other'), SECRET, { nowSec: now }), false);
  // expired (older than 300s tolerance)
  assert.equal(verifyStripeSignature(body, sign(body, now - 4000), SECRET, { nowSec: now }), false);
  // malformed / missing pieces
  assert.equal(verifyStripeSignature(body, 'v1=abc', SECRET, { nowSec: now }), false);
  assert.equal(verifyStripeSignature(body, `t=${now}`, SECRET, { nowSec: now }), false);
  assert.equal(verifyStripeSignature(body, '', SECRET, { nowSec: now }), false);
  assert.equal(verifyStripeSignature(body, sign(body, now), '', { nowSec: now }), false);
});

test('verifyStripeSignature: accepts when any of multiple v1 signatures matches (key rotation)', () => {
  const now = 1_700_000_000;
  const body = '{}';
  const good = crypto.createHmac('sha256', SECRET).update(`${now}.${body}`).digest('hex');
  const header = `t=${now},v1=deadbeef,v1=${good}`;
  assert.equal(verifyStripeSignature(body, header, SECRET, { nowSec: now }), true);
});

test('entitlement mapping: checkout.session.completed grants Pro (email required, must be paid)', () => {
  const ok = entitlementFromStripeEvent({
    type: 'checkout.session.completed',
    data: { object: { payment_status: 'paid', customer: 'cus_1', customer_details: { email: 'A@B.com' } } },
  });
  assert.deepEqual(ok, { email: 'a@b.com', plan: 'pro', source: 'stripe', customerId: 'cus_1', pro: true, status: 'active' });
  // unpaid session → no grant
  assert.equal(entitlementFromStripeEvent({
    type: 'checkout.session.completed',
    data: { object: { payment_status: 'unpaid', customer_details: { email: 'a@b.com' } } },
  }), null);
  // no email → null
  assert.equal(entitlementFromStripeEvent({
    type: 'checkout.session.completed', data: { object: { payment_status: 'paid' } },
  }), null);
});

test('entitlement mapping: subscription lifecycle grants/revokes by status (email from metadata)', () => {
  const sub = (status) => entitlementFromStripeEvent({
    type: 'customer.subscription.updated',
    data: { object: { status, customer: 'cus_9', metadata: { email: 'q@fund.com' } } },
  });
  assert.equal(sub('active').pro, true);
  assert.equal(sub('trialing').pro, true);
  assert.equal(sub('past_due').pro, false);
  assert.equal(sub('canceled').pro, false);
  const del = entitlementFromStripeEvent({
    type: 'customer.subscription.deleted',
    data: { object: { status: 'canceled', metadata: { email: 'q@fund.com' } } },
  });
  assert.equal(del.pro, false);
  assert.equal(del.email, 'q@fund.com');
});

test('entitlement mapping: tier comes from metadata.plan (team) else defaults to pro', () => {
  const team = entitlementFromStripeEvent({
    type: 'checkout.session.completed',
    data: { object: { payment_status: 'paid', customer_details: { email: 'f@fund.com' }, metadata: { plan: 'team' } } },
  });
  assert.equal(team.plan, 'team');
  assert.equal(team.pro, true);
  const pro = entitlementFromStripeEvent({
    type: 'customer.subscription.updated',
    data: { object: { status: 'active', metadata: { email: 'q@x.com' } } },
  });
  assert.equal(pro.plan, 'pro');
});

test('entitlement mapping: irrelevant events → null', () => {
  assert.equal(entitlementFromStripeEvent({ type: 'invoice.created', data: { object: {} } }), null);
  assert.equal(entitlementFromStripeEvent({ type: 'ping', data: { object: {} } }), null);
  assert.equal(entitlementFromStripeEvent({}), null);
});

test('encodeStripeForm: nests arrays and objects into Stripe bracket syntax', () => {
  const out = encodeStripeForm({
    mode: 'subscription',
    line_items: [{ price: 'price_1', quantity: 1 }],
    metadata: { email: 'a@b.com' },
    subscription_data: { metadata: { email: 'a@b.com' } },
  });
  const pairs = out.split('&');
  assert.ok(pairs.includes('mode=subscription'));
  assert.ok(pairs.includes('line_items%5B0%5D%5Bprice%5D=price_1'));       // line_items[0][price]=price_1
  assert.ok(pairs.includes('line_items%5B0%5D%5Bquantity%5D=1'));
  assert.ok(pairs.includes('metadata%5Bemail%5D=a%40b.com'));             // metadata[email]=a@b.com
  assert.ok(pairs.includes('subscription_data%5Bmetadata%5D%5Bemail%5D=a%40b.com'));
});

const PRICE = { ok: true, json: async () => ({ unit_amount: 14900, currency: 'usd', recurring: { interval: 'year', interval_count: 1 } }) };
const isPrice = (u) => u.startsWith('https://api.stripe.com/v1/prices/');

test('checkout: the buyer must tick the approved renewal terms, at the price being charged', async () => {
  const approved = (p) => `I agree that my subscription renews automatically at ${p}, plus any taxes, until I cancel, and I agree to the [Terms](https://www.overfitguard.com/web/terms.html). I can cancel anytime from my account.`;
  assert.equal(renewalConsent(await PRICE.json()), approved('$149 every year'));
  assert.equal(renewalConsent({ unit_amount: 1900, currency: 'usd', recurring: { interval: 'month' } }), approved('$19 every month'));
  assert.equal(renewalConsent({ unit_amount: 14950, currency: 'usd', recurring: { interval: 'month', interval_count: 6 } }), approved('$149.50 every 6 months'));
  assert.throws(() => renewalConsent({ unit_amount: 75000, currency: 'usd' }), /not a subscription/);
  let body = '';
  await createCheckoutSession({ secretKey: 's', priceId: 'p', email: 'a@b.com', fetchImpl: async (u, o) => { if (isPrice(u)) return PRICE; body = o.body; return { ok: true, json: async () => ({ url: 'u' }) }; } });
  const sent = new URLSearchParams(body);
  assert.equal(sent.get('consent_collection[terms_of_service]'), 'required');
  assert.equal(sent.get('custom_text[terms_of_service_acceptance][message]'), approved('$149 every year'));
});

test('createCheckoutSession: posts form-encoded to Stripe with auth + email metadata, returns session', async () => {
  let captured = null;
  const fakeFetch = async (url, opts) => {
    if (isPrice(url)) return PRICE;
    captured = { url, opts };
    return { ok: true, json: async () => ({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }) };
  };
  const session = await createCheckoutSession({
    secretKey: 'sk_test_x', priceId: 'price_1', email: 'Buyer@Fund.com',
    successUrl: 'https://x/ok', cancelUrl: 'https://x/no', fetchImpl: fakeFetch,
  });
  assert.equal(session.url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  assert.equal(captured.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(captured.opts.method, 'POST');
  assert.equal(captured.opts.headers.Authorization, 'Bearer sk_test_x');
  assert.match(captured.opts.headers['Content-Type'], /x-www-form-urlencoded/);
  // email is stamped on both the session and the subscription metadata (URL-encoded)
  assert.match(captured.opts.body, /customer_email=Buyer%40Fund.com/);
  assert.match(captured.opts.body, /metadata%5Bemail%5D=Buyer%40Fund.com/);
  assert.match(captured.opts.body, /subscription_data%5Bmetadata%5D%5Bemail%5D=Buyer%40Fund.com/);
  assert.match(captured.opts.body, /line_items%5B0%5D%5Bprice%5D=price_1/);
  // Stripe Tax is OFF unless explicitly requested (unconfigured tax would 400 the session).
  assert.doesNotMatch(captured.opts.body, /automatic_tax/);
});

test('createCheckoutSession: stamps the tier on session + subscription metadata (default pro; team when asked)', async () => {
  let body = null;
  const fakeFetch = async (_u, opts) => { if (isPrice(_u)) return PRICE; body = opts.body; return { ok: true, json: async () => ({ url: 'u' }) }; };
  await createCheckoutSession({ secretKey: 's', priceId: 'p', email: 'a@b.com', fetchImpl: fakeFetch });
  assert.match(body, /metadata%5Bplan%5D=pro/);                              // metadata[plan]=pro
  assert.match(body, /subscription_data%5Bmetadata%5D%5Bplan%5D=pro/);
  await createCheckoutSession({ secretKey: 's', priceId: 'p', email: 'a@b.com', plan: 'team', fetchImpl: fakeFetch });
  assert.match(body, /metadata%5Bplan%5D=team/);
});

test('createCheckoutSession: automatic tax only included when automaticTax:true', async () => {
  let body = null;
  const fakeFetch = async (_u, opts) => { if (isPrice(_u)) return PRICE; body = opts.body; return { ok: true, json: async () => ({ url: 'u' }) }; };
  await createCheckoutSession({ secretKey: 's', priceId: 'p', email: 'a@b.com', automaticTax: true, fetchImpl: fakeFetch });
  assert.match(body, /automatic_tax%5Benabled%5D=true/);
});

test('createCheckoutSession: surfaces Stripe API errors and validates required args', async () => {
  const errFetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'No such price' } }) });
  await assert.rejects(
    createCheckoutSession({ secretKey: 'sk', priceId: 'price_x', email: 'a@b.com', fetchImpl: errFetch }),
    /No such price/,
  );
  await assert.rejects(createCheckoutSession({ priceId: 'p', email: 'a@b.com' }), /secretKey/);
  await assert.rejects(createCheckoutSession({ secretKey: 's', email: 'a@b.com' }), /priceId/);
  await assert.rejects(createCheckoutSession({ secretKey: 's', priceId: 'p' }), /email/);
});

// ---- stripe-webhook handler end-to-end (MemoryStore) ----
test('stripe-webhook handler: valid signature grants Pro; bad signature → 401; GET → 405', async () => {
  const now = 1_700_000_000;
  const store = new MemoryStore();
  const env = { STRIPE_WEBHOOK_SECRET: SECRET };
  const raw = JSON.stringify({
    type: 'checkout.session.completed',
    data: { object: { payment_status: 'paid', customer: 'cus_1', customer_details: { email: 'buyer@x.com' } } },
  });
  // The handler stamps its own timestamp check via verifyStripeSignature's default now — sign with a
  // near-current timestamp so the replay guard passes without injecting a clock.
  const nowReal = Math.floor(Date.now() / 1000);
  const okRes = mockRes();
  await stripeWebhookHandler(
    { method: 'POST', headers: { 'stripe-signature': sign(raw, nowReal) } }, okRes, { env, store, rawBody: raw });
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.pro, true);
  assert.equal((await store.get('buyer@x.com')).pro, true);

  const badRes = mockRes();
  await stripeWebhookHandler(
    { method: 'POST', headers: { 'stripe-signature': `t=${nowReal},v1=deadbeef` } }, badRes, { env, store, rawBody: raw });
  assert.equal(badRes.statusCode, 401);

  const ignoredRes = mockRes();
  const irrelevant = JSON.stringify({ type: 'invoice.paid', data: { object: {} } });
  await stripeWebhookHandler(
    { method: 'POST', headers: { 'stripe-signature': sign(irrelevant, nowReal) } }, ignoredRes,
    { env, store, rawBody: irrelevant });
  assert.equal(ignoredRes.statusCode, 200);
  assert.equal(ignoredRes.body.ignored, true);

  const getRes = mockRes();
  await stripeWebhookHandler({ method: 'GET', headers: {} }, getRes, { env, store, rawBody: raw });
  assert.equal(getRes.statusCode, 405);
  void now;
});

// ---- checkout handler end-to-end (stubbed verify + session creator) ----
test('checkout handler: authed user gets a session URL; no token → 401; unconfigured → 503', async () => {
  const env = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_ID: 'price_1' };
  const verify = (t) => (t ? { email: t } : null); // stub verifier keyed on the raw bearer token
  let sawEmail = null, sawUrls = null;
  const createSession = async (a) => { sawEmail = a.email; sawUrls = { s: a.successUrl, c: a.cancelUrl }; return { url: 'https://checkout.stripe.com/c/pay/cs_1' }; };

  const okRes = mockRes();
  await checkoutHandler(
    { method: 'POST', headers: { authorization: 'Bearer member@fund.com', origin: 'https://www.overfitguard.com' } },
    okRes, { env, verify, createSession });
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.url, 'https://checkout.stripe.com/c/pay/cs_1');
  assert.equal(sawEmail, 'member@fund.com');
  assert.match(sawUrls.s, /^https:\/\/www\.overfitguard\.com\/web\/\?checkout=success/);
  assert.match(sawUrls.c, /checkout=cancel$/);

  const noAuth = mockRes();
  await checkoutHandler({ method: 'POST', headers: {} }, noAuth, { env, verify, createSession });
  assert.equal(noAuth.statusCode, 401);

  const unconf = mockRes();
  await checkoutHandler(
    { method: 'POST', headers: { authorization: 'Bearer a@b.com' } }, unconf, { env: {}, verify, createSession });
  assert.equal(unconf.statusCode, 503);

  const getRes = mockRes();
  await checkoutHandler({ method: 'GET', headers: {} }, getRes, { env, verify, createSession });
  assert.equal(getRes.statusCode, 405);
});

test('checkout handler: maps {plan} to the configured price and passes the tier; unknown falls back to legacy price', async () => {
  const env = { STRIPE_SECRET_KEY: 'sk', STRIPE_PRICE_ID: 'price_legacy',
    STRIPE_PRICE_PRO_ANNUAL: 'price_annual', STRIPE_PRICE_PRO_MONTHLY: 'price_monthly', STRIPE_PRICE_TEAM: 'price_team' };
  const verify = (t) => (t ? { email: t } : null);
  let seen = null;
  const createSession = async (a) => { seen = a; return { url: 'u' }; };
  const call = async (body) => {
    const res = mockRes();
    await checkoutHandler({ method: 'POST', headers: { authorization: 'Bearer a@b.com' }, body }, res, { env, verify, createSession });
    return res;
  };
  await call({ plan: 'pro_monthly' }); assert.equal(seen.priceId, 'price_monthly'); assert.equal(seen.plan, 'pro');
  await call({ plan: 'team' });        assert.equal(seen.priceId, 'price_team');    assert.equal(seen.plan, 'team');
  await call({ plan: 'pro_annual' });  assert.equal(seen.priceId, 'price_annual');  assert.equal(seen.plan, 'pro');
  await call(JSON.stringify({ plan: 'team' })); assert.equal(seen.priceId, 'price_team');   // body as a JSON string
  await call({ plan: 'bogus' });       assert.equal(seen.priceId, 'price_legacy');  // unknown → legacy fallback
  await call(undefined);               assert.equal(seen.priceId, 'price_annual');  // no body → default annual
});

// ---- billing portal: customer lookup ----
test('findStripeCustomerIdByEmail: returns id when found, null when none, lowercases the query', async () => {
  let captured = null;
  const hitFetch = async (url, opts) => {
    captured = { url, opts };
    return { ok: true, json: async () => ({ data: [{ id: 'cus_42' }] }) };
  };
  const id = await findStripeCustomerIdByEmail({ secretKey: 'sk_x', email: 'Member@Fund.com', fetchImpl: hitFetch });
  assert.equal(id, 'cus_42');
  assert.equal(captured.opts.headers.Authorization, 'Bearer sk_x');
  // email is lowercased and URL-encoded into the query (entitlements are keyed lowercase)
  assert.match(captured.url, /\/v1\/customers\?email=member%40fund\.com&/);
  const two = async () => ({ ok: true, json: async () => ({ data: [{ id: 'cus_new', subscriptions: { data: [] } }, { id: 'cus_sub', subscriptions: { data: [{ id: 'sub_1' }] } }] }) });
  assert.equal(await findStripeCustomerIdByEmail({ secretKey: 'sk_x', email: 'a@b.com', fetchImpl: two }), 'cus_sub');

  const emptyFetch = async () => ({ ok: true, json: async () => ({ data: [] }) });
  assert.equal(await findStripeCustomerIdByEmail({ secretKey: 'sk_x', email: 'nobody@x.com', fetchImpl: emptyFetch }), null);
});

test('findStripeCustomerIdByEmail: surfaces API errors and validates required args', async () => {
  const errFetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid API Key' } }) });
  await assert.rejects(findStripeCustomerIdByEmail({ secretKey: 'bad', email: 'a@b.com', fetchImpl: errFetch }), /Invalid API Key/);
  await assert.rejects(findStripeCustomerIdByEmail({ email: 'a@b.com' }), /secretKey/);
  await assert.rejects(findStripeCustomerIdByEmail({ secretKey: 's' }), /email/);
});

test('createPortalSession: posts customer + return_url form-encoded with auth, returns session', async () => {
  let captured = null;
  const fakeFetch = async (url, opts) => {
    captured = { url, opts };
    return { ok: true, json: async () => ({ id: 'bps_1', url: 'https://billing.stripe.com/p/session/bps_1' }) };
  };
  const session = await createPortalSession({
    secretKey: 'sk_x', customerId: 'cus_42', returnUrl: 'https://www.overfitguard.com/web/', fetchImpl: fakeFetch,
  });
  assert.equal(session.url, 'https://billing.stripe.com/p/session/bps_1');
  assert.equal(captured.url, 'https://api.stripe.com/v1/billing_portal/sessions');
  assert.equal(captured.opts.method, 'POST');
  assert.equal(captured.opts.headers.Authorization, 'Bearer sk_x');
  assert.match(captured.opts.headers['Content-Type'], /x-www-form-urlencoded/);
  assert.match(captured.opts.body, /customer=cus_42/);
  assert.match(captured.opts.body, /return_url=https%3A%2F%2Fwww\.overfitguard\.com%2Fweb%2F/);
});

test('createPortalSession: surfaces Stripe API errors and validates required args', async () => {
  const errFetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'No configuration provided' } }) });
  await assert.rejects(createPortalSession({ secretKey: 'sk', customerId: 'cus_1', fetchImpl: errFetch }), /No configuration provided/);
  await assert.rejects(createPortalSession({ customerId: 'cus_1' }), /secretKey/);
  await assert.rejects(createPortalSession({ secretKey: 's' }), /customerId/);
});

// ---- portal handler end-to-end (stubbed verify + customer lookup + portal creator) ----
test('portal handler: authed subscriber gets a portal URL; no token → 401; no customer → 404; unconfigured → 503; GET → 405', async () => {
  const env = { STRIPE_SECRET_KEY: 'sk_test_x' };
  const verify = (t) => (t ? { email: t } : null);
  let sawEmail = null, sawReturn = null;
  const findCustomer = async (a) => (a.email === 'member@fund.com' ? 'cus_42' : null);
  const createPortal = async (a) => { sawEmail = a.customerId; sawReturn = a.returnUrl; return { url: 'https://billing.stripe.com/p/session/bps_1' }; };

  const okRes = mockRes();
  await portalHandler(
    { method: 'POST', headers: { authorization: 'Bearer member@fund.com', origin: 'https://www.overfitguard.com' } },
    okRes, { env, verify, findCustomer, createPortal });
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.url, 'https://billing.stripe.com/p/session/bps_1');
  assert.equal(sawEmail, 'cus_42');
  assert.match(sawReturn, /^https:\/\/www\.overfitguard\.com\/account$/);

  const noAuth = mockRes();
  await portalHandler({ method: 'POST', headers: {} }, noAuth, { env, verify, findCustomer, createPortal });
  assert.equal(noAuth.statusCode, 401);

  const noCust = mockRes();
  await portalHandler(
    { method: 'POST', headers: { authorization: 'Bearer newbie@x.com' } }, noCust,
    { env, verify, findCustomer, createPortal });
  assert.equal(noCust.statusCode, 404);

  const unconf = mockRes();
  await portalHandler(
    { method: 'POST', headers: { authorization: 'Bearer a@b.com' } }, unconf, { env: {}, verify, findCustomer, createPortal });
  assert.equal(unconf.statusCode, 503);

  const getRes = mockRes();
  await portalHandler({ method: 'GET', headers: {} }, getRes, { env, verify, findCustomer, createPortal });
  assert.equal(getRes.statusCode, 405);
});
