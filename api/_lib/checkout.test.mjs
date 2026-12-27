// Tests for /api/checkout — both the signed-in path and the pay-first (unauthenticated email) path.
// Run: node --test api/_lib/checkout.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import checkout from '../checkout.mjs';

// Stripe knows nobody here, and no other payment page is open. api/_lib/fixes.test.mjs covers the rest.
const handler = (req, res, deps = {}) => checkout(req, res, { customers: async () => [], oneOpen: async ({ session }) => session, ...deps });

const mockRes = () => ({
  statusCode: 0, body: null, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
});

const ENV = {
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_PRICE_PRO_ANNUAL: 'price_annual',
  STRIPE_PRICE_PRO_MONTHLY: 'price_monthly',
  STRIPE_PRICE_TEAM: 'price_team',
};

// A createSession stub that records what it was called with and returns a fake Checkout URL.
function captureSession() {
  const calls = [];
  const createSession = async (args) => { calls.push(args); return { id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }; };
  return { calls, createSession };
}

test('checkout: 405 on non-POST', async () => {
  const res = mockRes();
  await handler({ method: 'GET', headers: {} }, res, { env: ENV });
  assert.equal(res.statusCode, 405);
});

test('signed-in path: uses the JWT email verbatim and returns the checkout url', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer tok', origin: 'https://www.overfitguard.com' }, body: { plan: 'pro_annual' } },
    res,
    { env: ENV, verify: async () => ({ email: 'Owner@Fund.com' }), createSession },
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, 'https://checkout.stripe.test/cs_1');
  assert.equal(calls[0].email, 'Owner@Fund.com');        // signed-in email passes through unchanged
  assert.equal(calls[0].priceId, 'price_annual');
  assert.equal(calls[0].plan, 'pro');
});

test('pay-first path: no auth, body email is accepted (lowercased) and drives checkout', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { origin: 'https://www.overfitguard.com' }, body: { plan: 'pro_monthly', email: 'Buyer@Fund.com' } },
    res,
    { env: ENV, createSession },
  );
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].email, 'buyer@fund.com');        // body email lowercased for consistent keying
  assert.equal(calls[0].priceId, 'price_monthly');       // plan mapping honored
});

test('signed-in email wins over any body email (no account can buy for a different address)', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer tok' }, body: { email: 'attacker@evil.com' } },
    res,
    { env: ENV, verify: async () => ({ email: 'real@fund.com' }), createSession },
  );
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].email, 'real@fund.com');
});

test('pay-first: a malformed or missing email is rejected with 401 (no checkout created)', async () => {
  for (const body of [{ plan: 'pro_annual' }, { email: 'not-an-email' }, { email: '  ' }, {}]) {
    const { calls, createSession } = captureSession();
    const res = mockRes();
    await handler({ method: 'POST', headers: {}, body }, res, { env: ENV, createSession });
    assert.equal(res.statusCode, 401, `expected 401 for body ${JSON.stringify(body)}`);
    assert.equal(calls.length, 0, 'no checkout session should be created');
  }
});

test('an expired/invalid token with no body email falls through to 401, not a crash', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer bad' }, body: {} },
    res,
    { env: ENV, verify: async () => { throw new Error('jwt expired'); }, createSession },
  );
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('a valid email but unconfigured Stripe returns 503, not 200', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: {}, body: { email: 'buyer@fund.com' } },
    res,
    { env: { /* no STRIPE_SECRET_KEY / price */ }, createSession },
  );
  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 0);
});

test('team plan maps to the team price and tier', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: {}, body: { plan: 'team', email: 'ops@fund.com' } },
    res,
    { env: ENV, createSession },
  );
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].priceId, 'price_team');
  assert.equal(calls[0].plan, 'team');
});

// ---- return-URL origin allowlist: a forged Origin must not turn Stripe into an open redirect ----
import { baseUrlFrom, isOwnOrigin } from './baseurl.mjs';

test('baseurl: only our own hosts are honored as the Stripe return origin', () => {
  for (const ok of ['https://www.overfitguard.com', 'https://overfitguard.com', 'https://WWW.overfitguard.com/',
    'https://overfitguard-git-claude-x-over-fit-guard.vercel.app', 'https://overfitguard-abc123-over-fit-guard.vercel.app',
    'http://localhost:3000', 'http://127.0.0.1:8099']) assert.equal(isOwnOrigin(ok), true, ok);
  for (const bad of ['https://evil.example', 'https://overfitguard.com.evil.example', 'https://evil-overfitguard.com',
    'http://www.overfitguard.com', 'https://x.vercel.app', 'https://evil-over-fit-guard.vercel.app.evil.example',
    'javascript:alert(1)', '', null, undefined]) assert.equal(isOwnOrigin(bad), false, String(bad));
  assert.equal(baseUrlFrom({ headers: { origin: 'https://evil.example' } }, {}), 'https://www.overfitguard.com');
  assert.equal(baseUrlFrom({ headers: { origin: 'https://evil.example' } }, { APP_URL: 'https://overfitguard.com/' }), 'https://overfitguard.com');
  assert.equal(baseUrlFrom({ headers: {} }, { APP_URL: 'javascript:alert(1)' }), 'https://www.overfitguard.com');
  assert.equal(baseUrlFrom({ headers: { origin: 'https://overfitguard.com' } }, {}), 'https://overfitguard.com');
});

test('pay-first checkout with a forged Origin still returns the buyer to overfitguard.com', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { origin: 'https://evil.example' }, body: { email: 'buyer@fund.com' } },
    res,
    { env: ENV, createSession },
  );
  assert.equal(res.statusCode, 200);
  assert.match(calls[0].successUrl, /^https:\/\/www\.overfitguard\.com\/web\/\?checkout=success/);
  assert.match(calls[0].cancelUrl, /^https:\/\/www\.overfitguard\.com\/web\/\?checkout=cancel$/);
});

test('someone who already has Pro is not sold a second subscription', async () => {
  const buy = async (store) => {
    const { calls, createSession } = captureSession(); const res = mockRes();
    await handler({ method: 'POST', headers: {}, body: { email: 'Member@Fund.com' } }, res, { env: ENV, createSession, store });
    return [res.statusCode, res.body.error, calls.length];
  };
  assert.deepEqual(await buy({ get: async (e) => ({ pro: e === 'member@fund.com' }) }), [409, 'sign_in_first', 0]);
  assert.deepEqual(await buy({ get: async () => ({ pro: false }) }), [200, undefined, 1]);
  assert.deepEqual(await buy({ get: async () => { throw new Error('db down'); } }), [200, undefined, 1]);   // never block a sale on our outage
});
