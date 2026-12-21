// Tests for the lead-capture lib and the POST /api/lead handler.
// Run: node --test api/_lib/lead.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeLeadPayload, isValidEmail, insertLead, leadNotifyText, notifyLead } from './lead.mjs';
import handler from '../lead.mjs';

// --- a minimal res double -------------------------------------------------
function mkRes() {
  return {
    statusCode: null, body: undefined, ended: false,
    status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; },
    end() { this.ended = true; return this; },
  };
}

// --- sanitizeLeadPayload --------------------------------------------------
test('sanitize: a full valid payload yields a clean row', () => {
  const d = sanitizeLeadPayload({
    name: ' Jane Quant ', email: 'Jane@Fund.COM', firm: 'Quant Capital',
    strategy: 'Trend', aum_stage: '5m_25m', timeline: 'raising_now',
    notes: 'Raising a first SMA.', page_url: 'https://www.overfitguard.com/for-managers',
  });
  assert.ok(d.row, 'row present');
  assert.equal(d.row.email, 'jane@fund.com', 'email trimmed + lowercased');
  assert.equal(d.row.name, 'Jane Quant');
  assert.equal(d.row.aum_stage, '5m_25m');
  assert.equal(d.row.timeline, 'raising_now');
  assert.equal(d.row.source, 'for-managers', 'source defaults');
});

test('sanitize: missing or malformed email is rejected', () => {
  assert.equal(sanitizeLeadPayload({ name: 'x' }).error, 'invalid_email');
  assert.equal(sanitizeLeadPayload({ email: 'not-an-email' }).error, 'invalid_email');
  assert.equal(sanitizeLeadPayload({ email: 'a@b' }).error, 'invalid_email');
  assert.equal(sanitizeLeadPayload({ email: 'a b@c.com' }).error, 'invalid_email');
});

test('sanitize: honeypot tripped => spam, nothing stored', () => {
  const d = sanitizeLeadPayload({ email: 'real@fund.com', company_website: 'http://bot.example' });
  assert.deepEqual(d, { spam: true });
  assert.equal(sanitizeLeadPayload({ email: 'real@fund.com', hp: 'x' }).spam, true);
});

test('sanitize: select fields are allow-listed; junk becomes null', () => {
  const d = sanitizeLeadPayload({ email: 'a@b.com', aum_stage: 'DROP TABLE', timeline: 'whenever' });
  assert.equal(d.row.aum_stage, null);
  assert.equal(d.row.timeline, null);
});

test('sanitize: free-text fields are length-capped', () => {
  const d = sanitizeLeadPayload({ email: 'a@b.com', notes: 'x'.repeat(5000), name: 'y'.repeat(500) });
  assert.equal(d.row.notes.length, 2000);
  assert.equal(d.row.name.length, 120);
});

test('isValidEmail', () => {
  assert.equal(isValidEmail('a@b.com'), true);
  assert.equal(isValidEmail('nope'), false);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail(null), false);
});

// --- insertLead -----------------------------------------------------------
test('insertLead: posts to PostgREST with service-key headers', async () => {
  let captured = null;
  const fetchImpl = async (u, opts) => { captured = { u, opts }; return { ok: true }; };
  const ok = await insertLead({ url: 'https://x.supabase.co/', serviceKey: 'svc', row: { email: 'a@b.com' }, fetchImpl });
  assert.equal(ok, true);
  assert.equal(captured.u, 'https://x.supabase.co/rest/v1/leads');
  assert.equal(captured.opts.method, 'POST');
  assert.equal(captured.opts.headers.apikey, 'svc');
  assert.equal(captured.opts.headers.Authorization, 'Bearer svc');
  assert.match(captured.opts.body, /a@b\.com/);
});

test('insertLead: throws on non-ok response and on missing config', async () => {
  const fetchImpl = async () => ({ ok: false, status: 500 });
  await assert.rejects(() => insertLead({ url: 'u', serviceKey: 'k', row: { email: 'a@b.com' }, fetchImpl }), /insert failed: 500/);
  await assert.rejects(() => insertLead({ row: { email: 'a@b.com' } }), /requires url and serviceKey/);
});

// --- notifyLead (best-effort) --------------------------------------------
test('notifyLead: no key => no-op false; never throws', async () => {
  assert.equal(await notifyLead({ env: {}, row: { email: 'a@b.com' } }), false);
  const boom = async () => { throw new Error('network'); };
  assert.equal(await notifyLead({ env: { RESEND_API_KEY: 'k' }, row: { email: 'a@b.com' }, fetchImpl: boom }), false);
});

test('notifyLead: with key, posts to Resend and returns true', async () => {
  let captured = null;
  const fetchImpl = async (u, opts) => { captured = { u, opts }; return { ok: true }; };
  const ok = await notifyLead({ env: { RESEND_API_KEY: 'k' }, row: { email: 'a@b.com', firm: 'Quant Capital' }, fetchImpl });
  assert.equal(ok, true);
  assert.equal(captured.u, 'https://api.resend.com/emails');
  assert.match(captured.opts.headers.Authorization, /Bearer k/);
  assert.match(captured.opts.body, /Quant Capital/);
});

test('leadNotifyText: includes supplied fields, omits empty ones', () => {
  const t = leadNotifyText({ name: 'Jane', email: 'a@b.com', firm: 'QC', notes: 'hi' });
  assert.match(t, /Name: Jane/);
  assert.match(t, /Email: a@b\.com/);
  assert.match(t, /Notes:\nhi/);
  assert.doesNotMatch(t, /Strategy:/);
});

// --- handler --------------------------------------------------------------
const ENV = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'svc' };

test('handler: rejects non-POST', async () => {
  const res = mkRes();
  await handler({ method: 'GET' }, res, {});
  assert.equal(res.statusCode, 405);
});

test('handler: bad body => 400', async () => {
  const res = mkRes();
  await handler({ method: 'POST' }, res, { env: ENV, body: null });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'bad_request');
});

test('handler: invalid email => 400 invalid_email, no insert', async () => {
  const res = mkRes();
  let inserted = false;
  await handler({ method: 'POST' }, res, { env: ENV, body: { email: 'nope' }, insert: async () => { inserted = true; } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'invalid_email');
  assert.equal(inserted, false);
});

test('handler: honeypot => 200 and nothing stored', async () => {
  const res = mkRes();
  let inserted = false;
  await handler({ method: 'POST' }, res, { env: ENV, body: { email: 'a@b.com', company_website: 'bot' }, insert: async () => { inserted = true; } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(inserted, false);
});

test('handler: not configured (no supabase env) => 503', async () => {
  const res = mkRes();
  await handler({ method: 'POST' }, res, { env: {}, body: { email: 'a@b.com' } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, 'not_configured');
});

test('handler: happy path inserts, notifies, returns 200', async () => {
  const res = mkRes();
  let insertedRow = null, notified = false;
  await handler({ method: 'POST' }, res, {
    env: ENV,
    body: { email: 'a@b.com', firm: 'QC', aum_stage: '5m_25m' },
    count: async () => 0, insert: async ({ row }) => { insertedRow = row; },
    notify: async () => { notified = true; },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(insertedRow.email, 'a@b.com');
  assert.equal(insertedRow.aum_stage, '5m_25m');
  assert.equal(notified, true);
});

test('handler: store failure => 502 (client can retry)', async () => {
  const res = mkRes();
  await handler({ method: 'POST' }, res, {
    env: ENV, body: { email: 'a@b.com' },
    count: async () => 0, insert: async () => { throw new Error('db down'); },
  });
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'store_failed');
});

test('handler: a notify failure does not fail the request', async () => {
  const res = mkRes();
  await handler({ method: 'POST' }, res, {
    env: ENV, body: { email: 'a@b.com' },
    count: async () => 0, insert: async () => {},
    notify: async () => { throw new Error('email down'); },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
});
