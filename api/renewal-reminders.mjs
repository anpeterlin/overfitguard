// GET /api/renewal-reminders: run daily by Vercel Cron (vercel.json). Emails subscribers whose plan is about to
// renew. Each reminder is claimed in `renewal_notices` before it is sent, so it goes out once. If anything
// fails, the owner is told: nobody else would notice a reminder that never went out.
import crypto from 'node:crypto';
import { sendEmail } from './_lib/email.mjs';
import { dueReminders, reminderEmail } from './_lib/renewals.mjs';

async function listSubscriptions(secretKey, fetchImpl) {
  const all = [];
  for (let after = null, page = 0; page < 50; page++) {
    const q = new URLSearchParams({ status: 'active', limit: '100', 'expand[]': 'data.customer', ...(after ? { starting_after: after } : {}) });
    const r = await fetchImpl(`https://api.stripe.com/v1/subscriptions?${q}`, { headers: { Authorization: `Bearer ${secretKey}` } });
    if (!r.ok) throw new Error(`stripe list failed: ${r.status}`);
    const b = await r.json(); all.push(...(b.data || []));
    if (!b.has_more || !b.data?.length) break;
    after = b.data[b.data.length - 1].id;
  }
  return all;
}

/** @param deps - test injection: { env, fetchImpl, nowSec } (production passes none). */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, fetchImpl = deps.fetchImpl || globalThis.fetch;
  const given = Buffer.from(String((req.headers && req.headers.authorization) || '')), want = Buffer.from(`Bearer ${env.CRON_SECRET || ''}`);
  if (!env.CRON_SECRET || given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.status(401).json({ error: 'unauthorized' });

  const table = `${String(env.SUPABASE_URL || '').replace(/\/+$/, '')}/rest/v1/renewal_notices`;
  const db = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' };
  const failures = []; let sent = 0, due = [];
  try {
    if (!env.STRIPE_SECRET_KEY || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY || !env.RESEND_API_KEY) throw new Error('not configured');
    due = dueReminders(await listSubscriptions(env.STRIPE_SECRET_KEY, fetchImpl), deps.nowSec ?? Math.floor(Date.now() / 1000));
    for (const d of due) {
      const claim = await fetchImpl(table, { method: 'POST', headers: { ...db, Prefer: 'return=minimal' }, body: JSON.stringify({ key: d.key }) });
      if (claim.status === 409) continue;                                  // already sent
      if (!claim.ok) { failures.push(`${d.key}: claim ${claim.status}`); continue; }
      try { await sendEmail({ key: env.RESEND_API_KEY, to: d.to, idempotencyKey: `renewal-${d.key}`, fetchImpl, ...reminderEmail(d) }); sent++; }
      catch (e) {
        failures.push(`${d.key}: ${e.message}`);
        await fetchImpl(`${table}?key=eq.${encodeURIComponent(d.key)}`, { method: 'DELETE', headers: db }).catch(() => {});   // try again tomorrow
      }
    }
  } catch (e) { failures.push(e && e.message ? e.message : 'failed'); }

  if (failures.length) {
    console.error('[renewals]', failures.join('; '));
    const text = `The daily renewal-reminder job had a problem:\n\n${failures.join('\n')}\n\nIt runs again tomorrow. If this repeats, subscribers may miss a renewal reminder.`;
    await sendEmail({ key: env.RESEND_API_KEY, to: env.LEAD_NOTIFY_EMAIL || 'support@overfitguard.com', subject: 'Renewal reminders need attention', text, fetchImpl }).catch(() => {});
    return res.status(500).json({ due: due.length, sent, failed: failures.length });
  }
  // Leave a trace: a job that silently stops looks the same as one with nothing to do. 409 = already ran today.
  console.log(`[renewals] ok: ${due.length} due, ${sent} sent`);
  const ran = `ran:${new Date((deps.nowSec ?? Date.now() / 1000) * 1000).toISOString().slice(0, 10)}`;
  await fetchImpl(table, { method: 'POST', headers: { ...db, Prefer: 'return=minimal' }, body: JSON.stringify({ key: ran }) }).catch(() => {});
  return res.status(200).json({ due: due.length, sent });
}
