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

// Extract the real browser parser so the test exercises the same column-detection the app uses.
function extractFn(name) {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, `${name}() missing`);
  let k = src.indexOf("{", i), d = 0;
  for (; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}") { d--; if (d === 0) { k++; break; } } }
  return src.slice(i, k);
}
const { parseReturns } = new Function(
  ["cleanNum", "looksLikeDate", "splitLine", "chooseDelim", "parseReturns"].map(extractFn).join("\n") + "\nreturn { parseReturns };"
)();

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
  // Replicate workbookToCsv's sheet pick: the first sheet whose CSV yields >=2 numeric returns.
  let picked = null;
  for (const nm of wb.SheetNames) {
    const csv = XLSX.utils.sheet_to_csv(wb.Sheets[nm], { blankrows: false });
    if (parseReturns(csv).length >= 2) { picked = nm; break; }
  }
  assert.equal(picked, "Returns", "should skip the cover sheet and pick the Returns sheet");
  const r = parseReturns(XLSX.utils.sheet_to_csv(wb.Sheets["Returns"], { blankrows: false }));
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
