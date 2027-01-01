// POST /api/log-client-error — receive a browser error report and persist it to Supabase.
// Public (no auth): client errors can happen before sign-in. Hardened against abuse with a small
// body-size cap and a field allow-list + length caps (see _lib/errorlog.mjs). It never throws back
// at the client — error reporting must never itself break the page — so it always answers 204.
// Only the service-role key touches the table; the browser can't write to it directly.
import { brokenPages, brokenText, insertClientError, sanitizeErrorPayload } from './_lib/errorlog.mjs';
import { alreadySent, deliver, ownerOf } from './_lib/email.mjs';
import { dbFrom } from './_lib/db.mjs';
import { allowVisitor, countRecent, CLIENT_ERROR_LIMIT } from './_lib/ratelimit.mjs';

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } };

async function readJson(req) {
  if (req.body != null && typeof req.body === 'object') return req.body; // platform pre-parsed
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 16 * 1024) return null; // oversized — drop
    chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return null; }
}

/** The third time the same error comes from the same page, the owner hears about it at once. One email a day at most. */
async function tellOwner(env, deps) {
  const now = deps.now || Date.now(), key = `broken-page-${new Date(now).toISOString().slice(0, 10)}`, db = deps.db || dbFrom(env, deps.fetchImpl);
  const pages = brokenPages(await db.select('client_errors', { select: 'created_at,message,page_url', order: 'created_at.desc', limit: '200' }), now);
  if (!pages.length || await alreadySent(env, key, deps.fetchImpl)) return;
  await deliver(env, { kind: 'owner: broken page', to: ownerOf(env), subject: 'A page on the website may be broken', text: `${brokenText(pages)}\n\nSee \u201cErrors customers saw\u201d: https://www.overfitguard.com/admin`, idempotencyKey: key, fetchImpl: deps.fetchImpl });
}

/**
 * @param deps - test injection: { env, body, insert, count, db, fetchImpl } (all optional; production passes none).
 */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const env = deps.env || process.env;
  try {
    const raw = deps.body !== undefined ? deps.body : await readJson(req);
    const row = sanitizeErrorPayload(raw || {});
    if (!row) return res.status(204).end(); // nothing useful — accept silently
    const url = env.SUPABASE_URL, serviceKey = env.SUPABASE_SERVICE_KEY;
    if (url && serviceKey) {
      // Flood ceiling: drop silently past the limit (null = lookup failed = proceed).
      const n = await (deps.count || countRecent)({ url, serviceKey, table: 'client_errors', minutes: 10, fetchImpl: deps.fetchImpl });
      if (n != null && n >= CLIENT_ERROR_LIMIT.per10Min) return res.status(204).end();
      if (!(await allowVisitor({ db: deps.db || dbFrom(env, deps.fetchImpl), env, req, kind: 'error' }))) return res.status(204).end();
      const insert = deps.insert || insertClientError;
      await insert({ url, serviceKey, row, fetchImpl: deps.fetchImpl });
      if (env.RESEND_API_KEY) await tellOwner(env, deps);
    }
    return res.status(204).end();
  } catch {
    return res.status(204).end(); // best-effort; never surface a reporting failure
  }
}
