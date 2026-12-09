// POST /api/checkout — start a Stripe Checkout Session.
// Two paths, both bind the session to a single email so the webhook's entitlement mapping is reliable:
//   1. Signed in: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`; we
//      verify it and use the caller's email (this path is unchanged and takes precedence).
//   2. Pay-first (no session): the browser sends {email} in the body. Stripe PREFILLS that email
//      read-only and collects payment, so the email that pays == the email we stamp == the entitlement
//      key. No account is required before paying; the buyer signs in with this email afterward to use
//      Pro. Accepting an unauthenticated email is safe: paying only ever grants Pro to that same email
//      (keyed on the webhook), never free access, and Stripe confirms it on its hosted page.
import { jwksUrlFor, verifySupabaseJwt } from './_lib/auth.mjs';
import { createCheckoutSession } from './_lib/stripe.mjs';

// Where to send the user after checkout. Prefer the request Origin (so it works on any deploy /
// preview URL), fall back to APP_URL, then the production domain. The app itself lives at /web/.
function baseUrlFrom(req, env) {
  const origin = req.headers?.origin || req.headers?.Origin;
  if (origin && /^https?:\/\//.test(origin)) return origin.replace(/\/+$/, '');
  if (env.APP_URL) return env.APP_URL.replace(/\/+$/, '');
  return 'https://www.overfitguard.com';
}

/**
 * @param deps - test injection: { env, verify, createSession } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const env = deps.env || process.env;
  const authHeader = req.headers['authorization'] || req.headers['Authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  // Parse the body once: {plan} (which tier) and, for the pay-first path, {email}.
  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { body = {}; }
  const plan = (body && typeof body.plan === 'string') ? body.plan : 'pro_annual';

  // Resolve the buyer's email. A valid signed-in session wins (trusted); otherwise accept a well-formed
  // email from the body (pay-first). Only the body email is lowercased, to keep the signed-in path's
  // behavior byte-identical; the webhook lowercases for entitlement keying regardless.
  let email = null;
  if (token) {
    const verify = deps.verify || ((t) => verifySupabaseJwt(t, { jwksUrl: jwksUrlFor(env.SUPABASE_URL) }));
    let payload = null;
    try { payload = await verify(token); } catch { payload = null; }
    if (payload && payload.email) email = String(payload.email);
  }
  if (!email) {
    const be = body && typeof body.email === 'string' ? body.email.trim() : '';
    if (be.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(be)) email = be.toLowerCase();
  }
  if (!email) return res.status(401).json({ error: 'unauthenticated' });

  const secretKey = env.STRIPE_SECRET_KEY;

  // Map the plan to a configured Stripe price. Unknown/absent plan falls back to the legacy single
  // price (STRIPE_PRICE_ID), so this stays backward-compatible until the tiered prices are configured.
  const priceByPlan = {
    pro_annual: env.STRIPE_PRICE_PRO_ANNUAL,
    pro_monthly: env.STRIPE_PRICE_PRO_MONTHLY,
    team: env.STRIPE_PRICE_TEAM,
  };
  const priceId = priceByPlan[plan] || env.STRIPE_PRICE_ID;
  const tier = plan === 'team' ? 'team' : 'pro';
  if (!secretKey || !priceId) return res.status(503).json({ error: 'checkout not configured' });

  const base = baseUrlFrom(req, env);
  const createSession = deps.createSession || createCheckoutSession;
  try {
    const session = await createSession({
      secretKey,
      priceId,
      plan: tier,
      email,
      successUrl: `${base}/web/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${base}/web/?checkout=cancel`,
      automaticTax: env.STRIPE_AUTOMATIC_TAX === 'true',
    });
    if (!session || !session.url) return res.status(502).json({ error: 'no checkout url' });
    return res.status(200).json({ url: session.url });
  } catch (e) {
    return res.status(502).json({ error: (e && e.message) || 'checkout failed' });
  }
}
