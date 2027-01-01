// GET /api/renewal-reminders: run daily by Vercel Cron (vercel.json). Emails subscribers whose plan is about to renew,
// toolkit buyers whose 12 months are about to end, and people who asked for a quarterly note. On Mondays the owner gets
// a summary of the week, and on any day something needs them, an alert. Each reminder is claimed in `renewal_notices` before it is sent, so it goes out once. If anything
// fails, the owner is told: nobody else would notice a reminder that never went out.
import crypto from 'node:crypto';
import { isOpen } from './_lib/brand.mjs';
import { completedSessions } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { twoSubscriptions } from './_lib/lifecycle.mjs';
import { checkPro } from './_lib/procheck.mjs';
import { alreadySent, deliver, ownerOf, sendEmail } from './_lib/email.mjs';
import { overview, weekly } from './_lib/overview.mjs';
import { dueQuarterly, dueToolkit } from './_lib/reminders.mjs';
import { dueReminders, reminderEmail } from './_lib/renewals.mjs';
import { timedFetch } from './_lib/net.mjs';
import { SupabaseStore } from './_lib/store.mjs';

async function listSubscriptions(secretKey, fetchImpl) {
  const all = []; let expand = ['data.customer', 'data.discounts'];
  for (let after = null, page = 0; page < 50; page++) {
    const q = new URLSearchParams({ status: 'active', limit: '100', ...(after ? { starting_after: after } : {}) }); expand.forEach((x) => q.append('expand[]', x));
    const r = await fetchImpl(`https://api.stripe.com/v1/subscriptions?${q}`, { headers: { Authorization: `Bearer ${secretKey}` } });
    if (r.status === 400 && expand.length > 1) { expand = ['data.customer']; page--; continue; }     // better a reminder without the discount than none
    if (!r.ok) throw new Error(`stripe list failed: ${r.status}`);
    const b = await r.json(); all.push(...(b.data || []));
    if (!b.has_more || !b.data?.length) break;
    after = b.data[b.data.length - 1].id;
  }
  return all;
}

export const config = { maxDuration: 300 };
const STOP_AFTER = 230e3;                                  // leave time to write down what was done and tell the owner

/** @param deps - test injection: { env, fetchImpl, nowSec, skipOwner } (production passes none). */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, fetchImpl = deps.fetchImpl || timedFetch;
  const given = Buffer.from(String((req.headers && req.headers.authorization) || '')), want = Buffer.from(`Bearer ${env.CRON_SECRET || ''}`);
  if (!env.CRON_SECRET || given.length !== want.length || !crypto.timingSafeEqual(given, want)) return res.status(401).json({ error: 'unauthorized' });

  const table = `${String(env.SUPABASE_URL || '').replace(/\/+$/, '')}/rest/v1/renewal_notices`;
  const db = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' };
  const failures = [], began = Date.now(); let sent = 0, due = [], unread = false, active = [];
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000), store = dbFrom(env, fetchImpl);
  try {
    if (!env.STRIPE_SECRET_KEY || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY || !env.RESEND_API_KEY) throw new Error('not configured');
    // One list that can't be read must not stop the others from going out.
    const lists = await Promise.allSettled([
      listSubscriptions(env.STRIPE_SECRET_KEY, fetchImpl).then((l) => dueReminders(active = l, nowSec).map((d) => ({ key: d.key, kind: 'subscription: renews soon', to: d.to, ...reminderEmail(d) }))),
      Promise.all([completedSessions({ secretKey: env.STRIPE_SECRET_KEY, db: store, fetchImpl }), store.select('toolkit_grants', { select: '*' }), store.select('purchase_rules', { closed: 'is.true', select: 'purchase_id' })]).then(([sessions, grants, rules]) => dueToolkit({ sessions, grants, closed: new Set(rules.map((r) => r.purchase_id)), nowSec, open: isOpen(env) })),
      store.select('accounts', { select: 'email,remind_quarterly', remind_quarterly: 'is.true' }).then((accounts) => dueQuarterly({ accounts, nowSec, secret: env.SUPABASE_SERVICE_KEY, open: isOpen(env) }))]);
    for (const l of lists) if (l.status === 'fulfilled') due.push(...l.value); else { unread = true; failures.push(l.reason && l.reason.message ? l.reason.message : 'a list could not be read'); }
    for (const d of due) {
      if (Date.now() - began > STOP_AFTER) { failures.push('ran out of time; the rest go out tomorrow'); break; }
      const claim = await fetchImpl(table, { method: 'POST', headers: { ...db, Prefer: 'return=minimal' }, body: JSON.stringify({ key: d.key }) });
      if (claim.status === 409) {                                          // sent before, or a run that was cut off after claiming it
        const [old] = await store.select('renewal_notices', { key: `eq.${d.key}`, select: 'created_at,sent_at', limit: '1' });
        if (!old || old.sent_at || Date.parse(old.created_at) > nowSec * 1000 - 3600e3) continue;
      } else if (!claim.ok) { failures.push(`${d.key}: claim ${claim.status}`); continue; }
      const { key, ...mail } = d;
      try {
        const idempotencyKey = `renewal-${key}`;
        if (!(await alreadySent(env, idempotencyKey, fetchImpl))) { await deliver(env, { idempotencyKey, fetchImpl, ...mail }); sent++; }
        await store.update('renewal_notices', { key: `eq.${key}` }, { sent_at: new Date(nowSec * 1000).toISOString() }).catch(() => {});
      }
      catch (e) {
        failures.push(`${d.key}: ${e.message}`);
        await fetchImpl(`${table}?key=eq.${encodeURIComponent(d.key)}`, { method: 'DELETE', headers: db }).catch(() => {});   // try again tomorrow
      }
    }
  } catch (e) { unread = true; failures.push(e && e.message ? e.message : 'failed'); }

  // Reminders first. Then make sure nobody kept Pro because we missed the news that it ended.
  if (!deps.skipOwner && !unread) try {
    const once = async (key, mail) => { if (!(await alreadySent(env, key, fetchImpl))) await deliver(env, { to: ownerOf(env), fetchImpl, ...mail, idempotencyKey: key }); };
    const notes = await checkPro({ env, db: store, store: new SupabaseStore({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY, fetchImpl }), nowSec, active, fetchImpl, until: began + STOP_AFTER });
    for (const n of notes) {
      if (n.failed) failures.push(n.failed);
      else if (n.two) { const m = twoSubscriptions(n.email, n.two); await once(m.idempotencyKey, m); }
      else await once(`pro-check-${n.email || ''}-${n.key}`, { kind: 'owner: Pro check', subject: 'Pro and Stripe disagreed about a customer', text: `${n.text}\n\nAll customers: https://www.overfitguard.com/admin` });
    }
  } catch (e) { failures.push(`Pro check: ${e && e.message}`); }

  // Leave a trace of a full run: a job that silently stops looks the same as one with nothing to do. One address that
  // can't be reached doesn't make the run a bad one. 409 = already ran today.
  if (!unread) await fetchImpl(table, { method: 'POST', headers: { ...db, Prefer: 'return=minimal' }, body: JSON.stringify({ key: `ran:${new Date(nowSec * 1000).toISOString().slice(0, 10)}` }) }).catch(() => {});

  // The owner's Monday summary, or an alert on any other day that something needs them. Never repeated within a day.
  if (!deps.skipOwner) try {
    const o = await overview({ env, db: store, now: nowSec * 1000, fetchImpl }), monday = new Date(nowSec * 1000).getUTCDay() === 1, urgent = o.alerts.filter((x) => x.today);
    if (monday || urgent.length) await deliver(env, { kind: monday ? 'owner: weekly summary' : 'owner: alert', to: ownerOf(env), idempotencyKey: `owner-${new Date(nowSec * 1000).toISOString().slice(0, 10)}`, fetchImpl, ...weekly(o) });
  } catch (e) { failures.push(`owner summary: ${e && e.message}`); }

  if (failures.length) {
    console.error('[renewals]', failures.join('; '));
    const text = `The daily renewal-reminder job had a problem:\n\n${failures.join('\n')}\n\nIt runs again tomorrow. If this repeats, subscribers may miss a renewal reminder.`;
    await sendEmail({ key: env.RESEND_API_KEY, to: ownerOf(env), subject: 'Renewal reminders need attention', text, fetchImpl }).catch(() => {});
    return res.status(unread ? 500 : 200).json({ due: due.length, sent, failed: failures.length });
  }
  console.log(`[renewals] ok: ${due.length} due, ${sent} sent`);
  return res.status(200).json({ due: due.length, sent });
}
