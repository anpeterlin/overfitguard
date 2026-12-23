// Deterministic Monte-Carlo guard for the upload/parse pipeline. Generates ~1,500 seeded, randomized
// real-world inputs (messy number formats, delimiters, quotes, headers, dates, BOM, equity curves, and
// native .xlsx/.ods workbooks) and asserts the REAL parser from web/ingest.js recovers the ground-truth
// returns every time (or correctly flags an equity curve). Run: node --test web/_parity/check_fuzz.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const XLSX = require(join(repo, "web", "vendor", "xlsx.full.min.js"));
const src = readFileSync(join(repo, "web", "index.html"), "utf8");
function extractFn(n) { const i = src.indexOf("function " + n + "("); let k = src.indexOf("{", i), d = 0; for (; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}") { d--; if (d === 0) { k++; break; } } } return src.slice(i, k); }
const { parseReturns } = require(join(repo, "web", "ingest.js"));
const P = new Function("XLSX", "parseReturns", "OGIngest",
  ["analyzeInput", "levelsToReturns", "dollarToReturns", "sheetsToCsv", "workbookToCsv", "htmlToCsv"].map(extractFn).join("\n") +
  "\nvar fromSheet;\nreturn { parseReturns, analyzeInput, levelsToReturns, dollarToReturns, workbookToCsv, htmlToCsv };")(XLSX, parseReturns, require(join(repo, "web", "ingest.js")));

let seed = 1234567;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (a) => a[ri(0, a.length - 1)];
const genReturns = (n) => { const a = []; for (let i = 0; i < n; i++) a.push(+((rnd() - 0.48) * 0.03).toFixed(6)); return a; };
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function dateStr(i) { const d = new Date(2020, 0, 1 + i); return pick([
  () => d.toISOString().slice(0, 10), () => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`,
  () => `${d.getDate()}-${MON[d.getMonth()]}-${d.getFullYear()}`, () => `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`,
])(); }
function renderNum(x, s) {
  if (s === "pct") return (x * 100).toFixed(4) + "%"; if (s === "sci") return x.toExponential(6);
  if (s === "paren") return x < 0 ? "(" + Math.abs(x).toFixed(6) + ")" : x.toFixed(6);
  if (s === "uminus") return x < 0 ? "−" + Math.abs(x) : String(x); if (s === "plus") return x >= 0 ? "+" + x : String(x);
  if (s === "ws") return "  " + x + " "; return String(x);
}
const DELIMS = [",", "\t", ";"];
const q = (c, delim, quoted) => (quoted && (delim === "," || delim === ";")) ? '"' + String(c).replace(/"/g, '""') + '"' : c;
const approx = (a, b, tol) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > tol) return false; return true; };

test("fuzz: messy text/CSV returns always recover the ground-truth series", () => {
  let fails = [];
  for (let t = 0; t < 1000; t++) {
    const n = ri(60, 200), truth = genReturns(n), style = pick(["plain","plain","pct","sci","paren","uminus","plus","ws"]);
    const delim = pick([null, ...DELIMS]), hasHeader = rnd() < 0.6, hasDate = rnd() < 0.5, extra = rnd() < 0.3,
      eol = pick(["\n", "\r\n"]), bom = rnd() < 0.2, trail = rnd() < 0.3, quoted = (delim === "," || delim === ";") && rnd() < 0.4;
    const lines = [];
    if (hasHeader) { const h = []; if (hasDate) h.push("date"); if (extra) h.push("equity"); h.push(pick(["return","ret","pnl","Return %","Daily Return","Net P&L"])); lines.push(delim ? h.map(c => q(c, delim, quoted)).join(delim) : h.join(" ")); }
    let bal = 1000;
    for (let i = 0; i < n; i++) { const c = []; if (hasDate) c.push(q(dateStr(i), delim, quoted)); if (extra) { bal *= (1 + truth[i]); c.push(q(bal.toFixed(2), delim, quoted)); } c.push(q(renderNum(truth[i], style), delim, quoted)); lines.push(delim ? c.join(delim) : c.join(" ")); }
    if (trail) lines.push("", "");
    let text = lines.join(eol); if (bom) text = "﻿" + text;
    const parsed = P.parseReturns(text);
    const tol = (style === "pct" || style === "sci") ? 1e-5 : 1e-9;
    if (!approx(parsed, truth, tol)) fails.push(`style=${style} delim=${JSON.stringify(delim)} q=${quoted} got ${parsed.length}/${n}`);
  }
  assert.equal(fails.length, 0, "text cases failed:\n" + fails.slice(0, 8).join("\n"));
});

test("fuzz: equity curves are detected and convert back to the ground-truth returns", () => {
  let fails = [];
  for (let t = 0; t < 400; t++) {
    const n = ri(60, 200), truth = genReturns(n), start = pick([1000, 10000, 100000, 1000000]), hasHeader = rnd() < 0.5, hasDate = rnd() < 0.5, dollar = rnd() < 0.6;
    let b = start, vals = [b]; for (const r of truth) { b *= (1 + r); vals.push(b); }
    const lines = []; if (hasHeader) lines.push(hasDate ? "date,balance" : "balance");
    for (let i = 0; i < vals.length; i++) { let money = dollar ? ("$" + vals[i].toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })) : vals[i].toFixed(2); lines.push(hasDate ? (dateStr(i) + "," + (money.indexOf(",") >= 0 ? '"' + money + '"' : money)) : money); }
    const parsed = P.parseReturns(lines.join("\n")); const info = P.analyzeInput(parsed); const tol = Math.max(1e-6, 0.02 / start);
    if (info.kind !== "levels") fails.push(`not flagged levels (kind=${info.kind}) start=${start}`);
    else if (!approx(P.levelsToReturns(parsed), truth, tol)) fails.push(`convert off start=${start}`);
  }
  assert.equal(fails.length, 0, "levels cases failed:\n" + fails.slice(0, 8).join("\n"));
});

test("fuzz: cumulative 'growth of $1' curves are detected and convert back to returns", () => {
  let fails = [];
  for (let t = 0; t < 300; t++) {
    const n = ri(60, 200), truth = genReturns(n);
    let g = 1, cum = [g]; for (const r of truth) { g *= (1 + r); cum.push(g); }
    const text = cum.map((x) => x.toFixed(6)).join("\n");
    const parsed = P.parseReturns(text), info = P.analyzeInput(parsed);
    if (info.kind !== "cumulative" && info.kind !== "levels") fails.push(`not detected (kind=${info.kind})`);
    else if (!approx(P.levelsToReturns(parsed), truth, 1e-5)) fails.push("convert off");
  }
  assert.equal(fails.length, 0, "cumulative cases failed:\n" + fails.slice(0, 6).join("\n"));
});

test("fuzz: dollar P&L amounts are detected and convert via a starting capital", () => {
  let fails = [];
  for (let t = 0; t < 300; t++) {
    const n = ri(60, 200), capital = pick([5000, 10000, 50000, 100000]);
    const pnl = [], truth = []; let eq = capital;
    for (let i = 0; i < n; i++) { const d = +((rnd() - 0.48) * capital * 0.03).toFixed(2); pnl.push(d); truth.push(d / eq); eq += d; }
    const parsed = P.parseReturns(pnl.join("\n")), info = P.analyzeInput(parsed);
    if (info.kind !== "dollar") fails.push(`not detected (kind=${info.kind}) capital=${capital}`);
    else if (!approx(P.dollarToReturns(parsed, capital), truth, 1e-9)) fails.push("convert off");
  }
  assert.equal(fails.length, 0, "dollar cases failed:\n" + fails.slice(0, 6).join("\n"));
});

test("fuzz: MT4/MT5-style .htm statements parse via SheetJS", () => {
  let fails = [];
  for (let t = 0; t < 40; t++) {
    const n = ri(60, 150), truth = genReturns(n);
    let rows = "<html><body><table><tr><th>Ticket</th><th>Close Time</th><th>Profit</th><th>Balance</th></tr>";
    let bal = 10000, sum = 0; for (let i = 0; i < n; i++) { const d = (truth[i] * bal).toFixed(2); bal += +d; sum += +d; rows += `<tr><td>${i}</td><td>${dateStr(i)}</td><td>${d}</td><td>${bal.toFixed(2)}</td></tr>`; }
    rows += "</table></body></html>";
    const csv = P.htmlToCsv(rows), parsed = P.parseReturns(csv);
    if (Math.abs(parsed.reduce((a, b) => a + b, 0) - sum) > 0.01) fails.push(`profit total ${sum}`);     // one row per weekday, nothing lost or counted twice
    else if (!["dollar", "levels"].includes(P.analyzeInput(parsed).kind)) fails.push(`kind=${P.analyzeInput(parsed).kind}`);
  }
  assert.equal(fails.length, 0, "htm cases failed:\n" + fails.slice(0, 6).join("\n"));
});

test("fuzz: native workbooks (.xlsx/.ods/.xls) always recover the return column", () => {
  let fails = [];
  for (let t = 0; t < 60; t++) {
    const n = ri(60, 150), truth = genReturns(n), cover = rnd() < 0.5, hasDate = rnd() < 0.6, extra = rnd() < 0.4, bt = pick(["xlsx", "xlsx", "ods", "biff8"]);
    const wb = XLSX.utils.book_new(); if (cover) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Summary"], ["x"]]), "Cover");
    const rows = []; const h = []; if (hasDate) h.push("date"); if (extra) h.push("equity"); h.push("return"); rows.push(h);
    let bal = 1000; for (let i = 0; i < n; i++) { const r = []; if (hasDate) r.push(dateStr(i)); if (extra) { bal *= (1 + truth[i]); r.push(+bal.toFixed(4)); } r.push(truth[i]); rows.push(r); }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Data");
    const csv = P.workbookToCsv(new Uint8Array(XLSX.write(wb, { type: "array", bookType: bt })));
    if (!approx(P.parseReturns(csv), truth, 1e-6)) fails.push(`bookType=${bt} cover=${cover}`);
  }
  assert.equal(fails.length, 0, "workbook cases failed:\n" + fails.slice(0, 8).join("\n"));
});
