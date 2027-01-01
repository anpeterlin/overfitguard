// The free app (web/index.html) and the two calculators run whole, with a stand-in for the browser: what a visitor does, and what is then on screen.
// Run: node --test web/_parity/check_app.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8");
const require = createRequire(import.meta.url), HTML = read("web/index.html"), OG = require("../overfitguard.js"), ING = require("../ingest.js");

const chosen = { col: null };      // the column a test picks in the list, instead of the suggested one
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
  return { $, el, js: (has) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes(has)), doc: { documentElement: el(), head: el(), body: el(), getElementById: $, createElement: () => el(), querySelector: (q) => { const m = /strategyColumn/.test(q) && /value="(\d+)" checked/.exec($("inputNotice").innerHTML); return m ? { value: chosen.col ?? m[1] } : chosen.col != null ? { value: chosen.col } : null; }, querySelectorAll: () => [], addEventListener() {} } };
}
function app(win = {}) {
  const { $, js, doc } = stage(HTML), store = { getItem: () => null, setItem() {}, removeItem() {} };
  $("boot").value = "200"; $("result").style.display = $("screenResult").style.display = "none";
  class FileReader { readAsArrayBuffer(f) { this.onload({ target: { result: Uint8Array.from(Buffer.from(f.bytes)).buffer } }); } }
  new Function("window", "document", "localStorage", "sessionStorage", "location", "matchMedia", "history", "FileReader", "setTimeout", "OverfitGuard", "OGIngest", "XLSX", js("function loadSample("))({ XLSX: {}, addEventListener() {}, ...win }, doc, store, store, { search: "", pathname: "/web/", hash: "" }, () => ({ matches: false }), { replaceState() {} }, FileReader, (f) => f(), OG, ING, require("../vendor/xlsx.full.min.js"));
  return { $, shown: (id = "result") => $(id).style.display === "block" && !$(id).classList.contains("stale"), file: (bytes, name = "r.csv", id = "file") => { $(id).files = [{ name, bytes }]; $(id).fire("change"); } };
}
const LOSING = Array.from({ length: 90 }, (_, i) => (i % 2 ? 0.004 : -0.005)).join("\n");

test("a verdict never stays beside inputs it was not worked out from", () => {
  const change = { "other returns": (a) => a.$("data").set(LOSING), "another count": (a) => a.$("trials").set(5000), "another frequency": (a) => a.$("freq").set(12), "a file": (a) => a.file("returns\n" + LOSING), "the sample": (a) => a.$("sample").fire("click"),
    "the grid's count": (a) => a.$("gridApply").fire("click"), "Clear": (a) => a.$("clear").fire("click") };
  for (const [what, go] of Object.entries(change)) {
    const a = app(); a.$("samplePass").fire("click"); assert.ok(a.shown()); assert.equal(a.$("verdict").textContent, "LIKELY REAL");
    go(a); assert.ok(!a.shown(), what);
    if (what !== "Clear") { if (!a.$("freq").value) a.$("freq").set(252); a.$("run").fire("click"); assert.ok(a.shown(), what + ", then run again"); }
  }
  const a = app(); a.$("samplePass").fire("click"); a.$("trials").set(5000); a.$("run").fire("click"); assert.notEqual(a.$("verdict").textContent, "LIKELY REAL");      // the new inputs, not the old ones
  a.$("trials").set(6); assert.ok(!a.shown()); a.$("trials").set(5000); assert.ok(a.shown(), "the same inputs again bring their own verdict back");
  assert.match(HTML, /#result\.stale \.card-b > :not\(\.stale-note\)[^{]*\{display:none!important\}/); assert.match(HTML, /class="inote stale-note"[^>]*>You changed the inputs/);
});

test("the screener's result goes the same way", () => {
  const cols = "a,b\n" + Array.from({ length: 80 }, (_, i) => `${(i % 3 - 0.9) / 100},${(i % 5 - 2) / 100}`).join("\n");
  for (const [id, v] of [["screenData", "a,b\n1,2"], ["boot", 300], ["block", 9], ["sfreq", 12]]) { const a = app(); a.$("screenData").set(cols); a.$("sfreq").set(252); a.$("runScreen").fire("click"); assert.ok(a.shown("screenResult"), a.$("screenErr").textContent); a.$(id).set(v); assert.ok(!a.shown("screenResult"), id); }
});

test("a question about the old numbers goes away when new ones are put in, so it can't overwrite them", () => {
  const a = app(); a.$("data").set(Array.from({ length: 80 }, (_, i) => 10000 + i * 7 - (i % 5) * 30).join("\n")); a.$("freq").set(252); a.$("run").fire("click"); assert.equal(a.$("inputNotice").style.display, "block"); assert.ok(!a.shown());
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
  const h = read("web/index.html"); assert.match(h, /var dates = OGIngest\.dateProblem\(read, known\.said\); if\(dates\) res\.notes\.unshift\(/); assert.match(h, /res\.notes\.map\(function\(n\)\{ return "<li style='margin:5px 0'>"\+esc\(n\)/);
});

// A daily New York record, a monthly one, and what the page says about them.
const NYSE = (() => { const o = []; for (let t = Date.UTC(2021, 0, 4); t <= Date.UTC(2023, 11, 29); t += 864e5) if (ING.tradingDay(t)) o.push(new Date(t).toISOString().slice(0, 10)); return o; })(), wave = (i) => Math.sin(i * 7.3) * 0.01 + 0.0006;
const MONTHLY = "Month,Account Value\n" + (() => { let v = 1000; return [...Array(100)].map((_, i) => new Date(Date.UTC(2015, i + 1, 0)).toISOString().slice(0, 10) + "," + (v *= 1.008 + 3 * wave(i)).toFixed(2)).join("\n"); })();

test("converted numbers keep the file's frequency, dates and warnings through every later run", () => {
  const a = app(), again = (t) => { if (t) a.$("trials").set(t); a.$("run").fire("click"); assert.ok(a.shown(), a.$("err").textContent); return a.$("readNote").textContent; };
  a.file(MONTHLY, "fund.csv"); a.$("run").fire("click"); assert.ok(!a.shown()); a.$("noticeConvert").fire("click"); const first = a.$("readNote").textContent;
  assert.match(first, /^We read 99 monthly returns from the column “Account Value”, 2015-02-28 to 2023-04-30\. They were converted.*From the file “fund\.csv”/); assert.equal(again(20), first); assert.equal(again(300), first); assert.equal(a.$("freq").value, "12");
  // five days left out, percents without a sign: the warning outlives the answer
  const cut = "Date,Return\n" + NYSE.map((d, i) => d + "," + (wave(i) * 100).toFixed(3)).filter((_, i) => i % 140 !== 70).join("\n"); a.file(cut, "d.csv"); a.$("trials").set(1); a.$("run").fire("click"); assert.ok(!a.shown()); a.$("noticePct").fire("click"); assert.match(again(), /5 trading days are missing/); assert.match(again(3), /2021-01-04 to 2023-12-29.*5 trading days are missing/);
  // bare numbers are not taken for daily after a monthly record, nor for monthly after a daily one
  a.file(MONTHLY); a.$("run").fire("click"); a.$("noticeConvert").fire("click"); a.$("data").set(a.$("data").value + "\n0.01"); a.$("run").fire("click"); assert.ok(!a.shown()); assert.match(a.$("err").textContent, /have no dates\. Choose how often/);
  a.$("freq").set(12); assert.match(again(), /^We read 100 monthly returns\./); a.$("samplePass").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, /^We read 1,200 daily returns/); a.$("clear").fire("click"); a.$("data").set(LOSING); a.$("run").fire("click"); assert.ok(!a.shown(), "never daily again without asking"); a.$("freq").set(252); assert.match(again(), /^We read 90 daily returns/);
});

test("a file with several possible columns gets no verdict until the person has chosen one, and the choice can be changed", () => {
  const a = app(), sheet = "Date,Gross,Net,S&P 500 TR\n" + NYSE.map((d, i) => [d, wave(i) + 0.0002, wave(i), wave(i + 9)].map((x) => (typeof x === "number" ? x.toFixed(5) : x)).join(",")).join("\n");
  a.file(sheet, "gips.csv"); a.$("run").fire("click"); assert.ok(!a.shown()); const ask = a.$("inputNotice").innerHTML;
  assert.match(ask, /Which column is your strategy\?/); assert.match(ask, /value="2" checked[^>]*>[^]*?<b>Net<\/b>[^]*?first entry 0\.00060/); assert.match(ask, /<b>S&amp;P 500 TR<\/b>/); a.$("run").fire("click"); assert.ok(!a.shown(), "pressing Run again is not an answer");
  a.$("noticeColumn").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, /from the column “Net”/); assert.equal(a.$("otherColumn").style.display, ""); a.$("trials").set(50); a.$("run").fire("click"); assert.ok(a.shown(), "asked once");
  a.$("otherColumn").fire("click"); assert.ok(!a.shown()); a.$("noticeColumn").fire("click"); a.$("data").set(sheet + "\n2024-01-02,0.01,0.01,0.01"); a.$("run").fire("click"); assert.ok(!a.shown(), "another file, another question");
  a.file("Date,Return,S&P 500\n" + NYSE.map((d, i) => d + "," + wave(i).toFixed(5) + "," + wave(i + 5).toFixed(5)).join("\n")); a.$("run").fire("click"); assert.ok(!a.shown(), "two columns of numbers: always a question"); a.$("noticeColumn").fire("click"); assert.ok(a.shown()); a.file("Date,Return\n" + NYSE.map((d, i) => d + "," + wave(i).toFixed(5)).join("\n")); a.$("run").fire("click"); assert.ok(a.shown(), "one column: no question"); assert.equal(a.$("otherColumn").style.display, "none");
  // nothing is suggested when no heading is clearly our own return, and a balance says what converting it means
  const odd = (h) => "Date," + h + "\n" + NYSE.map((d, i) => d + "," + wave(i).toFixed(5) + "," + (1e5 + 400 * i + 900 * Math.sin(i)).toFixed(2)).join("\n"); a.file(odd("Low Volatility,Account Value")); a.$("run").fire("click"); assert.doesNotMatch(a.$("inputNotice").innerHTML, / checked/); a.$("noticeColumn").fire("click"); assert.ok(!a.shown()); assert.equal(a.$("noticeNone").textContent, "Choose one first.");
  chosen.col = "2"; a.$("noticeColumn").fire("click"); chosen.col = null; assert.match(a.$("inputNotice").innerHTML, /account balances or prices.*If they are account balances, deposits and withdrawals would then count as gains and losses/); a.$("noticeConvert").fire("click"); assert.match(a.$("readNote").textContent, /from the balances or values in your file\. If they are account balances, deposits and withdrawals count as gains and losses/);
  a.file(odd("Time Weighted Return,Portfolio Value")); a.$("run").fire("click"); assert.match(a.$("inputNotice").innerHTML, /value="1" checked/); a.$("noticeColumn").fire("click"); assert.match(a.$("readNote").textContent, /“Time Weighted Return”/);
  // converting the chosen column and choosing again brings the whole file back
  const both = "Date,Equity,Return\n" + NYSE.map((d, i) => d + "," + (1000 + i * 3 + 9 * Math.sin(i)).toFixed(2) + "," + wave(i).toFixed(5)).join("\n"); a.file(both); a.$("run").fire("click"); a.$("data").value = a.$("data").value; a.$("noticeColumn").fire("click"); assert.match(a.$("readNote").textContent, /“Return”/);
});

test("a Verified Report is asked for with the date of each return, and never with other dates than the file's", async () => {
  const sent = [], never = new Promise(() => {}); globalThis.OGAuth = new Proxy({ configured: () => true, getSession: () => ({}), currentEmail: () => "a@b.c", getEntitlement: () => Promise.resolve({ pro: true, plan: "pro" }), handleRedirect: () => Promise.resolve(null), attestIssue: (p) => (sent.push(p), never) }, { get: (o, k) => o[k] || (() => never) });
  const a = app({ OGAuth: globalThis.OGAuth, OGVReport: {} }), go = () => { sent.length = 0; a.$("topBanner").textContent = ""; a.$("issueReport").fire("click"); return a.$("topBanner").textContent; };
  for (let i = 0; i < 9; i++) await null;
  const good = (i) => (wave(i) + 0.0015).toFixed(5), levels = (() => { let v = 1000; return NYSE.map((d, i) => d + "," + (v *= 1 + +good(i)).toFixed(4)); })();
  a.file("Date,Return\n" + NYSE.map((d, i) => d + "," + good(i)).reverse().join("\n"), "r.csv"); a.$("trials").set(1); a.$("run").fire("click"); assert.equal(a.$("verdict").textContent, "LIKELY REAL"); assert.equal(a.$("attStart").value, NYSE[0]);
  assert.equal(go(), ""); assert.deepEqual([sent[0].dates, sent[0].returns.length, sent[0].period_end], [NYSE, NYSE.length, NYSE.at(-1)]);
  a.$("attStart").set("2018-01-03"); assert.match(go(), /^Your file runs from 2021-01-04 to 2023-12-29\. Enter those dates/); assert.equal(sent.length, 0); a.$("attStart").set("2021-01-01"); assert.match(go(), /^Your file runs from 2021-01-04/, "one day off is another date"); a.$("attStart").set("2021-01-04"); assert.equal(go(), ""); assert.deepEqual(sent[0].read, { layout: undefined, above: undefined, names: undefined, others: undefined, tables: undefined, rows: null, column: "Return", sheet: undefined, from: "returns", flows: undefined, start: undefined, hidden_rows: undefined, units: undefined, unused: 0, marked: undefined });
  // balances: only with the issuer's word that no money moved
  a.file("Date,NAV\n" + levels.join("\n"), "n.csv"); a.$("run").fire("click"); a.$("noticeConvert").fire("click"); a.$("run").fire("click"); assert.equal(a.$("flowsNone").style.display, ""); assert.equal(a.$("flowsUnit").style.display, ""); assert.equal(a.$("issueReport").style.display, "none"); assert.match(go(), /worked out from balances or values.*needs your statement/); assert.equal(sent.length, 0);
  a.$("flowsUnit").fire("click"); assert.equal(a.$("issueReport").style.display, ""); assert.match(a.$("reportWhyText").textContent, /value per share or an index/); assert.equal(go(), ""); assert.equal(sent[0].read.flows, "unit"); assert.equal(a.$("flowsUnit").textContent, "Take back"); a.$("flowsUnit").fire("click"); assert.match(go(), /needs your statement/); a.$("flowsNone").fire("click"); assert.equal(go(), "");
  assert.deepEqual(sent[0].dates, NYSE.slice(1), "converted from balances: the first return is the second day's"); assert.deepEqual([sent[0].read.from, sent[0].read.flows, sent[0].read.column], ["balances", "none", "NAV"]);
  a.$("data").set(NYSE.map((d, i) => good(i)).join("\n")); a.$("freq").set(252); a.$("run").fire("click"); assert.equal(a.$("flowsNone").style.display, "none"); assert.equal(a.$("issueReport").style.display, "none"); assert.match(a.$("reportWhyText").textContent, /needs the date of each return/); a.$("attStart").set(NYSE[0]); a.$("attEnd").set(NYSE.at(-1)); assert.match(go(), /^A Verified Report needs the date of each return.*Add a column with the date of each return/); assert.equal(sent.length, 0);
  // a question about the days is answered under the result, and the answer goes with the request
  const week = []; for (let t = Date.UTC(2021, 0, 4); t <= Date.UTC(2023, 11, 29); t += 864e5) if (new Date(t).getUTCDay() % 6) week.push(new Date(t).toISOString().slice(0, 10));
  const sat = NYSE.flatMap((d, i) => (new Date(d).getUTCDay() === 5 && i % 3 === 0 ? [new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10)] : [])), all = NYSE.concat(sat).sort(); a.file("Date,Return\n" + all.map((d, i) => d + "," + good(i)).join("\n")); a.$("run").fire("click"); assert.equal(a.$("daysClosed").style.display, "none"); assert.equal(a.$("daysOpen").style.display, "");
  assert.match(go(), /Was your account open on those days\?/); assert.equal(sent.length, 0); a.$("daysOpen").fire("click"); assert.match(a.$("notes").innerHTML, /The file has a return on \d+ days when its market looks closed: Sat, .*You told us that your account was open then/); assert.equal(go(), ""); assert.deepEqual(sent[0].said, { open: { n: sat.length, first: sat[0] } });
  a.$("daysOpen").fire("click"); assert.match(go(), /Was your account open on those days\?/, "one press takes it back"); a.$("daysOpen").fire("click"); assert.equal(a.$("daysOpen").textContent, "Take back: “My account was open on those days”");
  a.file("Date,Return\n" + all.map((d, i) => d + "," + good(i)).join("\n")); a.$("run").fire("click"); assert.match(go(), /Was your account open/, "the same file added again is asked again");
  // two funds in one file: what was said about one says nothing about the other
  const two = "Date,Fund A Return,Fund B Return\n" + week.map((d, i) => [d, d === "2022-03-16" ? "" : good(i), d === "2022-03-16" || i % 40 === 9 ? "" : good(i + 5)].join(",")).join("\n"), pick = (c) => { chosen.col = c; a.$("noticeColumn").fire("click"); chosen.col = null; };
  a.file(two); a.$("run").fire("click"); pick("1"); assert.match(go(), /no row for 1 weekday/); a.$("daysClosed").fire("click"); assert.equal(go(), ""); assert.deepEqual(sent[0].said.closed, { n: 1, first: "2022-03-16" }); a.$("otherColumn").fire("click"); pick("2"); assert.match(go(), /no row for \d\d weekdays.*Was your market closed/); assert.doesNotMatch(a.$("notes").innerHTML, /You told us/);
  a.file("Date,Return\n" + all.map((d, i) => d + "," + good(i)).join("\n")); a.$("run").fire("click"); a.$("daysOpen").fire("click"); assert.equal(go(), ""); a.$("data").set(a.$("data").value + "\n2024-01-02,0.001"); a.$("run").fire("click"); assert.match(go(), /Was your account open/, "other numbers, asked again"); delete globalThis.OGAuth;
});

test("large numbers may be percents, not money, and the screener names the benchmark it left out", () => {
  const a = app(), pct = "Quarter,Return\n" + [...Array(70)].map((_, i) => `Q${i % 4 + 1} ${2005 + (i >> 2)},${(8 * Math.sin(i * 7.3) + 1).toFixed(2)}`).join("\n");
  a.file(pct); a.$("run").fire("click"); assert.ok(!a.shown()); assert.match(a.$("inputNotice").innerHTML, /Are they percents instead\?.*Yes, 1 means 1%/); a.$("noticePct").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, /^We read 70 quarterly returns from the column “Return”, 2005-01-01 to 2022-06-30/);
  a.file("Date,PnL\n" + NYSE.map((d, i) => d + "," + (wave(i) * 1e5).toFixed(2)).join("\n")); a.$("run").fire("click"); assert.doesNotMatch(a.$("inputNotice").innerHTML, /percents/, "a loss of 900 is no percent");
  a.$("screenData").set("Date,A,B,S&P 500\n" + NYSE.map((d, i) => [d, wave(i), wave(i + 4), wave(i + 9) + 0.01].join(",")).join("\n")); a.$("runScreen").fire("click"); assert.ok(a.shown("screenResult"), a.$("screenErr").textContent); assert.match(a.$("sBlurb").textContent, /We left out “S&P 500”/); assert.match(a.$("sMetrics").innerHTML, /Candidates<\/span>[^]*?>2</);
});

test("a frequency the person chose is used for whatever is pasted next, in the audit and the screener, until dates say otherwise", () => {
  const a = app(), bare = (k) => [...Array(84)].map((_, i) => wave(i + k).toFixed(5)).join("\n"); a.$("samplePass").fire("click"); a.$("freq").set(12); a.$("data").set(bare(0)); a.$("run").fire("click");
  assert.match(a.$("readNote").textContent, /^We read 84 monthly returns/); assert.equal(a.$("freq").value, "12"); a.$("data").set(bare(0) + "\n0.01"); a.$("run").fire("click"); assert.match(a.$("readNote").textContent, /^We read 85 monthly/); a.$("clear").fire("click"); assert.equal(a.$("freq").value, "12"); a.$("data").set(bare(3)); a.$("run").fire("click"); assert.match(a.$("readNote").textContent, /^We read 84 monthly/);
  a.file("Date,Return\n" + NYSE.map((d, i) => d + "," + wave(i).toFixed(5)).join("\n")); a.$("run").fire("click"); assert.match(a.$("readNote").textContent, /daily returns.*You had chosen monthly, but the dates in this file are daily, so we used daily\./); assert.equal(a.$("freq").value, "252");
  a.$("data").set(bare(5)); a.$("run").fire("click"); assert.ok(!a.shown()); assert.match(a.$("err").textContent, /Choose how often/); assert.equal(a.$("freq").value, "");
  const s = app(), grid = "a,b\n" + [...Array(84)].map((_, i) => wave(i) + "," + wave(i + 5)).join("\n"); s.$("sampleScreen").fire("click"); s.$("sfreq").set(12); s.$("screenData").set(grid); s.$("runScreen").fire("click"); assert.equal(s.$("sfreq").value, "12"); const year = (x) => +/Best annual return[^]*?>(-?[\d.]+)%/.exec(x.$("sMetrics").innerHTML)[1]; assert.ok(year(s) < 3, String(year(s))); assert.match(s.$("sBlurb").textContent, /We read 84 monthly returns for each candidate, the frequency you chose\./);
});

test("numbers without dates are never read as daily unless the list says so: a first visit, the sample, Back, a reload, the screener", () => {
  const bare = (k) => [...Array(84)].map((_, i) => wave(i + k).toFixed(5)).join("\n"), asks = (a, err = "err", list = "freq") => { assert.match(a.$(err).textContent, /Choose how often/); assert.equal(a.$(list).value, ""); };
  const fresh = app(); fresh.$("data").set(bare(0)); fresh.$("run").fire("click"); assert.ok(!fresh.shown()); asks(fresh);
  const after = app(); after.$("samplePass").fire("click"); assert.equal(after.$("freq").value, "252"); after.$("data").set(bare(0)); assert.equal(after.$("freq").value, "", "the sample's frequency goes with the sample"); after.$("run").fire("click"); asks(after); after.$("freq").set(12); after.$("run").fire("click"); assert.match(after.$("readNote").textContent, /^We read 84 monthly/);
  const back = app(); back.$("data").value = bare(0); back.$("freq").value = "12"; back.$("run").fire("click"); assert.match(back.$("readNote").textContent, /^We read 84 monthly/, "the browser put both back without telling the page");
  const grid = "a,b,c\n" + [...Array(84)].map((_, i) => [0, 5, 9].map((k) => wave(i + k)).join(",")).join("\n"), s = app(); s.$("screenData").set(grid); s.$("runScreen").fire("click"); assert.ok(!s.shown("screenResult")); asks(s, "screenErr", "sfreq");
  s.$("sampleScreen").fire("click"); s.$("runScreen").fire("click"); assert.ok(s.shown("screenResult")); assert.match(s.$("sMetrics").innerHTML, /500, daily/); s.$("screenData").set(grid); s.$("runScreen").fire("click"); assert.ok(!s.shown("screenResult")); asks(s, "screenErr", "sfreq");
  const b = app(); b.$("screenData").value = grid; b.$("sfreq").value = "12"; b.$("runScreen").fire("click"); assert.match(b.$("sBlurb").textContent, /84 monthly returns for each candidate/);
});

test("losses larger than the starting value, and balances of 0, are refused instead of turning into gains", () => {
  const a = app(); a.file("Date,P&L\n" + NYSE.map((d, i) => d + "," + (wave(i) * 9000 - 40).toFixed(2)).join("\n")); a.$("run").fire("click"); a.$("noticeCapital").value = "1000"; a.$("noticeDollar").fire("click"); assert.ok(!a.shown()); assert.match(a.$("err").textContent, /^The losses are larger than a starting value of 1,000: nothing would be left on 2021-\d\d-\d\d\. Enter the account value/);
  a.$("noticeCapital").value = "200000"; a.$("noticeDollar").fire("click"); assert.ok(a.shown()); assert.equal(a.$("err").style.display, "none"); assert.match(a.$("readNote").textContent, /worked out from the profit amounts in your file on a starting value of 200,000\./); assert.match(a.$("metrics").innerHTML, /-\d/);
  a.file("Date,Balance\n" + NYSE.map((d, i) => d + "," + (i === 400 ? 0 : 1000 + i * 3 + 9 * Math.sin(i)).toFixed(2)).join("\n")); a.$("run").fire("click"); if (a.$("inputNotice").innerHTML.includes("noticeConvert")) { a.$("noticeConvert").fire("click"); assert.match(a.$("err").textContent, /An account value of 0 or less/); } assert.ok(!a.shown());
});

test("a MetaTrader statement is read as its closed trades after costs, asks for the starting value, and one we don't know is refused", () => {
  const time = (i, h) => new Date(Date.UTC(2024, 0, 2 + Math.floor(i * 1.4), h)).toISOString().slice(0, 19).replace(/-/g, ".").replace("T", " "), row = (l) => "<tr>" + l.map((c) => `<td>${c}</td>`).join("") + "</tr>", H = ["Ticket", "Open Time", "Type", "Size", "Item", "Price", "S / L", "T / P", "Close Time", "Price", "Commission", "Taxes", "Swap", "Profit"];
  const page = (h) => "<html><head><title>Statement: 1</title><meta name=\"generator\" content=\"MetaQuotes Software Corp.\"></head><table>" + row(["Closed Transactions:"]) + row(h) + row([1, "2024.01.01 12:00:00", "balance", "Deposit", "10 000.00"]) + [...Array(90)].map((_, i) => row([i + 2, time(i, 9), "buy", 1, "eurusd", 1, 0, 0, time(i, 11), 1, "-3.50", "0.00", "0.00", (wave(i) * 5000).toFixed(2)])).join("") + row(["", "-315.00", "0.00", "0.00", "9 999.00"]) + "</table></html>";
  const a = app(); a.file(page(H), "Statement.htm"); assert.equal(a.$("err").style.display, "none"); assert.match(a.$("data").value, /^Close time,Profit after costs\n2024\.01\.02 11:00:00,-0\.5\n/); a.$("run").fire("click"); assert.match(a.$("inputNotice").innerHTML, /id="noticeCapital" value="10000"/); assert.doesNotMatch(a.$("inputNotice").innerHTML, /percents instead/);
  a.$("noticeCapital").value = "10000"; a.$("noticeDollar").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, /We read the 90 closed trades of your MetaTrader statement, and added commission \(-315\.00\) to their profit\. Deposits, orders and open trades are left out\..*From the file “Statement\.htm”/);
  a.file(page([...H.slice(0, 13), "Gewinn"]), "Statement.htm"); assert.match(a.$("err").textContent, /This is a MetaTrader statement, but/); assert.ok(!a.shown());
});

test("rows hidden in Excel are read, and that is said", () => {
  const X = require("../vendor/xlsx.full.min.js"), ws = X.utils.aoa_to_sheet([["Date", "Return"], ...NYSE.map((d, i) => [d, +wave(i).toFixed(5)])]), wb = X.utils.book_new(); ws["!rows"] = []; ws["!rows"][5] = ws["!rows"][6] = { hidden: true }; X.utils.book_append_sheet(wb, ws, "R");
  const a = app(); a.file(new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx", cellStyles: true })), "r.xlsx"); a.$("run").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, new RegExp(`^We read ${NYSE.length} daily.*We also used 2 rows that are hidden in Excel\\. Delete them from the file if they don’t belong\\.`));
  // a hidden title, note or spacer holds no return
  const t = X.utils.aoa_to_sheet([["Acme Capital"], ["Internal: draft"], [], ["Date", "Return"], ...NYSE.map((d, i) => [d, +wave(i).toFixed(5)]), ["Note: unaudited"]]), w2 = X.utils.book_new(); t["!rows"] = []; t["!rows"][1] = t["!rows"][2] = t["!rows"][3] = t["!rows"][4 + NYSE.length] = { hidden: true }; X.utils.book_append_sheet(w2, t, "R");
  a.file(new Uint8Array(X.write(w2, { type: "array", bookType: "xlsx", cellStyles: true })), "t.xlsx"); a.$("run").fire("click"); assert.match(a.$("readNote").textContent, new RegExp(`^We read ${NYSE.length} daily`)); assert.doesNotMatch(a.$("readNote").textContent, /hidden/);
});

// ---- What a signed report says about the file it came from: each sentence with a file where it is true and one where it isn't ----
const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", mret = (k) => ((k * 7919) % 41 - 14) / 1000;
const yearTable = (y0, n, off = 0) => ["Year," + MON, ...Array.from({ length: n }, (_, y) => [y0 + y, ...Array.from({ length: 12 }, (_, m) => (100 * mret(y * 12 + m + off)).toFixed(2) + "%")].join(","))];
const { checkSubmission } = await import("../../api/_lib/recompute.mjs");
/** The page with a signed-in Pro member. add(file): what the report would sign, or why it can't. */
async function member(pro = true) {
  const sent = [], never = new Promise(() => {}); globalThis.OGAuth = new Proxy({ configured: () => true, getSession: () => (pro ? {} : null), currentEmail: () => "a@b.c", getEntitlement: () => Promise.resolve({ pro, plan: pro ? "pro" : "free" }), handleRedirect: () => Promise.resolve(null), attestIssue: (p) => (sent.push(p), never) }, { get: (o, k) => o[k] || (() => never) });
  const a = app({ OGAuth: globalThis.OGAuth, OGVReport: {} }); for (let i = 0; i < 9; i++) await null;
  a.sent = sent; a.add = (file, name = "r.csv") => { a.file(file, name); a.$("trials").set(1); a.$("run").fire("click"); };
  a.sheet = (i) => { chosen.col = i; a.$("noticeSheet").fire("click"); chosen.col = null; };
  a.pick = (c) => { chosen.col = c; a.$("noticeColumn").fire("click"); chosen.col = null; };
  a.sign = () => { sent.length = 0; a.$("topBanner").textContent = ""; a.$("issueReport").fire("click"); return sent.length ? checkSubmission(JSON.parse(JSON.stringify(sent[0]))).text : a.$("topBanner").textContent; };
  a.offer = () => ({ button: a.$("issueReport").style.display !== "none", price: a.$("issueUpsell").style.display === "block", why: a.$("reportWhy").style.display === "none" ? "" : a.$("reportWhyText").textContent }); return a;
}
const DAYS = NYSE, up = (i) => (wave(i) + 0.0015).toFixed(5), col = (name, f) => `Date,${name}\n` + DAYS.map((d, i) => d + "," + f(i)).join("\n"), curve = (() => { let v = 1000; return DAYS.map((_, i) => (v *= 1 + +up(i)).toFixed(4)); })();

test("signed sentences: columns, tables and sheets are named as they are in the file", async () => {
  const a = await member();
  a.add(col("Net return", up)); assert.deepEqual(a.sign(), ["The returns come from a column that the issuer headed “Net return”.", "They were submitted as returns."]);
  a.add(DAYS.map((d, i) => d + "," + up(i)).join("\n")); assert.equal(a.sign()[0], "The column of returns had no heading.");
  // a table has no column of returns, and every month has a heading
  a.add(["Core Equity Composite; net of fees", ...yearTable(2016, 8)].join("\n")); assert.deepEqual(a.sign(), ["The returns come from a table with a row for each year and a column for each month, titled “Core Equity Composite; net of fees”.", "They were submitted as returns."]); assert.match(a.$("readNote").textContent, /from your year-by-month table “Core Equity/);
  a.add(yearTable(2016, 8).join("\n")); assert.equal(a.sign()[0], "The returns come from a table with a row for each year and a column for each month.");
  const t = yearTable(2016, 8).map((l) => l.split(",")), turned = t[0].map((_, c) => t.map((r) => r[c]).join(",")); a.add(turned.join("\n")); assert.equal(a.sign()[0], "The returns come from a table with a column for each year and a row for each month.");
  // several tables: asked which, and nothing shown or signed until then
  const two = ["Gross of fees", ...yearTable(2016, 8), "Net of fees", ...yearTable(2016, 8, 5)].join("\n"); a.add(two); assert.ok(!a.shown()); const ask = a.$("inputNotice").innerHTML; assert.match(ask, /Which table is your strategy\?/); assert.match(ask, /<b>Gross of fees<\/b>[^]*?2016 to 2023, first entry -1\.40%[^]*<b>Net of fees<\/b>/); assert.doesNotMatch(ask, / checked/);
  a.$("noticeColumn").fire("click"); assert.equal(a.$("noticeNone").textContent, "Choose one first."); a.pick("1"); assert.ok(a.shown()); assert.equal(a.$("otherColumn").textContent, "Choose another table");
  assert.deepEqual(a.sign().slice(0, 1), ["The returns come from a table with a row for each year and a column for each month, titled “Net of fees”. The file has 2 such tables, and the issuer chose this one."]); assert.equal(a.sent[0].returns[0], mret(5));
  // a workbook with two sheets of numbers
  const X = require("../vendor/xlsx.full.min.js"), book = (names) => { const wb = X.utils.book_new(); names.forEach((n) => X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([["Date", "Return"], ...DAYS.map((d, i) => [d, +up(i)])]), n)); return new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx" })); };
  a.add(book(["Net", "Gross"]), "b.xlsx"); a.sheet("0"); assert.equal(a.sign()[1], "The issuer’s file has several sheets with numbers. These come from the sheet named “Net”."); a.add(book(["Net"]), "b.xlsx"); assert.equal(a.sign().length, 2);
});

test("parts of the file that look like returns and weren't used are named beside the result, and no report is offered or signed", async () => {
  const a = await member(), seen = () => a.$("unusedNote").innerHTML.replace(/<[^>]+>/g, " "), t = yearTable(2018, 8), once = ["Year,," + MON, ...yearTable(2018, 8).slice(1).flatMap((l, i) => [l.replace(",", ",S&P 500,"), ",Fund," + yearTable(2018, 8, 5)[i + 1].slice(5)])].join("\n");
  a.add(once); assert.ok(!a.shown()); assert.match(a.$("inputNotice").innerHTML, /Which table is your strategy\?[^]*<b>S&amp;P 500<\/b>[^]*<b>Fund<\/b>/); a.pick("1"); assert.ok(a.shown()); assert.match(a.sign()[0], /in the rows named “Fund”\. The table also has rows named “S&P 500”, which this report doesn’t cover\.$/); assert.equal(a.sent[0].returns[0], mret(5));
  a.add([...t.slice(0, 8), t[8].replace(/[^,]*$/, "-1.80% (e)")].join("\n")); assert.match(seen(), /Your file marks 1 return as an estimate or with a note: December 2025\. We used the number as it is/); assert.equal(a.sign().at(-1), "The issuer’s file marks 1 return as an estimate or with a note: December 2025."); assert.ok(Math.abs(a.sent[0].returns.at(-1) + 0.018) < 1e-12); assert.match(a.$("notes").innerHTML, /marks 1 return/);
  a.add([...t.slice(0, 8), t[8].replace(/[^,]*$/, "about -14.8")].join("\n")); assert.ok(a.shown()); assert.match(seen(), /We didn’t use everything in your file that looks like a return: cell M9 “about -14\.8”/); assert.deepEqual([a.offer().button, a.offer().price], [false, false]); assert.match(a.offer().why, /A Verified Report can’t leave that out/); assert.match(a.sign(), /cell M9/);
  a.add([...t, "Average,1%,1%,1%", "* Net of a 1.5% fee"].join("\n")); assert.match(seen(), /Also in your file, and not used: row 10/); assert.ok(a.offer().button); a.add(t.join("\n")); assert.equal(a.$("unusedNote").style.display, "none");
  // a sheet that starts in column C is named as Excel names it
  const X = require("../vendor/xlsx.full.min.js"), wb = X.utils.book_new(), ws = X.utils.aoa_to_sheet([["Date", "Return"], ...DAYS.map((d, i) => [d, i === 9 ? "about 1" : +up(i)])], { origin: "C3" }); X.utils.book_append_sheet(wb, ws, "R"); a.add(new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx" })), "r.xlsx"); assert.match(seen(), /cell D13 “about 1”/);
  delete globalThis.OGAuth;
});

test("signed sentences: how the returns were worked out, and what the issuer says about money added or taken out", async () => {
  const a = await member(), ask = (k) => a.$(k).style.display !== "none";
  // balances and values: two answers, and only the one chosen is signed
  a.add(col("NAV per Share", (i) => curve[i])); a.$("noticeConvert").fire("click"); assert.ok(a.shown()); assert.deepEqual([a.offer().button, ask("flowsUnit"), ask("flowsNone")], [false, true, true]); assert.match(a.sign(), /needs your statement/);
  a.$("flowsUnit").fire("click"); assert.ok(a.offer().button); let s = a.sign(); assert.deepEqual(s, ["The values come from a column that the issuer headed “NAV per Share”.", "The returns were worked out from them. The issuer says that these are values per share or an index, so that money added or taken out doesn’t change them. If the values leave out distributions that were paid, so do the returns."]); assert.doesNotMatch(s.join(), /deposit|No money/i);
  a.add(col("Account Value", (i) => curve[i])); a.$("noticeConvert").fire("click"); a.$("flowsNone").fire("click"); assert.deepEqual(a.sign(), ["The balances come from a column that the issuer headed “Account Value”.", "The returns were worked out from them, so a deposit would look like a gain. The issuer says that no money was added or taken out during this period."]);
  // profits: the same statement
  a.add(col("Net P&L", (i) => (2e4 * up(i)).toFixed(2))); assert.match(a.$("inputNotice").innerHTML, /account value you started with\. If money was added or taken out after that, the result will be wrong/); a.$("noticeCapital").value = "20000"; a.$("noticeDollar").fire("click"); assert.match(a.$("readNote").textContent, /starting value of 20,000\. If money was added or taken out after that, the result is wrong/);
  assert.deepEqual([a.offer().button, ask("flowsUnit"), ask("flowsNone")], [false, false, true]); assert.match(a.sign(), /worked out from profit amounts.*needs your statement/); a.$("flowsNone").fire("click"); s = a.sign(); assert.equal(s[1], "The returns were worked out from them, on a starting account value of 20,000 that the issuer gave. Money added or taken out would make them wrong. The issuer says that no money was added or taken out during this period."); assert.equal(s[0], "The profit amounts come from a column that the issuer headed “Net P&L”.");
  // the server asks for the same, whatever a page sends
  const b = JSON.parse(JSON.stringify(a.sent[0])); for (const flows of [undefined, "unit", true, "x"]) assert.throws(() => checkSubmission({ ...b, read: { ...b.read, flows } }), /needs your statement/); assert.throws(() => checkSubmission({ ...b, read: { ...b.read, trades: true } }), /list of trades/);
  // growth factors and running totals are not "submitted as returns"
  a.add(col("Factor", (i) => (1 + +up(i)).toFixed(6))); a.$("noticeFactor").fire("click"); s = a.sign(); assert.deepEqual(s, ["The growth factors come from a column that the issuer headed “Factor”.", "The returns were worked out from them: a factor of 1.004 is a gain of 0.4%."]);
  a.add(col("Net return", up)); assert.equal(a.sign()[1], "They were submitted as returns."); assert.equal(a.$("reportWhy").style.display, "none"); delete globalThis.OGAuth;
});

test("a report is offered, with its price or its button, only for an audit that can become one", async () => {
  const quarter = Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2005, 3 * i + 3, 0)).toISOString().slice(0, 10) + "," + (0.02 + 0.01 * Math.sin(i)).toFixed(4)).join("\n");
  const trades = "Trade number,Exit time,Profit\n" + DAYS.map((d, i) => `${i + 1},${d} 10:00:00,${(5e4 * up(i)).toFixed(2)}`).join("\n");
  for (const pro of [true, false]) {
    const a = await member(pro), yes = pro ? { button: true, price: false, why: "" } : { button: false, price: true, why: "" }, no = (re) => { const o = a.offer(); assert.equal(a.$("verdict").textContent, "LIKELY REAL"); assert.deepEqual([o.button, o.price], [false, false], String(re)); assert.match(o.why, re); };
    a.add(col("Net return", up)); assert.deepEqual(a.offer(), yes);
    a.add(DAYS.map((_, i) => up(i)).join("\n")); a.$("freq").set(252); a.$("run").fire("click"); no(/needs the date of each return.*Add a column/);
    a.add("Date,Return\n" + quarter); no(/daily, weekly or monthly returns\. Yours are quarterly/);
    a.add(trades); if (a.$("noticeColumn").onclick) a.pick("2"); a.$("noticeCapital").value = "50000"; a.$("noticeDollar").fire("click"); no(/list of trades.*daily, weekly or monthly returns of the account/);
    a.add(col("Account Value", (i) => curve[i])); a.$("noticeConvert").fire("click"); no(/needs your statement/); a.$("flowsNone").fire("click"); assert.deepEqual([a.offer().button, a.offer().price], [pro, !pro]);
    a.add("Date,Return\n" + DAYS.filter((_, i) => i % 40 !== 9).map((d, i) => d + "," + up(i)).join("\n")); no(/trading days are missing/);
    // nothing is said about reports beside a verdict that doesn't pass
    a.add(col("Return", (i) => (i % 2 ? 0.004 : -0.005))); assert.deepEqual(a.offer(), { button: false, price: false, why: "" });
  }
  delete globalThis.OGAuth;
});

test("the free audit says how many returns were scored separately, and that no interest rate was taken off", () => {
  const a = app(), months = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2020, i + 1, 0)).toISOString().slice(0, 10) + "," + (0.01 + mret(i)).toFixed(4)); a.file("Date,Return\n" + months.join("\n")); a.$("trials").set(1); a.$("run").fire("click");
  assert.match(a.$("metrics").innerHTML, /Out-of-sample Sharpe \(last 30 of 60 returns\)/); assert.match(a.$("notes").innerHTML, /measured against zero\. No interest rate or benchmark was taken off/); assert.doesNotMatch(HTML, /% sealed as holdout/);
});

test("a workbook with several records asks which sheet, and says which other sheets were not used", async () => {
  const a = await member(), X = require("../vendor/xlsx.full.min.js"), sheet = (f, h = "Return") => [["Date", h], ...DAYS.map((d, i) => [d, f(i)])], book = (o, off = []) => { const wb = X.utils.book_new(); for (const n in o) X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(o[n]), n); wb.Workbook = { Sheets: Object.keys(o).map((n) => ({ Hidden: off.includes(n) ? 1 : 0 })) }; return new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx" })); };
  a.add(book({ Gross: sheet((i) => +up(i) + 0.001), Net: sheet((i) => +up(i)) }), "b.xlsx"); assert.ok(!a.shown()); const ask = a.$("inputNotice").innerHTML; assert.match(ask, /Which sheet is your strategy\?[^]*<b>Gross<\/b> <span[^>]*>2021-01-04 to 2023-12-29, first entry [^]*<b>Net<\/b>/); assert.doesNotMatch(ask, / checked/); a.$("run").fire("click"); assert.ok(!a.shown(), "pressing Run again is not an answer");
  a.$("noticeSheet").fire("click"); assert.equal(a.$("noticeNone").textContent, "Choose one first."); a.sheet("1"); assert.ok(a.shown()); assert.match(a.sign()[1], /sheet named “Net”/); assert.equal(a.sent[0].returns[0], +up(0)); assert.equal(a.$("otherSheet").style.display, ""); a.$("otherSheet").fire("click"); assert.ok(!a.shown()); a.sheet("0"); assert.match(a.sign()[1], /sheet named “Gross”/); assert.ok(Math.abs(a.sent[0].returns[0] - up(0) - 0.001) < 1e-9);
  // no question: a cover sheet, the same record as balances, a benchmark, trades of the period, a hidden sheet
  for (const [name, rows, off] of [["Cover", [["Fund", "A"], ["Fee", 1.5], ["Inception", 2021]]], ["NAV", sheet((i) => +curve[i], "NAV")], ["Index", sheet((i) => +up(i + 7), "S&P 500")], ["Old", sheet((i) => +up(i + 9)), ["Old"]]]) { a.add(book({ [name]: rows, Net: sheet((i) => +up(i)) }, off), "c.xlsx"); assert.ok(a.shown(), name); assert.match(a.sign()[0], /headed “Return”/, name); assert.equal(a.$("otherSheet").style.display, "none"); if (name !== "Cover") assert.match(a.$("unusedNote").innerHTML, new RegExp(`the sheet “${name}” \\(another sheet with numbers\\)`)); }
  // a sheet with several columns asks that next
  a.add(book({ A: DAYS.map((d, i) => [d, +up(i), +up(i + 2)]), B: sheet((i) => +up(i)) }), "d.xlsx"); a.sheet("0"); assert.match(a.$("inputNotice").innerHTML, /Which column is your strategy/); delete globalThis.OGAuth;
});

test("numbers that look like percents without a sign are a question before any result, and the answer is in the report", async () => {
  const a = await member(), end = (i) => new Date(Date.UTC(2018, i + 1, 0)).toISOString().slice(0, 10), file = (k, h = "Net") => `Date,${h}\n` + Array.from({ length: 84 }, (_, i) => end(i) + "," + (k * (0.55 + 100 * mret(i) * 0.4)).toFixed(3)).join("\n");
  a.add(file(1)); assert.ok(!a.shown()); const ask = a.$("inputNotice").innerHTML; assert.match(ask, /Are these percents\?[^]*Does −0\.01 in your file mean −0\.01%, or −1%\?/); assert.match(ask, /noticeDecimal/); a.$("run").fire("click"); assert.ok(!a.shown()); assert.equal(a.offer().button, false);
  a.$("noticePct").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, /read the numbers as percents, as you told us/); let s = a.sign(); assert.ok(Array.isArray(s), s); assert.equal(s[2], "The numbers had no percent sign. The issuer says that 0.5 means 0.5%."); assert.equal(s[1], "They were submitted as returns."); assert.ok(Math.abs(a.sent[0].returns[0] + 0.0001) < 1e-9);
  a.add(file(1)); a.$("noticeDecimal").fire("click"); assert.ok(a.shown()); s = a.sign(); assert.equal(s[2], "The numbers had no percent sign. The issuer says that 0.5 means 50%."); const b = JSON.parse(JSON.stringify(a.sent[0])); for (const units of [undefined, "x"]) assert.throws(() => checkSubmission({ ...b, read: { ...b.read, units } }), /look like percents\. Say whether 0\.5 means/);
  // a small typical size: 0.15 a month and 0.05 a day are percents too
  a.add(file(0.27)); assert.ok(!a.shown()); a.add(col("Net", (i) => (100 * wave(i)).toFixed(3))); assert.ok(!a.shown());
  // -1.5 can only be a percent; numbers with a sign or a heading that says so, and ordinary decimals, are no question
  a.add(file(1).replace(/,-0\.010/, ",-1.500")); assert.match(a.$("inputNotice").innerHTML, /Read any other way, a return would be −100% or worse/); assert.doesNotMatch(a.$("inputNotice").innerHTML, /noticeDecimal/); a.add(file(1, "Net %")); assert.ok(a.shown()); assert.equal(a.sign().length, 2); a.add(col("Net", (i) => (100 * wave(i)).toFixed(3) + "%")); assert.ok(a.shown()); a.add(col("Net return", up)); assert.ok(a.shown());
  delete globalThis.OGAuth;
});

test("a year-by-month table of values becomes returns from its second month, with a report", async () => {
  const a = await member(); let v = 100; const nav = ["NAV per share", ...yearTable(2016, 8).slice(1).map((l) => { const [y, ...m] = l.split(","); return [y, ...m.map((x) => (v *= 1.004 + parseFloat(x) / 100).toFixed(3))].join(","); })]; nav[0] = "Lakeside NAV per share\nYear," + MON;
  a.add(nav.join("\n")); assert.match(a.$("inputNotice").innerHTML, /account balances or prices|running total/); (a.$("noticeConvert").onclick ? a.$("noticeConvert") : a.$("noticeUnit")).fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, /We read 95 monthly returns from your year-by-month table “Lakeside NAV per share” \(2016-02-01 to 2023-12-31; yearly totals ignored\)\. They were converted from the balances or values in your file/);
  assert.doesNotMatch(a.offer().why, /needs the date/); a.$("flowsUnit").fire("click"); const s = a.sign(); assert.ok(Array.isArray(s), s); assert.equal(s[0], "The values come from a table with a row for each year and a column for each month, titled “Lakeside NAV per share”."); assert.equal(a.sent[0].dates[0], "2016-02-29"); assert.equal(a.sent[0].dates.length, 95); assert.equal(a.$("attStart").value, "2016-02-01"); delete globalThis.OGAuth;
});

test("the name on the report belongs to one record: another column, table, file or text clears it, and the same record keeps it", async () => {
  const a = await member(), name = () => a.$("attSubject").value, set = () => { a.$("attSubject").value = "Fund B"; }, two = "Date,Fund A,Fund B\n" + DAYS.map((d, i) => [d, up(i), up(i + 3)].join(",")).join("\n");
  a.add(two); a.pick("2"); set(); a.sign(); assert.equal(a.sent[0].subject, "Fund B"); a.$("trials").set(2); a.$("run").fire("click"); assert.equal(name(), "Fund B", "the same record"); a.$("otherColumn").fire("click"); a.pick("1"); assert.equal(name(), ""); a.sign(); assert.equal(a.sent[0].subject, undefined);
  set(); a.add(col("Net return", up)); assert.equal(name(), "", "another file"); set(); a.$("data").set(a.$("data").value + "\n2024-01-02,0.001"); a.$("run").fire("click"); assert.equal(name(), "", "another text"); a.add(["Gross", ...yearTable(2016, 8), "Net", ...yearTable(2016, 8, 5)].join("\n")); a.pick("0"); set(); a.$("otherColumn").fire("click"); a.pick("1"); assert.equal(name(), "", "another table");
  a.add(col("NAV per Share", (i) => curve[i])); a.$("noticeConvert").fire("click"); set(); a.$("run").fire("click"); assert.equal(name(), "Fund B"); delete globalThis.OGAuth;
});

test("a month that hasn't ended is left out, on the page as on the server", async () => {
  const a = await member(), now = new Date(), y = now.getUTCFullYear(), m = now.getUTCMonth(), end = (k) => new Date(Date.UTC(y, m - k + 1, 0)).toISOString().slice(0, 10), rows = Array.from({ length: 90 }, (_, i) => end(89 - i) + "," + (0.02 + 0.01 * Math.sin(i)).toFixed(4));
  const open = ING.stillOpen(Date.parse(end(0)), 12); a.add("Month,Return\n" + rows.map((l) => l.slice(0, 7) + l.slice(10)).join("\n")); const s = a.sign(); assert.ok(Array.isArray(s), s); assert.equal(a.sent[0].dates.at(-1), open ? end(1) : end(0)); if (open) assert.match(a.$("readNote").textContent, /We left out \w+ \d{4}, because it hasn’t ended yet\./);
  const at = (t) => Date.parse(t); assert.deepEqual(["2026-12-28", "2026-12-30", "2026-12-31", "2027-01-02"].map((d) => ING.stillOpen(at("2026-12-31"), 12, at(d))), [true, true, false, false]); assert.deepEqual(["2027-01-28", "2027-01-29"].map((d) => ING.stillOpen(at("2027-01-31"), 12, at(d))), [true, false], "the last weekday is enough");
  assert.deepEqual([ING.stillOpen(at("2026-10-01"), 4, at("2026-12-28")), ING.stillOpen(at("2026-10-31"), 4, at("2026-12-28")), ING.stillOpen(at("2026-12-28"), 52, at("2026-12-30")), ING.stillOpen(at("2026-12-25"), 52, at("2026-12-25")), ING.stillOpen(at("2026-12-29"), 252, at("2026-12-28")), ING.stillOpen(at("2026-12-30"), 252, at("2026-12-28"))], [true, false, true, false, false, true]);
  delete globalThis.OGAuth;
});


test("the verify page says what each version's fingerprint covers, and links the sample's file only for the sample it belongs to", async () => {
  const html = read("web/verify.html"), submitted = { from: "returns", text: ["The returns come from a table.", "They were <b>submitted</b> as returns."] };
  const show = async (v, id = "og_" + "a".repeat(32), subject = "Acme", more = {}) => {
    const { $, js, doc } = stage(html), asserted = { subject, period_start: "2020-01-31", period_end: "2024-12-31", ...(v === 5 ? { submitted } : {}) }; for (const k of ["submittedBox", "sampleNote", "sampleFile", "detail"]) $(k).classList.add("hide");
    const data = { valid: true, key_id: "k1", signature: "s", canonical: "{}", public_key: "p", attestation: { v, id, verdict: "LIKELY_REAL", metrics: { dsr: 0.98, ...more.metrics }, notes: more.notes, commitment: "c", issued_at: "2026-12-28T00:00:00Z", asserted } };
    new Function("window", "document", "location", "fetch", "crypto", "OverfitGuard", js("function render(data)"))({}, doc, { search: "?id=" + id, pathname: "/verify" }, async () => ({ ok: true, status: 200, json: async () => data }), {}, OG); for (let i = 0; i < 9; i++) await null; assert.ok(!$("detail").classList.contains("hide")); return $;
  };
  for (const [v, name, of, proven] of [[1, /final 35%/, /^the final 35% of the returns, without dates$/, /^the final 35% of the data$/], [3, /final 35%/, /^the final 35%/, /final 35%/], [4, /of the returns$/, /^all the returns behind the report, without dates$/, /^the data$/], [5, /of the returns$/, /with their dates$/, /^the data$/]]) {
    const $ = await show(v); assert.match($("commitName").textContent, name); assert.match($("fpOf").textContent, of); assert.match($("fpProven").textContent, proven); assert.equal($("submittedBox").classList.contains("hide"), v !== 5); if (v === 5) assert.match($("submittedBody").innerHTML, /The returns come from a table\..*&lt;b&gt;submitted/);
  }
  // how many returns were scored separately, for every version, and what to know about the result from version 6
  for (const v of [1, 2, 3, 4, 5, 6]) { const $ = await show(v, undefined, undefined, { metrics: { n_periods: 60, ...(v === 6 ? { n_last: 30 } : {}) }, notes: v === 6 ? ["Measured against zero.", "<i>"] : undefined }); assert.equal($("lastPart").textContent, "the last 30 of 60 returns"); assert.match($("metrics").innerHTML, /Scored separately<\/div><div class="v">last 30 of 60/);
    assert.equal($("scopeEarly").classList.contains("hide"), v === 6); assert.equal($("knowBox").classList.contains("hide"), v !== 6); if (v === 6) assert.match($("knowBody").innerHTML, /Measured against zero\.<\/div>.*&lt;i&gt;/); }
  const long = await show(4, undefined, undefined, { metrics: { n_periods: 2600 } }); assert.equal(long("lastPart").textContent, "the last 910 of 2,600 returns"); assert.ok(long("scopeEarly").classList.contains("hide"));
  assert.match(html, /a fund that simply followed a rising market, or earned interest on cash, can pass/);
  const old = await show(1, "og_" + "7".repeat(32), "Sample strategy"), own = await show(4, "og_1c75f6fa30229ec24aef07b73f31c17f", "Sample strategy"); assert.deepEqual([old("sampleNote"), old("sampleFile"), own("sampleNote"), own("sampleFile")].map((e) => e.classList.contains("hide")), [false, true, false, false]);
});

test("wherever a report is sold, its conditions stand beside the price", () => {
  for (const f of ["web/for-managers.html", "web/backtest.html", "web/how-to-use.html", "web/index.html"]) { const h = read(f); assert.match(h, /A report needs the date of each return, and daily, weekly or monthly returns\. We can’t issue one from a list of trades\. If money was added or taken out, use a file with returns or a value per share, not balances or profit amounts\./, f); assert.doesNotMatch(h, /any passing audit/i, f); }
  for (const f of ["web/for-managers.html", "web/for-allocators.html"]) assert.match(read(f), /live sample was issued by an earlier version, so it doesn’t show the part “What was submitted”/, f);
  for (const f of ["web/faq.html", "web/for-allocators.html", "web/privacy.html"]) { assert.match(read(f), /up to 60 (of them|dates)/, f); assert.doesNotMatch(read(f), /We refuse a file with missing (periods|days or months)|up to ten dates/, f); }
});


test("a line of what we read from a workbook is a row of the sheet, also after blank rows and headings on two lines", async () => {
  const X = require("../vendor/xlsx.full.min.js"), G = (await import("../grid.js")).default, ws = X.utils.aoa_to_sheet([[], ["Maple Advisory"], [], ["Account\nnumber", "Value"], ["6001", 100000], [], ["6002", 200000], ["Total", 300000], ["6003", 50000]]), wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "S");
  const got = ING.readWorkbook(X, X.read(X.write(wb, { type: "array", bookType: "xlsx" }), { type: "array", cellNF: true })), lines = got.csv.split("\n"); assert.deepEqual([lines[1], lines[3], lines[6], lines[7]], ["Maple Advisory,", "Account number,Value", "6002,200000", "Total,300000"]); assert.deepEqual([lines[0], lines[2], lines[5]], ["", "", ""]);
  // a format that reaches the last row and column of Excel costs nothing
  ws["!ref"] = "A1:XFD1048576"; const t = Date.now(); assert.equal(ING.readWorkbook(X, wb).csv, got.csv); assert.ok(Date.now() - t < 1500); assert.ok(G);
  // hidden rows: only those whose return was used are signed
  const a = await member(), book = (hide) => { const s = X.utils.aoa_to_sheet([["Acme"], ["Internal: draft"], ["Date", "Net return"], ...DAYS.map((d, i) => [d, +up(i)])]), w = X.utils.book_new(); s["!rows"] = []; hide.forEach((r) => (s["!rows"][r - 1] = { hidden: true })); X.utils.book_append_sheet(w, s, "R"); return new Uint8Array(X.write(w, { type: "array", bookType: "xlsx", cellStyles: true })); };
  a.add(book([2, 10, 11]), "h.xlsx"); assert.deepEqual(a.sign().slice(2), ["2 rows were hidden in the issuer’s spreadsheet. The numbers in them are included."]); a.add(book([2]), "h.xlsx"); assert.equal(a.sign().length, 2); delete globalThis.OGAuth;
});

test("a table whose years we can't place says how to write it; a failed checkout doesn't go on saying that it is opening", async () => {
  const a = app(); a.file(yearTable(2016, 8).map((l) => l.replace(/^(\d)/, "FY$1")).join("\n")); a.$("run").fire("click"); assert.ok(!a.shown()); assert.match(a.$("err").textContent, /Write each year as 2019 and each month as Jan/); assert.doesNotMatch(a.$("inputNotice").innerHTML, /Which column/);
  const banner = /if\(\/taking you to checkout\/\.test\(\$\('topBanner'\)\.textContent\)\) showBanner\(''\);/; assert.match(HTML.slice(HTML.indexOf("function startProCheckout")), banner); assert.match(HTML, /'✓ Signed in — taking you to checkout…'/);
});
