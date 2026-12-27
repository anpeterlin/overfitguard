// /api/history — the signed-in user's saved audit history (Pro feature, cloud-synced).
//   GET    → list recent audits   POST → append one   DELETE → clear all
// Auth: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`; we verify it
// and key the history on the authenticated email. We store only audit SUMMARIES (verdict + a few
// metrics) — never the raw returns, which stay in the browser. GET degrades to an empty list on a
// store failure rather than erroring, so a DB hiccup never breaks the page.
import { AWAY, callerOf } from './_lib/auth.mjs';
import { historyStoreFromEnv, sanitizeHistoryRow } from './_lib/history.mjs';
import { storeFromEnv } from './_lib/store.mjs';

/**
 * @param deps - test injection: { env, store, verify } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  let payload; try { payload = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!payload) return res.status(401).json({ error: 'unauthenticated' });

  const email = payload.email;
  const store = deps.store || historyStoreFromEnv(env);
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET') {
    try {
      return res.status(200).json({ history: await store.list(email, 25) });
    } catch {
      return res.status(200).json({ history: [] }); // degrade gracefully, never break the page
    }
  }

  if (method === 'POST') {
    let body = {};
    try { body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { /* ignore */ }
    const row = sanitizeHistoryRow(body);
    if (!row) return res.status(400).json({ error: 'invalid history row' });
    try {
      const ent = await (deps.entitlements || storeFromEnv(env)).get(email); if (!ent || !ent.pro) return res.status(402).json({ error: 'saved history is part of Pro' });
      await store.add(email, row);
      return res.status(200).json({ saved: true });
    } catch {
      return res.status(502).json({ error: 'history save failed' });
    }
  }

  if (method === 'DELETE') {
    try {
      await store.clear(email);
      return res.status(200).json({ cleared: true });
    } catch {
      return res.status(502).json({ error: 'history clear failed' });
    }
  }

  return res.status(405).json({ error: 'method not allowed' });
}
