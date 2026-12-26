// The adviser side of the site: one menu, one footer, one price, links that work, and claims that match the product.
// Run: node --test web/_parity/check_site.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const R = new URL("../../", import.meta.url), read = (f) => readFileSync(new URL(f, R), "utf8"), require = createRequire(import.meta.url), F = require("../feecheck.js");
const V = JSON.parse(read("vercel.json")), TOOLS = ["fee-billing", "fee-check", "fee-year", "fact-sheet", "track-record-check", "proof"].map((n) => `web/${n}.html`), PAGES = ["index.html", ...["pricing", "help", "contact", "your-data", "account", "admin", "about", "security", "terms", "privacy", "refund", "sitemap"].map((n) => `web/${n}.html`), ...TOOLS, "404.html"];
const part = (h, t) => (new RegExp(`<${t} class="site">[\\s\\S]*?</${t}>`).exec(h) || [""])[0];

test("every adviser page has the same menu and footer, with price, help, account, terms, privacy and contact", () => {
  const nav = part(read("index.html"), "header"), foot = part(read("index.html"), "footer"); assert.ok(nav.length > 200 && foot.length > 500);
  for (const p of PAGES) { const h = read(p); assert.equal(part(h, "header").replace(/ aria-current="page"/, ""), nav, p); assert.equal(part(h, "footer"), foot, p); assert.ok(h.includes("/web/site.css"), p); assert.equal((h.match(/<h1\b/g) || []).length, 1, p); }
  for (const u of ["/pricing", "/help", "/account", "/terms", "/privacy", "/refund", "/contact", "/your-data", "/about", "/fee-billing", "/fee-check", "/fee-year", "/fact-sheet", "/backtest"]) assert.ok((nav + foot).includes(`href="${u}"`), u);
});

test("every link inside the site leads somewhere, and every named place on a page exists", () => {
  const file = (u) => u === "/" ? "index.html" : u === "/web/" ? "web/index.html" : (V.rewrites.find((r) => r.source === u) || { destination: u }).destination.slice(1), ids = (f) => new Set([...read(f).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const p of [...readdirSync(new URL("web/", R)).filter((f) => f.endsWith(".html")).map((f) => "web/" + f), "index.html", "404.html"]) for (const m of read(p).replace(/<script[\s\S]*?<\/script>/g, "").matchAll(/href="(\/[^"]*|#[^"]*)"/g)) {
    const [u, hash] = m[1].split("#"), path = u.split("?")[0], f = path === "" ? p : file(path); if (path.startsWith("/verify/")) continue; if (path.startsWith("/api/")) { assert.ok(existsSync(new URL(path.slice(1) + ".mjs", R)), path); continue; }
    assert.ok(existsSync(new URL(f, R)), `${p}: ${m[1]}`); if (hash && f.endsWith(".html") && !/[=]/.test(hash) && hash !== "top") assert.ok(ids(f).has(hash), `${p}: ${m[1]} has no such place`);
  }
  for (const r of V.rewrites) if (!r.source.includes(":")) { assert.ok(existsSync(new URL(r.destination.slice(1), R)), r.source); assert.ok(V.redirects.some((x) => x.source === r.source + "/" && x.destination === r.source), r.source + "/"); }
});

test("no page asks for a file by a relative address: pages are served at short addresses, where those break", () => {
  for (const p of [...readdirSync(new URL("web/", R)).filter((f) => f.endsWith(".html") && f !== "index.html").map((f) => "web/" + f), "index.html", "404.html"])
    for (const m of read(p).replace(/<script(?! src)[^>]*>[\s\S]*?<\/script>/g, "").matchAll(/\b(?:href|src)="([^"]*)"/g)) assert.match(m[1], /^(\/|#|https:|mailto:|tel:|data:)/, `${p}: ${m[1]}`);
});

test("one price, and what it covers is said the same way everywhere", () => {
  const lib = read("api/_lib/supportfile.mjs"), price = +/PRICE_CENTS = (\d+)/.exec(lib)[1] / 100, people = +/PEOPLE_MAX = (\d+)/.exec(read("api/_lib/coverage.mjs"))[1]; assert.equal(price, 495); assert.equal(people, 4);
  for (const p of ["index.html", "web/pricing.html", "web/account.html", "web/paid.js", "web/account.js", "web/refund.html", "api/_lib/letters.mjs"]) { const h = read(p); assert.ok(h.includes("$495"), p); assert.ok(/Adviser toolkit/.test(h), p); assert.ok(!/\$(99|395|695)\b/.test(h), p); }
  assert.match(read("web/pricing.html"), /"price": "495"/); assert.match(read("web/pricing.html"), /Up to 5/); assert.match(read("index.html"), /up to 5 people/); assert.match(read("web/terms.html"), /up to four other people at the same advisory firm/); assert.match(read("web/account.html"), /Up to 4 colleagues/);
  assert.match(read("web/terms.html"), /In the last 60 days of a purchase/); assert.match(read("api/_lib/coverage.mjs"), /EARLY_DAYS = 60/);
  const bt = read("web/backtest.html"); for (const w of ["$149", "$19", "$999", "3 seats", "first 20 managers"]) assert.ok(bt.includes(w), w); for (const w of ["$149 a year or $19 a month", "$999 a year", "for 3 people", "first 20 managers"]) assert.ok(read("web/pricing.html").includes(w), w);
});

test("the example on the home page is what the tool really shows", () => {
  const h = read("index.html"), r = F.check(F.sample("2026-12-26")), at = (t) => r.causes.find((c) => c.title === t);
  assert.ok(h.includes(/\d+ accounts to look at, out of \d+/.exec(F.body(r, { sample: true, prepared: "x" }))[0])); for (const v of [r.over, r.under]) assert.ok(h.includes(F.usd(v)), F.usd(v));
  for (const m of h.matchAll(/<tr><td>([^<]+)<\/td><td>(\$[^<]+)<\/td><\/tr>/g)) assert.equal(F.usd(at(m[1]).over), m[2], m[1]);
});

test("tested claims, data promises and private pages", () => {
  for (const [p, w] of [["web/help.html", "all 731 planted mistakes"], ["web/about.html", "all 731 mistakes planted in 200 firms"], ["web/about.html", "800 firms"]]) assert.ok(read(p).includes(w), w); assert.ok(read("web/fee-check.html").includes("all 731 planted") && read("web/fee-billing.html").includes("800 made-up firms"));
  for (const f of ["feepage.js", "feecheck.js", "feebill.js", "feeyear.js", "feeyearpage.js", "fileslot.js", "grid.js", "factsheet.js", "composite.js", "trackrecord.js", "proof.js"]) assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(read("web/" + f)), `${f} must not be able to send a customer's file`);
  for (const p of ["web/account.html", "web/admin.html"]) assert.ok(read(p).includes('content="noindex"'), p); for (const u of ["/account<", "/admin<"]) assert.ok(!read("sitemap.xml").includes(u)); for (const u of ["/pricing<", "/help<", "/contact<", "/your-data<", "/backtest<"]) assert.ok(read("sitemap.xml").includes(u), u); assert.ok(!read("web/sitemap.html").includes('"/admin"'));
  for (const p of PAGES) assert.ok(!/SEC[- ]approved|guaranteed|fully compliant/i.test(read(p)), p);
});
