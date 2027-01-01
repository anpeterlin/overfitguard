// Obeloro beside OverfitGuard: two products, one account. Run: node --test api/_lib/obeloro.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import account from '../account.mjs';
import admin from '../admin.mjs';
import checkout from '../checkout.mjs';
import lead from '../lead.mjs';
import notFound from '../not-found.mjs';
import seal from '../seal.mjs';
import signin from '../signin.mjs';
import visit from '../visit.mjs';
import { isOwnOrigin, baseUrlFrom } from './baseurl.mjs';
import { BRANDS, brandOf, coversOf, grantCovers, grantNote, isObeloroHost } from './brand.mjs';
import { toolkitPurchases } from './coverage.mjs';
import { decideEntitlement, subjectFromEvent } from './entitlements.mjs';
import * as L from './letters.mjs';
import { announceChange } from './lifecycle.mjs';
import { dueQuarterly, dueToolkit } from './reminders.mjs';
import { announceSale } from './sale.mjs';
import { createObeloroSession, createSupportFileSession, entitlementFromStripeEvent } from './stripe.mjs';
import { FIRM_KEY, SEAL_SCOPE } from './supportfile.mjs';
import { ENV, resp, world } from './testkit.mjs';
import { customerRows } from './overview.mjs';

const NOW = Date.now(), sec = Math.floor(NOW / 1000), DAY = 86400, OPEN = { ...ENV, OBELORO_OPEN: 'true' }, S = 'a'.repeat(64), F = 'f'.repeat(64);
const sale = (id, days, metadata, x = {}) => ({ id, mode: 'payment', payment_status: 'paid', created: sec - days * DAY, amount_total: 49500, currency: 'usd', metadata, customer_details: { email: 'pat@firm.com', name: 'Pat Lee', business_name: 'Lee Advisers' }, payment_intent: { id: `pi_${id}`, latest_charge: { refunded: false, amount_refunded: 0 } }, ...x });
const OLD = { plan: 'support_file' }, STRAT = { plan: 'support_file', covers: 'strategy' }, FEES = { plan: 'obeloro' }, renew = (m) => ({ ...m, renew: 'true' });
const OB = { host: 'www.obeloro.com', origin: 'https://www.obeloro.com' }, OG = { host: 'www.overfitguard.com', origin: 'https://www.overfitguard.com' };
const call = async (h, w, { at = OB, method = 'POST', body, query, env = OPEN, email = 'pat@firm.com', ...deps } = {}) => {
  const r = resp(), e = console.error, f = globalThis.fetch; console.error = () => {}; globalThis.fetch = w.fetch;
  try { await h({ method, query, headers: { authorization: 'Bearer t', 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4', ...at }, body }, r, { env, verify: async () => ({ email, sub: 'u1', amr: [{ method: 'otp' }] }), fetchImpl: w.fetch, requestTimestamp: async () => null, now: NOW, ...deps }); } finally { console.error = e; globalThis.fetch = f; } return r; };
const save = (w, strategy, tool, at = OB, env = OPEN) => call(seal, w, { at, env, body: { sha256: F, strategy, tool } });
const buy = async (w, plan, page, { at = plan === 'obeloro' ? OB : OG, env = OPEN } = {}) => { const got = []; const r = await call(checkout, w, { at, env, body: { plan, page }, createObeloroSession: async (a) => { got.push(['obeloro', a]); return { url: 'u' }; }, createSupportFileSession: async (a) => { got.push(['support_file', a]); return { url: 'u' }; } }); return { ...r, code: r.code, got }; };

test('the site is picked by its own addresses only, and what it picks is fixed', () => {
  for (const h of ['obeloro.com', 'www.obeloro.com', 'WWW.Obeloro.com', 'over-fit-guard-git-obeloro-over-fit-guard.vercel.app']) assert.ok(isObeloroHost(h), h);
  for (const h of ['', null, 'overfitguard.com', 'obeloro.com.evil.io', 'evil-obeloro.com', 'x.obeloro.com', 'obeloro.vercel.app.evil.io']) assert.ok(!isObeloroHost(h), String(h));
  for (const o of ['https://obeloro.com', 'https://www.obeloro.com']) assert.ok(isOwnOrigin(o, { VERCEL_ENV: 'production' }), o);
  for (const o of ['http://www.obeloro.com', 'https://shop.obeloro.com', 'https://obeloro.com.evil.io', 'https://x-obeloro.com']) assert.ok(!isOwnOrigin(o, {}), o);
  const base = (origin, b) => baseUrlFrom({ headers: { origin } }, { APP_URL: 'https://www.overfitguard.com' }, b); assert.equal(base('https://evil.example', BRANDS.obeloro), 'https://www.obeloro.com'); assert.equal(base('https://www.overfitguard.com', BRANDS.obeloro), 'https://www.obeloro.com'); assert.equal(base('https://www.obeloro.com', BRANDS.overfitguard), 'https://www.overfitguard.com');
  assert.equal(brandOf({}).key, 'overfitguard');
});

test('before the switch nothing is sold on Obeloro, and OverfitGuard sells exactly what it did', async () => {
  const w = world({ now: NOW }), no = await buy(w, 'obeloro', 'fees', { env: ENV }); assert.equal(no.code, 503); assert.match(no.body.error, /on sale yet/);
  assert.equal((await call(seal, w, { method: 'GET', query: { offer: '1' }, env: ENV })).body.on_sale, false); assert.equal((await call(seal, w, { method: 'GET', query: { offer: '1' }, env: ENV, at: OG })).body.on_sale, true); assert.equal((await call(seal, w, { method: 'GET', query: { offer: '1' } })).body.on_sale, true);
  for (const page of ['fees', 'track', 'account']) { const ok = await buy(w, 'support_file', page, { env: ENV }); assert.equal(ok.code, 200); assert.equal(ok.got[0][1].covers, null); }
});

test('each site sells its own toolkit, and its buyer comes back to that site', async () => {
  const w = world({ now: NOW }), a = await buy(w, 'obeloro', 'year'), b = await buy(w, 'support_file', 'track'); assert.equal(a.got[0][0], 'obeloro'); assert.equal(a.got[0][1].successUrl, 'https://www.obeloro.com/fee-year?paid=1');
  assert.equal(b.got[0][0], 'support_file'); assert.equal(b.got[0][1].covers, 'strategy'); assert.equal(b.got[0][1].successUrl, 'https://www.overfitguard.com/track-record-check?paid=1'); assert.equal((await buy(w, 'obeloro', 'proof')).got[0][1].successUrl, 'https://www.obeloro.com/fee-check?paid=1');
  const late = await buy(w, 'support_file', 'billing'); assert.equal(late.code, 409); assert.match(late.body.error, /moved to www\.obeloro\.com/); assert.equal(late.got.length, 0);          // a page left open since before the switch
  assert.equal((await call(checkout, w, { body: { plan: 'obeloro' }, verify: async () => null })).code, 401);
});

test('what Stripe is told: the price, the name, the terms and the stamp', async () => {
  const sent = []; const f = async (u, o) => (o?.body ? (sent.push(new URLSearchParams(o.body)), { ok: true, json: async () => ({ url: 'u' }) }) : { ok: true, json: async () => ({ unit_amount: 49500, currency: 'usd' }) }), a = { secretKey: 's', priceCents: 49500, email: 'a@b.co', successUrl: 'x', cancelUrl: 'y', fetchImpl: f };
  await createObeloroSession({ ...a, renew: true }); await createSupportFileSession({ ...a, priceId: 'p', covers: 'strategy' }); await createSupportFileSession({ ...a, priceId: 'p' }); const [o, s, old] = sent, agree = 'custom_text[terms_of_service_acceptance][message]';
  assert.equal(o.get('line_items[0][price_data][unit_amount]'), '49500'); assert.equal(o.get('line_items[0][price_data][currency]'), 'usd'); assert.equal(o.get('line_items[0][price_data][product_data][name]'), 'Obeloro toolkit, 12 months'); assert.equal(o.get('branding_settings[display_name]'), 'Obeloro');
  assert.equal(o.get('mode'), 'payment'); assert.equal(o.get('metadata[plan]'), 'obeloro'); assert.equal(o.get('payment_intent_data[metadata][plan]'), 'obeloro'); assert.equal(o.get('metadata[renew]'), 'true'); assert.match(o.get(agree), /obeloro\.com\/terms\).*obeloro\.com\/refund\).*\$495, plus any taxes, covers the Obeloro fee tools for one firm for 12 months and does not renew/); assert.ok(!/overfitguard\.com\//.test(o.get(agree)));
  assert.equal(s.get('metadata[covers]'), 'strategy'); assert.ok(!/fee/.test(s.get(agree).replace(/Refund/, ''))); assert.equal(old.get('metadata[covers]'), null); assert.match(old.get(agree), /fee billing/);
});

test('a toolkit seals only its own product\u2019s files, in both directions', async () => {
  const fees = world({ now: NOW, sessions: [sale('cs_f', 5, FEES)] }), strat = world({ now: NOW, sessions: [sale('cs_s', 5, STRAT)] });
  assert.equal((await save(fees, FIRM_KEY, 'fees')).code, 200); const a = await save(fees, S, 'track', OG); assert.equal(a.code, 402); assert.match(a.body.error, /covers the fee tools/); assert.equal(a.body.other, false); assert.equal(fees.tables.purchase_rules.length, 0);
  assert.equal((await save(strat, S, 'track', OG)).code, 200); const b = await save(strat, FIRM_KEY, 'fees'); assert.equal(b.code, 402); assert.match(b.body.error, /Obeloro toolkit, at www\.obeloro\.com/);
  assert.equal((await save(strat, S, 'fees', OG)).code, 400); assert.equal((await save(fees, FIRM_KEY, 'proof')).code, 400);               // a fee file under a strategy's key
  const both = world({ now: NOW, sessions: [sale('cs_f', 5, FEES), sale('cs_s', 5, STRAT)] }); await save(both, FIRM_KEY, 'year'); await save(both, S, 'sheet', OG); assert.deepEqual(both.tables.proof_files.map((f) => f.purchase_id), ['cs_f', 'cs_s']);
});

test('a toolkit bought or given before the switch covers both sites until it ends', async () => {
  for (const w of [world({ now: NOW, sessions: [sale('cs_1', 200, OLD)] }), world({ now: NOW, tables: { toolkit_grants: [{ id: 'grant_1', email: 'pat@firm.com', created_at: new Date(NOW - DAY * 1000).toISOString(), until: new Date(NOW + 90 * DAY * 1000).toISOString(), note: 'friend' }] } })]) {
    assert.equal((await save(w, FIRM_KEY, 'billing')).code, 200); assert.equal((await save(w, S, 'proof', OG)).code, 200); assert.equal((await save(w, 'b'.repeat(64), 'proof', OG)).code, 402);
    for (const at of [OB, OG]) assert.equal((await call(account, w, { at, method: 'GET' })).body.toolkit.length, 1);
  }
  const w = world({ now: NOW, sessions: [sale('cs_1', 200, OLD)] }), again = await buy(w, 'obeloro', 'fees'); assert.equal(again.code, 409); assert.equal(again.body.covered, true);      // they have it: don't sell it twice
  const over = world({ now: NOW, sessions: [sale('cs_1', 370, OLD)] }); assert.equal((await save(over, FIRM_KEY, 'billing')).code, 402); assert.equal((await buy(over, 'obeloro', 'fees')).code, 200);
});

test('nobody is sold twice, and one product never stands in the way of the other', async () => {
  const w = (...l) => world({ now: NOW, sessions: l }), coming = { payment_status: 'unpaid' };
  assert.equal((await buy(w(sale('a', 5, FEES)), 'obeloro', 'year')).code, 409); assert.equal((await buy(w(sale('a', 5, FEES)), 'support_file', 'track')).code, 200); assert.equal((await buy(w(sale('a', 5, STRAT)), 'obeloro', 'fees')).code, 200);
  assert.equal((await buy(w(sale('a', 1, FEES, coming)), 'obeloro', 'fees')).code, 409); assert.equal((await buy(w(sale('a', 1, FEES, coming)), 'support_file', 'track')).code, 200); assert.equal((await buy(w(sale('a', 1, OLD, coming)), 'obeloro', 'fees')).code, 409);
  assert.equal((await buy(w(sale('a', 340, FEES)), 'obeloro', 'account')).code, 200);
});

test('a renewal carries on only what both purchases cover', () => {
  const st = (l) => toolkitPurchases(l, sec).map((p) => [p.id, Math.round((p.until - sec) / DAY), p.carried.join(), p.renewed]), near = (x, n) => assert.ok(Math.abs(x - n) <= 1, `${x} ${n}`);
  const other = st([sale('s', 350, STRAT), sale('f', 0, renew(FEES))]); near(other[1][1], 365); assert.equal(other[0][3], false);                // never across products
  const same = st([sale('f', 350, FEES), sale('g', 0, renew(FEES))]); near(same[1][1], 380); assert.equal(same[0][3], true);
  const old = st([sale('o', 350, OLD), sale('f', 0, renew(FEES))]); near(old[1][1], 380); assert.deepEqual(old[0].slice(2), ['fees', false]);       // their old one still covers the strategy to its end
  const two = st([sale('o', 350, OLD), sale('f', 1, renew(FEES)), sale('s', 0, renew(STRAT))]); near(two[2][1], 380); assert.deepEqual(two[0].slice(2), ['strategy,fees', true]);
});

test('each account page shows what its own tools need, and every payment', async () => {
  const w = world({ now: NOW, sessions: [sale('cs_f', 340, FEES), sale('cs_s', 5, STRAT)] }), ob = (await call(account, w, { method: 'GET' })).body, og = (await call(account, w, { method: 'GET', at: OG })).body;
  assert.deepEqual([ob.toolkit.length, ob.toolkit[0].covers, !!ob.renewable, ob.covered], [1, ['fees'], true, false]); assert.deepEqual([og.toolkit.length, og.toolkit[0].covers, og.renewable, og.covered], [1, ['strategy'], null, true]);
  assert.deepEqual(ob.payments.map((p) => p.what), ['Adviser toolkit, 12 months', 'Obeloro toolkit, 12 months']); assert.deepEqual(og.payments, ob.payments);
  const part = async (at, l, open = true) => { const b = (await call(account, world({ now: NOW, sessions: l }), { method: 'GET', at, ...(open ? {} : { env: ENV }) })).body; return [!!b.renewable, b.renews_part || false]; };          // a toolkit from before the split: each site renews its own half, and says so
  for (const at of [OB, OG]) assert.deepEqual(await part(at, [sale('o', 340, OLD)]), [true, true], at); assert.deepEqual(await part(OG, [sale('o', 340, OLD)], false), [true, false]); assert.deepEqual(await part(OB, [sale('f', 340, FEES)]), [true, false]); assert.deepEqual(await part(OG, [sale('o', 340, OLD), sale('f', 1, renew(FEES))]), [true, false]);
  const add = (at, s) => call(account, world({ now: NOW, sessions: s }), { at, body: { action: 'add', person: 'ann@firm.com' } }); assert.equal((await add(OB, [sale('a', 1, STRAT)])).code, 402); assert.match((await add(OG, [sale('a', 1, FEES)])).body.error, /Adviser toolkit/); assert.equal((await add(OB, [sale('a', 1, FEES)])).code, 200);
});

test('every email says which site it is from and links there', async () => {
  const w = world({ now: NOW, sessions: [sale('cs_f', 0, FEES)] }), w2 = world({ now: NOW }); w2.tables.accounts.push({ email: 'pat@firm.com', created_at: new Date(NOW).toISOString() });
  await call(account, w, { body: { action: 'hello' } }); await call(account, w, { body: { action: 'add', person: 'ann@firm.com' } });
  await call(signin, w, { body: { email: 'pat@firm.com', page: 'fees' }, fetchImpl: async (u, o) => (String(u).includes('generate_link') ? { ok: true, json: async () => ({ hashed_token: 'x'.repeat(30), email_otp: '12345678' }) } : w.fetch(u, o)) });
  await call(lead, w, { body: { email: 'pat@firm.com', notes: 'hi', source: 'obeloro-contact' } });
  await announceSale({ env: OPEN, fetchImpl: w.fetch, event: { type: 'checkout.session.completed', data: { object: sale('cs_f', 0, FEES) } } });
  await announceChange({ env: OPEN, fetchImpl: w.fetch, event: { type: 'charge.refunded', data: { object: { id: 'ch', amount_refunded: 49500, currency: 'usd', refunded: true, metadata: { ...FEES, email: 'pat@firm.com' } } } } });
  const mine = w.sent.filter((m) => /firm\.com/.test(m.to)); assert.equal(mine.length, 6, mine.map((m) => m.subject).join('|'));
  for (const m of mine) { assert.equal(m.from, 'Obeloro <noreply@overfitguard.com>', m.subject); assert.ok(m.html.includes('Obeloro is run by Overfitguard, LLC'), m.subject); assert.ok(!/https:\/\/www\.overfitguard\.com/.test(m.text + m.html), m.subject); assert.ok(!/one strategy|backtest/i.test(m.text), m.subject); }
  assert.ok(mine.some((m) => /is your Obeloro sign-in code/.test(m.subject) && m.text.includes('https://www.obeloro.com/account#signin='))); assert.ok(mine.some((m) => /for the Obeloro toolkit/.test(m.text))); assert.ok(w.sent.some((m) => /New sale: Obeloro toolkit/.test(m.subject))); assert.ok(w.sent.some((m) => /New Obeloro question/.test(m.text)));
  await call(account, w2, { body: { action: 'delete', confirm: 'pat@firm.com' } }); assert.match(w2.sent.at(-1).text, /gone on both/);
});

test('OverfitGuard\u2019s emails name the fee tools until the switch, and not after', () => {
  const fee = /fee (check|billing|tools)|fees and make|year of fees/i; assert.match(L.accountCreated().text, fee); assert.doesNotMatch(L.accountCreated({ open: true }).text, fee); assert.match(L.personAdded({ owner: 'a@b.co' }).text, fee); assert.doesNotMatch(L.personAdded({ owner: 'a@b.co', open: true }).text, fee);
  const t = L.toolkitPurchase({ id: 'x', amount: '$495.00', created: sec, until: sec, email: 'a@b.co', covers: ['strategy'] }).text; assert.match(t, /separate purchase, at www\.obeloro\.com/); assert.doesNotMatch(t, /overfitguard\.com\/fee/);
});

test('reminders: the right product, and both when an old toolkit ends', () => {
  const due = (sessions, open = true) => dueToolkit({ sessions, nowSec: sec, open });
  const f = due([sale('f', 345, FEES)])[0]; assert.match(f.subject, /Your Obeloro toolkit ends/); assert.match(f.text, /obeloro\.com\/account#buy/); assert.equal(f.from, BRANDS.obeloro.from); const s = due([sale('s', 345, STRAT)])[0]; assert.match(s.subject, /Adviser toolkit/); assert.doesNotMatch(s.text, /fee/i);
  const both = due([sale('o', 345, OLD)])[0].text; assert.match(both, /two separate toolkits/); assert.match(both, /www\.obeloro\.com\/account#buy/); assert.match(both, /www\.overfitguard\.com\/account#buy/); assert.doesNotMatch(due([sale('o', 345, OLD)], false)[0].text, /obeloro/i);
  assert.equal(due([sale('o', 345, OLD), sale('f', 1, renew(FEES))]).length, 1); assert.match(due([sale('o', 345, OLD), sale('s', 1, renew(STRAT))])[0].subject, /Your Obeloro toolkit ends/); assert.equal(due([sale('o', 345, OLD), sale('s', 1, renew(STRAT)), sale('f', 1, renew(FEES))]).length, 0);
  assert.equal(due([sale('f', 345, FEES), sale('g', 20, FEES)]).length, 0); assert.equal(due([sale('o', 345, OLD), sale('f', 1, renew(FEES), { payment_status: 'unpaid' })]).filter((d) => /Obeloro/.test(d.subject)).length, 0);
  const q = (open) => dueQuarterly({ accounts: [{ email: 'a@b.co', remind_quarterly: true }], nowSec: Date.UTC(2027, 3, 3) / 1000, secret: 'k', open })[0]; assert.match(q(true).text, /obeloro\.com\/fee-check/); assert.doesNotMatch(q(false).text, /obeloro/); assert.equal(q(true).key, q(false).key);
});

test('free access can be for one site once Obeloro is open', async () => {
  const give = async (env, b) => { const w = world({ now: NOW }); await call(admin, w, { at: OG, env, email: 'support@overfitguard.com', body: { action: 'grant', email: 'f@f.co', months: 3, ...b } }); return w.tables.toolkit_grants[0]?.note; };
  assert.equal(await give(OPEN, { product: 'obeloro', note: 'trial' }), '[obeloro] trial'); assert.equal(await give(OPEN, { note: 'trial' }), 'trial'); assert.equal(await give(ENV, { product: 'obeloro', note: 'trial' }), 'trial'); assert.equal(await give(OPEN, { product: 'constructor', note: '[obeloro] x' }), 'obeloro] x');
  assert.deepEqual(['[obeloro] a', '[overfitguard]', 'a [obeloro]', null].map((n) => grantCovers(n).join()), ['fees', 'strategy', 'strategy,fees', 'strategy,fees']); assert.equal(grantNote('', 'obeloro'), '[obeloro] ');
});

test('an Obeloro purchase never gives Pro, and the owner sees what was sold', () => {
  const o = sale('a', 1, { ...FEES, email: 'pat@firm.com' }), e = { type: 'checkout.session.completed', data: { object: o } }; assert.equal(entitlementFromStripeEvent(e), null); assert.equal(subjectFromEvent(e), null); assert.equal(decideEntitlement({ purchases: [o], nowSec: sec }).pro, false);
  const [r] = customerRows([o], sec); assert.equal(r.what, 'Obeloro toolkit'); assert.equal(r.state, 'active'); assert.deepEqual(coversOf({ plan: 'obeloro', covers: 'strategy' }), ['fees']);
});

test('a seal made on Obeloro names it, is ours, and the older wording stays as it was', async () => {
  const w = world({ now: NOW, sessions: [sale('cs', 5, OLD)] }), a = (await save(w, FIRM_KEY, 'fees')).body, b = (await save(w, FIRM_KEY, 'fees', OG)).body; assert.equal(a.seal.v, 2); assert.match(a.seal.scope, /^Overfitguard, LLC, which runs Obeloro, received/); assert.equal(b.seal.v, 1); assert.equal(b.seal.scope, SEAL_SCOPE[1]);
  for (const at of [OB, OG]) for (const s of [a, b]) assert.equal((await call(seal, w, { at, method: 'GET', query: { id: s.seal.id } })).body.valid, true);
  assert.match(SEAL_SCOPE[1], /^OverfitGuard received this fingerprint on the stated date\. A file that matches it existed then and has not changed since\. OverfitGuard did not receive the file and has not checked the data, the results or the disclosures in it\. It is not an audit, an attestation by an accountant, a performance verification or an endorsement, and it must not be advertised as one\. It is not a substitute for the advice of an attorney\.$/);
});

test('visits are counted apart, and a missing page answers 404 in our own words', async () => {
  const w = world({ now: NOW }); await call(visit, w, { body: { page: '/pricing', source: 'www.overfitguard.com', first: true } }); await call(visit, w, { at: OG, body: { page: '/pricing', source: 'obeloro.com' } }); assert.deepEqual(w.tables.page_views.map((v) => [v.page, v.source]), [['obeloro.com/pricing', ''], ['/pricing', '']]);
  const r = { setHeader() {}, status(c) { this.code = c; return this; }, send(b) { this.b = b; return this; } }; notFound({}, r, { root: '/nowhere' }); assert.equal(r.code, 404); assert.match(r.b, /Page not found/);
});
