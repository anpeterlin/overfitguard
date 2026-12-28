// One test for each fault the review of 27 December 2026 found in the server. Run: node --test api/_lib/fixes.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import account from '../account.mjs';
import admin from '../admin.mjs';
import checkout from '../checkout.mjs';
import emailEvents from '../email-events.mjs';
import lead from '../lead.mjs';
import logError from '../log-client-error.mjs';
import cron from '../renewal-reminders.mjs';
import seal from '../seal.mjs';
import signin from '../signin.mjs';
import webhook from '../stripe-webhook.mjs';
import { completedSessions, coverageFor, toolkitPurchases } from './coverage.mjs';
import { daysUntil, endOfDay, lastDay, localDay } from './dates.mjs';
import { dbFrom } from './db.mjs';
import { emailLimit } from './email.mjs';
import { lookupEntitlement } from './entitlements.mjs';
import { toolkitEnding } from './letters.mjs';
import { alerts } from './overview.mjs';
import { allowVisitor, HOURLY, visitorCode } from './ratelimit.mjs';
import { checkPro } from './procheck.mjs';
import { recomputeForAttestation } from './recompute.mjs';
import { dueQuarterly, dueToolkit } from './reminders.mjs';
import { reminderEmail, termsOf } from './renewals.mjs';
import { deviceCode, inboxOf } from './signin.mjs';
import { SupabaseStore } from './store.mjs';
import { createCheckoutSession, findStripeCustomerIdByEmail, onlyOneOpen } from './stripe.mjs';
import { MAX_FILES, SupabaseSealStore } from './supportfile.mjs';
import { ENV, resp, world } from './testkit.mjs';
import { cleanText } from './text.mjs';

const NOW = Date.UTC(2027, 0, 15, 16), sec = NOW / 1000, DAY = 86400, PAT = 'pat@firm.com';
const kit = (id, days, x = {}) => ({ id, mode: 'payment', payment_status: 'paid', created: sec - days * DAY, amount_total: 49500, currency: 'usd', metadata: { plan: 'support_file' }, customer_details: { email: PAT }, payment_intent: { id: `pi_${id}`, status: 'succeeded', latest_charge: { refunded: false } }, ...x });
const bank = (id, days, x = {}) => kit(id, days, { payment_intent: { id: `pi_${id}`, status: 'succeeded', latest_charge: { payment_method_details: { type: 'us_bank_account' } } }, ...x });
const onItsWay = (id, days) => bank(id, days, { payment_status: 'unpaid', payment_intent: { id: `pi_${id}`, status: 'processing', latest_charge: { payment_method_details: { type: 'us_bank_account' } } } });
const as = (email, x = {}) => async (t) => (t ? { email, sub: 'u1', amr: [{ method: 'otp' }], ...x } : null), signed = { authorization: 'Bearer t' };
const hush = async (f) => { const e = console.error, l = console.log; console.error = console.log = () => {}; try { return await f(); } finally { console.error = e; console.log = l; } };
const me = async (w, body, email = PAT, now = NOW) => { const r = resp(); await hush(() => account({ method: body ? 'POST' : 'GET', headers: signed, body }, r, { env: ENV, verify: as(email), fetchImpl: w.fetch, now })); return r; };
async function hook(w, type, object, more = {}, prev) {
  const rawBody = JSON.stringify({ id: 'evt_1', created: sec, type, data: { object, previous_attributes: prev }, ...more }), t = Math.floor(Date.now() / 1000), r = resp();
  await hush(() => webhook({ method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', 'w').update(`${t}.${rawBody}`).digest('hex')}` } }, r, { env: ENV, rawBody, store: new SupabaseStore({ url: ENV.SUPABASE_URL, serviceKey: 'k', fetchImpl: w.fetch }), fetchImpl: w.fetch, wait: async () => {} })); return r;
}
const job = async (w, now = NOW, x = {}) => { const r = resp(); await hush(() => cron({ headers: { authorization: 'Bearer c' } }, r, { env: { ...ENV, ...x }, fetchImpl: w.fetch, nowSec: now / 1000 })); return r; };

test('an end date runs to the last second of that day in Chicago, in winter, in summer and on the days the clocks change', () => {
  const at = (iso) => Date.parse(iso) / 1000;
  for (const [from, end] of [['2026-01-10T15:00:00Z', '2027-01-11T06:00:00Z'], ['2026-07-04T02:00:00Z', '2027-07-04T05:00:00Z'], ['2026-03-08T07:30:00Z', '2027-03-09T06:00:00Z'], ['2025-03-09T12:00:00Z', '2026-03-10T05:00:00Z'], ['2026-11-01T06:30:00Z', '2027-11-02T05:00:00Z'], ['2028-02-29T18:00:00Z', '2029-03-01T06:00:00Z']]) assert.equal(lastDay(at(from), 12), at(end) - 1, from);
  assert.equal(endOfDay(at('2026-03-08T12:00:00Z')), at('2026-03-09T05:00:00Z') - 1); assert.equal(localDay(lastDay(at('2027-01-31T18:00:00Z'), 1)), '2027-02-28'); assert.equal(daysUntil(at('2027-01-11T05:59:59Z'), at('2027-01-10T14:00:00Z')), 0); assert.equal(daysUntil(at('2027-01-10T14:00:00Z'), at('2027-01-11T14:00:00Z')), -1);
});

test('access lasts all of the last day, wherever it is asked', async () => {
  const made = Date.UTC(2026, 0, 10, 15), s = kit('cs_1', 0, { created: made / 1000 }), w = world({ now: NOW, sessions: [s] }), db = dbFrom(ENV, w.fetch), at = async (h, d = 10) => (await coverageFor({ env: ENV, db, email: PAT, nowSec: Date.UTC(2027, 0, d, h) / 1000, fetchImpl: w.fetch })).length;
  assert.deepEqual([await at(14), await at(16), await at(23), await at(5, 11), await at(6, 11)], [1, 1, 1, 1, 0]);
  const page = (await me(w, null, PAT, Date.UTC(2027, 0, 10, 23))).body.toolkit[0]; assert.equal(page.until, '2027-01-10'); assert.equal(page.days, 0);
  const says = (d) => dueToolkit({ sessions: [s], nowSec: Date.UTC(2027, 0, d, 15, 17) / 1000 }).map((x) => x.subject); assert.match(says(10)[0], /ends on January 10, 2027/); assert.match(says(11)[0], /has ended/);
  const again = kit('cs_2', 0, { created: Date.UTC(2027, 0, 10, 22) / 1000, metadata: { plan: 'support_file', renew: 'true' } }); assert.equal(localDay(toolkitPurchases([s, again], sec)[1].until), '2028-01-10');       // renewed on the evening of the last day
  const g = world({ now: NOW }); await admin({ method: 'POST', headers: signed, body: { action: 'grant', email: 'f@f.co', months: 1 } }, resp(), { env: ENV, verify: as('support@overfitguard.com'), fetchImpl: g.fetch, now: NOW }); assert.equal(g.tables.toolkit_grants[0].until, new Date(lastDay(sec, 1) * 1000).toISOString());
});

test('a bank payment counts from the day it arrived, over a holiday too', async () => {
  const ordered = Date.UTC(2026, 11, 23, 18) / 1000, came = Date.UTC(2026, 11, 30, 18) / 1000, s = bank('cs_1', 0, { created: ordered }), w = world({ now: NOW, sessions: [s] });
  assert.equal((await hook(w, 'checkout.session.async_payment_succeeded', s, { created: came })).code, 200); assert.equal(Date.parse(w.tables.bank_payments[0].paid_at) / 1000, came);
  await hook(w, 'checkout.session.async_payment_succeeded', s, { created: came + 5 * DAY }); assert.equal(w.tables.bank_payments.length, 1); assert.equal(Date.parse(w.tables.bank_payments[0].paid_at) / 1000, came);        // Stripe repeats itself
  assert.equal((await me(w)).body.toolkit[0].until, '2027-12-30'); const m = w.sent.find((x) => /receipt/.test(x.subject)); assert.match(m.text, /Covers you until: December 30, 2027/); assert.match(m.text, /on December 30, 2026/);
  const late = toolkitPurchases([kit('a', 0, { created: ordered - 360 * DAY }), bank('b', 0, { created: ordered, paid_at: came, metadata: { plan: 'support_file', renew: 'true' } })], came); assert.equal(localDay(late[1].until), '2027-12-30');      // the old one ended while the bank was working: no lost days
});

test('an account can\u2019t be deleted while a bank payment is on its way', async () => {
  const s = onItsWay('cs_1', 1), w = world({ now: NOW, sessions: [s], users: [{ id: 'u1' }] }), del = () => me(w, { action: 'delete', confirm: PAT });
  await hook(w, 'checkout.session.completed', s); const no = await del(); assert.equal(no.code, 409); assert.match(no.body.error, /bank payment from you is on its way.*support@overfitguard\.com/); assert.equal(w.users.length, 1); assert.equal(w.tables.purchase_rules.length, 0);
  s.payment_intent.status = 'requires_payment_method'; assert.equal((await del()).code, 200);          // it failed: nothing is coming
});

test('money that arrives for a closed order: the owner must refund it, the buyer hears the truth, and no address is kept', async () => {
  const s = bank('cs_1', 3), w = world({ now: NOW, sessions: [s], tables: { purchase_rules: [{ purchase_id: 'cs_1', closed: true, created_at: new Date(NOW - DAY * 1000).toISOString() }] } });
  for (let i = 0; i < 2; i++) assert.equal((await hook(w, 'checkout.session.async_payment_succeeded', s)).code, 200);
  assert.deepEqual(w.sent.map((m) => m.to), ['support@overfitguard.com', PAT]); assert.match(w.sent[0].subject, /ACT NOW: refund \$495\.00/); assert.match(w.sent[0].text, /payments\/pi_cs_1/); assert.match(w.sent[1].text, /gives you no access.*\n\nWe will send the whole amount back/); assert.doesNotMatch(w.sent[1].text, /receipt|confirmed/);
  assert.ok(!JSON.stringify([w.tables.buyers, w.tables.email_log]).includes(PAT)); assert.equal(w.tables.email_log.at(-1).to_email, 'deleted');
  // arrived in time, closed afterwards, and Stripe says it again: they had what they paid for
  const ok = world({ now: NOW, sessions: [s], tables: { purchase_rules: [{ purchase_id: 'cs_1', closed: true, created_at: new Date(NOW + 3600e3).toISOString() }] } }); await hook(ok, 'checkout.session.async_payment_succeeded', s); assert.equal(ok.sent.length, 0);
});

test('after deletion, news from Stripe doesn\u2019t write the address down again; someone who came back is a customer like any other', async () => {
  const sub = { id: 'sub_1', status: 'active', customer: 'cus_7', cancel_at_period_end: true, metadata: { email: PAT, plan: 'pro' }, items: { data: [{ current_period_end: sec + 9 * DAY }] } };
  const w = world({ now: NOW, sessions: [kit('cs_1', 30, { customer: 'cus_7' })], customers: [{ id: 'cus_7', email: PAT, subscriptions: { data: [sub] } }], tables: { accounts: [{ email: PAT }], entitlements: [{ email: PAT, pro: true }], buyers: [{ email: PAT, spelling: PAT, customer_id: 'cus_7' }] } });
  assert.equal((await me(w, { action: 'delete', confirm: PAT })).code, 200); const n = w.sent.length;
  const events = [['customer.subscription.updated', sub], ['customer.subscription.deleted', { ...sub, status: 'canceled' }], ['charge.refunded', { id: 'ch_1', customer: null, payment_intent: 'pi_cs_1', refunded: true, amount_refunded: 49500, currency: 'usd', metadata: { plan: 'support_file', email: PAT } }], ['checkout.session.completed', kit('cs_1', 30, { customer: 'cus_7' })]];
  for (const e of events) assert.equal((await hook(w, ...e)).code, 200, e[0]);
  assert.ok(w.sent.length > n && w.sent.slice(n).some((m) => m.to === PAT)); assert.ok(!JSON.stringify(w.tables).includes(PAT), 'the address is gone and stays gone');
  w.tables.accounts.push({ email: PAT }); await hook(w, 'charge.refunded', { ...events[2][1], id: 'ch_2' }); assert.ok(w.tables.email_log.some((e) => e.to_email === PAT));
});

test('a refund is called what it was: a payment link\u2019s details are on its checkout, not on the charge', async () => {
  const link = { id: 'cs_v', mode: 'payment', payment_status: 'paid', created: sec - 9 * DAY, amount_total: 75000, currency: 'usd', metadata: { offer: 'manager_verification_founding', plan: 'pro' }, customer_details: { email: 'mgr@fund.com' }, payment_intent: { id: 'pi_v', latest_charge: { refunded: true } } };
  const ch = { id: 'ch_9', amount: 75000, amount_refunded: 75000, refunded: true, currency: 'usd', customer: null, payment_intent: 'pi_v', billing_details: { email: 'cardholder@home.com' }, metadata: {} };
  const w = world({ now: NOW, sessions: [link], tables: { entitlements: [{ email: 'mgr@fund.com', pro: true }] } }); await hook(w, 'charge.refunded', ch); const [buyer, owner] = w.sent;
  assert.equal(buyer.to, 'mgr@fund.com'); assert.match(buyer.text, /for your Manager Verification/); assert.match(buyer.text, /access that came with this payment has ended/); assert.doesNotMatch(buyer.text + owner.text, /subscription/); assert.equal(w.tables.entitlements[0].pro, false);
  const sub = { id: 'sub_1', status: 'active', customer: 'cus_1' }, paid = { ...ch, payment_intent: 'pi_s', customer: 'cus_1', invoice: 'in_1' }, go = async (o, c = paid) => { const x = world({ now: NOW, ...o }); await hook(x, 'charge.refunded', c); return x.sent; };
  const running = await go({ subscriptions: [sub], invoices: { in_1: { subscription: 'sub_1' } } }); assert.match(running[0].text, /does not cancel your subscription/); assert.match(running[1].text, /keeps running/);
  const over = await go({ subscriptions: [{ ...sub, cancel_at_period_end: true }], invoices: { in_1: { parent: { subscription_details: { subscription: 'sub_1' } } } } }); assert.doesNotMatch(over[0].text, /subscription/); assert.match(over[1].text, /won\u2019t charge them again/);
  const unknown = await go({}, { ...paid, customer: null, invoice: null }); assert.doesNotMatch(unknown[0].text, /subscription|has ended/); assert.match(unknown[1].text, /couldn\u2019t tell what this payment was for/);
  const down = world({ stripe: 500 }); assert.equal((await hook(down, 'charge.refunded', { ...paid, metadata: { email: PAT } })).code, 500); assert.equal(down.sent.length, 0);          // no guess: Stripe calls again
});

test('cancel, turn it back on, cancel again: each cancellation is confirmed, and a repeated event isn\u2019t', async () => {
  const w = world({ now: NOW }), sub = { id: 'sub_1', status: 'active', customer: 'cus_1', cancel_at_period_end: true, current_period_end: sec + 90 * DAY, metadata: { email: PAT } };
  for (const id of ['evt_a', 'evt_a', 'evt_b']) await hook(w, 'customer.subscription.updated', sub, { id }, { cancel_at_period_end: false }); assert.equal(w.sent.filter((m) => m.to === PAT).length, 2);
});

test('nobody is sold a second subscription, and a signed-out visitor isn\u2019t told who has Pro', async () => {
  const E = { ...ENV, STRIPE_PRICE_PRO_ANNUAL: 'pa' }, buy = async (w, who, x = {}) => { const made = [], r = resp(); await hush(() => checkout({ method: 'POST', headers: who ? signed : {}, body: { plan: 'pro_annual', email: PAT } }, r, { env: E, verify: as(PAT), fetchImpl: w.fetch, store: new SupabaseStore({ url: ENV.SUPABASE_URL, serviceKey: 'k', fetchImpl: w.fetch }), createSession: async (a) => { made.push(a); return { id: 'cs_n', created: sec, url: 'u' }; }, ...x })); return [r.code, r.body.error || null, made]; };
  const people = (...subs) => ({ customers: [{ id: 'cus_1', email: PAT, subscriptions: { data: subs } }] }), active = { id: 's1', status: 'active' };
  assert.deepEqual((await buy(world(people(active)), true)).slice(0, 2), [409, 'already_pro']);           // paid a moment ago: our own table doesn't know yet, Stripe does
  assert.match((await buy(world(people({ id: 's1', status: 'unpaid' })), true))[1], /last payment didn\u2019t go through/);
  const known = [world(people(active)), world({ customers: [], tables: { entitlements: [{ email: PAT, pro: true, plan: 'pro' }] } }), world({ customers: [], tables: { accounts: [{ email: PAT }] } }), world({ customers: [], tables: { buyers: [{ email: PAT, spelling: PAT }] } })];
  for (const w of known) assert.deepEqual((await buy(w, false)).slice(0, 2), [409, 'sign_in_first']);       // one answer for all of them
  assert.deepEqual((await buy(world({ customers: [] }), false)).slice(0, 2), [409, 'sign_in_first']);        // and for someone we have never heard of
  const kept = world({ customers: [] }); assert.equal((await buy(kept, true))[0], 200); assert.deepEqual(kept.tables.accounts.map((a) => a.email), [PAT]);        // what they pay for has an account to go to
  const back = await buy(world(people()), true); assert.equal(back[0], 200); assert.equal(back[2][0].customerId, 'cus_1');
  assert.equal((await buy(world({ stripe: 500 }), true))[0], 502);
  let form; await createCheckoutSession({ secretKey: 's', priceId: 'p', email: PAT, customerId: 'cus_1', successUrl: 's', cancelUrl: 'c', fetchImpl: async (u, o) => { if (o.body) form = decodeURIComponent(o.body); return { ok: true, json: async () => ({ unit_amount: 1, currency: 'usd', recurring: { interval: 'year' } }) }; } }); assert.match(form, /customer=cus_1/); assert.match(form, /customer_update\[address\]=auto/); assert.doesNotMatch(form, /customer_email/);
});

test('of two payment pages left open, only the newest can be paid', async () => {
  const open = (id, created, x = {}) => ({ id, created, url: `https://pay/${id}`, mode: 'subscription', status: 'open', customer_email: PAT, ...x }), l = [open('cs_a', sec - 60), open('cs_b', sec), open('cs_c', sec - 9, { customer_email: 'z@z.co' }), open('cs_d', sec - 9, { mode: 'payment' })], w = world({ sessions: l });
  const use = await onlyOneOpen({ secretKey: 's', email: 'Pat@Firm.com', session: l[1], nowSec: sec, fetchImpl: w.fetch }); assert.equal(use.id, 'cs_b'); assert.deepEqual(l.map((s) => s.status), ['expired', 'open', 'open', 'open']);
  const two = [open('cs_a', sec), open('cs_b', sec)], v = world({ sessions: two }); const got = await Promise.all(two.map((session) => onlyOneOpen({ secretKey: 's', email: PAT, session, nowSec: sec, fetchImpl: v.fetch }))); assert.deepEqual(got.map((s) => s.id), ['cs_b', 'cs_b']); assert.deepEqual(two.map((s) => s.status), ['expired', 'open']);
});

test('two subscriptions: the portal opens the one that would charge again, and the owner is told', async () => {
  const cus = [{ id: 'cus_A', email: PAT, subscriptions: { data: [{ id: 'sub_A', status: 'active', cancel_at_period_end: true }] } }, { id: 'cus_B', email: PAT, subscriptions: { data: [{ id: 'sub_B', status: 'active' }] } }], pick = (customers) => findStripeCustomerIdByEmail({ secretKey: 's', email: PAT, emails: [PAT], fetchImpl: world({ customers }).fetch });
  assert.equal(await pick(cus), 'cus_B'); assert.equal(await pick([{ id: 'cus_0', email: PAT, subscriptions: { data: [] } }, cus[0]]), 'cus_A');
  cus[0].subscriptions.data[0].cancel_at_period_end = false; const s = { id: 'cs_2', mode: 'subscription', payment_status: 'paid', customer: 'cus_B', customer_details: { email: PAT }, amount_total: 14900, currency: 'usd', metadata: { plan: 'pro' } }, w = world({ now: NOW, customers: cus });
  await hook(w, 'checkout.session.completed', s); const m = w.sent.filter((x) => /has 2 subscriptions/.test(x.subject)); assert.equal(m.length, 1); assert.equal(m[0].to, 'support@overfitguard.com'); for (const id of ['sub_A', 'sub_B']) assert.ok(m[0].text.includes(`/subscriptions/${id}`));
  const day = world({ now: NOW, customers: cus, tables: { entitlements: [{ email: PAT, pro: true }], renewal_notices: [{ key: 'ran:2027-01-14' }] } }); await job(day); await job(day); assert.equal(day.sent.filter((x) => /has 2 subscriptions/.test(x.subject)).length, 1);        // one that was there before
});

test('Pro whose end we never heard of is switched off by the daily job; without proof that it ended it is left alone', async () => {
  const row = (x) => ({ pro: true, plan: 'pro', status: 'active', pro_until: null, updated_at: '2027-01-01', ...x }), cus = (email, status, past) => ({ id: `cus_${email[0]}`, email, subscriptions: { data: status ? [{ id: `sub_${email[0]}`, status }] : [] }, past }), ended = (day) => [{ id: 'sub_old', status: 'canceled', ended_at: Date.parse(day) / 1000 }];
  const make = (x) => world({ now: NOW, customers: [cus('a@x.co', 'active'), cus('b@x.co', null, ended('2027-01-10')), cus('d@x.co', null), cus('e@x.co', null, ended('2026-06-01'))], tables: { renewal_notices: [{ key: 'ran:2027-01-14' }], entitlements: [row({ email: 'a@x.co' }), row({ email: 'b@x.co' }), row({ email: 'c@x.co' }), row({ email: 'd@x.co' }), row({ email: 'e@x.co' })] }, ...x }), pro = (w) => w.tables.entitlements.map((e) => [e.email, e.pro]);
  const w = make(); await job(w); await job(w); const latest = Object.fromEntries(pro(w)); assert.deepEqual(latest, { 'a@x.co': true, 'b@x.co': false, 'c@x.co': true, 'd@x.co': true, 'e@x.co': true });       // d bought only the toolkit; e's old one ended before the owner gave it again
  assert.equal(w.sent.filter((m) => /b@x\.co still had Pro/.test(m.text)).length, 1); for (const e of ['c', 'd', 'e']) assert.equal(w.sent.filter((m) => m.text.startsWith(`${e}@x.co has Pro here`)).length, 1, e); assert.equal(w.sent.length, 4);
  const down = make({ stripe: 500 }); await job(down); assert.ok(down.tables.entitlements.every((e) => e.pro));
});

test('a dispute we can\u2019t read about is an outage: it neither takes access away nor gives it', async () => {
  const s = kit('cs_v', 1, { metadata: { plan: 'pro', offer: 'manager_verification' }, payment_intent: { id: 'pi_v', latest_charge: { disputed: true } } }), w = world({ now: NOW, sessions: [s], disputes: { pi_v: [{ status: 'won' }] } }), shaky = (u, i) => (/disputes/.test(u) ? Promise.reject(new Error('timeout')) : w.fetch(u, i));
  assert.equal((await lookupEntitlement({ secretKey: 's', email: PAT, nowSec: sec, fetchImpl: w.fetch })).pro, true); await assert.rejects(completedSessions({ secretKey: 's', email: PAT, fetchImpl: shaky })); await assert.rejects(lookupEntitlement({ secretKey: 's', email: PAT, nowSec: sec, fetchImpl: shaky }));
  const barred = (u, i) => (/disputes/.test(u) ? { ok: false, status: 403, json: async () => ({}) } : w.fetch(u, i)); assert.equal((await hush(() => lookupEntitlement({ secretKey: 's', email: PAT, nowSec: sec, fetchImpl: barred }))).pro, false);
});

// ---- emails: who may use the day's allowance ----
const link = (w) => async (u, i) => (/generate_link/.test(u) ? { ok: true, status: 200, json: async () => ({ hashed_token: 't'.repeat(30), email_otp: '12345678' }) } : w.fetch(u, i));
const ask = async (w, ip, email, x = {}) => { const r = resp(); await hush(() => signin({ method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: { email, devices: x.devices } }, r, { env: { ...ENV, ...x.env }, fetchImpl: link(w), now: x.now })); return r; };
const older = (w, ms) => ['signin_requests', 'email_log'].forEach((t) => w.tables[t].forEach((r) => { r.created_at = new Date(Date.parse(r.created_at) - ms).toISOString(); }));

test('strangers can\u2019t use up the day\u2019s emails: customers still sign in, whatever the plan allows', async () => {
  for (const [limit, env] of [[100, {}], [300, { EMAIL_DAILY_LIMIT: '300' }]]) {
    const w = world({ tables: { accounts: [{ email: 'real@customer.com' }], firm_people: [{ owner_email: 'x@x.co', person_email: 'helper@customer.com' }] } }); let last;
    for (let h = 0; h < 6; h++) { for (let v = 0; v < 40; v++) for (let i = 0; i < 6; i++) last = await ask(w, `10.${h}.0.${v}`, `s${h}_${v}_${i}@example.com`, { env }); older(w, 3601e3); }
    assert.equal(w.sent.length, limit * 0.6); assert.equal(last.code, 429); assert.equal(last.body.error, 'busy');         // 429, so the browser doesn't fall back to a mailer with the same allowance
    for (const e of ['real@customer.com', 'helper@customer.com']) assert.equal((await ask(w, '9.9.9.9', e, { env })).code, 200, e);
  }
  assert.equal(emailLimit({}), 100); assert.equal(emailLimit({ EMAIL_DAILY_LIMIT: 'x' }), 100);
  const v = world(); let ok = 0; for (let i = 0; i < 30; i++) ok += (await ask(v, '1.1.1.1', `n${i}@example.com`)).code === 200; assert.equal(ok, 25);
  const said = (n, limit) => alerts({ customers: [], emails: [], errors: [], lastRun: '2027-01-15', missing: [], sale: true, nowSec: sec, limit, sentToday: n }).filter((a) => /emails in the last day/.test(a.text)); assert.equal(said(400, 1000).length, 0); assert.match(said(600, 1000)[0].text, /stops at 1000 a day/);
});

test('a stranger can neither keep a customer from signing in nor flood them', async () => {
  const w = world({ tables: { accounts: [{ email: PAT }] } }), mails = () => w.sent.filter((m) => m.to === PAT).length; let n = 0;
  for (let min = 0; min < 24 * 60; min += 5) { await ask(w, `10.0.${n >> 8}.${n++ & 255}`, PAT); if (min % 60 === 0) assert.notEqual((await ask(w, `10.9.${n >> 8}.${n & 255}`, PAT)).code, 503); older(w, 5 * 60e3); }        // all day, from a new address each time
  assert.ok(mails() <= 40, `${mails()} emails in a day`); const before = mails();
  await ask(w, '10.8.8.8', PAT); const other = await ask(w, '9.9.9.9', PAT); assert.equal(other.code, 200); assert.equal(other.body.recent, true); assert.equal(other.body.sent, false); assert.ok(other.body.minutes > 0 && other.body.minutes <= 50); assert.equal(mails() - before <= 1, true);           // a new browser: the newest code is in the inbox
  const device = (await me(w, { action: 'hello' })).body.device; assert.equal(device, deviceCode(PAT, 'k')); assert.ok(!device.includes('pat')); const m = mails(), own = await ask(w, '9.9.9.9', PAT, { devices: ['junk', device] }); assert.deepEqual(own.body, { sent: true, code: true }); assert.equal(mails(), m + 1);
  assert.equal((await ask(w, '9.9.9.9', PAT, { devices: [device] })).code, 429); assert.equal((await ask(w, '9.9.9.8', 'other@firm.com', { devices: [device] })).code, 200);
  const forged = await ask(w, '7.7.7.7', PAT, { devices: [deviceCode('eve@x.co', 'k')] }); assert.equal(forged.body.recent, true);
});

test('an email that never went out doesn\u2019t count as "use the newest code"', async () => {
  let up = false; const w = world({ mail: () => (up ? 200 : 500), tables: { accounts: [{ email: PAT }] } }); for (let i = 0; i < 5; i++) assert.equal((await ask(w, `1.1.1.${i}`, PAT)).code, 502); up = true; assert.deepEqual((await ask(w, '1.1.1.1', PAT)).body, { sent: true, code: true });
});

test('one inbox, one visitor: dots in a Gmail address and a block of IPv6 addresses don\u2019t multiply', async () => {
  assert.equal(inboxOf('p.a.t+x@gmail.com'), 'pat@gmail.com'); assert.equal(inboxOf('p.at@googlemail.com'), 'pat@gmail.com'); assert.equal(inboxOf('p.at@firm.com'), 'p.at@firm.com');
  const w = world(); let sent = 0; for (let i = 0; i < 20; i++) { sent += (await ask(w, '1.1.1.1', `${'pat'.slice(0, 1 + (i % 2))}.${'pat'.slice(1 + (i % 2))}rick${'.'.repeat(i % 3 ? 1 : 0)}jones@gmail.com`)).body.sent === true; older(w, 61e3); } assert.ok(sent <= 6, String(sent));
  const code = (ip) => visitorCode({ headers: { 'x-real-ip': ip } }, 'k'); assert.equal(code('2001:db8:1:2::1'), code('2001:0db8:0001:0002:ffff::9')); assert.notEqual(code('2001:db8:1:2::1'), code('2001:db8:1:3::1')); assert.notEqual(code('1.2.3.4'), code('1.2.3.5')); assert.equal(code('2001:db8::1'), code('2001:db8:0:0:5::1'));
});

test('the contact form keeps every message but can\u2019t use up the day\u2019s emails', async () => {
  const w = world(), say = async (ip, email) => { const r = resp(), n = w.tables.leads.length; await lead({ method: 'POST', headers: { 'x-real-ip': ip } }, r, { env: ENV, fetchImpl: w.fetch, body: { email, notes: 'x' }, insert: async ({ row }) => { w.tables.leads.push(row); }, count: async ({ table, eq }) => (table === 'email_log' ? w.tables.email_log.length : table === 'signin_requests' ? w.tables.signin_requests.filter((r2) => r2.email_hash === eq.email_hash).length : eq ? 0 : n % 25) }); return r.code; };
  for (let v = 0; v < 12; v++) for (let i = 0; i < 10; i++) assert.equal(await say(`10.1.0.${v}`, `s${v}_${i}@example.com`), 200);
  assert.equal(w.tables.leads.length, 120); assert.ok(w.sent.length <= 60, String(w.sent.length)); assert.ok(w.sent.filter((m) => /example/.test(m.to)).length <= 20);
  const dots = world(), one = async (email) => { await lead({ method: 'POST', headers: { 'x-real-ip': '2.2.2.2' } }, resp(), { env: ENV, fetchImpl: dots.fetch, body: { email }, insert: async () => {}, count: async ({ table, eq }) => (table === 'signin_requests' ? dots.tables.signin_requests.filter((r) => r.email_hash === eq.email_hash).length : 0) }); }; await one('p.at@gmail.com'); await one('pa.t@gmail.com'); assert.equal(dots.sent.filter((m) => /gmail/.test(m.to)).length, 1);
});

test('error reports: so many an hour from one visitor, and a refused one leaves nothing behind', async () => {
  const w = world(); for (let i = 0; i < 100; i++) await logError({ method: 'POST', headers: { 'x-real-ip': '3.3.3.3' }, body: { message: 'x' } }, resp(), { env: ENV, fetchImpl: w.fetch, count: async () => 0, insert: async ({ row }) => { w.tables.client_errors.push(row); } });
  assert.equal(w.tables.client_errors.length, HOURLY.error); assert.equal(w.tables.signin_requests.length, HOURLY.error);
  const many = world(), db = dbFrom(ENV, many.fetch), got = await Promise.all(Array.from({ length: 50 }, () => allowVisitor({ db, env: ENV, req: { headers: { 'x-real-ip': '4.4.4.4' } }, kind: 'lead' }))); assert.equal(got.filter(Boolean).length, HOURLY.lead);
});

test('a bounce that is quicker than our own note is asked for again, and in the end let go', async () => {
  const w = world(), send = async (ago) => { const rawBody = JSON.stringify({ type: 'email.bounced', created_at: new Date(NOW - ago * 1000).toISOString(), data: { email_id: 'mail-0000001', bounce: { message: 'No mailbox pat@firm.com here' } } }), r = resp(), s = crypto.createHmac('sha256', Buffer.from('dGVzdA==', 'base64')).update(`m.${sec}.${rawBody}`).digest('base64'); await hush(() => emailEvents({ method: 'POST', headers: { 'svix-id': 'm', 'svix-timestamp': String(sec), 'svix-signature': `v1,${s}` } }, r, { env: ENV, rawBody, fetchImpl: w.fetch, nowSec: sec })); return r.code; };
  assert.equal(await send(2), 500); assert.equal(await send(3600), 200); w.tables.email_log.push({ id: 1, resend_id: 'mail-0000001', ok: true, to_email: 'deleted' }); assert.equal(await send(300), 200); assert.deepEqual([w.tables.email_log[0].ok, w.tables.email_log[0].error], [false, 'bounced: No mailbox the address here']);
});

// ---- letters ----
test('free access: no "ends soon" the day after a month is given, and never called a purchase', () => {
  const g = (days, left) => [{ id: 'grant_1', email: PAT, created_at: new Date((sec - days * DAY) * 1000).toISOString(), until: new Date((sec + left * DAY) * 1000).toISOString() }];
  assert.equal(dueToolkit({ grants: g(1, 30), nowSec: sec }).length, 0); assert.equal(dueToolkit({ grants: g(24, 7), nowSec: sec }).length, 1); assert.equal(dueToolkit({ grants: g(60, 30), nowSec: sec }).length, 1);
  const free = dueToolkit({ sessions: [kit('a', 340)], grants: g(10, 300), nowSec: sec })[0].text; assert.match(free, /Your free access covers you until November 11, 2027/); assert.doesNotMatch(free, /other purchase/); assert.match(toolkitEnding({ kind: '7', until: sec, other: sec + 90 * DAY }).text, /Your other purchase covers you/);
});

test('a renewal reminder counts a lasting discount, and doesn\u2019t guess at one it can\u2019t read', () => {
  const end = sec + 20 * DAY, sub = (x) => ({ items: { data: [{ current_period_end: end, price: { unit_amount: 14900, currency: 'usd', recurring: { interval: 'year' } } }] }, ...x }), text = (x) => reminderEmail({ terms: termsOf(sub(x)) }).text;
  assert.match(text({}), /Next charge: February 4, 2027\n/); assert.doesNotMatch(text({}), /discount/i);
  for (const d of [{ coupon: { percent_off: 50, duration: 'forever' } }, { source: { coupon: { percent_off: 50, duration: 'forever' } } }]) assert.match(text({ discounts: [d] }), /Price: \$149\.00 every year.*\nYour discount: 50% off, for as long as you keep the subscription\nNext charge: February 4, 2027: \$74\.50, plus any taxes/);
  assert.match(text({ discount: { coupon: { amount_off: 2000, currency: 'usd', duration: 'repeating' }, end: end + 400 * DAY } }), /\$20\.00 off, until March.*\nNext charge: February 4, 2027: \$129\.00/);
  for (const d of [{ coupon: { percent_off: 50, duration: 'once' } }, { coupon: { percent_off: 50, duration: 'repeating' }, end: end - DAY }]) assert.doesNotMatch(text({ discounts: [d] }), /discount/i);
  assert.match(text({ discounts: ['di_1'] }), /Your discount may lower the amount/); assert.doesNotMatch(text({ discounts: ['di_1'] }), /null|undefined/);
});

test('the code kept for a quarterly reminder can\u2019t be tested against a guessed address', () => {
  const a = { email: PAT, remind_quarterly: true }, key = (secret) => dueQuarterly({ accounts: [a], nowSec: Date.UTC(2027, 0, 3) / 1000, secret })[0].key; assert.notEqual(key('a'), key('b')); assert.ok(!key('a').includes(crypto.createHash('sha256').update(`quarter:${PAT}`).digest('hex').slice(0, 24)));
});

// ---- the rest ----
test('the 500-file limit counts this purchase\u2019s files, however many the others have', async () => {
  const files = (id, n) => Array.from({ length: n }, (_, i) => ({ id: `${id}_${i}`, email: PAT, purchase_id: id, strategy_key: 'k', issued_at: `2027-01-${id === 'p2' ? '02' : '01'}` })), w = world({ tables: { proof_files: [...files('p2', 1100), ...files('p1', MAX_FILES)] } }), store = new SupabaseSealStore({ url: ENV.SUPABASE_URL, serviceKey: 'k', fetchImpl: w.fetch }), A = 'a'.repeat(64);
  const save = async (id) => { const r = resp(); await seal({ method: 'POST', headers: signed, body: { sha256: 'f'.repeat(64), strategy: A } }, r, { env: ENV, store, verify: as(PAT), now: NOW, requestTimestamp: async () => null, purchases: async () => [{ id, until: sec + DAY, mine: true }, { id: 'p2', until: sec + 2 * DAY, mine: true, renewed: true }] }); return r.code; };
  assert.equal(await save('p1'), 429); assert.equal(await save('p3'), 200); assert.equal((await store.listFor(PAT, [])).length, 1601);
});

test('a name can\u2019t hide characters that turn it around or make two names look alike', () => {
  assert.equal(cleanText('Safe \u202eevil\u202c Fund\u200b\ufeff LP'), 'Safe evil Fund LP'); assert.equal(cleanText('a\r\nb\u2028c'), 'a b c'); assert.equal(cleanText('  x  '), 'x'); assert.equal(cleanText('Ren\u00e9e & M\u00fcller \u5317\u4eac \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'), 'Ren\u00e9e & M\u00fcller \u5317\u4eac \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645'); assert.equal(cleanText('ab\ud83d\ude00', 3), 'ab'); assert.equal(cleanText(null), '');
});

test('the server\u2019s own files are not on the website, and nothing in the build runs from a tag that can move', () => {
  const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'), ignored = read('.vercelignore').split('\n'); for (const f of ['/db', '/tools', '/LICENSE']) assert.ok(ignored.includes(f), f);
  for (const f of ['ci', 'publish']) { const y = read(`.github/workflows/${f}.yml`); for (const [, u] of y.matchAll(/uses: (\S+)/g)) assert.match(u, /@[0-9a-f]{40}$/, u); assert.match(y, /^permissions:\n {2}contents: read/m); }
  const p = read('.github/workflows/publish.yml').split(/^ {2}(?=[a-z-]+:\n)/m), mint = p.filter((j) => /id-token: write/.test(j)); assert.equal(mint.length, 1); assert.doesNotMatch(mint[0], /run:|checkout@/); assert.ok(mint[0].includes("if: startsWith(github.ref, 'refs/tags/v') || (github.ref == 'refs/heads/main' && inputs.version != '')\n")); assert.doesNotMatch(read('.github/workflows/publish.yml'), /pip install (build|twine)( |$)/m);
});

test('Pro that is paid for and missing here is switched on by the daily job, but not for someone who deleted their account', async () => {
  const sub = (id, email) => ({ id, status: 'active', customer: { id: `cus_${id}`, email }, items: { data: [] } }), subs = [sub('n', 'New@x.co'), sub('g', 'gone@x.co')];
  const w = world({ now: NOW, subscriptions: subs, customers: subs.map((s) => ({ id: s.customer.id, email: s.customer.email.toLowerCase(), subscriptions: { data: [s] } })), tables: { renewal_notices: [{ key: 'ran:2027-01-14' }], purchase_rules: [{ purchase_id: 'cus_g', closed: true, created_at: '2027-01-01' }] } });
  await job(w); assert.deepEqual(w.tables.entitlements.map((e) => [e.email, e.pro]), [['new@x.co', true]]); assert.equal(w.sent.filter((m) => /new@x\.co pays for Pro/.test(m.text)).length, 1);
});

test('someone who deleted their account and buys again gets what they paid for, with or without an account record', async () => {
  const s = { id: 'cs_new', created: sec, mode: 'subscription', payment_status: 'paid', customer: 'cus_1', customer_details: { email: 'Pat@Firm.com' }, amount_total: 14900, currency: 'usd', metadata: { plan: 'pro' } }, closed = (id) => ({ purchase_id: id, closed: true, created_at: '2026-12-01' }), cus = [{ id: 'cus_1', email: PAT, subscriptions: { data: [{ id: 'sub_1', status: 'active' }] } }];
  const w = world({ now: NOW, customers: cus, tables: { purchase_rules: [closed('cus_1')] } }); await hook(w, 'checkout.session.completed', s); assert.deepEqual(w.tables.entitlements.map((e) => [e.email, e.pro]), [[PAT, true]]); assert.equal(w.tables.accounts.length, 1);
  const old = world({ now: NOW, customers: cus, tables: { purchase_rules: [closed('cus_1'), closed('cs_new')] } }); await hook(old, 'checkout.session.completed', s); assert.equal(old.tables.entitlements.length, 0); assert.equal(old.tables.accounts.length, 0);       // news about an order from before the deletion
});

test('one visitor can\u2019t use up the day\u2019s emails, even with mailboxes of their own', async () => {
  const w = world({ tables: { accounts: ['a', 'b', 'c', 'd'].map((x) => ({ email: `${x}@eve.co` })) } }); let last;
  for (let h = 0; h < 12; h++) for (const x of ['a', 'b', 'c', 'd']) for (let i = 0; i < 6; i++) { last = await ask(w, '6.6.6.6', `${x}@eve.co`, { devices: [deviceCode(`${x}@eve.co`, 'k')] }); older(w, 61e3 + (i === 5 ? 1200e3 : 0)); }
  assert.ok(w.sent.length <= 40, String(w.sent.length)); assert.equal(last.body.error, 'visitor'); assert.equal((await ask(w, '9.9.9.9', 'new@firm.com')).code, 200);
  const known = world({ tables: { accounts: [{ email: PAT }] } }); for (let i = 0; i < 25; i++) await ask(known, '1.1.1.1', `n${i}@x.co`); assert.deepEqual([(await ask(known, '1.1.1.1', PAT)).body, (await ask(known, '1.1.1.1', 'z@x.co')).body], [{ error: 'visitor' }, { error: 'visitor' }]);        // the same answer, so it doesn't say who is a customer
});

test('a refund letter for a subscription goes to the customer, not to whoever owns the card', async () => {
  const w = world({ invoices: { in_1: { id: 'in_1', subscription: 'sub_1' } }, subscriptions: [{ id: 'sub_1', status: 'active', metadata: { email: PAT } }] });
  await hook(w, 'charge.refunded', { id: 'ch_1', customer: 'cus_1', invoice: 'in_1', refunded: true, amount: 14900, amount_refunded: 14900, currency: 'usd', billing_details: { email: 'boss@card.com' } }); assert.equal(w.sent.filter((m) => m.to === PAT).length, 1); assert.equal(w.sent.filter((m) => m.to === 'boss@card.com').length, 0);
});

test('the offline script and the page call the same files foreign', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8'), page = read('web/proof-seal.js'), script = read('tools/check-seal.mjs'), flat = (s) => s.replace(/\s+/g, '');
  const tag = /var TAG = (.*);/.exec(page)[1], body = /function foreign\(body\) \{([\s\S]*?)\n {2}\}/.exec(page)[1]; assert.ok(script.includes(`const TAG = ${tag};`)); assert.ok(flat(script).includes(flat(body)));
});

test('the daily job leaves on Pro that the owner gave by hand, and turns off what a refunded payment bought', async () => {
  const now = Math.floor(Date.now() / 1000), D = 86400, at = (s) => new Date(s * 1000).toISOString(), bought = now - 200 * D;
  const refunded = { id: 'cs_1', mode: 'payment', payment_status: 'paid', created: bought, amount_total: 75000, currency: 'usd', metadata: { plan: 'pro' }, customer_details: { email: PAT }, payment_intent: { id: 'pi_1', latest_charge: { refunded: true, amount_refunded: 75000 } } };
  const run = async (row, sessions, ended) => {
    const w = world({ sessions, customers: ended ? [{ id: 'cus_1', email: PAT, subscriptions: { data: [] }, past: [{ id: 'sub_1', status: 'canceled', ended_at: ended }] }] : [], tables: { entitlements: [{ email: PAT, pro: true, plan: 'pro', status: 'active', updated_at: at(now - D), ...row }] } }), db = dbFrom(ENV, w.fetch);
    await checkPro({ env: ENV, db, store: new SupabaseStore({ url: ENV.SUPABASE_URL, serviceKey: ENV.SUPABASE_SERVICE_KEY, fetchImpl: w.fetch }), nowSec: now, active: [], fetchImpl: w.fetch }); return w.tables.entitlements[0].pro;
  };
  assert.equal(await run({ pro_until: at(now + 400 * D) }, [refunded]), true); assert.equal(await run({ pro_until: null }, [refunded]), true); assert.equal(await run({ pro_until: null }, [], now - 1.5 * D), true);
  assert.equal(await run({ pro_until: at(lastDay(bought, 12)) }, [refunded]), false); assert.equal(await run({ pro_until: null }, [], now - D / 2), false);
});

test('a record of growth factors, or with a Sharpe ratio no strategy has, is never signed', () => {
  let a = 5; const r = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, x = Array.from({ length: 750 }, () => (r() - 0.5) * 0.03), sign = (v) => () => recomputeForAttestation(v, { nTrials: 1, ppy: 252 });
  assert.throws(sign(x.map((v) => 1 + v)), /growth factors/); assert.throws(sign(x.map((v) => 100 + 100 * v)), /growth factors/); assert.throws(sign(x.map((v) => 0.5 + v)), /Sharpe ratio far above/); assert.notEqual(sign(x)().verdict, 'LIKELY_REAL');
});
