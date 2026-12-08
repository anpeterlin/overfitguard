// Tests for the search-grid estimator in web/index.html: the control that lets a user multiply out
// their real parameter sweep (knob × values) into an honest n_trials for the Deflated Sharpe penalty.
// The wiring is inline DOM code (its behaviour is exercised by a Playwright harness), so here we (1)
// lock the arithmetic contract the UI implements, and (2) guard that the wiring is present in source
// so an accidental rename or deletion trips CI.
// Run: node --test web/_parity/check_grid.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "..", "index.html"), "utf8");

// The exact contract the estimator implements: configurations = product of each knob's value count,
// every count floored to at least 1; an empty grid is 1 configuration (a single untuned run).
function gridTrials(valueCounts) {
  if (!valueCounts.length) return 1;
  return valueCounts.reduce((t, v) => t * Math.max(1, Math.floor(Number(v) || 1)), 1);
}

test("arithmetic: product of per-knob value counts", () => {
  assert.equal(gridTrials([5, 4]), 20);
  assert.equal(gridTrials([5, 2, 3]), 30);
  assert.equal(gridTrials([2, 2]), 4);
  assert.equal(gridTrials([10, 10, 10]), 1000);
});

test("arithmetic: each count floors to at least 1 (a knob with 0/blank values can't shrink the grid)", () => {
  assert.equal(gridTrials([5, 0]), 5);
  assert.equal(gridTrials([5, NaN]), 5);
  assert.equal(gridTrials([5, 2.9]), 10); // 2.9 floors to 2
  assert.equal(gridTrials([1, 1, 1]), 1);
});

test("arithmetic: an empty grid is a single configuration, never 0", () => {
  assert.equal(gridTrials([]), 1);
});

test("markup: the estimator's elements are present and ided", () => {
  for (const id of ["gridHelp", "gridRows", "gridAdd", "gridApply", "gridTotal"]) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id} in index.html`);
  }
  // It lives under the trials field and is collapsible so it never clutters the default form.
  assert.match(html, /<details id="gridHelp"[^>]*class="gridhelp"/);
});

test("wiring: recompute multiplies the per-row values and seeds two rows", () => {
  assert.match(html, /total \*= Math\.max\(1, Math\.floor\(Number\(inp\.value\) \|\| 1\)\)/);
  assert.match(html, /addRow\(''\s*,\s*2\)\s*;\s*addRow\(''\s*,\s*2\)/); // two seed rows (2 × 2 = 4)
});

test("wiring: 'Use this number' writes the computed total into #trials", () => {
  assert.match(html, /\$\('gridApply'\)\.addEventListener\('click'/);
  assert.match(html, /\$\('trials'\)\.value = t/);
});

test("wiring: apply is disabled when there are no rows (nothing to apply)", () => {
  assert.match(html, /\$\('gridApply'\)\.disabled = \(n === 0\)/);
});
