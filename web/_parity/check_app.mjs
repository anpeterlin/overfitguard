// The free app (web/index.html) and the two calculators run whole, with a stand-in for the browser: what a visitor does, and what is then on screen.
// Run: node --test web/_parity/check_app.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const require = createRequire(import.meta.url), HTML = read("web/index.html"), OG = require("../overfitguard.js"), ING = require("../ingest.js");

/** The page's elements, by id: enough of them to run its script. */
function stage(html) {
  const els = {}, el = (id = "") => {
    const on = {}, cls = new Set(), kids = {}, at = {};
    return { id, value: "", style: {}, textContent: "", innerHTML: "", files: [], onclick: null, validity: { badInput: false }, setAttribute: (k, v) => (at[k] = v), getAttribute: (k) => at[k] ?? null, removeAttribute: (k) => delete at[k], appendChild() {}, focus() {}, scrollIntoView() {}, remove() {},
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, want) => ((want === undefined ? !cls.has(c) : want) ? cls.add(c) : cls.delete(c)) },
      addEventListener: (n, f) => (on[n] ||= []).push(f), fire(n, e = {}) { (on[n] || []).forEach((f) => f.call(this, { target: this, preventDefault() {}, stopPropagation() {}, ...e })); if (n === "click" && this.onclick) this.onclick(); },
      querySelector: (q) => (kids[q] ||= el()), querySelectorAll: () => [], set(v) { this.value = String(v); this.fire("input"); this.fire("change"); } };
  };
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])), $ = (id) => (ids.has(id) || els[id] ? (els[id] ||= el(id)) : null);
  for (const [, id, v] of html.matchAll(/<input[^>]*\bid="([^"]+)"[^>]*\bvalue="([^"]*)"/g)) $(id).value = v; for (const [, id, body] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) $(id).value = (/value="([^"]*)" selected/.exec(body) || /value="([^"]*)"/.exec(body))[1];
  return { $, el, js: (has) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes(has)), doc: { documentElement: el(), head: el(), body: el(), getElementById: $, createElement: () => el(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} } };
}
function app() {
  const { $, js, doc } = stage(HTML), store = { getItem: () => null, setItem() {}, removeItem() {} };
  $("boot").value = "200"; $("result").style.display = $("screenResult").style.display = "none";
  class FileReader { readAsArrayBuffer(f) { this.onload({ target: { result: Uint8Array.from(Buffer.from(f.bytes)).buffer } }); } }
  new Function("window", "document", "localStorage", "sessionStorage", "location", "matchMedia", "history", "FileReader", "setTimeout", "OverfitGuard", "OGIngest", "XLSX", js("function loadSample("))({ XLSX: {} }, doc, store, store, { search: "", pathname: "/web/", hash: "" }, () => ({ matches: false }), { replaceState() {} }, FileReader, (f) => f(), OG, ING, require("../vendor/xlsx.full.min.js"));
  return { $, shown: (id = "result") => $(id).style.display === "block" && !$(id).classList.contains("stale"), file: (bytes, name = "r.csv", id = "file") => { $(id).files = [{ name, bytes }]; $(id).fire("change"); } };
}
const LOSING = Array.from({ length: 90 }, (_, i) => (i % 2 ? 0.004 : -0.005)).join("\n");

test("a verdict never stays beside inputs it was not worked out from", () => {
  const change = { "other returns": (a) => a.$("data").set(LOSING), "another count": (a) => a.$("trials").set(5000), "another frequency": (a) => a.$("freq").set(12), "a file": (a) => a.file("returns\n" + LOSING), "the sample": (a) => a.$("sample").fire("click"),
    "the grid's count": (a) => a.$("gridApply").fire("click"), "Clear": (a) => a.$("clear").fire("click") };
  for (const [what, go] of Object.entries(change)) {
    const a = app(); a.$("samplePass").fire("click"); assert.ok(a.shown()); assert.equal(a.$("verdict").textContent, "LIKELY REAL");
    go(a); assert.ok(!a.shown(), what);
    if (what !== "Clear") { a.$("run").fire("click"); assert.ok(a.shown(), what + ", then run again"); }
  }
  const a = app(); a.$("samplePass").fire("click"); a.$("trials").set(5000); a.$("run").fire("click"); assert.notEqual(a.$("verdict").textContent, "LIKELY REAL");      // the new inputs, not the old ones
  a.$("trials").set(6); assert.ok(!a.shown()); a.$("trials").set(5000); assert.ok(a.shown(), "the same inputs again bring their own verdict back");
  assert.match(HTML, /#result\.stale \.card-b > :not\(\.stale-note\)[^{]*\{display:none!important\}/); assert.match(HTML, /class="inote stale-note"[^>]*>You changed the inputs/);
});

test("the screener's result goes the same way", () => {
  const cols = "a,b\n" + Array.from({ length: 80 }, (_, i) => `${(i % 3 - 0.9) / 100},${(i % 5 - 2) / 100}`).join("\n");
  for (const [id, v] of [["screenData", "a,b\n1,2"], ["boot", 300], ["block", 9], ["sfreq", 12]]) { const a = app(); a.$("screenData").set(cols); a.$("runScreen").fire("click"); assert.ok(a.shown("screenResult"), a.$("screenErr").textContent); a.$(id).set(v); assert.ok(!a.shown("screenResult"), id); }
});

test("a question about the old numbers goes away when new ones are put in, so it can't overwrite them", () => {
  const a = app(); a.$("data").set(Array.from({ length: 80 }, (_, i) => 10000 + i * 7 - (i % 5) * 30).join("\n")); a.$("run").fire("click"); assert.equal(a.$("inputNotice").style.display, "block"); assert.ok(!a.shown());
  a.$("data").set(LOSING); assert.equal(a.$("inputNotice").style.display, "none");
});

test("a file that isn't a list of returns is refused by name, and what was in the box stays", () => {
  const pdf = "%PDF-1.7\n%\u00e2\u00e3\n1 0 obj", png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3], jpg = [0xff, 0xd8, 0xff, 0xe0, 1, 2];
  for (const [name, bytes, says] of [["r.pdf", pdf, /r\.pdf is a PDF/], ["r.csv", pdf, /r\.csv is a PDF/], ["r.xlsx", pdf, /is a PDF/], ["shot.png", png, /is a picture/], ["p.jpg", jpg, /is a picture/], ["empty.csv", "", /looked empty/], ["x.csv", [49, 0, 50, 51, 52, 53, 54, 55, 56, 57, 58], /plain text/]])
    for (const [id, box, err] of [["file", "data", "err"], ["screenFile", "screenData", "screenErr"]]) { const a = app(); a.$(box).value = "0.01\n0.02"; a.file(bytes, name, id); assert.match(a.$(err).textContent, says, name); assert.equal(a.$(err).style.display, "block"); assert.equal(a.$(box).value, "0.01\n0.02", name); }
  const a = app(); a.file(pdf, "r.pdf"); a.file("returns\n" + LOSING); assert.equal(a.$("err").style.display, "none"); assert.equal(a.$("data").value, "returns\n" + LOSING);
});

test("files are read by what is in them: Excel under any name, Excel's Unicode text, a web-page statement", () => {
  const X = require("../vendor/xlsx.full.min.js"), rows = [["Date", "Return"], ...Array.from({ length: 70 }, (_, i) => [`2024-0${1 + Math.floor(i / 28)}-${String(i % 28 + 1).padStart(2, "0")}`, (i % 7 - 3) / 1000])], wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), "R"); const book = X.write(wb, { type: "array", bookType: "xlsx" }), csv = rows.map((r) => r.join(",")).join("\n");
  for (const [name, bytes] of [["r.xlsx", new Uint8Array(book)], ["r.csv", new Uint8Array(book)], ["r.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csv, "utf16le")])], ["r.csv", csv], ["r.htm", "<html><table>" + rows.map((r) => `<tr><td>${r.join("</td><td>")}</td></tr>`).join("") + "</table></html>"]]) {
    const a = app(); a.file(bytes, name); assert.equal(a.$("err").style.display, "none", name); assert.deepEqual(ING.parseReturns(a.$("data").value).map((x) => +x.toFixed(6)), rows.slice(1).map((r) => r[1]), name); }
});

function calculator(f) { const { $, js, doc } = stage(read(`web/${f}.html`)); new Function("window", "document", "OverfitGuard", "setTimeout", "clearTimeout", js("function calc("))({ OverfitGuard: OG }, doc, OG, (g) => g(), () => {}); return $; }
test("calculators: the answer is spoken, hints are tied to their boxes, and the box that is wrong is marked", () => {
  const d = calculator("dsr-calculator"), m = calculator("mintrl-calculator"); assert.equal(d("spoken").textContent, "", "nothing is said until something changes"); assert.equal(d("trials").getAttribute("aria-describedby"), "trialsHint");
  d("trials").set(1); assert.match(d("spoken").textContent, /^Deflated Sharpe Ratio (99|100|>99)[^,]*%, clears the bar\./); assert.equal(d("trials").getAttribute("aria-invalid"), null);
  for (const [id, v, back] of [["trials", 0, 100], ["periods", 2, 1000], ["spread", -1, ""], ["rho", 1, 0], ["sharpe", "", 2]]) { d(id).set(v); assert.equal(d(id).getAttribute("aria-invalid"), "true", id); assert.match(d(id).getAttribute("aria-describedby"), /explain$/); assert.equal(d("dsrVal").textContent, "\u2014"); assert.ok(d("spoken").textContent.includes(d("explain").textContent)); d(id).set(back); assert.equal(d(id).getAttribute("aria-invalid"), null, id); }
  // skewness 40 with kurtosis 3 breaks kurtosis >= 1 + skewness squared, so the Sharpe is not what is wrong
  for (const $ of [d, m]) { $("skew").set(40); assert.equal($("kurt").getAttribute("aria-invalid"), "true"); assert.match($("explain").textContent, /skewness and that kurtosis/); $("skew").set(0); $("skew").validity.badInput = true; $("skew").set(""); assert.equal($("skew").getAttribute("aria-invalid"), "true"); $("skew").validity.badInput = false; $("skew").set(0); }
  m("bench").set(2); assert.match(m("spoken").textContent, /does not exceed the benchmark/); assert.equal(m("sharpe").getAttribute("aria-invalid"), null); m("bench").set(0); assert.match(m("spoken").textContent, /^1\.4 years\./);
  for (const f of ["dsr-calculator", "mintrl-calculator"]) { const h = read(`web/${f}.html`); assert.match(h, /id="spoken" role="status"/); for (const [, id] of h.matchAll(/aria-describedby="([^"]+)"/g)) assert.ok(h.includes(`id="${id}"`), id); assert.equal((h.match(/class="hint"/g)).length, (h.match(/aria-describedby="/g)).length, f); }
});

const PAGES = readdirSync(new URL("..", import.meta.url)).filter((f) => f.endsWith(".html")), body = (f) => read("web/" + f).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, "").replace(/<!--[\s\S]*?-->/g, "");
test("without JavaScript, every page that needs it says so, and no form puts what was typed in the address", () => {
  for (const f of PAGES) { const h = body(f); if (/<(form|input|textarea|select)\b/.test(h) || /id="status"/.test(h)) assert.match(h, /<noscript>.*needs JavaScript/, f); }
  for (const f of PAGES) for (const [form] of body(f).matchAll(/<form\b[\s\S]*?<\/form>/g)) if (/<(input|select|textarea)[^>]* name=/.test(form)) assert.match(form, /^<form[^>]* method="post"/, f);
  for (const f of ["verify.html", "transparency.html"]) assert.match(body(f) + read("web/" + f), /<noscript><style>#status\{display:none\}<\/style>/, f + " must not wait for ever");
});

test("boxes that scroll sideways can be reached with the keyboard, and a name is only given to something that can have one", () => {
  for (const f of PAGES) for (const [tag] of body(f).matchAll(/<(?:div|pre)\b[^>]*class="(?:eq|code|recipe|tscroll)"[^>]*>/g)) { assert.match(tag, / tabindex="0"/, f + tag); assert.match(tag, / role="(group|region)" aria-label="[^"]+"/, f + tag); }
  for (const f of PAGES) for (const [tag] of body(f).matchAll(/<(?:div|pre|span|p)\b[^>]*aria-label=[^>]*>/g)) assert.match(tag, / role="/, f + ": " + tag);
  const js = read("web/admin.js"); assert.match(js, /className: 'tw', tabIndex: 0, role: 'group', ariaLabel:/); for (const [, heads] of js.matchAll(/table\('\w+', (\[[^\]]*\])/g)) assert.doesNotMatch(heads, /''/, "every column has a heading");
});

test("the edges of boxes to type in stand out 3:1, and grey example text 4.5:1, in light and dark; links in answers are underlined", () => {
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0), ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const f of ["web/legal.css", "web/index.html"]) { const css = read(f), all = (t) => [...css.matchAll(new RegExp(`--${t}:\\s*(#[0-9a-f]{6})`, "g"))].map((m) => m[1]); assert.equal(all("field").length, all("faint").length, f);
    all("field").forEach((c, i) => { for (const s of ["ground", "surface", "surface-2"]) { const bg = all(s)[i] || "#ffffff"; assert.ok(ratio(c, bg) >= 3, `${f} ${c} on ${bg}`); assert.ok(ratio(all("faint")[i], bg) >= 4.5, f); } });
    assert.match(css, /::placeholder\{color:var\(--faint\); opacity:1\}/, f); }
  for (const f of ["index", "dsr-calculator", "mintrl-calculator", "for-managers", "for-allocators"]) for (const [, sel, rule] of read(`web/${f}.html`).matchAll(/([^{}\n]*\b(?:input|textarea|select)\b[^{}\n]*)\{([^{}]*border:1px[^{}]*)\}/g)) assert.match(rule, /border:1px solid var\(--field\)/, f + sel);
  assert.match(read("web/legal.css"), /\.a a[^{]*\{text-decoration:underline/); assert.match(HTML, /\.faq \.fa-a a\{[^}]*text-decoration:underline/);
});

test("dates on the report, the log and the report list are written out the same way", () => {
  const v = read("web/verify.html"), day = new Function(/  function day\(s\)\{.*/.exec(v)[0] + "return day;")(), moment = new Function(/  function moment\(s\)\{.*/.exec(v)[0] + "return moment;")(), log = new Function(/  function fmtDate\(s\)\{.*/.exec(read("web/transparency.html"))[0] + "return fmtDate;")();
  assert.equal(day("2020-01-02"), "January 2, 2020"); assert.equal(day(null), "\u2014"); assert.equal(day("spring"), "spring"); assert.match(moment("2026-12-27T03:04:05.000Z"), /^December 27, 2026(,| at) 3:04:05\sAM UTC$/); assert.equal(log("2026-12-27T23:59:00.000Z"), "December 27, 2026");
  for (const h of [v, read("web/transparency.html"), HTML]) assert.doesNotMatch(h, /toISOString\(\)\.slice|toUTCString/);
});

test("missing trading days are said beside the verdict and in the downloaded report", () => {
  const h = read("web/index.html"); assert.match(h, /var dates = OGIngest\.dateProblem\(read\); if\(dates\) res\.notes\.unshift\(/); assert.match(h, /res\.notes\.map\(function\(n\)\{ return "<li style='margin:5px 0'>"\+esc\(n\)/);
});
