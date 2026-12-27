// Tests for the saved-audit history store + endpoint.
// Run: node --test api/_lib/history.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { MemoryHistoryStore, sanitizeHistoryRow } from './history.mjs';
import historyHandler from '../history.mjs';

const mockRes = () => ({
  statusCode: 0, body: null,
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
});
const verify = (t) => (t ? { email: t } : null); // stub verifier keyed on the raw bearer token

test('sanitizeHistoryRow: allow-lists + coerces fields; rejects a row with no verdict', () => {
  const r = sanitizeHistoryRow({
    verdict: 'LIKELY_REAL', dsr: 0.97, in_sharpe: 2.1, oos_sharpe: 1.8,
    n_periods: '2600', n_trials: '500', evil: 'x', email: 'a@b.com',
  });
  assert.deepEqual(r, { verdict: 'LIKELY_REAL', dsr: 0.97, in_sharpe: 2.1, oos_sharpe: 1.8, n_periods: 2600, n_trials: 500 });
  assert.equal(r.evil, undefined);      // non-allow-listed fields dropped (no raw returns, no email)
  assert.equal(sanitizeHistoryRow({ dsr: 0.5 }), null);  // missing verdict → unusable
  const bad = sanitizeHistoryRow({ verdict: 'X', dsr: 'nope', n_periods: NaN });
  assert.equal(bad.dsr, null);
  assert.equal(bad.n_periods, null);
});

test('MemoryHistoryStore: add prepends, list limits, clear empties (per-email, case-insensitive)', async () => {
  const s = new MemoryHistoryStore();
  await s.add('A@B.com', { verdict: 'FAILS_OUT_OF_SAMPLE' });
  await s.add('a@b.com', { verdict: 'LIKELY_REAL' });
  const rows = await s.list('a@b.com');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].verdict, 'LIKELY_REAL');   // most recent first
  assert.ok(rows[0].created_at);
  assert.equal((await s.list('other@x.com')).length, 0);
  await s.clear('a@b.com');
  assert.equal((await s.list('a@b.com')).length, 0);
});

test('history handler: GET/POST/DELETE for the authed user; 401 / 400 / 405', async () => {
  const store = new MemoryHistoryStore();
  const call = async (method, headers, body) => {
    const res = mockRes();
    await historyHandler({ method, headers, body }, res, { env: {}, store, verify, entitlements: { get: async () => ({ pro: true }) } });
    return res;
  };
  assert.equal((await call('GET', {})).statusCode, 401);                     // no token

  const saved = await call('POST', { authorization: 'Bearer q@fund.com' },
    { verdict: 'LIKELY_REAL', dsr: 0.98, in_sharpe: 2.4, oos_sharpe: 1.9, n_periods: 2600, n_trials: 300, junk: 'drop' });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.body.saved, true);

  const list = await call('GET', { authorization: 'Bearer q@fund.com' });
  assert.equal(list.statusCode, 200);
  assert.equal(list.body.history.length, 1);
  assert.equal(list.body.history[0].verdict, 'LIKELY_REAL');
  assert.equal(list.body.history[0].junk, undefined);                       // sanitized on the way in

  assert.equal((await call('GET', { authorization: 'Bearer other@x.com' })).body.history.length, 0); // isolated per email
  assert.equal((await call('POST', { authorization: 'Bearer q@fund.com' }, { nope: 1 })).statusCode, 400); // bad row

  assert.equal((await call('DELETE', { authorization: 'Bearer q@fund.com' })).body.cleared, true);
  assert.equal((await call('GET', { authorization: 'Bearer q@fund.com' })).body.history.length, 0);

  assert.equal((await call('PUT', { authorization: 'Bearer q@fund.com' })).statusCode, 405);
});

test('history handler: GET degrades to an empty list when the store throws (never breaks the page)', async () => {
  const store = { list: async () => { throw new Error('db down'); } };
  const res = mockRes();
  await historyHandler({ method: 'GET', headers: { authorization: 'Bearer a@b.com' } }, res, { env: {}, store, verify, entitlements: { get: async () => ({ pro: true }) } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { history: [] });
});

test('history handler: POST body may arrive as a JSON string', async () => {
  const store = new MemoryHistoryStore();
  const res = mockRes();
  await historyHandler(
    { method: 'POST', headers: { authorization: 'Bearer a@b.com' }, body: JSON.stringify({ verdict: 'INCONCLUSIVE' }) },
    res, { env: {}, store, verify, entitlements: { get: async () => ({ pro: true }) } });
  assert.equal(res.statusCode, 200);
  assert.equal((await store.list('a@b.com'))[0].verdict, 'INCONCLUSIVE');
});
