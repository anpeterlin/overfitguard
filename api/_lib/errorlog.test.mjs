// Tests for the client-error capture layer (sanitize + insert) and the /api/log-client-error handler.
// Run: node --test api/_lib/errorlog.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { insertClientError, sanitizeErrorPayload } from './errorlog.mjs';
import logHandler from '../log-client-error.mjs';

const mockRes = () => ({
  statusCode: 0, body: null, ended: false,
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
  end() { this.ended = true; return this; },
});

test('sanitizeErrorPayload: keeps allow-listed fields, maps aliases, caps length', () => {
  const row = sanitizeErrorPayload({
    message: 'boom', stack: 'at x', context: 'checkout',
    url: 'https://overfitguard.com/web/', ua: 'Mozilla/5.0', email: 'a@b.com', release: 'abc123',
    evil: 'DROP TABLE', returns: [1, 2, 3], // extra fields are dropped
  });
  assert.deepEqual(row, {
    message: 'boom', stack: 'at x', context: 'checkout',
    page_url: 'https://overfitguard.com/web/', user_agent: 'Mozilla/5.0', email: 'a@b.com', release: 'abc123',
  });
  // length caps
  const big = sanitizeErrorPayload({ message: 'x'.repeat(5000), stack: 'y'.repeat(20000) });
  assert.equal(big.message.length, 2000);
  assert.equal(big.stack.length, 8000);
});

test('sanitizeErrorPayload: returns null when there is no message and no stack', () => {
  assert.equal(sanitizeErrorPayload({ context: 'checkout', url: 'https://x' }), null);
  assert.equal(sanitizeErrorPayload({}), null);
  assert.equal(sanitizeErrorPayload(null), null);
});

test('insertClientError: POSTs to PostgREST with service headers, returns true', async () => {
  let captured = null;
  const fakeFetch = async (url, opts) => { captured = { url, opts }; return { ok: true, json: async () => ([]) }; };
  const ok = await insertClientError({
    url: 'https://proj.supabase.co/', serviceKey: 'svc_key', row: { message: 'boom' }, fetchImpl: fakeFetch,
  });
  assert.equal(ok, true);
  assert.equal(captured.url, 'https://proj.supabase.co/rest/v1/client_errors');
  assert.equal(captured.opts.method, 'POST');
  assert.equal(captured.opts.headers.apikey, 'svc_key');
  assert.equal(captured.opts.headers.Authorization, 'Bearer svc_key');
  assert.match(captured.opts.headers.Prefer, /return=minimal/);
  assert.match(captured.opts.body, /"message":"boom"/);
});

test('insertClientError: throws on API error and validates required args', async () => {
  const errFetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(insertClientError({ url: 'u', serviceKey: 'k', row: { message: 'x' }, fetchImpl: errFetch }), /supabase insert failed: 500/);
  await assert.rejects(insertClientError({ serviceKey: 'k', row: {} }), /url and serviceKey/);
  await assert.rejects(insertClientError({ url: 'u', serviceKey: 'k' }), /requires a row/);
});

test('log-client-error handler: valid report → 204 and inserts; GET → 405', async () => {
  let inserted = null;
  const insert = async (a) => { inserted = a.row; return true; };
  const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_KEY: 'svc' };

  const okRes = mockRes();
  await logHandler({ method: 'POST', headers: {} }, okRes, { env, insert, body: { message: 'boom', stack: 'at y', context: 'audit' } });
  assert.equal(okRes.statusCode, 204);
  assert.equal(inserted.message, 'boom');
  assert.equal(inserted.context, 'audit');

  const getRes = mockRes();
  await logHandler({ method: 'GET', headers: {} }, getRes, { env, insert });
  assert.equal(getRes.statusCode, 405);
});

test('log-client-error handler: empty/unconfigured/failing never throw, always 204', async () => {
  const env = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_KEY: 'svc' };
  // empty payload → 204, no insert
  let called = false;
  const insert = async () => { called = true; return true; };
  const emptyRes = mockRes();
  await logHandler({ method: 'POST', headers: {} }, emptyRes, { env, insert, body: { context: 'x' } });
  assert.equal(emptyRes.statusCode, 204);
  assert.equal(called, false);

  // unconfigured (no supabase env) → 204, no insert attempted
  const unconfRes = mockRes();
  await logHandler({ method: 'POST', headers: {} }, unconfRes, { env: {}, insert, body: { message: 'boom' } });
  assert.equal(unconfRes.statusCode, 204);
  assert.equal(called, false);

  // insert throws → still 204 (reporting must never surface a failure)
  const throwRes = mockRes();
  await logHandler({ method: 'POST', headers: {} }, throwRes, {
    env, count: async () => 0, insert: async () => { throw new Error('db down'); }, body: { message: 'boom' },
  });
  assert.equal(throwRes.statusCode, 204);
});
