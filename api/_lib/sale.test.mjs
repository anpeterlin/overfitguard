// The emails sent when someone pays. Run: node --test api/_lib/sale.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import webhook from '../stripe-webhook.mjs';
import { announceSale, ownerEmail, saleFromEvent, welcomeEmail } from './sale.mjs';
import { MemoryStore } from './store.mjs';

const session = (x = {}) => ({ type: 'checkout.session.completed', data: { object: {
  id: 'cs_1', mode: 'payment', payment_status: 'paid', amount_total: 75000, currency: 'usd', payment_intent: 'pi_1', created: 1797900000,
  customer_details: { email: 'ann@fund.com', name: 'Ann Lee', business_name: 'Lee <Capital>\r\nBcc: x@y.com' }, metadata: { offer: 'manager_verification_founding', plan: 'pro' }, ...x } } });
const mailer = (status = () => 200) => { const sent = []; return { sent, fetchImpl: async (u, o) => { sent.push({ key: o.headers['Idempotency-Key'], ...JSON.parse(o.body) }); const s = status(sent.length); return { ok: s < 400, status: s }; } }; };
const env = { RESEND_API_KEY: 're_x' }, wait = async () => {};

test('a verification sale tells the owner who to contact and gives the buyer the next steps', async () => {
  const m = mailer();
  assert.deepEqual(await announceSale({ env, event: session(), fetchImpl: m.fetchImpl, wait }), { sent: 2, failed: 0 });
  const [owner, buyer] = m.sent;
  assert.equal(owner.to, 'support@overfitguard.com'); assert.equal(owner.reply_to, 'ann@fund.com');
  assert.match(owner.subject, /^New sale: Manager Verification, \$750\.00 \(Lee <Capital> Bcc: x@y\.com\)$/);   // one line: no header tricks
  assert.match(owner.text, /within 5 business days/); assert.match(owner.text, /payments\/pi_1/);
  assert.equal(buyer.to, 'ann@fund.com');
  for (const p of [buyer.text, buyer.html]) for (const need of ['Reply to this email with', 'no calls to schedule', 'within 5 business days', '/web/?signin=1', '12 months of Pro', 'refund.html', '$750.00', 'Ann Lee']) assert.ok(p.includes(need), need);
  assert.deepEqual(m.sent.map((x) => x.key), ['sale-owner-cs_1', 'sale-welcome-cs_1']);
});

test('a Pro sale only tells the owner; unpaid checkouts and other events send nothing', async () => {
  const m = mailer(), go = (event, e = env) => announceSale({ env: e, event, fetchImpl: m.fetchImpl, wait });
  await go(session({ mode: 'subscription', metadata: { plan: 'pro' } }));
  assert.equal(m.sent.length, 1); assert.match(m.sent[0].subject, /Pro plan/); assert.match(m.sent[0].text, /Nothing to do/);
  for (const e of [session({ payment_status: 'unpaid', mode: 'subscription' }), { type: 'charge.refunded', data: { object: {} } }, {}, null]) assert.deepEqual(await go(e), { sent: 0, failed: 0 });
  assert.deepEqual(await go(session(), {}), { sent: 0, failed: 0 });
  assert.equal(m.sent.length, 1);
});

test('email trouble is retried and never blocks access', async () => {
  const flaky = mailer((n) => (n <= 2 ? 500 : 200));
  assert.equal((await announceSale({ env, event: session(), fetchImpl: flaky.fetchImpl, wait })).sent, 2);
  const err = console.error; console.error = () => {};
  try { assert.equal((await announceSale({ env, event: session(), fetchImpl: async () => { throw new Error('down'); }, wait })).sent, 0); } finally { console.error = err; }
  // through the real webhook, with a real signature
  const secret = 'whsec_t', rawBody = JSON.stringify(session()), t = Math.floor(Date.now() / 1000), store = new MemoryStore(), seen = [];
  const sig = `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;
  const res = { status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await webhook({ method: 'POST', headers: { 'stripe-signature': sig } }, res, { env: { STRIPE_WEBHOOK_SECRET: secret }, rawBody, store, wait,
    announce: async ({ event }) => { seen.push(event.type); }, lookup: async () => ({ email: 'ann@fund.com', pro: true, plan: 'pro', status: 'active', until: null }) });
  assert.equal(res.code, 200); assert.equal((await store.get('ann@fund.com')).pro, true); assert.deepEqual(seen, ['checkout.session.completed']);
});

test('what a buyer types is escaped; missing details still read well', () => {
  const s = saleFromEvent(session({ customer_details: { email: 'a@b.co', name: '<img src=x>' } }));
  assert.doesNotMatch(welcomeEmail(s).html, /<img/);
  const bare = saleFromEvent(session({ customer_details: { email: 'a@b.co' } }));
  assert.doesNotMatch(welcomeEmail(bare).text + ownerEmail(bare).text, /undefined|null/);
});

test('a firm is never greeted as if it were a person', () => {
  const firm = saleFromEvent(session({ customer_details: { email: 'a@b.co', name: 'Lee Advisers LLC', business_name: 'Lee Advisers LLC' } })); assert.equal(firm.name, ''); assert.equal(firm.firm, 'Lee Advisers LLC'); assert.match(welcomeEmail(firm).text, /Hello,/);
  assert.equal(saleFromEvent(session({ customer_details: { email: 'a@b.co', name: 'Lee Advisers LLC' }, collected_information: { business_name: 'Lee Advisers LLC', individual_name: 'Pat Lee' } })).name, 'Pat Lee');
});
