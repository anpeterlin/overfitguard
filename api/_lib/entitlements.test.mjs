// Who has Pro, for how long, and why the order of Stripe's events must not matter.
// Run: node --test api/_lib/entitlements.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import webhook from '../stripe-webhook.mjs';
import { lastDay, localDay } from './dates.mjs';
import { decideEntitlement, lookupEntitlement, subjectFromEvent } from './entitlements.mjs';
import { MemoryStore } from './store.mjs';

const NOW = Date.UTC(2026, 11, 22) / 1000, DAY = 86400;
const sub = (status, x = {}) => ({ status, metadata: { plan: 'pro' }, items: { data: [{ current_period_start: NOW - 2 * DAY }] }, ...x });
const bought = (created, x = {}) => ({ mode: 'payment', payment_status: 'paid', metadata: { plan: 'pro' }, created, payment_intent: { latest_charge: { refunded: false } }, ...x });
const decide = (subscriptions, purchases = [], nowSec = NOW) => decideEntitlement({ subscriptions, purchases, nowSec });

test('a live subscription wins over any number of dead ones', () => {
  assert.deepEqual(decide([sub('canceled'), sub('active'), sub('incomplete_expired')]), { pro: true, plan: 'pro', status: 'active', until: null });
  for (const s of ['canceled', 'incomplete', 'unpaid', 'paused']) assert.equal(decide([sub(s)]).pro, false, s);
  assert.equal(decide([sub('active'), sub('active', { metadata: {}, items: { data: [{ price: { product: 'prod_VkAP5qBcOpvuuh' } }] } })]).plan, 'team');
});

test('a declined renewal keeps access for a bounded grace period', () => {
  const r = decide([sub('past_due')]);
  assert.equal(r.pro, true); assert.equal(r.status, 'past_due'); assert.equal(r.until, lastDay(NOW + 19 * DAY, 0));
  assert.equal(decide([sub('past_due')], [], NOW + 20 * DAY).pro, false);
});

test('Manager Verification includes 12 months of Pro; a refund ends it; other one-time payments grant nothing', () => {
  const t = Date.UTC(2026, 11, 1) / 1000;
  assert.equal(decide([], [bought(t)]).until, Date.UTC(2027, 11, 1, 6) / 1000 - 1);        // the end of November 30 in Chicago, where it was bought
  assert.equal(decide([], [bought(t)], Date.UTC(2027, 11, 2) / 1000).pro, false);
  assert.equal(decide([], [bought(t, { payment_intent: { latest_charge: { refunded: true } } })]).pro, false);
  assert.equal(decide([], [bought(t, { payment_status: 'unpaid' })]).pro, false);
  assert.equal(decide([], [bought(t, { metadata: {} })]).pro, false);
  assert.equal(decide([sub('canceled')], [bought(t)]).pro, true, 'cancelling a subscription keeps the included year');
  assert.equal(decide([sub('active')], [bought(t)]).until, null);
  assert.equal(localDay(lastDay(Date.UTC(2028, 1, 29, 18) / 1000, 12)), '2029-02-28');
});

test('lookup: finds the person across several customers, by the email as typed, and by customer id alone', async () => {
  const urls = [];
  const reply = (body) => ({ ok: true, json: async () => body });
  const fetchImpl = async (u) => {
    const url = new URL(u); urls.push(url);
    if (url.pathname === '/v1/customers/cus_1') return reply({ id: 'cus_1', email: 'Ann@Fund.com', subscriptions: { data: [] } });
    if (url.pathname === '/v1/customers') return reply({ data: url.searchParams.get('email') === 'Ann@Fund.com' ? [{ id: 'cus_1', subscriptions: { data: [] } }, { id: 'cus_2', subscriptions: { data: [sub('active')] } }] : [] });
    return reply({ data: [] });
  };
  const r = await lookupEntitlement({ secretKey: 'k', email: null, rawEmail: null, customerId: 'cus_1', nowSec: NOW, fetchImpl });
  assert.equal(r.email, 'ann@fund.com'); assert.equal(r.pro, true);
  assert.ok(urls.some((u) => u.searchParams.get('customer_details[email]') === 'ann@fund.com' && u.searchParams.get('status') === 'complete'));
  await assert.rejects(lookupEntitlement({ secretKey: 'k', email: 'a@b.com', fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }) }), /403/);
});

test('a refund is matched to the customer, not to the cardholder email', () => {
  const o = { customer: 'cus_1', billing_details: { email: 'cfo@other.com' } };
  assert.deepEqual(subjectFromEvent({ type: 'charge.refunded', data: { object: o } }), { email: null, rawEmail: null, customerId: 'cus_1' });
  assert.equal(subjectFromEvent({ type: 'invoice.paid', data: { object: o } }), null);
});

// ---- the webhook ----
const env = { STRIPE_WEBHOOK_SECRET: 'whsec_x' };
async function send(type, object, deps) {
  const rawBody = JSON.stringify({ type, data: { object } }), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', env.STRIPE_WEBHOOK_SECRET).update(`${t}.${rawBody}`).digest('hex');
  const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await webhook({ method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` } }, res, { env, rawBody, wait: async () => {}, ...deps });
  return res;
}
const mail = { metadata: { email: 'ann@fund.com' }, customer: 'cus_1' };
const says = (pro, until = null) => async (who) => ({ email: who.email || 'ann@fund.com', pro, plan: 'pro', status: pro ? 'active' : 'canceled', until });

test('late or out-of-order events cannot lock out a paying customer', async () => {
  const store = new MemoryStore();
  await send('checkout.session.completed', { ...mail, payment_status: 'paid' }, { store, lookup: says(true) });
  await send('customer.subscription.created', { ...mail, status: 'incomplete' }, { store, lookup: says(true) });
  await send('customer.subscription.deleted', { ...mail, status: 'canceled' }, { store, lookup: says(true) });   // an older subscription
  assert.equal((await store.get('ann@fund.com')).pro, true);
  let n = 0;   // the first reading was a moment too early
  await send('customer.subscription.created', { ...mail, status: 'incomplete' }, { store, lookup: async (w) => says(n++ > 0)(w) });
  assert.equal((await store.get('ann@fund.com')).pro, true);
  await send('customer.subscription.deleted', { ...mail, status: 'canceled' }, { store, lookup: says(false) });
  assert.equal((await store.get('ann@fund.com')).pro, false);
});

test('time-limited access is stored and ends by itself', async () => {
  const store = new MemoryStore(), soon = Math.floor(Date.now() / 1000) + DAY;
  await send('checkout.session.completed', { ...mail, payment_status: 'paid' }, { store, lookup: says(true, soon) });
  assert.equal((await store.get('ann@fund.com')).pro_until, new Date(soon * 1000).toISOString());
  await send('customer.subscription.updated', mail, { store, lookup: says(true, soon - 2 * DAY) });
  assert.deepEqual([(await store.get('ann@fund.com')).pro, (await store.get('ann@fund.com')).status], [false, 'expired']);
});

test('if Stripe cannot be asked: a purchase still unlocks Pro, a refund is retried', async () => {
  const store = new MemoryStore(), lookup = async () => { throw new Error('down'); };
  const err = console.error; console.error = () => {};
  try {
    const created = Math.floor(Date.now() / 1000);
    await send('checkout.session.completed', { ...mail, mode: 'payment', payment_status: 'paid', created }, { store, lookup });
    const row = await store.get('ann@fund.com');
    assert.equal(row.pro, true); assert.equal(Date.parse(row.pro_until) / 1000, lastDay(created, 12));
    assert.equal((await send('charge.refunded', { customer: 'cus_1' }, { store, lookup })).code, 500);
  } finally { console.error = err; }
});

test('someone who never had access gets no row', async () => {
  const store = new MemoryStore();
  await send('customer.subscription.updated', { ...mail, status: 'incomplete' }, { store, lookup: says(false) });
  assert.equal(store.m.size, 0);
});
