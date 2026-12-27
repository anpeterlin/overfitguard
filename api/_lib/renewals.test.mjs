// Auto-renewal confirmation and reminders. Run: node --test api/_lib/renewals.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import cron from '../renewal-reminders.mjs';
import { confirmationEmail, dueReminders, reminderEmail, termsOf } from './renewals.mjs';
import { announceSale } from './sale.mjs';

const NOW = Date.UTC(2026, 11, 23, 18) / 1000, DAY = 86400;
const sub = (interval, left, x = {}) => ({ id: 'sub_1', status: 'active', start_date: NOW - 100 * DAY, metadata: { plan: 'pro' }, customer: { email: 'ann@fund.com' },
  items: { data: [{ quantity: 1, current_period_end: NOW + left * DAY, price: { unit_amount: interval === 'year' ? 14900 : 1900, currency: 'usd', recurring: { interval, interval_count: 1 } } }] }, ...x });
const keys = (subs, now = NOW) => dueReminders(subs, now).map((d) => d.key);

test('annual plans: reminded 15 to 40 days ahead, inside the 15-to-45-day window, once per renewal', () => {
  for (const [left, n] of [[60, 0], [41, 0], [40, 1], [30, 1], [15, 1], [14, 0], [1, 0]]) assert.equal(keys([sub('year', left)]).length, n, `${left} days`);
  assert.equal(keys([sub('year', 30)])[0], keys([sub('year', 30)], NOW + DAY)[0]);   // same renewal, same key, next day
});

test('monthly plans: one reminder a year; cancelled or unpaid subscriptions get none', () => {
  for (const [age, want] of [[300, []], [351, ['sub_1:year1']], [700, ['sub_1:year1']], [716, ['sub_1:year2']]]) assert.deepEqual(keys([sub('month', 10, { start_date: NOW - age * DAY })]), want, String(age));
  for (const x of [{ cancel_at_period_end: true }, { cancel_at: NOW + DAY }, { status: 'past_due' }, { status: 'canceled' }]) assert.deepEqual(keys([sub('year', 30, x)]), []);
});

test('both emails state price, frequency, next charge date and how to cancel', () => {
  const terms = termsOf(sub('year', 30));
  for (const m of [confirmationEmail({ terms, paid: '$149.00' }), reminderEmail({ terms })]) for (const p of [m.text, m.html]) {
    for (const need of ['$149.00', 'every year', 'January 22, 2027', 'Manage subscription', 'How to cancel', '/web/?signin=1', 'terms.html', 'refund.html']) assert.ok(p.includes(need), need);
    assert.doesNotMatch(p, /undefined|null|NaN/);
  }
  assert.match(confirmationEmail({ terms: termsOf(sub('month', 30)), paid: '$19.00' }).text, /\$19\.00 every month/);
});

test('a new subscriber is sent the terms; the owner is told', async () => {
  const sent = [];
  const fetchImpl = async (u, o) => { if (u.includes('api.stripe.com')) return { ok: true, json: async () => sub('year', 365) }; sent.push(JSON.parse(o.body)); return { ok: true, status: 200 }; };
  const event = { type: 'checkout.session.completed', data: { object: { id: 'cs_2', mode: 'subscription', subscription: 'sub_1', payment_status: 'paid', amount_total: 14900, currency: 'usd', customer_details: { email: 'ann@fund.com' }, metadata: { plan: 'pro' } } } };
  assert.deepEqual(await announceSale({ env: { RESEND_API_KEY: 'k', STRIPE_SECRET_KEY: 's' }, event, fetchImpl, wait: async () => {} }), { sent: 2, failed: 0 });
  assert.deepEqual(sent.map((m) => m.to).sort(), ['ann@fund.com', 'support@overfitguard.com']);
  assert.match(sent.find((m) => m.to === 'ann@fund.com').text, /until you cancel/);
});

async function runCron({ auth = 'Bearer s3', claimed = new Set(), mail = 200, stripe = 200 } = {}) {
  const mails = [], fetchImpl = async (u, o = {}) => {
    if (u.includes('api.stripe.com')) return { ok: stripe < 400, status: stripe, json: async () => ({ data: u.includes('/subscriptions') ? [sub('year', 30)] : [], has_more: false }) };
    if (/rest\/v1\/(toolkit_grants|accounts|email_log|purchase_rules|entitlements)/.test(u)) return { ok: true, status: 200, json: async () => [] };
    if (u.includes('renewal_notices')) {
      if (o.method === 'DELETE') { claimed.delete(decodeURIComponent(u.split('key=eq.')[1])); return { ok: true, status: 204 }; }
      if (!o.method) return { ok: true, status: 200, json: async () => [{ created_at: new Date(NOW * 1000).toISOString(), sent_at: new Date(NOW * 1000).toISOString() }] };
      if (o.method === 'PATCH') return { ok: true, status: 204 };
      const { key } = JSON.parse(o.body); if (claimed.has(key)) return { ok: false, status: 409 }; claimed.add(key); return { ok: true, status: 201 };
    }
    const m = JSON.parse(o.body); mails.push(m); const s = m.to === 'support@overfitguard.com' ? 200 : mail; return { ok: s < 400, status: s };
  };
  const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }, err = console.error, log = console.log; console.error = console.log = () => {};
  try { await cron({ headers: { authorization: auth } }, res, { nowSec: NOW, skipOwner: true, fetchImpl, env: { CRON_SECRET: 's3', STRIPE_SECRET_KEY: 's', SUPABASE_URL: 'https://p', SUPABASE_SERVICE_KEY: 'k', RESEND_API_KEY: 'r' } }); } finally { console.error = err; console.log = log; }
  return { res, mails, claimed };
}

test('daily job: sends once, retries tomorrow after a failure, tells the owner, and is closed to the public', async () => {
  const first = await runCron(); assert.deepEqual(first.res.body, { due: 1, sent: 1 }); assert.ok(first.claimed.has('ran:2026-12-23')); assert.equal(first.mails[0].to, 'ann@fund.com');
  const again = await runCron({ claimed: first.claimed }); assert.deepEqual(again.res.body, { due: 1, sent: 0 }); assert.equal(again.mails.length, 0);
  const bad = await runCron({ mail: 500 }); assert.equal(bad.res.body.failed, 1); assert.deepEqual([...bad.claimed], ['ran:2026-12-23']); assert.match(bad.mails.at(-1).subject, /need attention/);
  assert.equal((await runCron({ stripe: 500 })).mails[0].to, 'support@overfitguard.com');
  for (const auth of ['', 'Bearer', 'Bearer nope']) assert.equal((await runCron({ auth })).res.code, 401);
});
