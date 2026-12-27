import test from 'node:test';
import assert from 'node:assert/strict';
import seal from '../seal.mjs';
import checkout from '../checkout.mjs';
import counter from '../proof-check.mjs';
import { generateSigningKeyPair, signingKeyFromEnv, canonicalJson, verifyRecord } from './attest.mjs';
import { choosePurchase, livePurchases, MemorySealStore, purchasesFor, PRICE_CENTS } from './supportfile.mjs';
import { createSupportFileSession, entitlementFromStripeEvent } from './stripe.mjs';
import { decideEntitlement } from './entitlements.mjs';
import { announceSale } from './sale.mjs';

const mkRes = () => ({ h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, end() { return this; } });
const kp = generateSigningKeyPair(), env = { ATTEST_SIGNING_KEY: kp.privateKeyPem, ATTEST_KEY_ID: 'k1', ATTEST_PUBLIC_KEY: kp.publicKeyPem };
const A = 'a'.repeat(64), B = 'b'.repeat(64), F = 'f'.repeat(64), NOW = Date.parse('2027-01-15T10:00:00Z'), sec = NOW / 1000;
const paid = (id, o = {}) => ({ id, mode: 'payment', payment_status: 'paid', created: sec - 86400, metadata: { plan: 'support_file' }, payment_intent: { latest_charge: { refunded: false } }, ...o });
const deps = (o = {}) => ({ env, store: new MemorySealStore(), verify: async (t) => (t ? { email: 'Pat@Firm.com' } : null), purchases: async () => livePurchases([paid('cs_1')], sec), requestTimestamp: async () => ({ token: 'dG9r', tsa: 'tsa' }), now: NOW, ...o });
const call = async (d, method, body, query = {}, signedIn = true) => { const r = mkRes(); await seal({ method, body, query, headers: signedIn ? { authorization: 'Bearer t' } : {} }, r, d); return r; };

test('only a paid, unrefunded, undisputed purchase of this product within 12 months counts', () => {
  const ids = livePurchases([paid('ok'), paid('ok'), paid('unpaid', { payment_status: 'unpaid' }), paid('mgr', { metadata: { plan: 'pro' } }), paid('sub', { mode: 'subscription' }),
    paid('back', { payment_intent: { latest_charge: { refunded: true } } }), paid('disp', { payment_intent: { latest_charge: { disputed: true } } }), paid('old', { created: sec - 366 * 86400 })], sec).map((p) => p.id);
  assert.deepEqual(ids, ['ok']);
});

test('one purchase covers one strategy: the first file decides, a second purchase covers a second', () => {
  const p = livePurchases([paid('p1', { created: sec - 9 }), paid('p2')], sec), f = [{ purchase_id: 'p1', strategy_key: A }];
  assert.equal(choosePurchase(p, f, A).id, 'p1'); assert.equal(choosePurchase(p, f, B).id, 'p2');
  assert.equal(choosePurchase(p, [...f, { purchase_id: 'p2', strategy_key: B }], F), null); assert.equal(choosePurchase([], [], A), null);
});

test('a buyer gets a signed seal that anyone can check, and it holds nothing private', async () => {
  const d = deps(), r = await call(d, 'POST', { sha256: F, strategy: A }); assert.equal(r.code, 200);
  assert.equal(r.body.seal.sha256, F); assert.equal(r.body.seal.issued_at, '2027-01-15T10:00:00.000Z'); assert.equal(r.body.until, '2028-01-14');
  assert.ok(verifyRecord(r.body.seal, r.body.signature, kp.publicKeyPem)); assert.match(r.body.seal.scope, /has not checked the data/);
  const pub = await call(d, 'GET', null, { id: r.body.seal.id }, false); assert.equal(pub.code, 200); assert.equal(pub.body.valid, true);
  assert.equal(canonicalJson(pub.body.seal), canonicalJson(r.body.seal)); assert.ok(!/firm\.com|cs_1|aaaaaaaa/i.test(JSON.stringify(pub.body)));
  d.store.rows[0].canonical = d.store.rows[0].canonical.replace(F, B); assert.equal((await call(d, 'GET', null, { id: r.body.seal.id }, false)).body.valid, false);
});

test('the public record says when what was saved as a timestamp was really a refusal', async () => {
  const at = async (ts) => { const d = deps({ requestTimestamp: async () => ts }), r = await call(d, 'POST', { sha256: F, strategy: A }); return (await call(d, 'GET', null, { id: r.body.seal.id }, false)).body; };
  const old = await at({ token: 'MDcwNQIBAjAsDCpNZXNzYWdlIGRpZ2VzdCBhbGdvcml0aG0gaXMgbm90IHN1cHBvcnRlZC4DAgeA', tsa: 'http://timestamp.digicert.com' }); assert.equal(old.valid, true); assert.equal(old.timestamp_granted, false); assert.equal('timestamp_granted' in await at(null), false);
});

test('no seal without signing in, paying, or a proper fingerprint; the same strategy can be saved again, another cannot', async () => {
  const d = deps(); assert.equal((await call(d, 'POST', { sha256: F, strategy: A }, {}, false)).code, 401);
  assert.equal((await call(d, 'POST', { sha256: 'x', strategy: A })).code, 400); assert.equal((await call(d, 'POST', '{bad')).code, 400);
  assert.equal((await call(deps({ purchases: async () => [] }), 'POST', { sha256: F, strategy: A })).code, 402);
  assert.equal((await call(d, 'POST', { sha256: F, strategy: A })).code, 200); assert.equal((await call(d, 'POST', { sha256: B, strategy: A })).code, 200);
  const no = await call(d, 'POST', { sha256: F, strategy: B }); assert.equal(no.code, 402); assert.equal(no.body.other, true); assert.equal(d.store.rows.length, 2);
  const mine = await call(d, 'GET'); assert.equal(mine.body.files.length, 2); assert.equal(mine.body.purchases[0].strategy, A);
});

test('an outage never reads as "you have not paid" or "seal not found"; a missing timestamp does not block a save', async () => {
  const boom = async () => { throw new Error('down'); };
  assert.equal((await call(deps({ purchases: boom }), 'POST', { sha256: F, strategy: A })).code, 503);
  const d = deps(); d.store.getById = boom; assert.equal((await call(d, 'GET', null, { id: 'sf_1' }, false)).code, 503);
  assert.equal((await call(deps(), 'GET', null, { id: 'sf_1' }, false)).code, 404); assert.equal((await call({ env: {} }, 'GET', null, { id: 'x' }, false)).code, 503);
  const r = await call(deps({ requestTimestamp: boom }), 'POST', { sha256: F, strategy: A }); assert.equal(r.code, 200); assert.equal(r.body.timestamp, null);
});

test('nothing is on sale until the switch, the price and the key are all set', async () => {
  const on = { SUPPORT_FILE_ON_SALE: 'true', STRIPE_PRICE_SUPPORT_FILE: 'price_x', STRIPE_SECRET_KEY: 'sk' };
  const offer = async (e) => (await call({ env: e }, 'GET', null, { offer: '1' }, false)).body;
  assert.deepEqual(await offer(on), { on_sale: true, price_cents: 49500 });
  for (const k of Object.keys(on)) assert.equal((await offer({ ...on, [k]: '' })).on_sale, false, k);
  const buy = async (e, headers = { authorization: 'Bearer t' }) => { const r = mkRes(); await checkout({ method: 'POST', headers, body: { plan: 'support_file', email: 'a@b.co' } }, r,
    { env: e, bought: async () => [], verify: async (t) => (t ? { email: 'pat@firm.com' } : null), createSupportFileSession: async (a) => { r.args = a; return { url: 'https://checkout.stripe.com/x' }; } }); return r; };
  assert.equal((await buy({ ...on, SUPPORT_FILE_ON_SALE: '' })).code, 503); assert.equal((await buy(on, {})).code, 401);
  const ok = await buy(on); assert.equal(ok.code, 200); assert.equal(ok.args.email, 'pat@firm.com'); assert.equal(ok.args.priceCents, PRICE_CENTS);
});

test('checkout is one payment at the advertised price; a different Stripe price is refused', async () => {
  let sent; const f = (price) => async (u, o) => (o && o.body ? (sent = decodeURIComponent(o.body), { ok: true, json: async () => ({ url: 'u' }) }) : { ok: true, json: async () => price });
  const a = { secretKey: 'sk', priceId: 'p', priceCents: PRICE_CENTS, email: 'a@b.co', successUrl: 's', cancelUrl: 'c' };
  await createSupportFileSession({ ...a, fetchImpl: f({ unit_amount: 49500, currency: 'usd' }) });
  assert.match(sent, /mode=payment/); assert.match(sent, /metadata\[plan\]=support_file/); assert.match(sent, /\$495, plus any taxes, covers one strategy, and fee billing and fee checks for one firm, for 12 months and does not renew/); assert.ok(!/subscription/.test(sent));
  for (const bad of [{ unit_amount: 9900, currency: 'usd' }, { unit_amount: 49500, currency: 'usd', recurring: { interval: 'month' } }]) await assert.rejects(createSupportFileSession({ ...a, fetchImpl: f(bad) }), /does not match/);
});

test('buying a support file never grants Pro, even when Stripe cannot be reached', () => {
  const o = { id: 'cs_1', mode: 'payment', payment_status: 'paid', customer_email: 'a@b.co', created: sec, metadata: { plan: 'support_file', email: 'a@b.co' } };
  assert.equal(entitlementFromStripeEvent({ type: 'checkout.session.completed', data: { object: o } }), null);
  assert.equal(decideEntitlement({ purchases: [o], nowSec: sec }).pro, false);
});

test('Stripe pages are followed, both spellings of the address are tried, and errors are raised', async () => {
  const urls = []; const f = async (u) => { urls.push(u); const second = u.includes('starting_after'); return { ok: true, json: async () => ({ data: [paid(second ? 'b' : 'a')], has_more: !second }) }; };
  assert.deepEqual((await purchasesFor({ secretKey: 'k', email: 'Pat@Firm.com', nowSec: sec, fetchImpl: f })).map((p) => p.id).sort(), ['a', 'b']); assert.equal(urls.length, 4);
  await assert.rejects(purchasesFor({ secretKey: 'k', email: 'a@b.co', fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }) }));
});

test('the buyer is told how to save the file, and the owner is told about the sale', async () => {
  const sent = []; const r = await announceSale({ env: { RESEND_API_KEY: 'k' }, wait: async () => {}, fetchImpl: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true }; },
    event: { type: 'checkout.session.completed', data: { object: { id: 'cs', mode: 'payment', payment_status: 'paid', amount_total: 49500, currency: 'usd', metadata: { plan: 'support_file' }, customer_details: { email: 'a@b.co', name: '<b>Pat</b>' } } } } });
  assert.equal(r.sent, 2); assert.match(sent[0].subject, /Adviser toolkit, \$495\.00/); assert.match(sent[1].text, /Renews: No\. This was one payment/); assert.ok(!sent[1].html.includes('<b>Pat')); assert.ok(!/call/i.test(sent[1].text));
});

test('the counter stores nothing but the time, stops at its limit, and never fails the page', async () => {
  const run = async (n, fail) => { const calls = []; const r = mkRes(); await counter({ method: 'POST', body: { secret: 'x' } }, r, { env: { SUPABASE_URL: 'http://s', SUPABASE_SERVICE_KEY: 'k' },
    fetchImpl: async (u, o) => { if (fail) throw new Error('x'); if (o.method === 'HEAD') return { ok: true, headers: { get: () => `0-0/${n}` } }; calls.push(o.body); return { ok: true }; } }); assert.equal(r.code, 204); return calls; };
  assert.deepEqual(await run(3), ['{}']); assert.deepEqual(await run(60), []); assert.deepEqual(await run(0, true), []);
});

test('a fee check is firm-wide: any purchase allows it, and it never uses up the choice of strategy', async () => {
  const { FIRM_KEY, choosePurchase } = await import('./supportfile.mjs'), { createRequire } = await import('node:module'), P = [{ id: 'p1', until: 5 }, { id: 'p2', until: 9 }], S = 'a'.repeat(64);
  const OGSeal = createRequire(import.meta.url)('../../web/proof-seal.js'); assert.equal(await OGSeal.sha256('overfitguard-firm:fee-check'), FIRM_KEY);
  assert.equal(choosePurchase([], [], FIRM_KEY), null); assert.equal(choosePurchase(P, [{ purchase_id: 'p1', strategy_key: S }, { purchase_id: 'p2', strategy_key: 'b'.repeat(64) }], FIRM_KEY).id, 'p2');
  const fees = [{ purchase_id: 'p1', strategy_key: FIRM_KEY }]; assert.equal(choosePurchase([P[0]], fees, S).id, 'p1');            // the strategy can still be chosen afterwards
  assert.equal(choosePurchase([P[0]], [...fees, { purchase_id: 'p1', strategy_key: S }], 'c'.repeat(64)), null);
});
