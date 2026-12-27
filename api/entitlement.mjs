// GET /api/entitlement — returns the caller's Pro status.
// Auth: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`.
// This is the server-side gate that REPLACES the old bypassable client-side Pro flag.
import { AWAY, callerOf } from './_lib/auth.mjs';
import { storeFromEnv } from './_lib/store.mjs';

/**
 * @param deps - test injection: { env, store, verify } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  let payload; try { payload = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!payload) return res.status(401).json({ error: 'unauthenticated' });

  const store = deps.store || storeFromEnv(env);
  let ent;
  try { ent = await store.get(payload.email); } catch { return res.status(503).json({ error: 'temporarily unavailable' }); }
  return res.status(200).json({
    email: payload.email,
    pro: !!(ent && ent.pro),
    plan: (ent && ent.plan) || 'free',
    status: (ent && ent.status) || null,
    pro_until: (ent && ent.pro_until) || null,
  });
}
