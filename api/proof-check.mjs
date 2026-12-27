// POST /api/proof-check: adds one to the count of finished checks on /proof. The request carries nothing about the
// check, the files or the person, and we store only the time. The page sends it once per browser, never for the example.
import { countRecent } from './_lib/ratelimit.mjs';
import { timedFetch } from './_lib/net.mjs';

export const PER_HOUR = 60;
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const env = deps.env || process.env, url = env.SUPABASE_URL, serviceKey = env.SUPABASE_SERVICE_KEY, doFetch = deps.fetchImpl || timedFetch;
  try {
    if (url && serviceKey) {
      const n = await countRecent({ url, serviceKey, table: 'proof_checks', minutes: 60, fetchImpl: doFetch });
      if (n == null || n < PER_HOUR) await doFetch(`${url.replace(/\/+$/, '')}/rest/v1/proof_checks`, { method: 'POST', body: '{}',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' } });
    }
  } catch { /* a count must never trouble the visitor */ }
  return res.status(204).end();
}
