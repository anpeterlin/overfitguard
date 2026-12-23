// Guards native spreadsheet upload: SheetJS must be vendored locally, a real .xlsx fixture must
// parse, the app must skip a cover sheet and find the returns column, and the upload path must be
// wired to the lazily-loaded vendored reader. Run: node --test web/_parity/check_xlsx.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = readFileSync(join(repo, "web", "index.html"), "utf8");

const { parseReturns } = require(join(repo, "web", "ingest.js"));

const xlsxPath = join(repo, "web", "vendor", "xlsx.full.min.js");

test("SheetJS is vendored locally (served from our own origin) and loads", () => {
  assert.ok(existsSync(xlsxPath), "web/vendor/xlsx.full.min.js is missing");
  assert.ok(statSync(xlsxPath).size > 100000, "vendored xlsx looks truncated");
  assert.ok(existsSync(join(repo, "web", "vendor", "xlsx-LICENSE.txt")), "Apache-2.0 LICENSE for the vendored dep is missing");
  const XLSX = require(xlsxPath);
  assert.equal(typeof XLSX.read, "function");
  assert.equal(typeof XLSX.utils.sheet_to_csv, "function");
});

test("a real .xlsx fixture parses: cover sheet is skipped and the returns column is found", () => {
  const XLSX = require(xlsxPath);
  const buf = readFileSync(join(repo, "web", "_parity", "fixtures", "returns.xlsx"));
  const wb = XLSX.read(buf, { type: "buffer" });
  assert.ok(wb.SheetNames.length >= 2, "fixture should have a cover sheet + a data sheet");
  const got = I.readWorkbook(XLSX, wb);
  assert.equal(got.sheet, "Returns", "should skip the cover sheet and pick the Returns sheet");
  const r = parseReturns(got.csv);
  assert.ok(r.length >= 60, `expected the full return column, got ${r.length}`);
  assert.ok(r.every((x) => Math.abs(x) < 0.1), "should extract the small return column, not the large equity column");
});

test("the app routes spreadsheet uploads through the lazily-loaded vendored reader", () => {
  assert.ok(src.includes("'/web/vendor/xlsx.full.min.js'"), "vendored reader path not referenced");
  assert.match(src, /function isSpreadsheet\(/);
  assert.match(src, /function workbookToCsv\(/);
  assert.match(src, /function loadXLSX\(/);
  assert.match(src, /XLSX\.read\(/);
  // both upload inputs accept spreadsheet types
  assert.match(src, /id="file"[^>]*accept="[^"]*\.xlsx[^"]*\.ods/);
  assert.match(src, /id="screenFile"[^>]*accept="[^"]*\.xlsx/);
});

// ---- the number in the cell, not the text on the screen ----
const I = require(join(repo, "web", "ingest.js"));
const truth = Array.from({ length: 84 }, (_, i) => Math.sin(i * 7.3) * 0.02 + 0.0123456789);
const serial = (i) => Date.UTC(2018, i + 1, 0) / 864e5 + 25569;
const sheet = (XLSX, head, rows, zDate, zNum) => {
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
  rows.forEach((_, r) => { if (zDate) ws[`A${r + 2}`].z = zDate; if (zNum) ws[`B${r + 2}`].z = zNum; });
  return ws;
};
const roundTrip = (XLSX, sheets, bookType = "xlsx", candidates) => {
  const wb = XLSX.utils.book_new();
  for (const [name, ws] of sheets) XLSX.utils.book_append_sheet(wb, ws, name);
  return I.readWorkbook(XLSX, XLSX.read(XLSX.write(wb, { type: "buffer", bookType }), { type: "array", cellNF: true }), candidates);
};
const monthly = (XLSX, zd = "yyyy-mm-dd", zn = "0%") => sheet(XLSX, ["Date", "Return"], truth.map((v, i) => [serial(i), v]), zd, zn);

test("Excel returns are read at full precision whatever the cell shows, and dates are never ambiguous", () => {
  const XLSX = require(xlsxPath);
  for (const [zd, zn] of [["yyyy-mm-dd", "0%"], ["mmm-yy", "0.0%"], ["m/d/yyyy", "0.00"], ["dd/mm/yyyy", "0.00%"], ["dddd, mmmm d, yyyy", "General"]]) for (const type of ["xlsx", "biff8", "ods"]) {
    const r = I.parseInput(roundTrip(XLSX, [["Sheet1", monthly(XLSX, zd, zn)]], type).csv), at = `${zd} ${zn} ${type}`;
    assert.equal(r.values.length, 84, at); r.values.forEach((v, i) => assert.ok(Math.abs(v - truth[i]) < 1e-9, at));
    assert.deepEqual([r.from, r.to, r.ppy], ["2018-01-31", "2024-12-31", 12], at);
  }
});

test("a summary or balance sheet in front doesn't hide the returns", () => {
  const XLSX = require(xlsxPath);
  const summary = XLSX.utils.aoa_to_sheet([["Metric", "Value"], ["CAGR", 0.15], ["Sharpe", 1.9], ["Max DD", -0.08]]);
  const nav = sheet(XLSX, ["Date", "NAV"], Array.from({ length: 300 }, (_, i) => [44927 + i, 100 + i / 10]), "yyyy-mm-dd");
  const got = roundTrip(XLSX, [["Summary", summary], ["Daily NAV", nav], ["Monthly", monthly(XLSX)]]);
  assert.deepEqual([got.sheet, got.others, I.parseInput(got.csv).values.length], ["Monthly", true, 84]);
  assert.equal(roundTrip(XLSX, [["Only", monthly(XLSX)]]).others, false);
  const grid = XLSX.utils.aoa_to_sheet([["Date", "A", "B", "C"], ...truth.map((v, i) => [serial(i), v, -v, v / 2])]);
  assert.equal(roundTrip(XLSX, [["Best", monthly(XLSX)], ["Grid", grid]], "xlsx", true).sheet, "Grid");
});
