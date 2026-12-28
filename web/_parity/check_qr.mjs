// QR encoder + Verified Report builder tests (shipped code is dependency-free; these run in CI).
// The QR matrix is deterministic, so a golden hash locks it against regressions; a one-time
// round-trip scan with jsQR was verified during development (jsQR is NOT a repo dependency).
// Run: node --test web/_parity/check_qr.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const OGQR = require('../qr.js');
const OGReport = require('../report.js');

const FIXED = 'https://overfitguard.com/verify/og_' + 'a'.repeat(32);
const GOLDEN_SHA256 = 'fb6a0aa94957c11e0feef6590a1fca01a2d7f159e62b8a89768510095bd71368';

function serialize(m) { return m.map((row) => row.map((b) => (b ? '1' : '0')).join('')).join('\n'); }

test('QR: deterministic matrix matches the golden hash (regression lock)', () => {
  const m = OGQR.matrix(FIXED);
  assert.equal(m.length, 37);                 // version 5, ECC M, byte mode
  assert.equal(m.length, m[0].length);        // square
  assert.equal(crypto.createHash('sha256').update(serialize(m)).digest('hex'), GOLDEN_SHA256);
});

test('QR: finder patterns sit in the three corners', () => {
  const m = OGQR.matrix(FIXED); const n = m.length;
  const corner = (r0, c0) => m[r0][c0] && m[r0 + 6][c0] && m[r0][c0 + 6] && m[r0 + 6][c0 + 6] && !m[r0 + 1][c0 + 1];
  assert.ok(corner(0, 0), 'top-left finder');
  assert.ok(corner(0, n - 7), 'top-right finder');
  assert.ok(corner(n - 7, 0), 'bottom-left finder');
});

test('QR: svg is dark-on-white with a quiet zone and correct viewBox', () => {
  const svg = OGQR.svg(FIXED, { px: 150, margin: 4 });
  assert.ok(svg.startsWith('<svg'));
  assert.match(svg, /viewBox="0 0 45 45"/);   // 37 modules + 2*4 quiet zone
  assert.match(svg, /width="150" height="150"/);
  assert.ok(svg.includes('<rect width="45" height="45" fill="#ffffff"/>'));
  assert.ok(svg.includes('fill="#000000"'));
  assert.match(svg, /shape-rendering="crispEdges"/);
});

const SAMPLE = {
  attestation: {
    id: 'og_' + 'a'.repeat(32), verdict: 'LIKELY_REAL',
    metrics: { dsr: 0.985, in_sharpe: 2.4, oos_sharpe: 1.9, n_periods: 2600, n_trials: 300 },
    commitment: 'c'.repeat(64), issued_at: '2026-06-01T00:00:00.000Z', key_id: 'k1',
  },
  signature: 'SIG_ABC', verify_url: 'https://overfitguard.com/verify/og_' + 'a'.repeat(32),
};

test('report: a self-contained, print-ready doc with the QR, link, verdict, signature, disclaimer', () => {
  const html = OGReport.verifiedReportHtml(SAMPLE, { generatedAt: '2026-06-02T00:00:00.000Z' });
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<svg'), 'embeds the QR SVG');
  assert.ok(html.includes(SAMPLE.verify_url), 'shows the verify URL');
  assert.ok(html.includes(SAMPLE.attestation.id), 'shows the attestation id');
  assert.ok(html.includes('>LIKELY_REAL<'), 'shows the verdict pill');
  assert.ok(html.includes('98.5%'), 'DSR rendered as a probability');
  assert.ok(html.includes('SIG_ABC'), 'shows the signature');
  assert.ok(html.includes('a prediction of future returns') && html.includes('not'), 'carries the narrow-claim disclaimer');
  assert.ok(html.includes('@media print'), 'has print styling');
  assert.ok(!html.includes('owner@'), 'no owner email anywhere in the public report');
  assert.ok(html.includes('Passed a sealed out-of-sample audit'), 'pass headline');
});

test('report: a non-pass verdict shows a caution seal, not the pass headline', () => {
  const html = OGReport.verifiedReportHtml({
    attestation: { ...SAMPLE.attestation, verdict: 'INCONCLUSIVE' }, signature: 's', verify_url: SAMPLE.verify_url,
  });
  assert.ok(!html.includes('Passed a sealed out-of-sample audit'));
  assert.ok(html.includes('>INCONCLUSIVE<'));
});

test('report: tolerates missing metrics without throwing', () => {
  const html = OGReport.verifiedReportHtml({ attestation: { id: 'og_x', verdict: 'LIKELY_REAL', metrics: {} }, verify_url: 'https://overfitguard.com/verify/og_x' });
  assert.ok(html.includes('—'));           // em-dash placeholders for absent numbers
});

test('report: binds issuer-asserted identity/dates + signed scope, labelled as issuer-asserted', () => {
  const html = OGReport.verifiedReportHtml({
    attestation: {
      ...SAMPLE.attestation,
      asserted: { subject: 'Acme Capital — Momentum', period_start: '2019-01-01', period_end: '2024-12-31' },
      scope: 'This Ed25519 signature certifies only that OverfitGuard re-ran the stated computation on a return series the issuer submitted; fields under "asserted" are supplied by the issuer and are not independently verified.',
    },
    signature: 'SIG_ABC', verify_url: SAMPLE.verify_url,
  });
  assert.ok(html.includes('Acme Capital') && html.includes('Momentum'), 'shows the issuer-asserted strategy name');
  assert.ok(html.includes('2019-01-01') && html.includes('2024-12-31'), 'shows the track-record dates');
  assert.ok(html.includes('issuer-asserted'), 'labels the fields issuer-asserted');
  assert.ok(html.includes('not independently verified'), 'renders the signed scope statement');
});

test('report, verify page and log say what was submitted, from version 5; older reports don\u2019t', () => {
  const submitted = { column: 'Net <b>', from: 'balances', days_without_return: 40, text: ['The returns come from a column that the issuer headed \u201cNet <b>\u201d.', 'They were worked out from account balances.'] };
  const html = OGReport.verifiedReportHtml({ ...SAMPLE, attestation: { ...SAMPLE.attestation, v: 5, asserted: { subject: 'Acme', period_start: '2019-01-31', period_end: '2024-12-31', submitted } } });
  for (const x of ['What was submitted', 'headed \u201cNet &lt;b&gt;\u201d', 'worked out from account balances', 'compare its dates and returns with statements']) assert.ok(html.includes(x), x);
  assert.ok(!OGReport.verifiedReportHtml(SAMPLE).includes('What was submitted'));
  const log = readFileSync(new URL('../transparency.html', import.meta.url), 'utf8'), sent = new Function(/ {2}function sent\(e\)\{[\s\S]*?\n {2}\}/.exec(log)[0] + 'return sent;')();
  assert.equal(sent({ canonical: JSON.stringify({ asserted: { submitted } }) }), 'Worked out from balances; 40 weekdays without a return'); assert.match(sent({ canonical: '{"asserted":{"subject":"x"}}' }), /—/); assert.match(sent({}), /—/);
  assert.equal(sent({ canonical: JSON.stringify({ asserted: { submitted: { from: '<i>', hidden_rows: '<b>' } } }) }), 'Returns');
  assert.equal((log.match(/<th>/g) || []).length, Number(/colspan="(\d+)"/.exec(log)[1])); assert.equal(new Set(log.match(/colspan="\d+"/g)).size, 1);
  const verify = readFileSync(new URL('../verify.html', import.meta.url), 'utf8'); assert.match(verify, /id="submittedBox" class="hide"/); assert.match(verify, /sub\.map\(function\(t\)\{ return '<div[^']*>' \+ esc\(t\)/);
});

test('report: shows an independent RFC 3161 timestamp row when present, omits it otherwise', () => {
  const withTs = OGReport.verifiedReportHtml({ ...SAMPLE, timestamp: 'VFNU', timestamp_tsa: 'http://timestamp.digicert.com' });
  assert.ok(!withTs.includes('None. The issue time rests'));
  assert.ok(withTs.includes('timestamp.digicert.com') && !withTs.includes('http://timestamp.digicert.com'), 'shows the TSA host without the scheme');
  const noTs = OGReport.verifiedReportHtml(SAMPLE);
  assert.ok(noTs.includes('None. The issue time rests on OverfitGuard\u2019s record alone.'), 'says so when none was captured');
  // The saved file can be checked without our website: signed text, key, token.
  const all = OGReport.verifiedReportHtml({ ...SAMPLE, canonical: '{"a":"<x>"}', public_key: '-----BEGIN PUBLIC KEY-----', timestamp: 'VFNU', timestamp_digest: 'abc', timestamp_tsa: 'http://t.co', timestamp_time: '2026-12-09T12:38:10Z' });
  for (const x of ['{&quot;a&quot;:&quot;&lt;x&gt;&quot;}', '-----BEGIN PUBLIC KEY-----', 'VFNU', '-digest abc', 'Wed, 09 Dec 2026 12:38:10 GMT', 'The issuer paid OverfitGuard']) assert.ok(all.includes(x), x);
});

test('report: a subject with HTML is escaped (no injection)', () => {
  const html = OGReport.verifiedReportHtml({
    attestation: { ...SAMPLE.attestation, asserted: { subject: '<script>x</script>', period_start: null, period_end: null } },
    signature: 's', verify_url: SAMPLE.verify_url,
  });
  assert.ok(!html.includes('<script>x</script>'), 'raw script tag must not appear');
  assert.ok(html.includes('&lt;script&gt;'), 'subject is HTML-escaped');
});

test('report: the last part is given in numbers, in old records too, and what to know about the result stands beside it', () => {
  const show = (v, n, more = {}) => OGReport.verifiedReportHtml({ ...SAMPLE, attestation: { ...SAMPLE.attestation, v, metrics: { ...SAMPLE.attestation.metrics, n_periods: n, ...more.metrics }, scope: 'x', ...more } });
  assert.match(show(5, 60), /Scored separately<\/div><div class="v">last 30 of 60/); assert.match(show(4, 60), /For records of fewer than 86 returns this version scored the last 30\./); assert.match(show(1, 2600), /last 910 of 2,600/);
  for (const [v, n] of [[5, 86], [4, 2600], [6, 60]]) assert.doesNotMatch(show(v, n), /fewer than 86/);
  const six = show(6, 60, { metrics: { ...SAMPLE.attestation.metrics, n_periods: 60, n_last: 30 }, notes: ['Sharpe ratios are measured against zero.', '<b>x</b>'] }); assert.match(six, /What to know about the result<\/h2><p>Sharpe ratios are measured against zero\.<\/p><p>&lt;b&gt;x/); assert.doesNotMatch(show(5, 60), /What to know/);
});

test('report and verify page: a monthly record runs from month to month, however the file dated it; the Deflated Sharpe is not called a chance', () => {
  const verify = readFileSync(new URL('../verify.html', import.meta.url), 'utf8'), cut = (n) => new RegExp(` {2}function ${n}\\([\\s\\S]*?\\n {2}\\}|  function ${n}\\(.*\\}\\n`).exec(verify)[0], span = new Function(/ {2}function day\(s\).*/.exec(verify)[0] + '\n' + cut('span') + 'return span;')();
  const show = (a, b, ppy, submitted) => /Track record<\/div><div class="rv">([^<]*)/.exec(OGReport.verifiedReportHtml({ ...SAMPLE, attestation: { ...SAMPLE.attestation, metrics: { ...SAMPLE.attestation.metrics, periods_per_year: ppy }, asserted: { period_start: a, period_end: b, submitted } } }))[1];
  for (const a of ['2018-03-01', '2018-03-31', '2018-03-30', '2018-03-29']) { assert.equal(show(a, '2026-11-30', 12), 'March 2018 &rarr; November 2026 '); assert.equal(span(a, '2026-11-30', true), 'March 2018 to November 2026'); }
  assert.equal(show('2018-03-15', '2026-11-15', 12), '2018-03-15 &rarr; 2026-11-15 '); assert.equal(show('2018-03-01', '2026-11-30', 252), '2018-03-01 &rarr; 2026-11-30 '); assert.equal(show('2019-12-31', '2027-02-01', 12, { moved_dates: true, text: [] }), '2019-12-31 &rarr; 2027-02-01 '); assert.equal(span('2018-03-01', '2026-11-30', false), 'March 1, 2018 to November 30, 2026');
  assert.match(verify, /as\.submitted\|\|\{\}\)\.moved_dates/); for (const x of [verify, OGReport.verifiedReportHtml(SAMPLE)]) assert.match(x, /Not the chance that the edge is real\. A strategy with no edge would reach 95% about 1 time in 20\./);
});
