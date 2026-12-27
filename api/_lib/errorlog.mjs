// Client-side error capture: sanitize an untrusted browser error report and insert it into the
// Supabase `client_errors` table via PostgREST (service-role key, server-side only). No runtime deps.
// The browser reporter never sends the user's audit input; this sanitizer is a second line of defense
// that keeps only a known set of short, non-sensitive fields.
//
// The read-side helper `public.recent_client_errors()` is SECURITY DEFINER, so its EXECUTE grant is
// the only thing keeping it private. Migration `revoke_recent_client_errors_public` (Dec 2026) revoked
// it from PUBLIC/anon/authenticated and granted it to service_role only: Postgres grants EXECUTE to
// PUBLIC by default, which had made it callable with the site's publishable key.
import { timedFetch } from './net.mjs';

const MAX = { message: 2000, stack: 8000, context: 200, page_url: 500, user_agent: 400, email: 320, release: 80 };

function clip(v, n) {
  if (v == null) return null;
  const s = String(v);
  return s.length > n ? s.slice(0, n) : s;
}

/**
 * Build a safe DB row from an untrusted client payload. Only known fields are kept, each capped.
 * Returns null when the report carries no useful signal (no message and no stack).
 */
export function sanitizeErrorPayload(raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const row = {
    message: clip(p.message, MAX.message),
    stack: clip(p.stack, MAX.stack),
    context: clip(p.context, MAX.context),
    page_url: clip(p.page_url ?? p.url, MAX.page_url),
    user_agent: clip(p.user_agent ?? p.ua, MAX.user_agent),
    email: clip(p.email, MAX.email),
    release: clip(p.release, MAX.release),
  };
  if (!row.message && !row.stack) return null;
  return row;
}

/**
 * Insert a sanitized error row into Supabase via PostgREST. Returns true on success.
 * @param {{url:string, serviceKey:string, row:object, table?:string, fetchImpl?:Function}} args
 */
export async function insertClientError(args = {}) {
  const { url, serviceKey, row, table = 'client_errors' } = args;
  if (!url || !serviceKey) throw new Error('insertClientError requires url and serviceKey');
  if (!row || typeof row !== 'object') throw new Error('insertClientError requires a row');
  const fetchImpl = args.fetchImpl || timedFetch;
  const r = await fetchImpl(`${url.replace(/\/+$/, '')}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`supabase insert failed: ${r.status}`);
  return true;
}
