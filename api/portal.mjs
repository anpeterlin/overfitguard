// POST /api/portal — open the Stripe Billing Portal for the signed-in user.
// Auth: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`. We verify it
// server-side, read the caller's email, find the Stripe customer that paid under that email, and
// return a one-time portal URL where they can update their card, see invoices, or cancel. Binding to
// the authenticated email means a user can only ever manage their own billing — never someone else's.
import { AWAY, callerOf } from './_lib/auth.mjs';
import { createPortalSession, findStripeCustomerIdByEmail } from './_lib/stripe.mjs';
import { knownAs } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { baseUrlFrom } from './_lib/baseurl.mjs';
import { brandOf } from './_lib/brand.mjs';

// Return URLs come from baseUrlFrom(), which honors the Origin header only for our own hosts
// (otherwise a forged Origin would turn Stripe into an open redirect). See _lib/baseurl.mjs.

/**
 * @param deps - test injection: { env, verify, findCustomer, createPortal } (all optional).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const env = deps.env || process.env;
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  let payload; try { payload = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!payload) return res.status(401).json({ error: 'unauthenticated' });

  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) return res.status(503).json({ error: 'billing portal not configured' });

  const base = baseUrlFrom(req, env, brandOf(req));
  const findCustomer = deps.findCustomer || findStripeCustomerIdByEmail;
  const createPortal = deps.createPortal || createPortalSession;
  try {
    const customerId = await findCustomer({ secretKey, email: payload.email, ...(await knownAs(dbFrom(env, deps.fetchImpl), payload.email)) });
    // No Stripe customer for this email means they never purchased — nothing to manage.
    if (!customerId) return res.status(404).json({ error: 'no billing account found' });

    const session = await createPortal({ secretKey, customerId, returnUrl: `${base}/account` });
    if (!session || !session.url) return res.status(502).json({ error: 'no portal url' });
    return res.status(200).json({ url: session.url });
  } catch (e) {
    console.error('portal:', e && e.message);
    return res.status(502).json({ error: 'portal failed' });
  }
}
