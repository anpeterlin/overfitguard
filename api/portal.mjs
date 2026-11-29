// POST /api/portal — open the Stripe Billing Portal for the signed-in user.
// Auth: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`. We verify it
// server-side, read the caller's email, find the Stripe customer that paid under that email, and
// return a one-time portal URL where they can update their card, see invoices, or cancel. Binding to
// the authenticated email means a user can only ever manage their own billing — never someone else's.
import { jwksUrlFor, verifySupabaseJwt } from './_lib/auth.mjs';
import { createPortalSession, findStripeCustomerIdByEmail } from './_lib/stripe.mjs';

// Where the portal returns the user to. Prefer the request Origin (works on any deploy / preview
// URL), fall back to APP_URL, then the production domain. The app itself lives at /web/.
function baseUrlFrom(req, env) {
  const origin = req.headers?.origin || req.headers?.Origin;
  if (origin && /^https?:\/\//.test(origin)) return origin.replace(/\/+$/, '');
  if (env.APP_URL) return env.APP_URL.replace(/\/+$/, '');
  return 'https://www.overfitguard.com';
}

/**
 * @param deps - test injection: { env, verify, findCustomer, createPortal } (all optional).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const env = deps.env || process.env;
  const authHeader = req.headers['authorization'] || req.headers['Authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  const verify = deps.verify || ((t) => verifySupabaseJwt(t, { jwksUrl: jwksUrlFor(env.SUPABASE_URL) }));
  const payload = await verify(token);
  if (!payload || !payload.email) return res.status(401).json({ error: 'unauthenticated' });

  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) return res.status(503).json({ error: 'billing portal not configured' });

  const base = baseUrlFrom(req, env);
  const findCustomer = deps.findCustomer || findStripeCustomerIdByEmail;
  const createPortal = deps.createPortal || createPortalSession;
  try {
    const customerId = await findCustomer({ secretKey, email: payload.email });
    // No Stripe customer for this email means they never purchased — nothing to manage.
    if (!customerId) return res.status(404).json({ error: 'no billing account found' });

    const session = await createPortal({ secretKey, customerId, returnUrl: `${base}/web/` });
    if (!session || !session.url) return res.status(502).json({ error: 'no portal url' });
    return res.status(200).json({ url: session.url });
  } catch (e) {
    return res.status(502).json({ error: (e && e.message) || 'portal failed' });
  }
}
