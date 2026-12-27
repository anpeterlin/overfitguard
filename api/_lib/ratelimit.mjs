// Database-backed abuse limits for the two public write endpoints (/api/lead, /api/log-client-error).
// Neither endpoint needs auth, so without a ceiling a script could flood the tables and, for leads,
// the owner's inbox (each lead emails an alert). Traffic is tiny, so one COUNT per request against
// the table being written is cheap and needs no extra infrastructure.
//
// Fail OPEN: if the count can't be read (network, PostgREST error), return null and let the caller
// proceed. Losing a real prospect's call request is worse than letting a few extra rows through.
import crypto from 'node:crypto';
import { timedFetch } from './net.mjs';

/**
 * Count rows in `table` created in the last `minutes`, optionally filtered by `eq` (column -> value).
 * Uses PostgREST's exact count via HEAD + `Prefer: count=exact`. Returns a number, or null on failure.
 * @param {{url:string, serviceKey:string, table:string, minutes:number, eq?:object, fetchImpl?:Function, now?:number}} args
 */
export async function countRecent(args = {}) {
  const { url, serviceKey, table, minutes } = args;
  if (!url || !serviceKey || !table || !(minutes > 0)) return null;
  const fetchImpl = args.fetchImpl || timedFetch;
  const since = new Date((args.now ?? Date.now()) - minutes * 60_000).toISOString();
  const qs = new URLSearchParams({ select: 'id', created_at: `gte.${since}` });
  for (const [k, v] of Object.entries(args.eq || {})) qs.append(k, `eq.${v}`);
  try {
    const r = await fetchImpl(`${url.replace(/\/+$/, '')}/rest/v1/${table}?${qs}`, {
      method: 'HEAD',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Prefer: 'count=exact', Range: '0-0' },
    });
    if (!r || !r.ok) return null;
    const cr = r.headers && r.headers.get ? r.headers.get('content-range') : null; // e.g. "0-0/17" or "*/0"
    const m = cr && /\/(\d+)$/.exec(cr);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** The visitor's address as a keyed code, never the address itself. Vercel sets these headers; a visitor can't.
 *  One home or office has a whole block of IPv6 addresses (the first four groups), so the block counts as one visitor. */
export function visitorCode(req, secret) {
  const h = (req && req.headers) || {}, ip = String(h['x-vercel-forwarded-for'] || h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim();
  const [head, tail] = ip.split('::'), block = !ip.includes(':') || ip.includes('.') ? ip : [...head.split(':'), ...(tail === undefined ? [] : Array(8).fill('0'))].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '').toLowerCase() || '0').join(':');
  return ip ? crypto.createHmac('sha256', String(secret)).update(`ip:${block}`).digest('hex') : null;
}
export const HOURLY = { lead: 10, checkout: 40, error: 30 };        // per visitor. A whole office can share one address
/** May this visitor do this once more within the hour? When we can't count, yes. A refused request isn't written down: a script can't fill the table. */
export async function allowVisitor({ db, env, req, kind, email_hash, now = Date.now() }) {
  const ip_hash = visitorCode(req, env.SUPABASE_SERVICE_KEY); if (!db || !ip_hash) return true;
  try {
    const full = async (before = {}) => (await db.select('signin_requests', { ip_hash: `eq.${ip_hash}`, kind: `eq.${kind}`, created_at: `gte.${new Date(now - 3600e3).toISOString()}`, ...before, select: 'id', limit: String(HOURLY[kind]) })).length >= HOURLY[kind];
    if (await full()) return false;
    const row = await db.add('signin_requests', { ip_hash, kind, ...(email_hash ? { email_hash } : {}) });
    return !(await full({ id: `lt.${row.id}` }));                       // many at the same moment can't all be the last one
  } catch { return true; }
}

// Limits. Real volume is a handful of leads a week; these only bite on abuse.
export const LEAD_LIMITS = {
  perEmailPerHour: 3,     // same address resubmitting: refuse (429)
  notifyPerHour: 30,      // beyond this, still store the lead but stop emailing alerts
  globalPerHour: 200,     // circuit breaker: refuse everything (429)
};
export const CLIENT_ERROR_LIMIT = { per10Min: 300 }; // beyond this, drop silently

/**
 * Decide what to do with a lead given recent counts. Null counts (lookup failed) never block.
 * @returns {{allow:boolean, notify:boolean}}
 */
export function leadDecision({ sameEmail, total } = {}) {
  if (sameEmail != null && sameEmail >= LEAD_LIMITS.perEmailPerHour) return { allow: false, notify: false };
  if (total != null && total >= LEAD_LIMITS.globalPerHour) return { allow: false, notify: false };
  const notify = !(total != null && total >= LEAD_LIMITS.notifyPerHour);
  return { allow: true, notify };
}
