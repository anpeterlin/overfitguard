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
  new Function("window", "document", "localStorage", "sessionStorage", "location", "matchMedia", "history", "FileReader", "setTimeout", "OverfitGuard", "OGIngest", "XLSX", js("function loadSample("))({ XLSX: {}, ...win }, doc, store, store, { search: "", pathname: "/web/", hash: "" }, () => ({ matches: false }), { replaceState() {} }, FileReader, (f) => f(), OG, ING, require("../vendor/xlsx.full.min.js"));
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
  // five days left out, percents without a sign: the warning outlives "Divide by 100"
  const cut = "Date,Return\n" + NYSE.map((d, i) => d + "," + (wave(i) * 100).toFixed(3)).filter((_, i) => i % 140 !== 70).join("\n"); a.file(cut, "d.csv"); assert.match(again(1), /5 trading days are missing/); a.$("noticePct").fire("click"); assert.match(again(), /5 trading days are missing/); assert.match(again(3), /2021-01-04 to 2023-12-29.*5 trading days are missing/);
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
  const odd = (h) => "Date," + h + "\n" + NYSE.map((d, i) => d + "," + wave(i).toFixed(5) + "," + (1e5 + 400 * i + 900 * Math.sin(i)).toFixed(2)).join("\n"); a.file(odd("Low Volatility,Account Value")); a.$("run").fire("click"); assert.doesNotMatch(a.$("inputNotice").innerHTML, / checked/); a.$("noticeColumn").fire("click"); assert.ok(!a.shown()); assert.equal(a.$("noticeNone").textContent, "Choose a column first.");
  chosen.col = "2"; a.$("noticeColumn").fire("click"); chosen.col = null; assert.match(a.$("inputNotice").innerHTML, /account balances or prices.*Deposits and withdrawals would then count as gains and losses/); a.$("noticeConvert").fire("click"); assert.match(a.$("readNote").textContent, /from the balances or prices in your file, so deposits and withdrawals count as gains and losses/);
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
  a.$("attStart").set("2018-01-03"); assert.match(go(), /^Your file runs from 2021-01-04 to 2023-12-29\. Enter those dates/); assert.equal(sent.length, 0); a.$("attStart").set("2021-01-01"); assert.match(go(), /^Your file runs from 2021-01-04/, "one day off is another date"); a.$("attStart").set("2021-01-04"); assert.equal(go(), ""); assert.deepEqual(sent[0].read, { column: "Return", from: "returns", start: undefined, hidden_rows: undefined, no_flows: undefined });
  // balances: only with the issuer's word that no money moved
  a.file("Date,NAV\n" + levels.join("\n"), "n.csv"); a.$("run").fire("click"); a.$("noticeConvert").fire("click"); a.$("run").fire("click"); assert.equal(a.$("noFlowsRow").style.display, ""); assert.match(go(), /worked out from balances.*tick the box/); assert.equal(sent.length, 0); a.$("attNoFlows").checked = true; assert.equal(go(), "");
  assert.deepEqual(sent[0].dates, NYSE.slice(1), "converted from balances: the first return is the second day's"); assert.deepEqual([sent[0].read.from, sent[0].read.no_flows, sent[0].read.column], ["balances", true, "NAV"]);
  a.$("data").set(NYSE.map((d, i) => good(i)).join("\n")); a.$("freq").set(252); a.$("run").fire("click"); assert.equal(a.$("attNoFlows").checked, false); assert.equal(a.$("noFlowsRow").style.display, "none"); a.$("attStart").set(NYSE[0]); a.$("attEnd").set(NYSE.at(-1)); assert.match(go(), /^A Verified Report needs the date of each return.*Add a column with the date of each return/); assert.equal(sent.length, 0);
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
  const a = app(); a.file(new Uint8Array(X.write(wb, { type: "array", bookType: "xlsx", cellStyles: true })), "r.xlsx"); a.$("run").fire("click"); assert.ok(a.shown()); assert.match(a.$("readNote").textContent, new RegExp(`^We read ${NYSE.length} daily.*We also read 2 rows that are hidden in Excel\\. Delete them from the file if they don’t belong\\.`));
});
