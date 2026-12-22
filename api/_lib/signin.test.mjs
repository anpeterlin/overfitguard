// Tests for our own sign-in email (api/signin.mjs + _lib/signin.mjs). Run: node --test api/_lib/signin.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../signin.mjs';
import { cleanEmail, emailHash, signinDecision, signinEmail, signinUrl } from './signin.mjs';

const HASH = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const env = { SUPABASE_URL: 'https://p.supabase.co', SUPABASE_SERVICE_KEY: 'svc', RESEND_API_KEY: 're_x' };
const mockRes = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; } });
async function call({ body = { email: 'M@Fund.com ' }, counts = [0, 0, 0], method = 'POST', type = 'application/json', supa = 200, resend = 200, e = env, insert, headers = {} } = {}) {
  const sent = [], rows = []; let n = 0;
  const fetchImpl = async (u, o) => {
    sent.push({ u, headers: o.headers, body: JSON.parse(o.body) });
    const s = u.includes('resend') ? resend : supa;
    return { ok: s < 400, status: s, json: async () => ({ hashed_token: HASH, email_otp: '123456', verification_type: 'magiclink', action_link: 'https://p.supabase.co/x' }) };
  };
  const res = mockRes();
  await handler({ method, headers: { 'content-type': type, ...headers }, body }, res, { env: e, fetchImpl, count: async () => counts[n++], insert: insert || (async ({ table, row }) => { rows.push({ table, row }); }) });
  return { res, sent, rows };
}

test('sends one email whose link goes to our own site and carries the token after the #', async () => {
  const { res, sent, rows } = await call({ headers: { host: 'evil.example', origin: 'https://evil.example' } });
  assert.deepEqual([res.statusCode, res.body], [200, { sent: true, code: true }]);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.match(sent[0].u, /\/auth\/v1\/admin\/generate_link$/);
  assert.deepEqual(sent[0].body, { type: 'magiclink', email: 'm@fund.com' });
  const mail = sent[1].body;
  assert.equal(mail.to, 'm@fund.com');
  for (const part of [mail.text, mail.html]) {
    assert.ok(part.includes(`https://www.overfitguard.com/web/#signin=${HASH}`)); assert.ok(part.includes('123456'));
    assert.doesNotMatch(part, /supabase|evil/);
  }
  assert.equal(mail.subject, '123456 is your OverfitGuard sign-in code');   // unique, so Gmail doesn't thread it
  assert.equal(rows[0].table, 'signin_requests');
  assert.deepEqual(Object.keys(rows[0].row), ['email_hash']);        // never the address itself
  assert.doesNotMatch(JSON.stringify(rows), /fund\.com/);
  assert.doesNotMatch(JSON.stringify(res.body), new RegExp(`${HASH}|123456`));   // the browser that asked gets nothing usable
});

test('limits: repeat requests wait, unusual volume defers, and neither sends anything', async () => {
  for (const [counts, code] of [[[1, 1, 1], 429], [[0, 6, 6], 429], [[0, 0, 100], 503]]) {
    const { res, sent } = await call({ counts });
    assert.equal(res.statusCode, code); assert.equal(sent.length, 0);
  }
  assert.equal(signinDecision({ minute: null, hour: null, total: null }), 'send');
});

test('bad input and cross-site forms are refused; failures return 5xx so the browser can fall back', async () => {
  assert.equal((await call({ method: 'GET' })).res.statusCode, 405);
  assert.equal((await call({ type: 'text/plain' })).res.statusCode, 415);
  for (const email of [undefined, 5, '', 'nope', 'a@b', 'a@b.com,c@d.com', 'a@b.com\r\nBcc: x@y.com', `${'a'.repeat(200)}@b.com`]) assert.equal((await call({ body: { email } })).res.statusCode, 400, String(email));
  assert.equal((await call({ e: {} })).res.statusCode, 503);
  assert.equal((await call({ supa: 500 })).res.statusCode, 502);
  assert.equal((await call({ resend: 500 })).res.statusCode, 502);
  const noLog = await call({ insert: async () => { throw new Error('down'); } });
  assert.equal(noLog.res.statusCode, 502); assert.equal(noLog.sent.length, 0);
});

test('helpers', () => {
  assert.equal(cleanEmail(' A@B.co '), 'a@b.co');
  assert.notEqual(emailHash('a@b.co', 'k1'), emailHash('a@b.co', 'k2'));
  assert.equal(signinUrl('https://x', 'T'), 'https://x/web/#signin=T');
  const noCode = signinEmail({ link: 'L', code: null });
  assert.doesNotMatch(noCode.html + noCode.text, /null|another device/);
});
