// The adviser side of the site: one menu, one footer, one price, links that work, and claims that match the product.
// Run: node --test web/_parity/check_site.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const R = new URL("../../", import.meta.url), read = (f) => readFileSync(new URL(f, R), "utf8"), require = createRequire(import.meta.url), F = require("../feecheck.js");
const V = JSON.parse(read("vercel.json")), TOOLS = ["fee-billing", "fee-check", "fee-year", "fact-sheet", "track-record-check", "proof"].map((n) => `web/${n}.html`), PAGES = ["web/home.html", ...["pricing", "help", "contact", "your-data", "account", "admin", "about", "security", "terms", "privacy", "refund", "sitemap"].map((n) => `web/${n}.html`), ...TOOLS, "404.html"];
const part = (h, t) => (new RegExp(`<${t} class="site">[\\s\\S]*?</${t}>`).exec(h) || [""])[0];

test("every adviser page has the same menu and footer, with price, help, account, terms, privacy and contact", () => {
  const nav = part(read("web/home.html"), "header"), foot = part(read("web/home.html"), "footer"); assert.ok(nav.length > 200 && foot.length > 500);
  for (const p of PAGES) { const h = read(p); assert.equal(part(h, "header").replace(/ aria-current="page"/, ""), nav, p); assert.equal(part(h, "footer"), foot, p); assert.ok(h.includes("/web/site.css"), p); assert.equal((h.match(/<h1\b/g) || []).length, 1, p); }
  for (const u of ["/pricing", "/help", "/account", "/terms", "/privacy", "/refund", "/contact", "/your-data", "/about", "/proof", "/track-record-check", "/fact-sheet", "/backtest"]) assert.ok((nav + foot).includes(`href="${u}"`), u);
  // One product at the front: strategies and returns. The fee tools are listed on the sitemap and the price page, not in the menu or on the home page.
  for (const u of ["/fee-billing", "/fee-check", "/fee-year"]) { assert.ok(!read("web/home.html").includes(`href="${u}`), u); assert.ok(read("web/sitemap.html").includes(`href="${u}"`), u); }
});

test("every link inside the site leads somewhere, and every named place on a page exists", () => {
  const file = (u) => u === "/" ? "web/home.html" : u === "/web/" ? "web/index.html" : (V.rewrites.find((r) => r.source === u && !r.has) || { destination: u }).destination.slice(1), ids = (f) => new Set([...read(f).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const p of [...readdirSync(new URL("web/", R)).filter((f) => f.endsWith(".html")).map((f) => "web/" + f), "404.html"]) for (const m of read(p).replace(/<script[\s\S]*?<\/script>/g, "").matchAll(/href="(\/[^"]*|#[^"]*)"/g)) {
    const [u, hash] = m[1].split("#"), path = u.split("?")[0], f = path === "" ? p : file(path); if (path.startsWith("/verify/")) continue; if (path.startsWith("/api/")) { assert.ok(existsSync(new URL(path.slice(1) + ".mjs", R)), path); continue; }
    assert.ok(existsSync(new URL(f, R)), `${p}: ${m[1]}`); if (hash && f.endsWith(".html") && !/[=]/.test(hash) && hash !== "top") assert.ok(ids(f).has(hash), `${p}: ${m[1]} has no such place`);
  }
  for (const r of V.rewrites) if (!r.has && !r.source.includes(":")) { assert.ok(existsSync(new URL(r.destination.slice(1), R)), r.source); if (/^\/[a-z-/]+$/.test(r.source)) assert.ok(V.redirects.some((x) => x.source === r.source + "/" && x.destination === r.source), r.source + "/"); }
});

test("no page asks for a file by a relative address: pages are served at short addresses, where those break", () => {
  for (const p of [...readdirSync(new URL("web/", R)).filter((f) => f.endsWith(".html")).map((f) => "web/" + f), "404.html"])
    for (const m of read(p).replace(/<script(?! src)[^>]*>[\s\S]*?<\/script>/g, "").matchAll(/\b(?:href|src)="([^"]*)"/g)) assert.match(m[1], /^(\/|#|https:|mailto:|tel:|data:)/, `${p}: ${m[1]}`);
});

test("one price, and what it covers is said the same way everywhere", () => {
  const lib = read("api/_lib/supportfile.mjs"), price = +/PRICE_CENTS = (\d+)/.exec(lib)[1] / 100, people = +/PEOPLE_MAX = (\d+)/.exec(read("api/_lib/coverage.mjs"))[1]; assert.equal(price, 495); assert.equal(people, 4);
  for (const p of ["web/home.html", "web/pricing.html", "web/account.html", "web/paid.js", "web/account.js", "web/refund.html", "api/_lib/letters.mjs"]) { const h = read(p); assert.ok(h.includes("$495"), p); assert.ok(/Adviser toolkit/.test(h), p); assert.ok(!/\$(99|395|695)\b/.test(h), p); }
  assert.match(read("web/pricing.html"), /"price": "495"/); assert.match(read("web/pricing.html"), /Up to 5/); assert.match(read("web/home.html"), /up to 5 people/); assert.match(read("web/terms.html"), /up to four other people at the same advisory firm/); assert.match(read("web/account.html"), /Up to 4 colleagues/);
  assert.match(read("web/terms.html"), /In the last 60 days of a purchase/); assert.match(read("api/_lib/coverage.mjs"), /EARLY_DAYS = 60/);
  const bt = read("web/backtest.html"); for (const w of ["$149", "$19", "first 20 managers"]) assert.ok(bt.includes(w), w); for (const w of ["$149 a year or $19 a month", "first 20 managers"]) assert.ok(read("web/pricing.html").includes(w), w); for (const p of ["web/backtest.html", "web/pricing.html", "web/index.html", "web/refund.html"]) assert.ok(!/\$999|\bseats\b|Team plan/.test(read(p)), p + ": Team is not sold");
});

test("the example on the home page is what the tool really shows", () => {
  const P = require("../proof.js"), h = read("web/home.html"), s = P.sample(), m = { firm: s.firm, strategy: s.strategy, prepared: "2027-01-01", cost: s.cost, fee: s.fee, trials: s.trials, allowed: s.allowed, sample: true, files: [] };
  const t = P.reportHtml(P.build(s), m).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const [home, tool] of [["4 things to fix before this is shown to anyone"], ["<b>27.6%</b>", "27.6% a year"], ["<b>10.7%</b>", "10.7% after"], ["<td>9 of 10</td>", "9 of 10 years"], ["<td>6 of 10</td>", "6 of 10 full years before costs and fees, 6 after"], ["<td>40</td>", "counting 40 versions tested"], ["<td>2%</td>", "the confidence is 2%"]]) { assert.ok(h.includes(home), home); assert.ok(t.includes(tool || home), tool || home); }
});

test("tested claims, data promises and private pages", () => {
  for (const [p, w] of [["web/help.html", "all 500 mistakes planted in 1,000 made-up ads"], ["web/about.html", "all 500 mistakes planted in 1,000 made-up ads"], ["web/help.html", "all 731 mistakes planted in 200 made-up firms"], ["web/about.html", "all 731 mistakes planted in 200 made-up firms"], ["web/about.html", "800 firms"]]) assert.ok(read(p).includes(w), w); assert.ok(read("web/fee-check.html").includes("all 731 planted") && read("web/fee-billing.html").includes("800 made-up firms"));
  for (const f of ["form.js", "feepage.js", "feecheck.js", "feebill.js", "feeyear.js", "feeyearpage.js", "fileslot.js", "grid.js", "factsheet.js", "composite.js", "trackrecord.js", "proof.js"]) assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(read("web/" + f)), `${f} must not be able to send a customer's file`);
  for (const p of ["web/account.html", "web/admin.html"]) assert.ok(read(p).includes('content="noindex"'), p); for (const u of ["/account<", "/admin<"]) assert.ok(!read("web/sitemap.xml").includes(u)); for (const u of ["/pricing<", "/help<", "/contact<", "/your-data<", "/backtest<"]) assert.ok(read("web/sitemap.xml").includes(u), u); assert.ok(!read("web/sitemap.html").includes('"/admin"'));
  for (const p of PAGES) assert.ok(!/SEC[- ]approved|guaranteed|fully compliant/i.test(read(p)), p);
});

test("the browser may send data only to us and our sign-in service, and the pages say so", () => {
  const H = Object.fromEntries(V.headers[0].headers.map((h) => [h.key, h.value])), csp = Object.fromEntries(H["Content-Security-Policy"].split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1).join(" ")]));
  assert.equal(csp["connect-src"], `'self' ${/SUPABASE_URL: "([^"]+)"/.exec(read("web/config.js"))[1]}`); for (const [k, v] of [["default-src", "'self'"], ["form-action", "'self'"], ["object-src", "'none'"], ["base-uri", "'self'"]]) assert.equal(csp[k], v, k); assert.ok(!/https?:|\*|unsafe-eval/.test(csp["script-src"]));
  assert.match(read("web/your-data.html"), /block background requests to anyone but us and our sign-in service/); assert.doesNotMatch(read("web/your-data.html") + read("BACKEND.md"), /nowhere else/); assert.equal(H["Strict-Transport-Security"], "max-age=63072000; includeSubDomains");
});

test("promises to customers are made in the terms, not only on a web page", () => {
  const t = read("web/terms.html"), d = read("web/your-data.html"), p = read("web/privacy.html"); for (const h of [t, d, p]) assert.match(h, /72 hours/); assert.match(t, /refund the unused part/); assert.match(d, /refund the unused part/); assert.match(read("web/refund.html"), /refund the unused part/);
  for (const w of ["Vercel", "Supabase", "Stripe", "Resend", "Google", "Cloudflare", "Anthropic"]) for (const h of [t, d, p]) assert.ok(h.includes(w), w);      // everyone who helps us run it
  const n = [...t.matchAll(/<h2 id="([a-z-]+)">(\d+)\. /g)], toc = [...t.slice(0, t.indexOf('id="service"')).matchAll(/<li><a href="#([a-z-]+)"/g)].map((m) => m[1]); assert.deepEqual(n.map((m) => m[1]), toc); assert.deepEqual(n.map((m) => +m[2]), toc.map((_, i) => i + 1));
});

test("sealed files: old and new wording both check, and the outside clock is named", async () => {
  const S = require("../proof-seal.js"), body = "<html>report", seal = { v: 1, id: "sf_1", sha256: await S.sha256(body), issued_at: "2026-12-27T01:00:00.000Z", key_id: "k1", scope: "s" }, rec = (tsa) => ({ valid: true, seal, signature: "x", timestamp: tsa ? "t" : null, timestamp_tsa: tsa });
  const old = `${body}\n<!-- overfitguard-seal -->\n<div class="pf" style="margin-top:28px;border:1px solid #c2ccd5;border-radius:10px;padding:14px 16px;break-inside:avoid"><p style="margin:0"><b>Sealed 2026-12-27</b></p><p class="m">s</p><p class="m">Seal sf_1<br>Fingerprint <code>${seal.sha256}</code></p><p class="m">To check it, open overfitguard.com/proof and choose \u201cCheck a sealed file\u201d. The file stays on your computer.</p></div>\n<script type="application/json" id="seal">${JSON.stringify({ seal, signature: "x", timestamp: "t", timestamp_tsa: "http://timestamp.digicert.com" })}</script></body></html>\n`;
  const r = rec("http://timestamp.digicert.com"); for (const f of [old, body + S.block(r)]) { assert.equal((await S.check(f, async () => r)).ok, true); assert.equal((await S.check(f.replace("report", "rep0rt"), async () => r)).ok, false); assert.equal((await S.check(f.replace("<b>Sealed", "<b>Approved"), async () => r)).ok, false); }
  const csv = "a,b\n1,2\n", pdf = new Uint8Array([1, 2, 3]), all = await S.withFiles(body, [{ name: "x<y>.csv", data: csv }, { name: "bills.pdf", data: pdf }]); assert.ok(all.startsWith(body)); for (const h of [await S.sha256(csv), await S.sha256(pdf)]) assert.ok(all.includes(h)); assert.ok(!all.includes("x<y>")); assert.equal(await S.withFiles(body, []), body);
  assert.match(S.block(r), /Outside timestamp: DigiCert/); assert.match(S.block(rec(null)), /Outside timestamp: none/); assert.match(S.block(r), /check-seal/);
});

test("the spreadsheet reader is the version we say it is, without the known flaws", async () => {
  const { createHash } = await import("node:crypto"), f = readFileSync(new URL("web/vendor/xlsx.full.min.js", R)), note = read("web/vendor/README.md"); assert.ok(note.includes(createHash("sha256").update(f).digest("hex")));
  const v = /\.version\s*=\s*["'](\d+)\.(\d+)\.(\d+)/.exec(f.toString("utf8")); assert.ok(+v[1] > 0 || +v[2] > 20 || +v[2] === 20 && +v[3] >= 2, v[0]); assert.ok(note.includes(`v${v[1]}.${v[2]}.${v[3]}`));
});

test("a mistyped address goes to the page it means, and never to another site", () => {
  const js = readFileSync(new URL("../../404.html", import.meta.url), "utf8").match(/<script>(\/\* An address[\s\S]*?)<\/script>/)[1];
  const go = (pathname) => { let to = null; new Function("location", js)({ pathname, search: "?a=B", hash: "", replace: (x) => (to = x) }); return to; };
  assert.equal(go("/Pricing"), "/pricing?a=B"); assert.equal(go("/fee-check.html"), "/fee-check?a=B"); assert.equal(go("/pricing."), "/pricing?a=B");
  for (const p of ["/nope", "/verify/AbC", "/web/Foo.html", "/"]) assert.equal(go(p), null, p);
  for (const p of ["//Evil.com", "///Evil.com/x.html", "/\\\\Evil.com"]) assert.match(go(p), /^\/[^\/\\]/, p);
});

test("the owner's page never leaves someone signed in with another address at a dead end", () => {
  const js = read("web/admin.js"), html = read("web/admin.html"); for (const id of ["in", "mailForm", "oMail", "oSend", "oMailMsg", "oCodeForm", "oCode", "oGo", "oHint", "oCodeMsg", "oAgain"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(js, /_status === 403\) return askWho\('You are signed in as ' \+ OGAuth\.currentEmail\(\)/); assert.match(js, /_status === 401\) return askWho\(/); assert.match(js, /if \(!OGAuth\.getSession\(\)\) return askWho\(''\)/);
});

test("a corrected file added again under the same name is read again, on every page with a file box", () => {
  const listeners = {}, doc = { addEventListener: (n, f) => (listeners[n] = f) }; class DT { constructor() { this.files = []; this.items = { add: (f) => this.files.push(f) }; } }
  new Function("document", "DataTransfer", read("web/repick.js"))(doc, DT);
  const box = { type: "file", files: ["a.csv"], set value(v) { this.files = []; } }; listeners.click({ target: box }); assert.equal(box.files.length, 0, "emptied, so the same file counts as a change");
  listeners.cancel({ target: box }); assert.deepEqual(box.files, ["a.csv"], "put back when nothing is chosen");
  const pages = readdirSync(new URL("..", import.meta.url)).filter((p) => p.endsWith(".html") && !["index.html", "verify.html"].includes(p) && /type="file"/.test(read(`web/${p}`))); assert.ok(pages.length >= 7);      // those two empty the box themselves
  for (const p of pages) assert.ok(read(`web/${p}`).includes("/web/repick.js"), p);
});

test("strategies and returns come first everywhere a buyer looks, and the one case where returns are sent to us is on the data page", () => {
  const first = (s, a, b) => { assert.ok(s.includes(a) && s.includes(b), a + " / " + b); assert.ok(s.indexOf(a) < s.indexOf(b), `${a} before ${b}`); }, L = read("api/_lib/letters.mjs");
  first(/const TOOLS = .*/.exec(L)[0], "URLS.proof", "URLS.bill"); assert.match(L, /const ALL = \[\[URLS\.app, 'Test a strategy'\]/); first(read("web/paid.js"), 'href="/proof"', 'href="/fee-billing"');
  first(/<p>Go to:.*/.exec(read("web/account.html"))[0], "/proof", "/fee-billing"); first(read("web/help.html"), "Testing a strategy:", "Checking fees:"); first(read("web/about.html"), "Strategy test:</b>", "Fee tools:</b>");
  for (const p of ["web/proof.html", "web/track-record-check.html", "web/fact-sheet.html", "web/verify.html", "web/help.html", "web/terms.html"]) assert.ok(!read(p).includes("og-adviser.png"), p + ": its link picture is about fees");
  assert.match(read("web/your-data.html"), /A signed Verified Report, if you choose to issue one<\/th><td><b>Yes, once:/); assert.match(read("web/pricing.html"), /The \$495 toolkit doesn’t include signed reports/); assert.match(read("web/home.html"), /The one exception is a signed report/);
  assert.match(read("web/home.html"), /href="\/web\/">Test a strategy free/); assert.match(read("web/index.html"), /id="sampleNote" hidden><b>This is an example with made-up numbers/);
});
