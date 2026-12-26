// Lead capture for the question form on /for-managers. Sanitize an untrusted browser
// payload and insert it into the Supabase `leads` table via PostgREST (service-role key,
// server-side only). No runtime deps. Mirrors _lib/errorlog.mjs: a strict field allow-list with
// length caps, a honeypot for bots, and a reliable DB write as the source of truth. Email
// notification (api/lead.mjs) is best-effort and never blocks the write.
//
// Required table (applied in production as migrations `create_leads_table` +
// `grant_service_role_on_leads`):
//   create table public.leads (
//     id uuid primary key default gen_random_uuid(),
//     created_at timestamptz not null default now(),
//     name text, email text not null, firm text, strategy text, aum_stage text,
//     timeline text, notes text, source text, page_url text, user_agent text
//   );
//   alter table public.leads enable row level security;   -- no public policies
//   grant select, insert, update, delete on table public.leads to service_role;
// The GRANT is REQUIRED: this Supabase project does not auto-grant Data API privileges on new
// tables, so without it every insert fails (PostgREST 401/403) and the form returns store_failed.

import { cleanEmail } from './signin.mjs';

const MAX = {
  name: 120, email: 320, firm: 200, strategy: 120, aum_stage: 80,
  timeline: 80, notes: 2000, source: 80, page_url: 500, user_agent: 400,
};

// Values the two <select> fields are allowed to submit. Anything else is dropped to null, so a
// tampered client can't stuff arbitrary strings into these columns (free-text fields are capped).
const ALLOWED = {
  aum_stage: new Set(['pre_launch', 'under_5m', '5m_25m', '25m_100m', 'over_100m', 'undisclosed']),
  timeline: new Set(['raising_now', '3_6_months', '6_12_months', 'exploring']),
};

function clip(v, n) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.length > n ? s.slice(0, n) : s;
}

// Deliberately simple and permissive: one @, a dot in the domain, no whitespace. We are not the
// authority on deliverability — we just reject obvious non-emails so the row is useful.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(v) {
  const s = clip(v, MAX.email);
  return !!s && EMAIL_RE.test(s);
}

/**
 * Turn an untrusted payload into a safe decision.
 * @returns {{spam:true} | {error:string} | {row:object}}
 *   - {spam:true}   honeypot tripped — caller should 200 silently and store nothing.
 *   - {error:code}  invalid input (currently only 'invalid_email') — caller should 400.
 *   - {row}         a capped, allow-listed DB row ready to insert.
 */
export function sanitizeLeadPayload(raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  // Honeypot: a hidden field real users never fill. Any content => bot.
  if (clip(p.company_website ?? p.hp, 200)) return { spam: true };

  const email = clip(p.email, MAX.email);
  if (!email || !cleanEmail(email)) return { error: 'invalid_email' };       // one plain address: "Name <a@b.co>" would get round the limits

  const aum = clip(p.aum_stage, MAX.aum_stage);
  const timeline = clip(p.timeline, MAX.timeline);
  const row = {
    name: clip(p.name, MAX.name),
    email: email.toLowerCase(),
    firm: clip(p.firm, MAX.firm),
    strategy: clip(p.strategy, MAX.strategy),
    aum_stage: aum && ALLOWED.aum_stage.has(aum) ? aum : null,
    timeline: timeline && ALLOWED.timeline.has(timeline) ? timeline : null,
    notes: clip(p.notes, MAX.notes),
    source: clip(p.source, MAX.source) || 'for-managers',
    page_url: clip(p.page_url ?? p.url, MAX.page_url),
    user_agent: clip(p.user_agent ?? p.ua, MAX.user_agent),
  };
  return { row };
}

/**
 * Insert a sanitized lead row into Supabase via PostgREST. Returns true on success.
 * @param {{url:string, serviceKey:string, row:object, table?:string, fetchImpl?:Function}} args
 */
export async function insertLead(args = {}) {
  const { url, serviceKey, row, table = 'leads' } = args;
  if (!url || !serviceKey) throw new Error('insertLead requires url and serviceKey');
  if (!row || typeof row !== 'object') throw new Error('insertLead requires a row');
  const fetchImpl = args.fetchImpl || globalThis.fetch;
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

/** A short plain-text summary of a lead, for the owner notification email. */
export function leadNotifyText(row = {}) {
  const line = (k, v) => (v ? `${k}: ${v}\n` : '');
  return (
    'New OverfitGuard question\n\n' +
    line('Name', row.name) +
    line('Email', row.email) +
    line('Firm/fund', row.firm) +
    line('Strategy', row.strategy) +
    line('AUM / stage', row.aum_stage) +
    line('Timeline', row.timeline) +
    line('Source', row.source) +
    (row.notes ? `\nNotes:\n${row.notes}\n` : '')
  ).trim();
}

/**
 * Best-effort owner notification via Resend. No-op (returns false) unless RESEND_API_KEY is set.
 * Never throws — email must never break lead capture; the Supabase row is the source of truth.
 * @param {{env:object, row:object, fetchImpl?:Function}} args
 */
export async function notifyLead(args = {}) {
  const env = args.env || {};
  const row = args.row || {};
  const key = env.RESEND_API_KEY;
  if (!key) return false;
  const to = env.LEAD_NOTIFY_EMAIL || 'support@overfitguard.com';
  const from = env.LEAD_NOTIFY_FROM || 'OverfitGuard <support@overfitguard.com>';
  const fetchImpl = args.fetchImpl || globalThis.fetch;
  try {
    const r = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to,
        reply_to: row.email || undefined,
        subject: `Question from ${row.firm || row.name || row.email || 'new lead'}`,
        text: leadNotifyText(row),
      }),
    });
    return !!(r && r.ok);
  } catch {
    return false;
  }
}
