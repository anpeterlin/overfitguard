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

test('signed out: nothing is sold and nothing is said about the address', async () => {
  for (const [body, want] of [[{ plan: 'pro_monthly', email: 'Buyer@Fund.com' }, [409, 'sign_in_first']], [{ email: 'not-an-email' }, [409, 'sign_in_first']], [{ plan: 'pro_annual' }, [401, 'unauthenticated']], [{}, [401, 'unauthenticated']]]) {
    const { calls, createSession } = captureSession(), res = mockRes(), store = { get: async () => assert.fail('no lookup for a stranger') };
    await handler({ method: 'POST', headers: { authorization: 'Bearer old' }, body }, res, { env: ENV, verify: async () => null, createSession, store });
    assert.deepEqual([res.statusCode, res.body.error], want); assert.equal(calls.length, 0);
  }
  const res = mockRes(); await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: {} }, res, { env: ENV, verify: async () => { throw new Error('sign-in service away'); } }); assert.equal(res.statusCode, 503);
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

test('a valid email but unconfigured Stripe returns 503, not 200', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { authorization: 'Bearer t' }, body: {} },
    res,
    { verify: async () => ({ email: 'buyer@fund.com' }), env: { /* no STRIPE_SECRET_KEY / price */ }, createSession },
  );
  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 0);
});

test('the Team plan is no longer sold: its seats were never built', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: {}, body: { plan: 'team', email: 'ops@fund.com' } },
    res,
    { env: ENV, createSession },
  );
  assert.equal(res.statusCode, 410);
  assert.equal(calls.length, 0);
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

test('checkout with a forged Origin still returns the buyer to overfitguard.com', async () => {
  const { calls, createSession } = captureSession();
  const res = mockRes();
  await handler(
    { method: 'POST', headers: { origin: 'https://evil.example', authorization: 'Bearer t' }, body: { plan: 'pro_monthly' } },
    res,
    { env: ENV, verify: async () => ({ email: 'buyer@fund.com' }), createSession },
  );
  assert.equal(res.statusCode, 200);
  assert.match(calls[0].successUrl, /^https:\/\/www\.overfitguard\.com\/web\/\?checkout=success/);
  assert.match(calls[0].cancelUrl, /^https:\/\/www\.overfitguard\.com\/web\/\?checkout=cancel$/);
});

test('someone who already has Pro is not sold a second subscription', async () => {
  const buy = async (store) => {
    const { calls, createSession } = captureSession(); const res = mockRes();
    await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: {} }, res, { env: ENV, verify: async () => ({ email: 'member@fund.com' }), createSession, store });
    return [res.statusCode, res.body.error, calls.length];
  };
  assert.deepEqual(await buy({ get: async (e) => ({ pro: e === 'member@fund.com' }) }), [409, 'already_pro', 0]);
  assert.deepEqual(await buy({ get: async () => ({ pro: false }) }), [200, undefined, 1]);
  assert.deepEqual(await buy({ get: async () => { throw new Error('db down'); } }), [200, undefined, 1]);   // never block a sale on our outage
});
