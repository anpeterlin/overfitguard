// Guards the browser input parser in web/index.html: it must tolerate the messy, real-world
// formats people actually paste (percent signs, currency, thousands separators, accounting
// negatives, unicode minus), pick the returns column out of a CSV, and read a single equity
// column without mis-splitting on a thousands comma. These are silent-wrong-answer traps, so
// they're worth locking down. Run: node --test web/_parity/check_parser.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const src = readFileSync(join(repo, "web", "index.html"), "utf8");

// Pull a top-level `function name(...){...}` out of the page by brace-matching, so we can
// exercise the real implementation rather than a copy that could drift.
function extractFn(name) {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, `${name}() missing from web/index.html`);
  let k = src.indexOf("{", i), depth = 0;
  for (; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}") { depth--; if (depth === 0) { k++; break; } }
  }
  return src.slice(i, k);
}

const bundle =
  ["cleanNum", "looksLikeDate", "splitLine", "chooseDelim", "parseReturns"].map(extractFn).join("\n") +
  "\nreturn { cleanNum, chooseDelim, parseReturns };";
// eslint-disable-next-line no-new-func
const { cleanNum, parseReturns } = new Function(bundle)();

test("cleanNum tolerates messy spreadsheet formats", () => {
  assert.equal(cleanNum("0.004"), 0.004);
  assert.ok(Math.abs(cleanNum("0.40%") - 0.004) < 1e-12, "percent not divided by 100");
  assert.ok(Math.abs(cleanNum("-1.20%") + 0.012) < 1e-12);
  assert.equal(cleanNum("$1,234.56"), 1234.56, "currency + thousands");
  assert.equal(cleanNum("(0.5)"), -0.5, "accounting negative");
  assert.equal(cleanNum("1,000"), 1000, "thousands group");
  assert.equal(cleanNum("1,234,567"), 1234567, "multi-group thousands");
  assert.ok(Math.abs(cleanNum("0,50") - 0.5) < 1e-12, "non-grouped lone comma = decimal");
  assert.ok(Math.abs(cleanNum("−0.3") - -0.3) < 1e-12, "unicode minus");
  assert.equal(cleanNum("+0.2"), 0.2);
  assert.equal(cleanNum('"0.004"'), 0.004, "quoted cell unwrapped");
  assert.equal(cleanNum('"$1,234.56"'), 1234.56, "quoted currency+thousands");
  assert.equal(cleanNum("﻿0.004"), 0.004, "BOM stripped");
  assert.ok(Number.isNaN(cleanNum("abc")));
  assert.ok(Number.isNaN(cleanNum("")));
});

test("parseReturns survives the real-world shapes the fuzzer exercised", () => {
  // multi-word header on a single column (used to desync the column index -> 0 parsed)
  assert.deepEqual(parseReturns("Daily Return\n0.004\n-0.002\n0.006"), [0.004, -0.002, 0.006]);
  // a date row with NO header must not be eaten as a header
  assert.deepEqual(parseReturns("2020-01-01,0.004\n2020-01-02,-0.002\n2020-01-03,0.006"), [0.004, -0.002, 0.006]);
  // a YYYYMMDD date column (whitespace separated) must still split, not concatenate
  assert.deepEqual(parseReturns("20200101 0.004\n20200102 -0.002\n20200103 0.006"), [0.004, -0.002, 0.006]);
  // quoted thousands in a multi-column CSV (how Excel/Sheets export comma-containing fields)
  assert.deepEqual(parseReturns('date,balance\n2020-01-01,"1,000.00"\n2020-01-02,"1,004.00"'), [1000, 1004]);
  // BOM on the first value
  assert.deepEqual(parseReturns("﻿0.004\n-0.002\n0.006"), [0.004, -0.002, 0.006]);
  // a P&L-style header synonym
  assert.deepEqual(parseReturns("Net P&L\n0.01\n-0.02"), [0.01, -0.02]);
});

test("parseReturns reads a single $ equity column without mis-splitting on thousands commas", () => {
  const txt = ["$1,000.00", "$1,004.00", "$1,002.50"].join("\n");
  assert.deepEqual(parseReturns(txt), [1000, 1004, 1002.5]);
});

test("parseReturns picks the returns column from a CSV with a date column + header", () => {
  const txt = "date,equity,return\n2020-01-01,100,0.004\n2020-01-02,100.4,-0.002\n2020-01-03,100.2,0.006";
  assert.deepEqual(parseReturns(txt), [0.004, -0.002, 0.006]);
});

test("parseReturns handles a percent-formatted column", () => {
  const r = parseReturns(["ret", "0.40%", "-1.20%", "0.80%"].join("\n"));
  assert.equal(r.length, 3);
  assert.ok(Math.abs(r[0] - 0.004) < 1e-12 && Math.abs(r[1] + 0.012) < 1e-12 && Math.abs(r[2] - 0.008) < 1e-12);
});

test("parseReturns still reads a plain one-per-line numeric column", () => {
  assert.deepEqual(parseReturns("0.01\n-0.02\n0.03"), [0.01, -0.02, 0.03]);
});

test("the equity-curve and percent sanity checks are wired in the run flow", () => {
  assert.match(src, /function analyzeInput\(/, "analyzeInput() missing");
  assert.match(src, /function levelsToReturns\(/, "levelsToReturns() missing");
  assert.match(src, /kind==='levels'/, "levels branch missing from run()");
  assert.ok(src.includes('id="inputNotice"'), "input notice element missing");
});
