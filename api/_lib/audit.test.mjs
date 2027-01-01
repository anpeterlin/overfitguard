// One test for each fault the December 2026 audit found in the server. Run: node --test api/_lib/audit.test.mjs
import logError from '../log-client-error.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import account from '../account.mjs';
import checkout from '../checkout.mjs';
import emailEvents from '../email-events.mjs';
import health from '../health.mjs';
import history from '../history.mjs';
import cron from '../renewal-reminders.mjs';
import seal from '../seal.mjs';
import webhook from '../stripe-webhook.mjs';
import { PAGES } from '../visit.mjs';
import { attestationStoreFromEnv } from './attest.mjs';
import { callerOf, verifySupabaseJwt } from './auth.mjs';
import { baseUrlFrom } from './baseurl.mjs';
import { coverageFor, toolkitPurchases } from './coverage.mjs';
import { localDay } from './dates.mjs';
import { dbFrom } from './db.mjs';
import { decideEntitlement } from './entitlements.mjs';
import { jobsFor } from './lifecycle.mjs';
import { LIMIT_MS, timedFetch } from './net.mjs';
import { alerts, customerRows, overview } from './overview.mjs';
import { allowVisitor, HOURLY } from './ratelimit.mjs';
import { ENV, resp, world } from './testkit.mjs';

const YEAR = new Date().getUTCFullYear(), NOW = Date.UTC(YEAR, 0, 15, 16), sec = NOW / 1000, DAY = 86400, A = 'a'.repeat(64), B = 'b'.repeat(64);
const kit = (id, days, x = {}) => ({ id, mode: 'payment', payment_status: 'paid', created: sec - days * DAY, amount_total: 49500, currency: 'usd', metadata: { plan: 'support_file' }, customer_details: { email: 'pat@firm.com' }, payment_intent: { id: `pi_${id}`, latest_charge: { refunded: false } }, ...x });
const review = (email, x = {}) => ({ id: 'cs_v', mode: 'payment', payment_status: 'paid', created: sec - DAY, amount_total: 75000, currency: 'usd', metadata: { offer: 'manager_verification', plan: 'pro' }, customer_details: { email }, customer: 'cus_v', payment_intent: { id: 'pi_v', latest_charge: { refunded: false, ...x } } });
const as = (email, x = {}) => async (t) => (t ? { email, sub: 'u1', amr: [{ method: 'otp' }], ...x } : null), signed = { authorization: 'Bearer t' };
const quiet = async (f) => { const e = console.error, l = console.log; console.error = console.log = () => {}; try { return await f(); } finally { console.error = e; console.log = l; } };
async function hook(w, type, object, more = {}) {
  const rawBody = JSON.stringify({ type, data: { object, ...more } }), t = Math.floor(Date.now() / 1000), r = resp(), store = w.store = w.store || { m: {}, async get(e) { return this.m[e] || null; }, async set(e, v) { this.m[e] = v; } };
  await quiet(() => webhook({ method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${crypto.createHmac('sha256', 'w').update(`${t}.${rawBody}`).digest('hex')}` } }, r, { env: ENV, rawBody, store, fetchImpl: w.fetch, wait: async () => {} }));
  return r;
}

test('access is stored before any email is tried; an email that fails is tried again without repeating the others', async () => {
  let up = false; const s = review('pat@firm.com'), w = world({ now: NOW, sessions: [s], mail: (m) => { assert.ok(w.store.m['pat@firm.com']?.pro, 'access comes first'); return up || m.to !== 'pat@firm.com' ? 200 : 500; } });
  assert.equal((await hook(w, 'checkout.session.completed', s)).code, 500); assert.deepEqual(w.sent.map((m) => m.to), ['support@overfitguard.com']);
  up = true; assert.equal((await hook(w, 'checkout.session.completed', s)).code, 200); assert.deepEqual(w.sent.map((m) => m.to), ['support@overfitguard.com', 'pat@firm.com']);
  assert.equal((await hook(w, 'checkout.session.completed', s)).code, 200); assert.equal(w.sent.length, 2);
  // an address the email service refuses would fail for ever: note it, don't ask Stripe to go on trying
  const no = world({ now: NOW, sessions: [s], mail: (m) => (m.to === 'pat@firm.com' ? 422 : 200) }); assert.equal((await hook(no, 'checkout.session.completed', s)).code, 200); assert.ok(no.tables.email_log.some((e) => !e.ok && e.to_email === 'pat@firm.com'));
});

test('every outside call has a time limit', async () => {
  assert.ok(LIMIT_MS <= 10000); const real = globalThis.fetch; let init; globalThis.fetch = async (u, i) => { init = i; return { ok: true }; };
  try { await timedFetch('https://x', { method: 'POST' }); } finally { globalThis.fetch = real; } assert.equal(init.method, 'POST'); assert.ok(init.signal instanceof AbortSignal);
});

test('capitals in an email: the purchase is found, and a later purchase does not switch Pro off', async () => {
  const s = review('Pat@Firm.com'), w = world({ now: NOW, sessions: [s, kit('cs_k', 1)] });
  await hook(w, 'checkout.session.completed', s); assert.equal(w.store.m['pat@firm.com'].pro, true); assert.deepEqual(w.tables.buyers.map((b) => [b.email, b.spelling, b.customer_id]), [['pat@firm.com', 'Pat@Firm.com', 'cus_v']]);
  await hook(w, 'checkout.session.completed', kit('cs_k', 1)); assert.equal(w.store.m['pat@firm.com'].pro, true);
  const r = resp(); await account({ method: 'GET', headers: signed }, r, { env: ENV, verify: as('pat@firm.com'), fetchImpl: w.fetch, now: NOW }); assert.deepEqual(r.body.payments.map((p) => p.id).sort(), ['cs_k', 'cs_v']);
  const caps = world({ now: NOW, sessions: [kit('cs_c', 3, { customer_details: { email: 'PAT@firm.com' } })], tables: { buyers: [{ email: 'pat@firm.com', spelling: 'PAT@firm.com', customer_id: '' }] } });
  assert.equal((await coverageFor({ env: ENV, db: dbFrom(ENV, caps.fetch), email: 'pat@firm.com', nowSec: sec, fetchImpl: caps.fetch })).length, 1);
});

test('a refunded subscription payment: the owner is told that it goes on charging', () => {
  const [, owner] = jobsFor({ type: 'charge.refunded', data: { object: { id: 'ch', refunded: true, amount_refunded: 14900, currency: 'usd', customer: 'cus_9', billing_details: { email: 'a@b.co' } } } }, {}, { subscription: 'sub_1', running: true }); assert.match(owner.text, /keeps running and will charge them again/); assert.match(owner.text, /customers\/cus_9/); assert.doesNotMatch(owner.text, /has ended/);
});

test('a disputed Manager Verification loses Pro while it is open, gets it back when we win', async () => {
  const s = review('pat@firm.com', { disputed: true }), charge = { id: 'ch_1', customer: null, billing_details: { email: 'pat@firm.com' }, metadata: { plan: 'pro' } }, disputes = { pi_v: [{ status: 'needs_response' }] }, w = world({ now: NOW, sessions: [s], disputes, charges: { ch_1: charge } });
  w.store = { m: { 'pat@firm.com': { pro: true } }, async get(e) { return this.m[e] || null; }, async set(e, v) { this.m[e] = v; } };
  await hook(w, 'charge.dispute.created', { id: 'dp', charge: 'ch_1', amount: 75000, currency: 'usd' }); assert.equal(w.store.m['pat@firm.com'].pro, false);
  disputes.pi_v[0].status = 'won'; await hook(w, 'charge.dispute.closed', { id: 'dp', charge: 'ch_1', status: 'won', amount: 75000, currency: 'usd' }); assert.equal(w.store.m['pat@firm.com'].pro, true);
  assert.match(w.sent.at(-1).subject, /settled in your favor/); assert.equal(customerRows([{ ...s, dispute_over: true }], sec)[0].state, 'paid'); assert.equal(customerRows([{ ...s, dispute_over: false }], sec)[0].state, 'disputed');
  assert.equal(decideEntitlement({ purchases: [{ ...s, dispute_over: false }], nowSec: sec }).pro, false);
});

test('when Stripe can\u2019t be read, an event may give access but never take it away', async () => {
  const w = world({ stripe: 500 }); w.store = { m: { 'pat@firm.com': { pro: true } }, async get(e) { return this.m[e] || null; }, async set(e, v) { this.m[e] = v; } };
  assert.equal((await hook(w, 'customer.subscription.deleted', { id: 'sub_old', status: 'canceled', customer: 'cus_1', metadata: { email: 'pat@firm.com' } })).code, 500); assert.equal(w.store.m['pat@firm.com'].pro, true);
});

test('one strategy per purchase holds when five are saved at once, and after the account is deleted', async () => {
  const w = world({ now: NOW, sessions: [kit('cs_1', 9)] }), { SupabaseSealStore } = await import('./supportfile.mjs'), store = new SupabaseSealStore({ url: ENV.SUPABASE_URL, serviceKey: 'k', fetchImpl: w.fetch });
  const save = async (strategy) => { const r = resp(); await seal({ method: 'POST', headers: signed, body: { sha256: 'f'.repeat(64), strategy, tool: 'track' } }, r, { env: ENV, store, verify: as('pat@firm.com'), now: NOW, requestTimestamp: async () => null, purchases: (e) => coverageFor({ env: ENV, db: dbFrom(ENV, w.fetch), email: e, nowSec: sec, fetchImpl: w.fetch }) }); return r.code; };
  assert.deepEqual((await Promise.all('12345'.split('').map((c) => save(c.repeat(64))))).sort(), [200, 402, 402, 402, 402]);
  const r = resp(); await account({ method: 'POST', headers: signed, body: { action: 'delete', confirm: 'pat@firm.com' } }, r, { env: ENV, verify: as('pat@firm.com'), fetchImpl: w.fetch, now: NOW }); assert.equal(r.code, 200); assert.equal(await save(B), 402);
});

test('lists longer than the database\u2019s 1,000-row limit are read to the end', async () => {
  const people = Array.from({ length: 2500 }, (_, i) => ({ email: `p${String(i).padStart(4, '0')}@x.co`, remind_quarterly: true })), w = world({ tables: { accounts: people, attestations: Array.from({ length: 1200 }, (_, i) => ({ id: `og_${i}`, issued_at: '2027-01-01' })) } }), db = dbFrom(ENV, w.fetch);
  assert.equal((await db.select('accounts', { select: 'email' })).length, 2500); assert.equal((await db.select('accounts', { select: 'email', limit: '1500' })).length, 1500); assert.equal((await db.select('accounts', { limit: '3' })).length, 3);
  const s = attestationStoreFromEnv(ENV); s.fetch = w.fetch; assert.equal((await s.listAll(5000)).length, 1200);
});

test('a daily job that was cut off sends what it had claimed the next day, and never twice', async () => {
  const run = (w) => quiet(() => cron({ headers: { authorization: 'Bearer c' } }, resp(), { env: ENV, fetchImpl: w.fetch, nowSec: sec, skipOwner: true })), key = 'kit:a:30', at = (h) => new Date(NOW - h * 3600e3).toISOString();
  const cut = world({ now: NOW, sessions: [kit('a', 340)], tables: { renewal_notices: [{ key, created_at: at(24) }] } }); await run(cut); assert.equal(cut.sent.length, 1); assert.ok(cut.tables.renewal_notices.find((n) => n.key === key).sent_at); await run(cut); assert.equal(cut.sent.length, 1);
  const running = world({ now: NOW, sessions: [kit('a', 340)], tables: { renewal_notices: [{ key, created_at: at(0.1) }] } }); await run(running); assert.equal(running.sent.length, 0);      // another run has it right now
});

test('who is calling: passwords are refused, and an outage is not the same as signed out', async () => {
  assert.equal(await callerOf({ headers: signed }, ENV, as('a@b.co', { amr: [{ method: 'password' }] })), null); assert.equal((await callerOf({ headers: signed }, ENV, as('a@b.co'))).email, 'a@b.co'); assert.equal(await callerOf({ headers: {} }, ENV, as('a@b.co')), null);
  const token = `${Buffer.from('{"alg":"ES256"}').toString('base64url')}.e30.AAAA`; await assert.rejects(verifySupabaseJwt(token, { jwksUrl: 'https://down', fetchImpl: async () => { throw new Error('network'); } }));
  for (const h of [account, history, seal]) { const r = resp(); await h({ method: 'GET', headers: signed }, r, { env: ENV, verify: async () => { throw new Error('down'); } }); assert.equal(r.code, 503); }
});

test('checkout: a bad token can\u2019t buy for someone else, nobody pays twice while a bank payment is on its way, no raw errors', async () => {
  const buy = async (d, body = { plan: 'support_file', email: 'victim@x.co' }) => { const r = resp(); await quiet(() => checkout({ method: 'POST', headers: signed, body }, r, { env: ENV, fetchImpl: world().fetch, createSupportFileSession: async () => ({ url: 'u' }), createSession: async () => { throw new Error('No such price: price_123'); }, ...d })); return r; };
  assert.equal((await buy({ verify: async () => null })).code, 401); assert.equal((await buy({ verify: as('pat@firm.com'), bought: async () => [] })).code, 200);
  const waiting = await buy({ verify: as('pat@firm.com'), bought: async () => [kit('w', 1, { payment_status: 'unpaid', payment_intent: { status: 'processing' } })] }); assert.equal(waiting.code, 409); assert.match(waiting.body.error, /on its way/);
  const bad = await buy({ verify: as('pat@firm.com') }, { plan: 'pro_annual' }); assert.doesNotMatch(JSON.stringify(bad.body), /price_123/);
});

test('a toolkit that covers it already is not sold again; another strategy, and the last 60 days, are', async () => {
  const buy = async (page, bought, rules = []) => { const w = world(); w.tables.purchase_rules.push(...rules); const r = resp(); await quiet(() => checkout({ method: 'POST', headers: signed, body: { plan: 'support_file', page } }, r, { env: ENV, fetchImpl: w.fetch, verify: as('pat@firm.com'), bought: async () => bought, createSupportFileSession: async () => ({ url: 'u' }) })); return r; };
  const ago = (id, days, x) => kit(id, 0, { created: Math.floor(Date.now() / 1000) - days * DAY, ...x }), tied = [{ purchase_id: 'a', strategy_key: 'k1' }], pages = ['account', 'fees', 'billing', 'year', 'proof', 'track', 'sheet'], sold = async (...x) => { const o = []; for (const p of pages) if ((await buy(p, ...x)).code === 200) o.push(p); return o; };
  assert.deepEqual(await sold([ago('a', 1)]), []); const no = await buy('account', [ago('a', 1)]); assert.equal(no.code, 409); assert.equal(no.body.covered, true); assert.match(no.body.error, /^You already have the Adviser toolkit, until 20\d\d-\d\d-\d\d\. You were not charged\./);
  assert.deepEqual(await sold([ago('a', 1)], tied), ['proof', 'track', 'sheet'], 'the terms sell one for each strategy');
  assert.deepEqual(await sold([ago('a', 330)]), pages, 'the last 60 days'); assert.deepEqual(await sold([ago('a', 330), ago('b', 5, { metadata: { plan: 'support_file', renew: 'true' } })], tied), ['proof', 'track', 'sheet'], 'renewed already');
  assert.deepEqual(await sold([ago('a', 400)]), pages); assert.deepEqual(await sold([ago('a', 1, { payment_intent: { latest_charge: { refunded: true } } })]), pages); assert.deepEqual(await sold([ago('a', 1)], [{ purchase_id: 'a', strategy_key: null, closed: true }]), pages, 'its account was deleted');
});

test('a visitor can only ask so often; the limit fails open', async () => {
  const w = world(), db = dbFrom(ENV, w.fetch), req = { headers: { 'x-vercel-forwarded-for': '9.9.9.9' } }; let ok = 0; for (let i = 0; i < HOURLY.lead + 3; i++) ok += await allowVisitor({ db, env: ENV, req, kind: 'lead' }); assert.equal(ok, HOURLY.lead);
  assert.equal(await allowVisitor({ db: dbFrom(ENV, world({ database: 500 }).fetch), env: ENV, req, kind: 'lead' }), true); assert.ok(!JSON.stringify(w.tables).includes('9.9.9.9'));
});

test('bank payments get their full 12 months; a free order counts as paid', () => {
  const [bank] = toolkitPurchases([kit('b', 0, { payment_intent: { latest_charge: { payment_method_details: { type: 'us_bank_account' } } } })], sec), [card] = toolkitPurchases([kit('c', 0)], sec); assert.equal(localDay(card.until), `${YEAR + 1}-01-15`); assert.equal(localDay(bank.until), `${YEAR + 1}-01-25`);          // no note of the day it arrived: allow plenty
  const [known] = toolkitPurchases([kit('b', 0, { paid_at: sec + 7 * DAY, payment_intent: { latest_charge: { payment_method_details: { type: 'us_bank_account' } } } })], sec); assert.equal(localDay(known.until), `${YEAR + 1}-01-22`);
  assert.equal(toolkitPurchases([kit('f', 1, { payment_status: 'no_payment_required', payment_intent: null })], sec)[0].state, 'active');
});

test('the live site never sends a buyer to a look-alike address', () => {
  const req = { headers: { origin: 'https://evil-over-fit-guard.vercel.app' } }; assert.equal(baseUrlFrom(req, { VERCEL_ENV: 'production' }), 'https://www.overfitguard.com'); assert.equal(baseUrlFrom(req, { VERCEL_ENV: 'preview' }), 'https://evil-over-fit-guard.vercel.app');
});

test('health says no when seals could not be checked', async () => {
  const w = () => world({ now: NOW, tables: { renewal_notices: [{ key: `ran:${YEAR}-01-15` }] } }), ask = async (env) => { const r = resp(); await health({ query: { deep: '1' } }, r, { env, fetchImpl: w().fetch, now: NOW }); return r; };
  assert.equal((await ask(ENV)).body.ok, true); assert.equal((await ask({ ...ENV, ATTEST_PUBLIC_KEY: '' })).body.seals, false); assert.equal((await ask({ ...ENV, ATTEST_KEY_ID: 'k9' })).body.ok, true);
});

test('a bounced email is marked, only when Resend signed the news', async () => {
  const w = world({ tables: { email_log: [{ id: 1, resend_id: 'mail-0000001', ok: true, to_email: 'typo@firm.con', kind: 'toolkit: receipt' }] } }), rawBody = JSON.stringify({ type: 'email.bounced', data: { email_id: 'mail-0000001', bounce: { message: 'No such\nuser' } } }), at = String(sec);
  const sig = (body) => `v1,${crypto.createHmac('sha256', Buffer.from('dGVzdA==', 'base64')).update(`m1.${at}.${body}`).digest('base64')}`, send = async (signature, x = {}) => { const r = resp(); await emailEvents({ method: 'POST', headers: { 'svix-id': 'm1', 'svix-timestamp': at, 'svix-signature': signature } }, r, { env: ENV, rawBody, fetchImpl: w.fetch, nowSec: sec, ...x }); return r.code; };
  assert.equal(await send('v1,AAAA'), 401); assert.equal(await send(sig(rawBody), { nowSec: sec + 999 }), 401); assert.equal(await send(sig(rawBody), { env: { ...ENV, RESEND_WEBHOOK_SECRET: '' } }), 401); assert.equal(w.tables.email_log[0].ok, true);
  assert.equal(await send(`v1,AAAA ${sig(rawBody)}`), 200); assert.deepEqual([w.tables.email_log[0].ok, w.tables.email_log[0].error], [false, 'bounced: No such user']);
});

test('saved history needs Pro on the server too; the pages we count are the pages we have', async () => {
  const r = resp(); await history({ method: 'POST', headers: signed, body: { verdict: 'LIKELY_REAL' } }, r, { env: {}, verify: as('a@b.co'), entitlements: { get: async () => null }, store: { add: async () => assert.fail('must not be saved') } }); assert.equal(r.code, 402);
  const v = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url))); for (const { source } of v.rewrites) if (!source.includes(':') && source !== '/admin') assert.ok(PAGES.has(source), source);
});

test('the owner hears before the daily email limit is reached', () => {
  const at = new Date(NOW - 3600e3).toISOString(), a = (n) => alerts({ customers: [], emails: Array.from({ length: n }, () => ({ ok: true, created_at: at })), errors: [], lastRun: `${YEAR}-01-15`, missing: [], sale: true, nowSec: sec }).filter((x) => /emails in the last day/.test(x.text)); assert.equal(a(59).length, 0); assert.equal(a(60)[0].today, true);
});

test('a refunded subscription is not a sale, and our own test orders are not customers', async () => {
  const sub = (n, x = {}) => ({ id: `cs_s${n}`, mode: 'subscription', payment_status: 'paid', status: 'complete', created: sec - 9 * 86400, amount_total: 14900, currency: 'usd', customer: `cus_${n}`, metadata: {}, customer_details: { email: `s${n}@firm.com` }, payment_intent: null, ...x });
  const ch = (id, n, x = {}) => ({ id, customer: `cus_${n}`, status: 'succeeded', created: sec - 9 * 86400 + 60, amount_refunded: 0, refunded: false, disputed: false, payment_intent: `pi_${id}`, ...x }), full = { refunded: true, amount_refunded: 14900 };
  const charges = Object.fromEntries([ch('c1', 1, full), ch('c2', 2), ch('c3', 3, { status: 'failed', created: sec - 9 * 86400 + 5 }), ch('c4', 3, { amount_refunded: 4900 }), ch('c5', 2, { ...full, created: sec - 2 * 86400 }), ch('c6', 4, { disputed: true })].map((c) => [c.id, c]));      // c5: a renewal, refunded later
  const mine = [kit('cs_o1', 2, { customer_details: { email: 'Support@overfitguard.com' } }), kit('cs_o2', 2, { customer_details: { email: 'support+try@overfitguard.com' } }), kit('cs_o3', 2, { metadata: { offer: 'manager_verification_selftest' }, customer_details: { email: 'x@y.co' } })];
  for (const more of [[], [5, 6, 7].map((n) => sub(n, { amount_total: 0 }))]) {
    const w = world({ now: NOW, sessions: [sub(1), sub(2), sub(3), sub(4), ...more, ...mine], charges, disputes: { pi_c6: [{ status: 'won' }] } }), o = await overview({ env: ENV, db: dbFrom(ENV, w.fetch), now: NOW, fetchImpl: w.fetch }), row = Object.fromEntries(o.customers.map((c) => [c.id, [c.state, c.refunded]]));
    assert.deepEqual([row.cs_s1, row.cs_s2, row.cs_s3, row.cs_s4], [['refunded', '$149.00'], ['subscription', null], ['subscription', '$49.00'], ['subscription', null]]); assert.equal(o.numbers.sales_30, '$398.00'); assert.equal(o.customers.length, 4 + more.length);
  }
  const many = [1, 2, 3, 4, 5, 6, 7].map((n) => sub(n)), w = world({ now: NOW, sessions: many, charges }); assert.equal((await overview({ env: ENV, db: dbFrom(ENV, w.fetch), now: NOW, fetchImpl: w.fetch })).customers.find((c) => c.id === 'cs_s1').state, 'refunded');      // many buyers: one list instead of a question for each
  const a = world({ now: NOW, sessions: [sub(1)], charges }), r = resp(); await account({ method: 'GET', headers: signed }, r, { env: ENV, verify: async () => ({ email: 's1@firm.com', sub: 'u1', amr: [{ method: 'otp' }] }), fetchImpl: a.fetch, now: NOW }); assert.deepEqual(r.body.payments.map((p) => [p.state, p.refunded]), [['refunded', '$149.00']]);
});

test('the same browser error three times in a day is an email at once, one a day; two, old ones or different pages are not; what the browser wrote is not repeated', async () => {
  const now = Date.parse('2027-01-15T15:17:00Z'), e = (h, page_url = 'https://www.overfitguard.com/web?signin=1', message = 'OGIngest is not defined') => ({ created_at: new Date(now - h * 3600e3).toISOString(), message, page_url });
  const run = async (errors, sent = []) => {
    const mails = [], fetchImpl = async (url, init = {}) => { const u = String(url), body = init.body ? JSON.parse(init.body) : null, ok = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => JSON.stringify(b) }); if (u.includes('resend.com')) { mails.push(body); return ok({ id: 'x' }); } if (init.method === 'POST') return ok([body]); return ok(u.includes('/email_log') ? sent : u.includes('/client_errors') ? errors : []); };
    let code; await logError({ method: 'POST', headers: {} }, { status(c) { code = c; return this; }, end() {} }, { env: { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_KEY: 'k', RESEND_API_KEY: 'r' }, body: { message: 'x' }, count: async () => 0, now, fetchImpl }); assert.equal(code, 204); return mails;
  };
  const m = await run([e(1), e(2, 'https://www.overfitguard.com/web'), e(25)]); assert.equal(m.length, 1); assert.match(JSON.stringify(m[0]), /3 times in the last day on \/web\./);
  assert.equal((await run([e(1), e(2), e(25)], [{ id: 1 }])).length, 0, 'told already today');
  for (const few of [[e(1), e(2)], [e(1), e(2), e(30)], [e(1), e(2), e(3, 'https://www.overfitguard.com/proof')]]) assert.equal((await run(few)).length, 0);
  const odd = await run([1, 2, 3].map((h) => e(h, 'https://x.test/<b>pay here</b>', 'Call 555'))); assert.equal(odd.length, 1); assert.doesNotMatch(JSON.stringify(odd[0]), /pay here|555/);
  assert.match(alerts({ customers: [], emails: [], errors: [e(1), e(2), e(3)], lastRun: '2027-01-15', missing: [], sale: true, nowSec: now / 1000 }).map((a) => a.text).join(' '), /A page may be broken/);
});

test('the database is asked once more when it refuses a good key or is away for a moment; a write is repeated only when it was refused', async () => {
  const real = globalThis.fetch, run = async (url, answers, init) => { const left = [...answers]; let n = 0; globalThis.fetch = async () => { n++; return { status: left.shift() }; }; try { const r = await timedFetch(url, init); return [r.status, n]; } finally { globalThis.fetch = real; } }, DB = 'https://a.supabase.co/rest/v1/x', post = { method: 'POST', body: '{}' };
  assert.deepEqual(await run(DB, [401, 200]), [200, 2]); assert.deepEqual(await run(DB, [401, 401]), [401, 2]); assert.deepEqual(await run(DB, [503, 200]), [200, 2]); assert.deepEqual(await run(DB, [401, 201], post), [201, 2]);
  assert.deepEqual(await run(DB, [503, 201], post), [503, 1]); assert.deepEqual(await run(DB, [404, 200]), [404, 1]); assert.deepEqual(await run('https://api.stripe.com/v1/x', [401, 200]), [401, 1]);
});
