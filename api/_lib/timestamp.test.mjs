// Tests for RFC 3161 timestamping (api/_lib/timestamp.mjs).
// Run: node --test api/_lib/timestamp.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTimeStampReq, DEFAULT_TSAS, granted, requestTimestamp, sha256Hex } from './timestamp.mjs';

const H = 'ea252e7618f2c2d45ea9853c29c936b9e568686b40b7979d4c2e68e6e0471f2f';

test('buildTimeStampReq: byte-identical to `openssl ts -query -digest H -sha256 -cert -no_nonce`', () => {
  // Golden vector captured from OpenSSL 3.0.13 for digest H (verified by hand against the DER grammar).
  const GOLDEN = '30390201013031300d060960864801650304020105000420'
    + 'ea252e7618f2c2d45ea9853c29c936b9e568686b40b7979d4c2e68e6e0471f2f0101ff';
  assert.equal(buildTimeStampReq(H).toString('hex'), GOLDEN);
});

test('buildTimeStampReq: embeds the exact digest and has the fixed RFC 3161 shape', () => {
  const H2 = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
  const hex = buildTimeStampReq(H2).toString('hex');
  assert.ok(hex.includes(H2), 'the 32-byte digest is embedded');
  assert.ok(hex.startsWith('3039020101'), 'SEQUENCE, INTEGER version 1');
  assert.ok(hex.endsWith('0101ff'), 'certReq BOOLEAN TRUE');
  assert.ok(hex.includes('0609608648016503040201'), 'sha256 OID present');
});

test('buildTimeStampReq: rejects a non-sha256 input', () => {
  assert.throws(() => buildTimeStampReq('nope'));
  assert.throws(() => buildTimeStampReq('abc123')); // too short
});

test('sha256Hex: stable hex digest of the canonical bytes', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex(Buffer.from('abc')), sha256Hex('abc'));
});

// Real replies from `openssl ts -reply`: one granted for digest H by a test authority, one refused ("Status: Rejected.").
const fakeToken = Buffer.from('MIIB1jADAgEAMIIBzQYJKoZIhvcNAQcCoIIBvjCCAboCAQMxDzANBglghkgBZQMEAgEFADBiBgsqhkiG9w0BCRABBKBTBFEwTwIBAQYDKgMEMDEwDQYJYIZIAWUDBAIBBQAEIOolLnYY8sLUXqmFPCnJNrnlaGhrQLeXnUwuaObgRx8vAgECGA8yMDI2MTIyNzAzMDgwOFoxggE+MIIBOgIBATArMBMxETAPBgNVBAMMCFRlc3QgVFNBAhRmAof+rVrtoZMQNI0rxMjc2y3YSTANBglghkgBZQMEAgEFAKCBpDAaBgkqhkiG9w0BCQMxDQYLKoZIhvcNAQkQAQQwHAYJKoZIhvcNAQkFMQ8XDTI2MTIyNzAzMDgwOFowLwYJKoZIhvcNAQkEMSIEINhj1kRs2cpPW/QxB7fYDhFuEWMr+OaVf5S/BVAAXLLRMDcGCyqGSIb3DQEJEAIvMSgwJjAkMCIEIHmq8f/C7AYWqay5mKRVrm5NYxwQeJe5sBG76bFVsyPhMAoGCCqGSM49BAMCBEYwRAIgapilEuANZsDcswXTnzdtDvBZsSkF8cojFcmamqB4qvwCICIjedKGKdtLLkqhqArVWLGOIY8kvEN2R8KSlexC73eG', 'base64');
const refusal = Buffer.from('MDcwNQIBAjAsDCpNZXNzYWdlIGRpZ2VzdCBhbGdvcml0aG0gaXMgbm90IHN1cHBvcnRlZC4DAgeA', 'base64');
const okFetch = async () => ({ ok: true, arrayBuffer: async () => fakeToken.buffer.slice(fakeToken.byteOffset, fakeToken.byteOffset + fakeToken.length) });

test('requestTimestamp: returns the token + which TSA on success', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push(url); assert.equal(opts.headers['Content-Type'], 'application/timestamp-query'); return okFetch(); };
  const out = await requestTimestamp(H, { fetchImpl, tsas: ['http://tsa.example/a', 'http://tsa.example/b'] });
  assert.ok(out && out.token && out.tsa === 'http://tsa.example/a');
  assert.equal(out.digest, H);
  assert.equal(Buffer.from(out.token, 'base64')[0], 0x30);   // round-trips to DER
  assert.equal(calls.length, 1);                              // stopped at the first success
});

test('requestTimestamp: falls through to the next TSA when one fails', async () => {
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); if (url.endsWith('/a')) return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) }; return okFetch(); };
  const out = await requestTimestamp(H, { fetchImpl, tsas: ['http://tsa.example/a', 'http://tsa.example/b'] });
  assert.ok(out && out.tsa === 'http://tsa.example/b');
  assert.deepEqual(calls, ['http://tsa.example/a', 'http://tsa.example/b']);
});

test('requestTimestamp: best-effort — returns null (never throws) when every TSA fails', async () => {
  const fetchImpl = async () => { throw new Error('network down'); };
  const out = await requestTimestamp(H, { fetchImpl, tsas: ['http://a', 'http://b'] });
  assert.equal(out, null);
});

test('requestTimestamp: rejects a non-granted / garbage response', async () => {
  const fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from([0x00, 0x01]).buffer });
  assert.equal(await requestTimestamp(H, { fetchImpl, tsas: ['http://a'] }), null);
});

test('a refusal, a token for another file, or half a reply is never stored as a timestamp; the next service is asked', async () => {
  assert.equal(granted(fakeToken, H), true); assert.equal(granted(fakeToken.toString('base64'), H), true); assert.equal(granted(refusal, H), false); assert.equal(granted(fakeToken, 'a'.repeat(64)), false);
  for (let i = 0; i < fakeToken.length; i++) assert.equal(granted(fakeToken.subarray(0, i), H), false, String(i));
  for (const x of [null, '', 'dG9r', Buffer.alloc(300, 0x30)]) assert.equal(granted(x, H), false);
  const long = Buffer.concat([Buffer.from([0x30, 0x3b, 0x30, 0x39, 2, 1, 2, 0x30, 0x34, 0x0c, 0x32]), Buffer.from('Error during serial number generation, try again...')]);                  // over 40 bytes, and still a no
  const calls = [], out = await requestTimestamp(H, { tsas: ['http://a', 'http://b', 'http://c'], fetchImpl: async (u) => { calls.push(u); return u === 'http://c' ? okFetch() : { ok: true, arrayBuffer: async () => (u === 'http://a' ? long : refusal) }; } });
  assert.equal(out.tsa, 'http://c'); assert.equal(calls.length, 3); assert.equal(await requestTimestamp(H, { tsas: ['http://a'], fetchImpl: async () => ({ ok: true, arrayBuffer: async () => refusal }) }), null);
});

test('requestTimestamp: honours the total latency budget', async () => {
  const slow = async (url, opts) => new Promise((_resolve, reject) => {
    opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const t0 = Date.now();
  const out = await requestTimestamp(H, { fetchImpl: slow, tsas: ['http://a', 'http://b', 'http://c'], perTryMs: 80, budgetMs: 200 });
  const dt = Date.now() - t0;
  assert.equal(out, null);
  assert.ok(dt < 1000, `bounded by the budget, took ${dt}ms`);
});

test('requestTimestamp: invalid digest short-circuits to null', async () => {
  let called = false;
  await requestTimestamp('not-a-hash', { fetchImpl: async () => { called = true; return okFetch(); } });
  assert.equal(called, false);
});

test('DEFAULT_TSAS: trusted public timestamp authorities', () => {
  assert.ok(DEFAULT_TSAS.length >= 2);
  assert.ok(DEFAULT_TSAS.every((u) => /^https?:\/\//.test(u)));
});
