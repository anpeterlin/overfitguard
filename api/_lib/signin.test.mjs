// Tests for our own sign-in email (api/signin.mjs + _lib/signin.mjs). Run: node --test api/_lib/signin.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../signin.mjs';
import { world } from './testkit.mjs';
import { cleanEmail, emailHash, signinDecision, signinEmail, signinUrl } from './signin.mjs';

const HASH = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const env = { SUPABASE_URL: 'https://p.supabase.co', SUPABASE_SERVICE_KEY: 'svc', RESEND_API_KEY: 're_x' };
const mockRes = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; } });
async function call({ body = { email: 'M@Fund.com ' }, method = 'POST', type = 'application/json', supa = 200, resend = 200, e = env, headers = {}, w = world({ mail: () => resend }), now, rows = 200 } = {}) {
  const sent = [], fetchImpl = async (u, o = {}) => {
    if (u.includes('/rest/v1/signin_requests')) return rows < 400 ? w.fetch(u, o) : { ok: false, status: rows, json: async () => ({}) };
    if (u.includes('/rest/v1/')) return w.fetch(u, o);
    sent.push({ u, headers: o.headers, body: JSON.parse(o.body) });
    const s = u.includes('resend') ? resend : supa;
    return { ok: s < 400, status: s, json: async () => ({ hashed_token: HASH, email_otp: '123456', verification_type: 'magiclink', action_link: 'https://p.supabase.co/x' }) };
  };
  const res = mockRes(), err = console.error; console.error = () => {};
  try { await handler({ method, headers: { 'content-type': type, ...headers }, body }, res, { env: e, fetchImpl, now }); } finally { console.error = err; }
  return { res, sent, rows: w.tables.signin_requests, w };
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
  assert.deepEqual(Object.keys(rows[0]).sort(), ['created_at', 'email_hash', 'id', 'ip_hash', 'kind']);        // codes, never the address itself
  assert.doesNotMatch(JSON.stringify(rows), /fund\.com/);
  assert.doesNotMatch(JSON.stringify(res.body), new RegExp(`${HASH}|123456`));   // the browser that asked gets nothing usable
});

test('limits: repeats wait, many at the same moment send one, plus-addresses share an inbox, a stranger can\u2019t use up your turns', async () => {
  const from = (ip) => ({ 'x-vercel-forwarded-for': ip }), w = world(), ask = (email, ip, at = 0) => call({ w, body: { email }, headers: from(ip), now: Date.now() + at });
  const burst = await Promise.all(Array.from({ length: 40 }, () => ask('pat@firm.com', '1.1.1.1'))); assert.equal(burst.filter((r) => r.res.statusCode === 200).length, 1); assert.equal(burst.reduce((n, r) => n + r.sent.length, 0), 2);     // one token, one email
  assert.equal((await ask('pat+9@firm.com', '1.1.1.1')).res.statusCode, 429); assert.equal((await ask('pat@firm.com', '2.2.2.2')).res.statusCode, 200);          // the owner, from their own place
  assert.ok(!JSON.stringify(w.tables.signin_requests).includes('1.1.1.1'));
  const row = (x) => ({ email_hash: 'e', ip_hash: 'i', kind: 'signin', created_at: new Date(Date.now() - 600e3).toISOString(), ...x }), d = (before, x = {}) => signinDecision({ before, email_hash: 'e', ip_hash: 'i', ...x }).do;
  assert.equal(d([]), 'send'); assert.equal(d(Array(5).fill(row())), 'send'); assert.equal(d(Array(6).fill(row())), 'wait');
  for (const known of [true, false]) { const z = (n) => Array(n).fill(row({ email_hash: 'z' })); assert.equal(d(z(24), { known }), 'send'); assert.equal(d(z(25), { known }), 'visitor'); assert.equal(d([], { known, here: 40 }), 'visitor'); }        // the same for addresses we know and don't
  assert.equal(d([], { device: true, sent: 94 }), 'send'); assert.equal(d([], { device: true, sent: 95 }), 'full');
});

test('bad input and cross-site forms are refused; failures return 5xx so the browser can fall back', async () => {
  assert.equal((await call({ method: 'GET' })).res.statusCode, 405);
  assert.equal((await call({ type: 'text/plain' })).res.statusCode, 415);
  for (const email of [undefined, 5, '', 'nope', 'a@b', 'a@b.com,c@d.com', 'a@b.com\r\nBcc: x@y.com', `${'a'.repeat(200)}@b.com`]) assert.equal((await call({ body: { email } })).res.statusCode, 400, String(email));
  assert.equal((await call({ e: {} })).res.statusCode, 503);
  assert.equal((await call({ supa: 500 })).res.statusCode, 502);
  assert.equal((await call({ resend: 500 })).res.statusCode, 502);
  const noLog = await call({ rows: 500 });
  assert.equal(noLog.res.statusCode, 502); assert.equal(noLog.sent.length, 0);
});

test('helpers', () => {
  assert.equal(cleanEmail(' A@B.co '), 'a@b.co');
  assert.notEqual(emailHash('a@b.co', 'k1'), emailHash('a@b.co', 'k2'));
  assert.equal(signinUrl('https://x', 'T'), 'https://x/web/#signin=T');
  const noCode = signinEmail({ link: 'L', code: null });
  assert.doesNotMatch(noCode.html + noCode.text, /null|another device/);
});
