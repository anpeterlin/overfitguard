// Obeloro's pages: the addresses on both hosts, links, names, contact details, price, and the legal clauses both sites share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { route, headersFor } from '../../tools/route.mjs';
import { PRICE_CENTS } from '../../api/_lib/supportfile.mjs';
import { isObeloroHost } from '../../api/_lib/brand.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), read = (f) => readFileSync(root + f, 'utf8'), v = JSON.parse(read('vercel.json'));
const isFile = (p) => { try { return statSync(root + p.slice(1)).isFile(); } catch { return false; } };
const OB = 'www.obeloro.com', OG = 'www.overfitguard.com', go = (host, path) => route(v, host, path, isFile);
const PAGES = ['', 'fee-check', 'fee-year', 'fee-billing', 'pricing', 'help', 'about', 'contact', 'account', 'check-seal', 'your-data', 'security', 'terms', 'privacy', 'refund'], file = (p) => `obeloro/${p || 'index'}.html`;
const html = Object.fromEntries([...PAGES, '404'].map((p) => [p, read(file(p))])), text = (h) => h.replace(/<(script|style|svg)\b.*?<\/\1>/gs, ' ').replace(/<[^>]+>/g, ' ').replace(/&middot;/g, '·').replace(/\s+/g, ' ');
const opened = !v.headers.some((h) => h.has && h.headers.some((x) => x.key === 'X-Robots-Tag'));

test('each address opens the right site\'s page', () => {
  assert.match(read('.gitignore'), /^!obeloro\/\*\.html$/m, 'the pages must reach the repository');
  for (const p of PAGES) assert.deepEqual(go(OB, `/${p}`), { file: `/${file(p)}` }, p);
  for (const f of ['robots.txt', 'sitemap.xml']) { assert.deepEqual(go(OB, `/${f}`), { file: `/obeloro/${f}` }); assert.deepEqual(go(OG, `/${f}`), { file: `/web/${f}` }); }
  assert.deepEqual(go(OG, '/'), { file: '/web/home.html' }); assert.deepEqual(go(OG, '/pricing'), { file: '/web/pricing.html' });
  for (const p of PAGES) assert.equal(go('obeloro.com', `/${p}`).redirect, `https://${OB}/${p}`);
  for (const h of [OG, 'overfitguard.com', 'overfitguard-git-main-x.vercel.app']) for (const p of ['/obeloro', '/obeloro/', '/obeloro/index.html', '/obeloro/terms.html']) assert.ok(go(h, p).redirect, `${h}${p} must not show Obeloro's page`);
  for (const p of ['/web/fee-check.html', '/obeloro/fee-check.html']) assert.equal(go(OB, p).redirect, '/fee-check');
  for (const p of ['/proof', '/track-record-check', '/fact-sheet', '/methods', '/web/', '/admin', '/verify/abc']) assert.equal(go(OB, p).redirect, `https://${OG}${p}`, p);
  for (const p of ['/nothing-here', '/web/nothing.html2', '/fee-check/x']) assert.deepEqual(go(OB, p), { api: '/api/not-found' }, p);
  assert.ok(go(OB, '/_vercel/insights/script.js').missing, 'left to the hosting company'); assert.deepEqual(go(OB, '/api/seal'), { api: '/api/seal' });
  // the pages and the server must agree on what is an Obeloro host
  const value = v.rewrites.find((r) => r.has).has[0].value; assert.ok([...v.rewrites, ...v.headers].filter((r) => r.has).every((r) => r.has[0].value === value));
  for (const h of [OB, 'obeloro.com', 'overfitguard-git-obeloro-x.vercel.app', OG, 'evilobeloro.com', 'obeloro.com.evil.example', 'x.obeloro.com']) assert.equal(new RegExp(`^(?:${value})$`).test(h), isObeloroHost(h), h);
});

test('the same security headers on both sites', () => {
  for (const p of PAGES) { const a = headersFor(v, OB, `/${p}`), b = headersFor(v, OG, `/${p}`); delete a['X-Robots-Tag']; delete b['X-Robots-Tag']; assert.deepEqual(a, b, p); assert.ok(a['Content-Security-Policy'] && a['Strict-Transport-Security']); }
});

test('every link, script and picture works on Obeloro itself, and nothing loads from outside', () => {
  for (const [p, h] of Object.entries(html)) {
    for (const [, tag, attr, u] of h.matchAll(/<(\w+)[^>]*?\s(href|src)="([^"]*)"/g)) {
      if (/^(mailto|tel):/.test(u)) continue;
      if (/^https?:/.test(u)) { assert.ok(tag === 'a' || /rel="canonical"/.test(h.slice(h.indexOf(u) - 40, h.indexOf(u))), `${p}: ${tag} ${u}`); continue; }
      if (u.startsWith('/_vercel/')) continue;
      const [path, hash] = u.split('#'), to = path.split('?')[0], r = to ? go(OB, to) : { file: `/${file(p)}` }; assert.ok(r.file, `${p}: ${u} -> ${JSON.stringify(r)}`);
      if (hash) assert.ok(read(r.file.slice(1)).includes(`id="${hash}"`), `${p}: ${u} has no such place`);
    }
  }
  for (const [, u] of read('obeloro/sitemap.xml').matchAll(/<loc>https:\/\/www\.obeloro\.com(\/[^<]*)<\/loc>/g)) assert.ok(go(OB, u).file, u);
  assert.equal((read('obeloro/sitemap.xml').match(/<loc>/g) || []).length, PAGES.length - 1, 'every page but the account page');
  assert.ok(!/@import|url\(/.test(read('obeloro/site.css')));
  // links that the shared scripts write
  for (const f of ['paid', 'account', 'feepage', 'feeyearpage']) for (const [, u] of read(`web/${f}.js`).matchAll(/href="(\/[^"]*)"/g)) if (!/^\/(proof|track-record-check|fact-sheet)/.test(u)) assert.ok(go(OB, u.split(/[?#]/)[0]).file, `${f}: ${u}`);
  assert.match(html.terms, /id="toolkit"/); assert.match(html.refund, /id="toolkit"/);
});

test('each page says whose it is, and OverfitGuard is named only as the other site', () => {
  for (const [p, h] of Object.entries(html)) {
    const t = text(h);
    assert.ok(t.includes('Obeloro is run by Overfitguard, LLC, which also runs OverfitGuard'), p); assert.ok(t.includes('Fee billing and fee checks for investment advisers'), p);
    for (const c of ['support@overfitguard.com', '(682) 447-1212', '1710 Keller Parkway #2501, Keller, TX 76248']) assert.ok(t.includes(c), `${p}: ${c}`);
    const main = text(h.match(/<main.*<\/main>/s)[0]), n = (main.match(/OverfitGuard/g) || []).length;
    if (!['', 'pricing', 'help', 'about', 'account', 'check-seal', 'your-data', 'security', 'terms', 'privacy'].includes(p)) assert.equal(n, 0, `${p} names OverfitGuard`);
    assert.ok(!/overfit(?!guard)|Verified Report|Sharpe|backtest|fact sheet|track record|manager verification|\bPro\b/i.test(main), `${p}: ${/.{30}(overfit(?!guard)|Verified Report|Sharpe|backtest|fact sheet|track record|\bPro\b).{20}/i.exec(main)?.[0]}`);
    assert.match(h, /<title>[^<]*Obeloro[^<]*<\/title>/); assert.ok(!/og-adviser|www\.overfitguard\.com\/(fee|pricing)/.test(h), p);
    assert.ok(!/insur(ed|ance)|guaranteed|testimonial|!(?!-|\[)(?=\s|<\/)/i.test(main), p); assert.ok(!/\b(we|it|is|are) (verified|compliant)\b/i.test(main), p);
  }
  for (const p of ['pricing', 'about', 'terms']) assert.match(text(html[p]), /separate purchase/);
});

test('private details: one phone number, one street address, one mailbox', () => {
  for (const f of readdirSync(root + 'obeloro').filter((x) => /\.(html|xml|txt|css|svg)$/.test(x))) {
    const h = read(`obeloro/${f}`);
    for (const [m] of h.matchAll(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi)) assert.equal(m, 'support@overfitguard.com', f);
    for (const [m] of text(h).matchAll(/\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g)) assert.equal(m, '(682) 447-1212', f);
    for (const [m] of text(h).matchAll(/\b\d{2,5} [A-Z][a-z]+(?: [A-Z][a-z]+)* (?:Street|St|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Avenue|Ave|Trail|Way|Parkway|Pkwy|Circle|Blvd)\b/g)) assert.equal(m, '1710 Keller Parkway', f);
    for (const [m] of text(h).matchAll(/\bTX \d{5}\b/g)) assert.equal(m, 'TX 76248', f);
  }
});

test('one price and one set of conditions everywhere', () => {
  const price = `$${PRICE_CENTS / 100}`; assert.equal(price, '$495');
  for (const p of ['', 'pricing', 'refund']) { const t = text(html[p]); assert.ok(t.includes(price) && t.includes('12 months') && /does not renew/.test(t), p); }
  for (const p of ['pricing', 'refund', 'terms', 'help', 'about']) for (const [m] of text(html[p]).matchAll(/(?<!US)\$\d[\d,.]*\d/g)) assert.equal(m, price, p);
  for (const p of ['', 'pricing']) assert.match(text(html[p]), /up to 4 colleagues/); assert.match(text(html.terms), /up to four other people/);
  assert.match(text(html.pricing), /no discount for buying both/);
});

test('the front page example adds up, and one line is marked', () => {
  const rows = [...html[''].matchAll(/<tr( class="bad")?><td class="mk">(.*?)<\/td><td>(\d+)<\/td><td class="opt">([\d,]+)<\/td><td class="opt">([\d.]+)%<\/td><td>([\d,.]+)<\/td><td>([\d,.]+)<\/td><td class="off">([+\d,.]+)<\/td>/g)], n = (s) => Number(s.replace(/[+,]/g, ''));
  assert.equal(rows.length, 5); assert.equal(rows.filter((r) => r[1]).length, 1);
  for (const r of rows) { assert.equal(Math.round(n(r[4]) * n(r[5]) / 4) / 100, n(r[7])); assert.equal(n(r[6]) - n(r[7]), n(r[8])); assert.equal(!!r[1], n(r[8]) !== 0); assert.equal(!!r[1], /<svg/.test(r[2])); }
  assert.equal(640000 * 0.01 / 4, 1600); assert.match(html[''], /<b>Example\.<\/b>/);
});

test('hidden from search engines and not for sale until it opens, and the reverse after', () => {
  const noindex = (h) => /<meta name="robots" content="noindex">/.test(h);
  for (const [p, h] of Object.entries(html)) assert.equal(noindex(h), !opened || p === 'account' || p === '404', p);
  assert.equal(headersFor(v, OB, '/pricing')['X-Robots-Tag'], opened ? undefined : 'noindex'); assert.equal(headersFor(v, OG, '/pricing')['X-Robots-Tag'], undefined);
  const buy = /href="\/account\?buy=1"/.test(html.pricing); assert.equal(buy, opened); assert.equal(/Not on sale yet/.test(html.pricing), !opened);
  for (const p of ['/fee-check', '/fee-year', '/fee-billing']) assert.deepEqual(go(OG, p), opened ? { redirect: `https://${OB}${p}`, permanent: false } : { file: `/web${p}.html` });
});

// The same clause in the same words, apart from the names of the site and its toolkit and what only OverfitGuard sells.
const SWAPS = [['OVERFITGUARD', 'OVERFITGUARD, LLC'], ['OverfitGuard', 'Overfitguard, LLC'], ['ANY STATISTICAL OUTPUT', 'ANY OUTPUT'], ['the Adviser toolkit', 'the Obeloro toolkit'], ['an Adviser toolkit', 'an Obeloro toolkit'],
  [', issued a misleading Verified Report, or sent bills, fees or advertisements that were wrong', ', or sent bills or took fees that were wrong'], ['submissions &amp; representations, Verified Reports, intellectual', 'submissions &amp; representations, intellectual']];
function clauses(h) {
  const parts = h.match(/<main.*<\/main>/s)[0].split(/(?=<h2 id=")/).slice(1).map((s) => [/^<h2 id="([\w-]+)"/.exec(s)[1], s]), ids = parts.map((x) => x[0]);
  return Object.fromEntries(parts.map(([id, s]) => [id, s.replace(/^<h2.*?<\/h2>/s, '').replace('</main>', '').replace(/Section (\d+)/g, (_, n) => `Section <${ids[n - 1]}>`).replace(/\s+/g, ' ').trim()]));
}
test('the legal clauses both sites share say the same', () => {
  const a = clauses(read('web/terms.html')), b = clauses(html.terms), swap = (s) => SWAPS.reduce((t, [x, y]) => t.split(x).join(y), s);
  for (const id of ['eligibility', 'thirdparty', 'warranty', 'liability', 'indemnity', 'disputes', 'law', 'termination', 'changes', 'general', 'confidential', 'contact']) { assert.ok(a[id] && b[id], id); assert.equal(b[id], swap(a[id]), id); }
  const p = clauses(read('web/privacy.html')), q = clauses(html.privacy); for (const id of ['basis', 'security', 'children', 'intl', 'changes', 'contact']) assert.equal(q[id], p[id], id);
  for (const k of ['Fee billing.', 'Fee checks.']) { const f = (h) => h.match(new RegExp(`<p><strong>${k}</strong>.*?</p>`, 's'))?.[0]; if (f(read('web/terms.html'))) assert.equal(f(html.terms), f(read('web/terms.html')), k); }
  const r = read('web/refund.html'); for (const s of ['a full refund on request within 14 days of payment, for any reason.', 'the purchase has been delivered and is final, except for duplicate or mistaken charges, which we always refund.', 'or refund you in full if we cannot do so within 30 days.']) assert.ok(r.includes(s) && html.refund.includes(s), s);
});

// Until the move, both sites have the fee tools: same form, same scripts. Afterwards only Obeloro does.
test('the fee pages keep every field and script of the tools', () => {
  for (const p of ['fee-check', 'fee-year', 'fee-billing']) {
    const ids = (h) => [...h.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]).sort(), js = (h) => [...h.matchAll(/<script src="\/web\/([\w-]+)\.js"><\/script>/g)].map((m) => m[1]);
    assert.equal(js(html[p])[0], 'brand'); if (existsSync(root + `web/${p}.html`)) { const o = read(`web/${p}.html`); assert.deepEqual(ids(html[p]), ids(o)); assert.deepEqual(js(html[p]).slice(1), js(o)); }
  }
  for (const p of ['account', 'check-seal']) assert.match(html[p], /<script src="\/web\/brand\.js">/);
});
