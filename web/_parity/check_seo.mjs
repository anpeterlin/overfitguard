// Guards the crawl/index hygiene: robots.txt and sitemap.xml. The subtle invariants here are easy to
// break by accident and costly: robots must NOT block /verify/ (that would stop social-preview bots from
// rendering Verified Report cards), and the sitemap must list only indexable pages — never a noindex one.
// Run: node --test web/_parity/check_seo.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(repo, p), "utf8");

test("robots.txt exists, is crawl-open, and points at the sitemap", () => {
  const r = read("web/robots.txt");
  assert.match(r, /User-agent:\s*\*/i);
  assert.match(r, /^\s*Allow:\s*\/\s*$/im);
  assert.match(r, /Sitemap:\s*https:\/\/www\.overfitguard\.com\/sitemap\.xml/i);
});

test("robots.txt does NOT disallow /verify/ (social-preview bots must reach it)", () => {
  const r = read("web/robots.txt");
  assert.doesNotMatch(r, /Disallow:\s*\/verify/i, "disallowing /verify/ would break Verified Report link previews");
  // and no blanket Disallow: / that would block everything
  assert.doesNotMatch(r, /^\s*Disallow:\s*\/\s*$/im);
});

const sitemap = read("web/sitemap.xml");
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());

test("sitemap.xml is a well-formed urlset with the expected indexable pages", () => {
  assert.match(sitemap, /^<\?xml/);
  assert.match(sitemap, /<urlset[^>]*xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.match(sitemap, /<\/urlset>\s*$/);
  for (const want of [
    "https://www.overfitguard.com/",
    "https://www.overfitguard.com/web/",
    "https://www.overfitguard.com/privacy", "https://www.overfitguard.com/check-seal",
    "https://www.overfitguard.com/terms",
    "https://www.overfitguard.com/refund",
  ]) {
    assert.ok(locs.includes(want), `sitemap missing ${want}`);
  }
});

test("sitemap excludes every noindex page (notably /verify/)", () => {
  assert.ok(!locs.some((l) => /\/verify\b/.test(l)), "verify pages are noindex and must not be in the sitemap");
  // Any listed page that maps to a repo .html file must not itself be noindex.
  for (const loc of locs) {
    const path = loc.replace("https://www.overfitguard.com/", "");
    const base = path === "" ? "web/home.html" : path;
    const candidates = base.endsWith("/") ? [base + "index.html"] : [base, base + "/index.html"];
    const isFile = (c) => existsSync(join(repo, c)) && statSync(join(repo, c)).isFile();
    const file = candidates.find(isFile);
    if (file) {
      assert.ok(!read(file).includes('content="noindex"'), `${file} is in the sitemap but is noindex`);
    }
  }
});

test("every sitemap URL is absolute, https, and on the canonical www host", () => {
  for (const loc of locs) {
    assert.match(loc, /^https:\/\/www\.overfitguard\.com\//, `non-canonical sitemap URL: ${loc}`);
  }
});

// --- JSON-LD structured data on the homepage ---
const home = read("web/backtest.html");
const ld = (() => {
  const m = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(m, "homepage is missing a JSON-LD block");
  return JSON.parse(m[1]); // throws (fails the test) if the JSON-LD is malformed
})();

test("homepage JSON-LD declares an Organization and a WebApplication", () => {
  const types = ld["@graph"].map((n) => n["@type"]);
  assert.ok(types.includes("Organization"), "missing Organization node");
  assert.ok(types.includes("WebApplication"), "missing WebApplication node");
});

test("Organization logo points at a committed image", () => {
  const org = ld["@graph"].find((n) => n["@type"] === "Organization");
  assert.equal(org.logo, "https://www.overfitguard.com/logo.png");
  assert.ok(existsSync(join(repo, "logo.png")), "logo.png is referenced by schema but not committed");
});

test("structured-data offer range stays consistent with the displayed pricing", () => {
  const app = ld["@graph"].find((n) => n["@type"] === "WebApplication");
  assert.equal(app.offers.lowPrice, "0", "the free audit is the low price");
  // The high price must match the top plan actually shown on the page (keeps schema honest).
  assert.ok(home.includes(`$${app.offers.highPrice}`), `schema highPrice $${app.offers.highPrice} is not shown on the page`);
  assert.equal(app.offers.priceCurrency, "USD");
});

test("the 'Is my backtest overfit?' pillar page is wired (canonical, FAQPage, routing, sitemap, links)", () => {
  const page = read("web/is-my-backtest-overfit.html");
  assert.match(page, /<link rel="canonical" href="https:\/\/www\.overfitguard\.com\/is-my-backtest-overfit">/, "missing/wrong canonical");
  const graph = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const types = graph.map((n) => n["@type"]);
  assert.ok(types.includes("FAQPage"), "pillar page should carry FAQPage structured data for the question query");
  assert.ok(types.includes("BreadcrumbList"), "pillar page needs a BreadcrumbList");
  // routes cleanly and is in the sitemap
  assert.match(read("vercel.json"), /"\/is-my-backtest-overfit"[\s\S]*?"\/web\/is-my-backtest-overfit\.html"/, "vercel rewrite missing");
  assert.ok(locs.includes("https://www.overfitguard.com/is-my-backtest-overfit"), "pillar page not in sitemap");
  // funnels into the app and the calculator
  assert.match(page, /href="\/web\/"/, "pillar page must link into the app");
  assert.match(page, /href="\/tools\/deflated-sharpe-ratio-calculator"/, "pillar page must link to the DSR calculator");
});

test("the White's Reality Check concept page is wired (canonical, FAQPage, routing, sitemap, links)", () => {
  const page = read("web/whites-reality-check.html");
  assert.match(page, /<link rel="canonical" href="https:\/\/www\.overfitguard\.com\/whites-reality-check">/, "missing/wrong canonical");
  const graph = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const types = graph.map((n) => n["@type"]);
  assert.ok(types.includes("TechArticle"), "concept page should carry TechArticle structured data");
  assert.ok(types.includes("FAQPage"), "concept page should carry FAQPage structured data");
  assert.ok(types.includes("BreadcrumbList"), "concept page needs a BreadcrumbList");
  assert.match(read("vercel.json"), /"\/whites-reality-check"[\s\S]*?"\/web\/whites-reality-check\.html"/, "vercel rewrite missing");
  assert.ok(locs.includes("https://www.overfitguard.com/whites-reality-check"), "concept page not in sitemap");
  assert.match(page, /href="\/web\/"/, "concept page must link into the app");
});

test("the PBO, walk-forward and options concept/segment pages are wired", () => {
  const pages = [
    ["web/probability-of-backtest-overfitting.html", "/probability-of-backtest-overfitting"],
    ["web/walk-forward-analysis.html", "/walk-forward-analysis"],
    ["web/options-strategy-backtest-overfitting.html", "/options-strategy-backtest-overfitting"],
  ];
  const vercel = JSON.parse(read("vercel.json"));
  const sm = read("web/sitemap.xml");
  for (const [file, route] of pages) {
    const page = read(file);
    assert.match(page, new RegExp(`<link rel="canonical" href="https://www\\.overfitguard\\.com${route}">`), `${file} canonical`);
    const graph = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
    const types = graph.map((n) => n["@type"]);
    assert.ok(types.includes("TechArticle") && types.includes("FAQPage") && types.includes("BreadcrumbList"), `${file} structured data`);
    assert.ok(vercel.rewrites.some((r) => r.source === route && r.destination === "/" + file), `${file} rewrite`);
    assert.ok(locs.includes("https://www.overfitguard.com" + route), `${file} sitemap entry`);
    assert.match(page, /href="\/web\/"/, `${file} must link into the app`);
  }
});

test("the 'prove a track record without GIPS' page is wired (canonical, FAQPage, routing, sitemap, links)", () => {
  const page = read("web/prove-track-record-without-gips.html");
  assert.match(page, /<link rel="canonical" href="https:\/\/www\.overfitguard\.com\/prove-track-record-without-gips">/, "canonical");
  const graph = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"];
  const types = graph.map((n) => n["@type"]);
  assert.ok(types.includes("TechArticle") && types.includes("FAQPage") && types.includes("BreadcrumbList"), "structured data");
  assert.match(read("vercel.json"), /"\/prove-track-record-without-gips"[\s\S]*?"\/web\/prove-track-record-without-gips\.html"/, "rewrite");
  assert.ok(locs.includes("https://www.overfitguard.com/prove-track-record-without-gips"), "sitemap entry");
  assert.match(page, /href="\/for-allocators"/, "must link to the allocator page");
});

test("every content page carries valid JSON-LD with a BreadcrumbList", () => {
  for (const f of ["web/methods.html", "web/learn.html", "web/faq.html", "web/glossary.html", "web/for-allocators.html", "web/about.html", "web/dsr-calculator.html", "web/is-my-backtest-overfit.html", "web/mintrl-calculator.html", "web/whites-reality-check.html", "web/probability-of-backtest-overfitting.html", "web/walk-forward-analysis.html", "web/options-strategy-backtest-overfitting.html", "web/prove-track-record-without-gips.html", "web/proof.html", "web/sec-backtest-alert.html", "web/track-record-check.html", "web/fact-sheet.html", "web/fee-check.html", "web/fee-billing.html"]) {
    const m = read(f).match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(m, `${f} is missing a JSON-LD block`);
    const graph = JSON.parse(m[1])["@graph"]; // throws if malformed
    const types = graph.map((n) => n["@type"]);
    assert.ok(types.includes("BreadcrumbList"), `${f} JSON-LD has no BreadcrumbList`);
    // the primary node must carry an absolute canonical url matching the page
    const main = graph.find((n) => typeof n.url === "string");
    assert.ok(main && /^https:\/\/www\.overfitguard\.com\//.test(main.url), `${f} JSON-LD main node needs an absolute url`);
  }
});

test("indexable pages: titles fit in search results (<=65 chars) and descriptions aren't truncated (<=160)", () => {
  const un = (x) => x.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  const files = [...readdirSync(join(repo, "web")).filter((f) => f.endsWith(".html")).map((f) => "web/" + f)];
  for (const f of files) {
    const s = readFileSync(join(repo, f), "utf8");
    if (s.includes("noindex")) continue;
    const t = un(s.match(/<title>([\s\S]*?)<\/title>/)[1]);
    const d = un((s.match(/<meta name="description" content="([^"]*)"/) || [, ""])[1]);
    assert.ok(t.length <= 65, `${f}: title ${t.length} chars`);
    assert.ok(d.length >= 70 && d.length <= 160, `${f}: description ${d.length} chars`);
    for (const tag of ['property="og:title"', 'property="og:image"', 'name="twitter:card"']) assert.ok(s.includes(tag), `${f}: missing ${tag}`);
  }
});
