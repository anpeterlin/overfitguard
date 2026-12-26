// Accounts, shared purchases, the emails after a sale, reminders, and the owner's page. Run: node --test api/_lib/account.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import account from '../account.mjs';
import admin, { isAdmin } from '../admin.mjs';
import health from '../health.mjs';
import cron from '../renewal-reminders.mjs';
import seal from '../seal.mjs';
import { generateSigningKeyPair } from './attest.mjs';
import { coverageFor, toolkitPurchases } from './coverage.mjs';
import { dbFrom } from './db.mjs';
import { compose } from './email.mjs';
import * as L from './letters.mjs';
import { announceChange, jobsFor } from './lifecycle.mjs';
import { dueQuarterly, dueToolkit } from './reminders.mjs';
import { announceSale } from './sale.mjs';
import { ENV, resp, world } from './testkit.mjs';
import { customerRows, overview, weekly } from './overview.mjs';

const NOW = Date.UTC(2027, 0, 15, 16), sec = NOW / 1000, DAY = 86400, ago = (d) => sec - d * DAY;
const kit = (id, days, x = {}) => ({ id, mode: 'payment', payment_status: 'paid', created: ago(days), amount_total: 49500, currency: 'usd', metadata: { plan: 'support_file' }, customer_details: { email: 'pat@firm.com', name: 'Pat Lee', business_name: 'Lee Advisers' },
  payment_intent: { id: `pi_${id}`, latest_charge: { refunded: false, amount_refunded: 0 } }, ...x });
const back = { payment_intent: { id: 'pi_b', latest_charge: { refunded: true, amount_refunded: 49500 } } };
const as = (email, x = {}) => async (t) => (t ? { email, sub: 'u1', amr: [{ method: 'otp' }], ...x } : null);
const call = async (h, w, method, body, email = 'pat@firm.com', x = {}) => { const r = resp(); await h({ method, headers: x.out ? {} : { authorization: 'Bearer t' }, body }, r, { env: { ...ENV, ...x.env }, verify: as(email, x.who), fetchImpl: w.fetch, now: NOW }); return r; };
const hush = async (f) => { const e = console.error, l = console.log; console.error = console.log = () => {}; try { return await f(); } finally { console.error = e; console.log = l; } };

test('buying again near the end adds 12 months to the end; a refund or an open dispute ends it', () => {
  const st = (l) => toolkitPurchases(l, sec).map((p) => [p.id, p.state, new Date(p.until * 1000).toISOString().slice(0, 10), p.renewed]);
  assert.deepEqual(st([kit('a', 350), kit('b', 0)]), [['a', 'active', '2027-01-30', true], ['b', 'active', '2028-01-30', false]]);
  assert.deepEqual(st([kit('a', 200), kit('b', 0)]).map((x) => x[2]), ['2027-06-29', '2028-01-15']);        // far from the end: a second purchase, for a second strategy
  assert.deepEqual(st([kit('a', 370), kit('b', 0)]), [['a', 'ended', '2027-01-10', true], ['b', 'active', '2028-01-15', false]]);
  assert.deepEqual(st([kit('a', 350, back), kit('b', 0)]).map((x) => [x[1], x[2]]), [['refunded', '2027-01-30'], ['active', '2028-01-15']]);
  assert.deepEqual(st([kit('a', 1, { payment_status: 'unpaid' }), kit('b', 1, { payment_intent: { latest_charge: { disputed: true } } })]).map((x) => x[1]), ['processing', 'disputed']);
});

test('the first sign-in creates the account and sends one welcome email, however often it is repeated', async () => {
  const w = world({ now: NOW }); for (let i = 0; i < 3; i++) assert.equal((await call(account, w, 'POST', { action: 'hello' })).code, 200);
  await call(account, w, 'GET'); assert.equal(w.tables.accounts.length, 1); assert.equal(w.sent.length, 1); assert.equal(w.sent[0].to, 'pat@firm.com'); assert.match(w.sent[0].subject, /account is ready/); assert.deepEqual(w.tables.email_log.map((e) => [e.kind, e.ok]), [['account created', true]]);
  const down = world({ mail: () => 500 }); await hush(() => call(account, down, 'POST', { action: 'hello' })); assert.equal(down.tables.accounts.length, 1); assert.equal(down.tables.email_log[0].ok, false);
});

test('the account page shows what was bought, until when, the receipts, and nobody else\u2019s', async () => {
  const w = world({ now: NOW, sessions: [kit('cs_1', 100, { invoice: { hosted_invoice_url: 'https://pay/i', invoice_pdf: 'https://pay/p' } }), kit('cs_2', 500, back), kit('cs_3', 5, { customer_details: { email: 'other@x.com' } })],
    tables: { proof_files: [{ id: 'sf_1', email: 'pat@firm.com', purchase_id: 'cs_1', strategy_key: 'a'.repeat(64), issued_at: '2026-11-01T00:00:00Z', tool: 'sheet' }, { id: 'sf_2', email: 'other@x.com', purchase_id: 'cs_3', strategy_key: 'b', issued_at: '2026-11-01T00:00:00Z' }] } });
  const b = (await call(account, w, 'GET')).body; assert.deepEqual(b.toolkit, [{ until: '2027-10-07', days: 265, strategy_set: true, from: null, free: false }]);
  assert.deepEqual(b.payments.map((p) => [p.id, p.state, p.until, p.receipt]), [['cs_1', 'active', '2027-10-07', 'https://pay/i'], ['cs_2', 'refunded', null, null]]); assert.deepEqual(b.files, [{ id: 'sf_1', date: '2026-11-01', tool: 'sheet' }]);
  assert.equal(b.can_add, true); assert.equal(b.admin, false); assert.equal(b.pro, null); assert.ok(!JSON.stringify(b).includes('other@x.com'));
  assert.equal((await call(account, w, 'GET', null, 'pat@firm.com', { out: true })).code, 401);
  await hush(async () => { assert.equal((await call(account, world({ stripe: 500 }), 'GET')).code, 503); assert.equal((await call(account, world({ database: 500 }), 'GET')).code, 503); });   // an outage never reads as "you bought nothing"
});

test('a buyer can let four colleagues in; they can save files under the same purchase, and stop when removed', async () => {
  const w = world({ now: NOW, sessions: [kit('cs_1', 10)] }), add = (p, who) => call(account, w, 'POST', { action: 'add', person: p }, who); await call(account, w, 'POST', { action: 'save', firm: ' Lee <b>Advisers\n' });
  assert.equal((await add('pat@firm.com')).code, 400); assert.equal((await add('nope')).code, 400); assert.equal((await add('Ann@Firm.com ')).code, 200); assert.equal((await add('ann@firm.com')).code, 200); assert.equal(w.tables.firm_people.length, 1);
  const invite = w.sent.filter((m) => /You can now use/.test(m.subject)); assert.equal(invite.length, 1); assert.equal(invite[0].to, 'ann@firm.com'); assert.equal(invite[0].reply_to, 'pat@firm.com'); assert.ok(!/<b>Advisers/.test(invite[0].html));
  for (const p of ['b@f.co', 'c@f.co', 'd@f.co']) assert.equal((await add(p)).code, 200); assert.match((await add('e@f.co')).body.error, /up to 4/);
  assert.equal((await add('x@f.co', 'ann@firm.com')).code, 402);                                              // a guest can't invite guests
  const ann = (await call(account, w, 'GET', null, 'ann@firm.com')).body; assert.equal(ann.toolkit[0].from, 'pat@firm.com'); assert.equal(ann.payments.length, 0); assert.equal(ann.can_add, false);
  const kp = generateSigningKeyPair(), env = { ...ENV, ATTEST_SIGNING_KEY: kp.privateKeyPem, ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: kp.publicKeyPem };
  const { SupabaseSealStore } = await import('./supportfile.mjs'), store = new SupabaseSealStore({ url: env.SUPABASE_URL, serviceKey: 'k', fetchImpl: w.fetch });
  const save = async (who, key) => { const r = resp(); await seal({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { sha256: 'f'.repeat(64), strategy: key.repeat(64), tool: 'track' } }, r, { env, store, verify: as(who), now: NOW, requestTimestamp: async () => null, purchases: (e) => coverageFor({ env, db: dbFrom(env, w.fetch), email: e, nowSec: sec, fetchImpl: w.fetch }) }); return r; };
  assert.equal((await save('ann@firm.com', 'a')).code, 200); assert.equal((await save('pat@firm.com', 'a')).code, 200); assert.equal((await save('pat@firm.com', 'b')).code, 402);      // the strategy Ann chose holds for Pat too
  assert.deepEqual(w.tables.proof_files.map((f) => [f.email, f.purchase_id, f.tool]), [['ann@firm.com', 'cs_1', 'track'], ['pat@firm.com', 'cs_1', 'track']]);
  await call(account, w, 'POST', { action: 'remove', person: 'ann@firm.com' }); assert.equal((await save('ann@firm.com', 'a')).code, 402);
});

test('deleting an account: typed address required, not while a subscription renews, seals stay checkable', async () => {
  const w = world({ now: NOW, users: [{ id: 'u1', email: 'pat@firm.com' }, { id: 'u2', email: 'z@z.co' }], tables: { proof_files: [{ id: 'sf_1', email: 'pat@firm.com', strategy_key: 'k' }, { id: 'sf_2', email: 'z@z.co', strategy_key: 'k' }], leads: [{ email: 'pat@firm.com' }, { email: 'z@z.co' }], entitlements: [{ email: 'pat@firm.com', pro: true, pro_until: null }] } }), del = (c) => call(account, w, 'POST', { action: 'delete', confirm: c });
  assert.equal((await del('')).code, 400); assert.equal((await del('pat@firm.com')).code, 409); w.tables.entitlements[0].pro = false; assert.equal((await del(' PAT@firm.com')).code, 200);
  assert.deepEqual(w.tables.proof_files.map((f) => [f.id, f.email]), [['sf_1', 'deleted'], ['sf_2', 'z@z.co']]); assert.deepEqual(w.users.map((u) => u.id), ['u2']); assert.equal(w.tables.leads.length, 1); assert.equal(w.tables.entitlements.length, 0);
  assert.match(w.sent.at(-1).subject, /deleted/); assert.equal(w.tables.email_log.filter((e) => e.to_email === 'pat@firm.com').length, 0);
});

test('the toolkit receipt states what was bought, the dates and the invoice; a bank payment is explained, then confirmed', async () => {
  const o = kit('cs_9', 0, { invoice: 'in_1' }), w = world({ now: NOW, sessions: [kit('cs_8', 350), o], invoices: { in_1: { hosted_invoice_url: 'https://pay/i', invoice_pdf: 'https://pay/p' } } }), go = (type, object) => announceSale({ env: ENV, event: { type, data: { object } }, fetchImpl: w.fetch, wait: async () => {} });
  await go('checkout.session.completed', { ...o, payment_status: 'unpaid' }); assert.equal(w.sent.length, 1); assert.match(w.sent[0].text, /4 business days/); assert.doesNotMatch(w.sent[0].text, /confirmed/);
  await go('checkout.session.async_payment_succeeded', o); const m = w.sent.find((x) => /receipt/.test(x.subject)); assert.equal(w.sent.length, 3);
  for (const p of [m.text, m.html]) for (const need of ['$495.00', 'Lee Advisers', 'January 15, 2027', 'January 30, 2028', 'cs_9', 'https://pay/i', 'https://pay/p', '/account', '/refund', 'one payment']) assert.ok(p.includes(need), need);       // bought 15 days early, so 15 days longer
  const plain = world({ stripe: 500 }); await hush(() => announceSale({ env: ENV, event: { type: 'checkout.session.completed', data: { object: o } }, fetchImpl: plain.fetch, wait: async () => {} })); assert.match(plain.sent.find((x) => /receipt/.test(x.subject)).text, /January 15, 2028/);
});

test('refunds, failed payments, cancellations and disputes: who hears, once, and in the right words', async () => {
  const ev = (type, object, previous_attributes) => ({ type, data: { object, previous_attributes } }), kinds = (e) => jobsFor(e, {}).map((j) => [j.kind, j.to]);
  const ch = { id: 'ch_1', amount: 49500, amount_refunded: 49500, refunded: true, currency: 'usd', metadata: { plan: 'support_file', email: 'pat@firm.com' }, payment_intent: 'pi_1' }, full = jobsFor(ev('charge.refunded', ch, { amount_refunded: 0 }))[0];
  assert.match(full.subject, /\$495\.00/); assert.match(full.text, /access that came with this payment has ended/); assert.deepEqual(kinds(ev('charge.refunded', ch)), [['refund', 'pat@firm.com'], ['owner: refund', 'support@overfitguard.com']]);
  const part = jobsFor(ev('charge.refunded', { ...ch, refunded: false, amount_refunded: 15000 }, { amount_refunded: 5000 }))[0]; assert.match(part.subject, /\$100\.00/); assert.doesNotMatch(part.text, /has ended/);
  assert.deepEqual(kinds(ev('charge.dispute.created', { id: 'dp_1', amount: 49500, currency: 'usd', reason: 'fraudulent', evidence_details: { due_by: sec } })), [['owner: dispute', 'support@overfitguard.com']]);
  const inv = { id: 'in_1', billing_reason: 'subscription_cycle', amount_due: 14900, currency: 'usd', attempt_count: 1, customer_email: 'q@q.co', next_payment_attempt: sec + 3 * DAY, hosted_invoice_url: 'https://pay/x' };
  assert.equal(kinds(ev('invoice.payment_failed', inv)).length, 2); assert.equal(kinds(ev('invoice.payment_failed', { ...inv, attempt_count: 2 })).length, 1); assert.equal(kinds(ev('invoice.payment_failed', { ...inv, billing_reason: 'subscription_create' })).length, 0); assert.match(jobsFor(ev('invoice.payment_failed', inv))[0].text, /January 18, 2027/);
  const sub = { id: 'sub_1', metadata: { plan: 'pro', email: 'q@q.co' }, cancel_at_period_end: true, items: { data: [{ current_period_end: sec + 40 * DAY }] } };
  assert.match(jobsFor(ev('customer.subscription.updated', sub, { cancel_at_period_end: false }))[0].text, /February 24, 2027/); assert.equal(kinds(ev('customer.subscription.updated', sub, { items: {} })).length, 0); assert.equal(kinds(ev('customer.subscription.updated', { ...sub, cancel_at_period_end: false }, { cancel_at_period_end: true })).length, 0);
  assert.equal(kinds(ev('customer.subscription.deleted', sub)).length, 1); assert.equal(kinds(ev('customer.subscription.deleted', { ...sub, status: 'incomplete_expired' })).length, 0); assert.equal(kinds(ev('checkout.session.async_payment_failed', kit('cs_1', 0))).length, 2);
  for (const e of [null, {}, ev('charge.refunded', {}), ev('customer.subscription.updated', {})]) await hush(() => announceChange({ env: ENV, event: e, fetchImpl: world().fetch, wait: async () => {} }));
});

test('toolkit reminders: 30 days, 7 days and after the end, never to someone who already bought again', () => {
  const at = (left, more = [], x = {}) => dueToolkit({ sessions: [kit('a', 365 - left, x), ...more], nowSec: sec }).map((d) => d.key);
  for (const [left, want] of [[31, []], [30, ['kit:a:30']], [8, ['kit:a:30']], [7, ['kit:a:7']], [1, ['kit:a:7']], [0, ['kit:a:end']], [-6, ['kit:a:end']], [-7, []]]) assert.deepEqual(at(left), want, String(left));
  assert.deepEqual(at(5, [kit('b', 2)]), []); assert.deepEqual(at(5, [], back), []);
  const m = dueToolkit({ sessions: [kit('a', 340)], nowSec: sec })[0]; assert.match(m.subject, /ends on February 9, 2027/); assert.match(m.text, /won\u2019t be charged/); assert.match(m.text, /account#buy/);
  const g = (days, until) => dueToolkit({ grants: [{ id: 'grant_1', email: 'f@f.co', created_at: new Date(ago(days) * 1000).toISOString(), until: new Date((sec + until * DAY) * 1000).toISOString() }], nowSec: sec }); assert.equal(g(60, 5).length, 1); assert.equal(g(1, 5).length, 0); assert.match(g(60, 5)[0].subject, /free access/);
});

test('the quarterly reminder goes only to people who asked, in the first week of a quarter', () => {
  const accounts = [{ email: 'a@a.co', remind_quarterly: true }, { email: 'b@b.co', remind_quarterly: false }], on = (y, m, d) => dueQuarterly({ accounts, nowSec: Date.UTC(y, m - 1, d, 15) / 1000 });
  assert.equal(on(2027, 1, 1).length, 0); assert.equal(on(2027, 1, 2).length, 1); assert.match(on(2027, 1, 2)[0].subject, /^Q4 2026/); assert.match(on(2027, 1, 2)[0].text, /whole year/); assert.match(on(2027, 4, 5)[0].subject, /^Q1 2027/); assert.doesNotMatch(on(2027, 4, 5)[0].text, /whole year/); assert.equal(on(2027, 4, 9).length, 0); assert.equal(on(2027, 2, 3).length, 0);
  assert.equal(on(2027, 1, 2)[0].key, on(2027, 1, 8)[0].key); assert.ok(!on(2027, 1, 2)[0].key.includes('a@a.co')); assert.match(on(2027, 1, 2)[0].text, /reply \u201cstop\u201d/);
});

test('the daily job sends each reminder once, sums up the week on Monday, and says when something is wrong', async () => {
  const run = async (w, day = NOW, env = ENV) => { const r = resp(); await hush(() => cron({ headers: { authorization: 'Bearer c' } }, r, { env, fetchImpl: w.fetch, nowSec: day / 1000 })); return r; };
  const w = world({ now: NOW, sessions: [kit('a', 340)], tables: { renewal_notices: [{ key: 'ran:2027-01-14' }] } }); assert.deepEqual((await run(w)).body, { due: 1, sent: 1 }); assert.deepEqual((await run(w)).body, { due: 1, sent: 0 }); assert.deepEqual(w.sent.map((m) => m.to), ['pat@firm.com']);      // a Friday, nothing wrong: the owner is left alone
  const mon = world({ now: NOW, tables: { renewal_notices: [{ key: 'ran:2027-01-17' }] } }); await run(mon, NOW + 3 * DAY * 1000); assert.match(mon.sent[0].subject, /^Your week: 0 sales, nothing needs you/);
  const bad = world({ now: NOW, tables: { email_log: [{ created_at: new Date(NOW - 3600e3).toISOString(), ok: false, to_email: 'x@x.co', kind: 'k' }] } }); await run(bad); assert.match(bad.sent[0].text, /could not be sent/);
  const out = world({ stripe: 500, tables: { accounts: [{ email: 'a@a.co', remind_quarterly: true }] } }), r = await run(out, Date.UTC(2027, 0, 5, 15)); assert.equal(r.code, 500); assert.ok(out.sent.some((m) => m.to === 'a@a.co'), 'one broken list does not hold up the others'); assert.ok(out.sent.some((m) => /need attention/.test(m.subject)));
});

test('the owner\u2019s page: only the owner, only through the inbox, and the numbers add up', async () => {
  const own = 'support@overfitguard.com', w = world({ now: NOW, sessions: [kit('a', 340), kit('b', 5, { customer_details: { email: 'n@n.co' } }), kit('c', 8, { ...back, customer_details: { email: 'r@r.co' } }), { ...kit('x', 3), status: 'expired', payment_status: 'unpaid', customer_details: { email: 'maybe@m.co' } }, { ...kit('y', 3), status: 'expired', customer_details: { email: 'n@n.co' } }], tables: { accounts: [{ email: 'n@n.co', created_at: new Date(NOW - 5 * DAY * 1000).toISOString() }], renewal_notices: [{ key: 'ran:2027-01-14' }, { key: 'ran:2027-01-13' }] }, users: [{ id: 'u', email: 'n@n.co', last_sign_in_at: '2027-01-12T00:00:00Z', created_at: '2027-01-10' }] });
  for (const [mail, who, want] of [['pat@firm.com', {}, 403], [own, { amr: [{ method: 'password' }] }, 403], [own, { amr: undefined }, 403], [own, { amr: [{ method: 'magiclink' }] }, 200], [own, {}, 200]]) assert.equal((await call(admin, w, 'GET', null, mail, { who })).code, want, mail + JSON.stringify(who));
  assert.equal((await call(admin, w, 'GET', null, own, { out: true })).code, 401); assert.equal(isAdmin({ ADMIN_EMAILS: 'me@x.co' }, { email: own, amr: ['otp'] }), false);
  const b = (await call(admin, w, 'GET', null, own)).body; assert.equal(b.numbers.sales_30, '$495.00'); assert.equal(b.numbers.sales_year, '$990.00'); assert.equal(b.numbers.active_toolkits, 2); assert.deepEqual(b.unfinished.map((u) => u.email), ['maybe@m.co']); assert.equal(b.accounts[0].last, '2027-01-12');
  assert.deepEqual(b.alerts.filter((a) => a.level === 'act'), []); assert.ok(b.alerts.some((a) => /pat@firm\.com\u2019s toolkit ends/.test(a.text)));
  assert.equal((await call(admin, w, 'POST', { action: 'grant', email: 'free@f.co', months: 3, note: 'pilot' }, own)).code, 200); assert.equal((await call(admin, w, 'POST', { action: 'grant', email: 'free@f.co', months: 99 }, own)).code, 400);
  const free = async () => (await call(account, w, 'GET', null, 'free@f.co')).body.toolkit; assert.deepEqual((await free()).map((t) => [t.until, t.free]), [['2027-04-15', true]]); await call(admin, w, 'POST', { action: 'revoke', id: w.tables.toolkit_grants[0].id }, own); assert.deepEqual(await free(), []);
  const o = await overview({ env: { ...ENV, CRON_SECRET: '', SUPPORT_FILE_ON_SALE: '' }, db: dbFrom(ENV, w.fetch), now: NOW + 9 * DAY * 1000, fetchImpl: w.fetch }), t = o.alerts.map((a) => a.text).join('\n'); for (const need of [/CRON_SECRET/, /switched off/, /last ran 2027-01-14/]) assert.match(t, need); assert.match(weekly(o).subject, /3 things need you/);
  assert.equal(customerRows([kit('a', 1), kit('a', 1)], sec).length, 1);
});

test('health: says no when the database, payments or the daily job is broken', async () => {
  const go = async (w, env = ENV) => { const r = resp(); await health({ method: 'GET', query: { deep: '1' } }, r, { env, fetchImpl: w.fetch, now: NOW }); return r; }, ran = { renewal_notices: [{ key: 'ran:2027-01-14' }] };
  const ok = await go(world({ tables: ran })); assert.equal(ok.code, 200); assert.equal(ok.body.ok, true); for (const w of [world({ tables: ran, stripe: 500 }), world({ tables: ran, database: 500 }), world({ tables: { renewal_notices: [{ key: 'ran:2027-01-10' }] } })]) { const r = await go(w); assert.equal(r.code, 503); assert.equal(r.body.ok, false); }
  assert.equal((await go(world({ tables: ran }), { ...ENV, RESEND_API_KEY: '' })).body.settings, false); const r = resp(); await health({ query: {} }, r, {}); assert.equal(r.body.ok, true);
});

test('every letter reads whole, escapes what people typed, and carries our address and a way to reach us', () => {
  const bad = '<img src=x>', until = sec + 9 * DAY, all = { a: L.accountCreated(), b: L.toolkitPurchase({ id: 'cs', name: bad, firm: bad, amount: '$495.00', created: sec, until, email: 'a@b.co' }), c: L.bankPending({ id: 'x', what: 'Adviser toolkit', amount: '$1' }), d: L.bankFailed({ what: 'x', amount: '$1' }), e: L.toolkitEnding({ kind: '30', until }), f: L.toolkitEnding({ kind: 'end', until }), g: L.refunded({ amount: '$1', full: true, what: 'x', ends: true }), h: L.paymentFailed({ amount: '$1' }), i: L.cancelled({ plan: 'Pro', until }), j: L.cancelled({ plan: 'Pro', ended: true }), k: L.personAdded({ owner: 'a@b.co', firm: bad }), l: L.quarterReminder({ quarter: 'Q4 2026', january: true }), m: L.accountDeleted() };
  for (const [k, m] of Object.entries(all)) { for (const p of [m.subject, m.text, m.html]) assert.doesNotMatch(p, /undefined|null|NaN|\[object/, k); assert.doesNotMatch(m.html, /<img/, k); assert.match(m.text, /Keller, TX 76248/); assert.match(m.text, /Reply to this email/); assert.ok(m.subject.length <= 78, `${k}: ${m.subject}`); }
  assert.match(compose({ subject: 's', title: 'a & b', preview: '"', parts: [{ button: ['https://x/?a=1&b=2', 'Go'] }] }).html, /a=1&amp;b=2/);
});
