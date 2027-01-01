// Stripe webhook verification + event → entitlement mapping.
// No runtime dependencies (Node built-ins only). Unit-tested in _lib/stripe.test.mjs.
import crypto from 'node:crypto';
import { BRANDS, toolkitBrand } from './brand.mjs';
import { chargesAgain, customersOf, isLive, stripeGet } from './coverage.mjs';
import { ADDRESS } from './email.mjs';
import { timedFetch } from './net.mjs';

/**
 * Verify a Stripe webhook signature.
 * Stripe sends a `Stripe-Signature` header like: `t=1690000000,v1=<hex>,v0=<hex>`. The signed payload
 * is `${t}.${rawBody}`, HMAC-SHA256'd with the endpoint's signing secret (whsec_…). Comparison is
 * timing-safe, and we reject timestamps outside a tolerance window to prevent replay.
 * @param {string|Buffer} rawBody - the exact raw request body (never re-serialize parsed JSON).
 * @param {string} sigHeader - the `Stripe-Signature` header value.
 * @param {string} secret - STRIPE_WEBHOOK_SECRET (whsec_…).
 * @param {{toleranceSec?:number, nowSec?:number}} [opts]
 * @returns {boolean}
 */
export function verifyStripeSignature(rawBody, sigHeader, secret, opts = {}) {
  if (!secret || !sigHeader || rawBody == null) return false;
  const toleranceSec = opts.toleranceSec ?? 300;
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);

  // Parse the header into t=… and all v1=… entries (Stripe may send more than one during rotation).
  let t = null;
  const v1s = [];
  for (const part of String(sigHeader).split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1') v1s.push(v);
  }
  if (!t || !/^\d+$/.test(t) || v1s.length === 0) return false;
  if (Math.abs(nowSec - Number(t)) > toleranceSec) return false; // replay guard

  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  return v1s.some((sig) => {
    let got;
    try { got = Buffer.from(sig, 'hex'); } catch { return false; }
    return got.length === expected.length && crypto.timingSafeEqual(expected, got);
  });
}

// Stripe subscription statuses that grant Pro.
const PRO_STATUSES = new Set(['active', 'trialing']);

// Pull the customer email from whichever Stripe object shape the event carries.
function emailFrom(obj) {
  const e = obj?.customer_details?.email
    || obj?.customer_email
    || obj?.metadata?.email
    || obj?.subscription_details?.metadata?.email
    || null;
  return e ? String(e).toLowerCase() : null;
}

/**
 * Map a Stripe webhook event to an entitlement change, or null if irrelevant.
 * The web app sets the signed-in user's email as checkout/subscription metadata, so lifecycle events
 * carry it back to us without a customer-ID lookup.
 * @param {object} event - parsed Stripe event ({ type, data: { object } }).
 * @returns {{email:string, pro:boolean, plan:string, status:string, source:string, customerId:(string|null)}|null}
 */
export function entitlementFromStripeEvent(event) {
  const type = event?.type;
  const obj = event?.data?.object || {};
  if (!type) return null;
  const email = emailFrom(obj);
  const customerId = (typeof obj.customer === 'string' ? obj.customer : obj.customer?.id) || null;
  // Tier is stamped onto the session/subscription metadata at checkout time (see createCheckoutSession),
  // so lifecycle events carry it back without expanding line items. Defaults to 'pro'.
  const tier = (obj.metadata && obj.metadata.plan) === 'team' ? 'team' : 'pro';
  const base = { email, plan: tier, source: 'stripe', customerId };

  if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
    if (toolkitBrand(obj.metadata)) return null;    // separate products: they never include Pro
    // Payment complete at checkout — grant (only if the session is actually paid).
    if (!email) return null;
    if (obj.payment_status && obj.payment_status !== 'paid' && obj.payment_status !== 'no_payment_required') return null;
    return { ...base, pro: true, status: 'active' };
  }
  if (type === 'customer.subscription.created' || type === 'customer.subscription.updated') {
    if (!email) return null;
    return { ...base, pro: PRO_STATUSES.has(obj.status), status: obj.status || type };
  }
  if (type === 'customer.subscription.deleted') {
    if (!email) return null;
    return { ...base, pro: false, status: obj.status || 'canceled' };
  }
  return null;
}

// ---- Stripe API client (still dependency-free: form-encode + fetch) --------------------------

// Stripe's API takes application/x-www-form-urlencoded with PHP-style bracket nesting, e.g.
//   line_items[0][price]=price_x&metadata[email]=a@b.com
function toFormPairs(value, prefix, out) {
  if (value == null) return out;
  if (Array.isArray(value)) {
    value.forEach((item, i) => toFormPairs(item, `${prefix}[${i}]`, out));
  } else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      toFormPairs(v, prefix ? `${prefix}[${k}]` : k, out);
    }
  } else {
    out.push([prefix, String(value)]);
  }
  return out;
}

/** Encode a (possibly nested) object into Stripe's form-urlencoded wire format. */
export function encodeStripeForm(obj) {
  return toFormPairs(obj, '', [])
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

/**
 * The renewal terms a buyer must tick at checkout (wording approved by the owner; it is a legal text). Several
 * states want express consent to auto-renewal, separate from paying. The amount comes from the Stripe price
 * itself, so the sentence can't disagree with the charge.
 */
export function renewalConsent(price) {
  const { unit_amount: cents, currency, recurring } = price || {};
  if (!Number.isInteger(cents) || !currency || !recurring?.interval) throw new Error('checkout price is not a subscription price');
  const n = recurring.interval_count || 1, every = n === 1 ? `every ${recurring.interval}` : `every ${n} ${recurring.interval}s`;
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
  return `I agree that my subscription renews automatically at ${money} ${every}, plus any taxes, until I cancel, `
    + 'and I agree to the [Terms](https://www.overfitguard.com/web/terms.html). I can cancel anytime from my account.';
}

/**
 * Create a Stripe Checkout Session (subscription mode) for the signed-in user.
 * The user's email is stamped onto the session AND the subscription metadata, so every downstream
 * lifecycle webhook carries it back to us — no customer-ID lookup needed to map entitlements.
 * customerId: their existing Stripe customer. Only for someone signed in: Stripe's page shows that customer's name and address.
 * @param {{secretKey:string, priceId:string, email:string, customerId?:string, successUrl:string, cancelUrl:string,
 *          automaticTax?:boolean, fetchImpl?:Function}} args
 * @returns {Promise<object>} the created session (includes `id` and `url`).
 */
export async function createCheckoutSession(args = {}) {
  const { secretKey, priceId, email, successUrl, cancelUrl } = args;
  if (!secretKey) throw new Error('createCheckoutSession requires secretKey');
  if (!priceId) throw new Error('createCheckoutSession requires priceId');
  if (!email) throw new Error('createCheckoutSession requires email');
  const fetchImpl = args.fetchImpl || timedFetch;
  // Tier ('pro' | 'team'), stamped onto the session AND subscription metadata so every lifecycle
  // webhook can map to the right entitlement without a price/line-item lookup. Defaults to 'pro'.
  const tier = args.plan === 'team' ? 'team' : 'pro';

  const pr = await fetchImpl(`https://api.stripe.com/v1/prices/${encodeURIComponent(priceId)}`, { headers: { Authorization: `Bearer ${secretKey}` } });
  const price = await pr.json().catch(() => ({}));
  if (!pr.ok) throw new Error(price?.error?.message || `stripe price lookup failed (${pr.status})`);

  const params = {
    mode: 'subscription',
    consent_collection: { terms_of_service: 'required' },     // Stripe records the consent on the session
    custom_text: { terms_of_service_acceptance: { message: renewalConsent(price) } },
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: true,
    billing_address_collection: 'auto',
    ...(args.customerId ? { customer: args.customerId, customer_update: { address: 'auto', name: 'auto' } } : { customer_email: email }),
    client_reference_id: email,
    metadata: { email, plan: tier },
    subscription_data: { metadata: { email, plan: tier } },
  };
  // Stripe Tax is OFF unless explicitly enabled: Stripe rejects session creation when
  // automatic_tax is on but the account has no tax origin address / registrations configured.
  // Turn it on (set STRIPE_AUTOMATIC_TAX=true) only after Stripe Tax is set up in the dashboard.
  if (args.automaticTax) params.automatic_tax = { enabled: true };

  const r = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: encodeStripeForm(params),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error?.message || `stripe checkout failed (${r.status})`);
  return body;
}

/** Two payment pages left open could each be paid, and so start two subscriptions. Keeps the newest open and closes the others. -> the one to use */
export async function onlyOneOpen({ secretKey, email, session, nowSec = Math.floor(Date.now() / 1000), fetchImpl = timedFetch }) {
  const mine = (s) => s.mode === 'subscription' && String(s.customer_email || s.customer_details?.email || s.metadata?.email || '').trim().toLowerCase() === String(email).trim().toLowerCase(), open = [session];
  for (let after = null, page = 0; page < 10; page++) {
    const q = new URLSearchParams({ status: 'open', limit: '100', 'created[gte]': String(nowSec - 86400) }); if (after) q.set('starting_after', after);
    const b = await stripeGet(secretKey, '/checkout/sessions', q, fetchImpl), l = b.data || []; open.push(...l.filter((s) => mine(s) && s.id !== session.id)); if (!b.has_more || !l.length) break; after = l[l.length - 1].id;
  }
  open.sort((a, b) => (b.created || 0) - (a.created || 0) || (a.id < b.id ? 1 : -1));                      // two requests at the same moment agree on which one stays
  await Promise.all(open.slice(1).map((s) => fetchImpl(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(s.id)}/expire`, { method: 'POST', headers: { Authorization: `Bearer ${secretKey}` } })));
  return open[0].url ? open[0] : session;
}

/** One payment for one toolkit (see supportfile.mjs). The consent wording is a legal text. covers: stamped on OverfitGuard's toolkit once Obeloro sells
 *  the fee tools by themselves. */
export async function createSupportFileSession({ secretKey, priceId, priceCents, email, successUrl, cancelUrl, automaticTax, renew = false, covers = null, fetchImpl = timedFetch }) {
  const auth = { Authorization: `Bearer ${secretKey}` };
  const pr = await fetchImpl(`https://api.stripe.com/v1/prices/${encodeURIComponent(priceId)}`, { headers: auth }), price = await pr.json().catch(() => ({}));
  if (!pr.ok) throw new Error(price?.error?.message || `stripe price lookup failed (${pr.status})`);
  if (price.recurring || price.unit_amount !== priceCents || price.currency !== 'usd') throw new Error('the Stripe price does not match the advertised price');
  return sellToolkit({ auth, item: { price: priceId, quantity: 1 }, metadata: { email, plan: 'support_file', ...(covers ? { covers } : {}), ...(renew ? { renew: 'true' } : {}) }, email, successUrl, cancelUrl, automaticTax, fetchImpl, brand: BRANDS.overfitguard,
    agree: `I agree to the [Terms](https://www.overfitguard.com/web/terms.html) and [Refund Policy](https://www.overfitguard.com/web/refund.html), and I am buying for business use. This one payment of $${priceCents / 100}, plus any taxes, covers one strategy${covers === 'strategy' ? '' : ', and fee billing and fee checks for one firm,'} for 12 months and does not renew.` });
}
/** Obeloro's toolkit. Its price is in the code, so there is no product to set up in Stripe. */
export async function createObeloroSession({ secretKey, priceCents, email, successUrl, cancelUrl, automaticTax, renew = false, fetchImpl = timedFetch }) {
  const { site, product } = BRANDS.obeloro;
  return sellToolkit({ auth: { Authorization: `Bearer ${secretKey}` }, item: { quantity: 1, price_data: { currency: 'usd', unit_amount: priceCents, ...(automaticTax ? { tax_behavior: 'exclusive' } : {}), product_data: { name: `${product}, 12 months` } } },
    metadata: { email, plan: 'obeloro', ...(renew ? { renew: 'true' } : {}) }, email, successUrl, cancelUrl, automaticTax, fetchImpl, brand: BRANDS.obeloro,
    agree: `I agree to the [Terms](${site}/terms) and [Refund Policy](${site}/refund), and I am buying for business use. This one payment of $${priceCents / 100}, plus any taxes, covers the Obeloro fee tools for one firm for 12 months and does not renew.` });
}
async function sellToolkit({ auth, item, metadata, email, successUrl, cancelUrl, automaticTax, brand, agree, fetchImpl }) {
  const params = {
    mode: 'payment', line_items: [item], success_url: successUrl, cancel_url: cancelUrl,
    customer_email: email, client_reference_id: email, metadata, payment_intent_data: { metadata },
    consent_collection: { terms_of_service: 'required' },
    custom_text: { terms_of_service_acceptance: { message: agree } },
    billing_address_collection: 'required', invoice_creation: { enabled: true, invoice_data: {     // what a bookkeeper needs: who was paid, for what, for how long
      description: `${brand.product} for one advisory firm, 12 months from payment. One payment. It does not renew.`,
      footer: `${ADDRESS}. Questions: support@overfitguard.com or (682) 447-1212.` } }, ...(automaticTax ? { automatic_tax: { enabled: true } } : {}),
  };
  // How firms buy: by card or bank transfer, with the firm's name on the invoice. If Stripe ever refuses these extras, sell without them.
  const extras = { payment_method_types: ['card', 'us_bank_account'], name_collection: { business: { enabled: true } }, branding_settings: { button_color: brand.color, display_name: brand.name } };
  const create = async (p) => { const r = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: encodeStripeForm(p) }); return { r, body: await r.json().catch(() => ({})) }; };
  let { r, body } = await create({ ...params, ...extras });
  if (r.status === 400 && /name_collection|payment_method|branding/.test(`${body?.error?.param || ''} ${body?.error?.message || ''}`)) { console.error('checkout: selling without extras:', body.error.message); ({ r, body } = await create(params)); }
  if (!r.ok) throw new Error(body?.error?.message || `stripe checkout failed (${r.status})`);
  return body;
}

/**
 * Find the Stripe customer ID for an email, or null if none exists.
 * The billing portal needs a customer: a signed-in user who purchased has a Stripe customer whose
 * email matches their account (Checkout created it from `customer_email`). Lowercased to match how
 * entitlements are keyed. Returns null (not an error) when the email has never bought.
 * @param {{secretKey:string, email:string, fetchImpl?:Function}} args
 * @returns {Promise<string|null>}
 */
export async function findStripeCustomerIdByEmail({ secretKey, email, emails, customers, fetchImpl } = {}) {
  if (!secretKey) throw new Error('findStripeCustomerIdByEmail requires secretKey');
  if (!email) throw new Error('findStripeCustomerIdByEmail requires email');
  const all = await customersOf({ secretKey, emails: emails || [String(email).toLowerCase()], customers, fetchImpl });
  // Each purchase can create its own customer. Open the one that would charge again, else one that still runs, else the newest.
  const has = (f) => all.find((c) => (c.subscriptions?.data || []).some(f)), pick = has(chargesAgain) || has(isLive) || has(() => true) || all[0];
  return (pick && pick.id) || null;
}

/**
 * Create a Stripe Billing Portal session so a customer can update their card, view invoices, or
 * cancel their subscription on Stripe's hosted page. Returns the session (includes `url`).
 * @param {{secretKey:string, customerId:string, returnUrl?:string, configurationId?:string,
 *          fetchImpl?:Function}} args
 * @returns {Promise<object>}
 */
export async function createPortalSession(args = {}) {
  const { secretKey, customerId, returnUrl } = args;
  if (!secretKey) throw new Error('createPortalSession requires secretKey');
  if (!customerId) throw new Error('createPortalSession requires customerId');
  const fetchImpl = args.fetchImpl || timedFetch;

  const params = { customer: customerId };
  if (returnUrl) params.return_url = returnUrl;
  if (args.configurationId) params.configuration = args.configurationId;

  const r = await fetchImpl('https://api.stripe.com/v1/billing_portal/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: encodeStripeForm(params),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.error?.message || `stripe portal failed (${r.status})`);
  return body;
}
