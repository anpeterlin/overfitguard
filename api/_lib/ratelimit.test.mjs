// Abuse limits for the public write endpoints: decision logic, the PostgREST count query, and the
// handler wiring (429 for leads, silent drop for client errors, fail-open when counting fails).
import test from 'node:test';
import assert from 'node:assert/strict';
import { countRecent, leadDecision, LEAD_LIMITS, CLIENT_ERROR_LIMIT } from './ratelimit.mjs';
import leadHandler from '../lead.mjs';
import logHandler from '../log-client-error.mjs';

const ENV = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'svc' };
function mockRes() {
  const r = { statusCode: 200, body: undefined };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

test('leadDecision: per-email and global ceilings refuse; notify stops before the breaker', () => {
  assert.deepEqual(leadDecision({ sameEmail: 0, total: 0 }), { allow: true, notify: true });
  assert.deepEqual(leadDecision({ sameEmail: LEAD_LIMITS.perEmailPerHour, total: 0 }), { allow: false, notify: false });
  assert.deepEqual(leadDecision({ sameEmail: 0, total: LEAD_LIMITS.notifyPerHour }), { allow: true, notify: false });
  assert.deepEqual(leadDecision({ sameEmail: 0, total: LEAD_LIMITS.globalPerHour }), { allow: false, notify: false });
});

test('leadDecision: unknown counts (lookup failed) never block', () => {
  assert.deepEqual(leadDecision({ sameEmail: null, total: null }), { allow: true, notify: true });
});

test('countRecent: HEAD with exact count, created_at window and eq filters; parses content-range', async () => {
  let seen;
  const fetchImpl = async (u, opts) => { seen = { u, opts }; return { ok: true, headers: { get: () => '0-0/7' } }; };
  const n = await countRecent({ url: 'https://x.supabase.co/', serviceKey: 'svc', table: 'leads', minutes: 60, eq: { email: 'a+b@c.com' }, fetchImpl, now: Date.parse('2026-12-21T12:00:00Z') });
  assert.equal(n, 7);
  assert.equal(seen.opts.method, 'HEAD');
  assert.equal(seen.opts.headers.Prefer, 'count=exact');
  const q = new URL(seen.u).searchParams;
  assert.equal(q.get('created_at'), 'gte.2026-12-21T11:00:00.000Z');
  assert.equal(q.get('email'), 'eq.a+b@c.com');
});

test('countRecent: returns null (fail open) on HTTP error, missing header, or thrown fetch', async () => {
  assert.equal(await countRecent({ url: 'u', serviceKey: 'k', table: 't', minutes: 1, fetchImpl: async () => ({ ok: false }) }), null);
  assert.equal(await countRecent({ url: 'u', serviceKey: 'k', table: 't', minutes: 1, fetchImpl: async () => ({ ok: true, headers: { get: () => null } }) }), null);
  assert.equal(await countRecent({ url: 'u', serviceKey: 'k', table: 't', minutes: 1, fetchImpl: async () => { throw new Error('net'); } }), null);
});

test('lead handler: 429 rate_limited and nothing stored once the same email hits the limit', async () => {
  let inserted = false, notified = false;
  const res = mockRes();
  await leadHandler({ method: 'POST' }, res, {
    env: ENV, body: { email: 'a@b.com' },
    count: async ({ eq }) => (eq ? LEAD_LIMITS.perEmailPerHour : 0),
    insert: async () => { inserted = true; }, notify: async () => { notified = true; },
  });
  assert.equal(res.statusCode, 429);
  assert.deepEqual(res.body, { error: 'rate_limited' });
  assert.equal(inserted, false); assert.equal(notified, false);
});

test('lead handler: above the alert threshold the lead is stored but no email is sent', async () => {
  let inserted = false, notified = false;
  const res = mockRes();
  await leadHandler({ method: 'POST' }, res, {
    env: ENV, body: { email: 'a@b.com' },
    count: async ({ eq }) => (eq ? 0 : LEAD_LIMITS.notifyPerHour),
    insert: async () => { inserted = true; }, notify: async () => { notified = true; },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(inserted, true); assert.equal(notified, false);
});

test('lead handler: a failed count lookup still stores and notifies (fail open)', async () => {
  let inserted = false, notified = false;
  const res = mockRes();
  await leadHandler({ method: 'POST' }, res, {
    env: ENV, body: { email: 'a@b.com' }, count: async () => null,
    insert: async () => { inserted = true; }, notify: async () => { notified = true; },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(inserted, true); assert.equal(notified, true);
});

test('log-client-error: drops silently (204, no insert) past the flood ceiling', async () => {
  let inserted = false;
  const res = mockRes();
  await logHandler({ method: 'POST' }, res, {
    env: ENV, body: { message: 'boom' }, count: async () => CLIENT_ERROR_LIMIT.per10Min,
    insert: async () => { inserted = true; },
  });
  assert.equal(res.statusCode, 204);
  assert.equal(inserted, false);
});
