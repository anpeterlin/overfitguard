// Billing files made up with a known truth (blind.mjs), read by a clerk who answers every question by that truth. No wrong sum, no false letter, no "all match" over an error.
// Run: node --test web/_parity/check_feeblind.mjs       More files: BLIND=5000 FROM=1 node --test web/_parity/check_feeblind.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { make, judge, wrong, r2 } from "./blind.mjs";

const COUNT = +process.env.BLIND || 700, FROM = +process.env.FROM || 1;
test("made-up files with a known truth: every result is right, whatever the headings are", () => {
  const bad = [], hist = {}; let asked = 0, likely = 0, planted = 0, found = 0; for (let s = FROM; s < FROM + COUNT; s++) { const x = make(s * 7919), z = judge(x), w = wrong(x, z), y = judge(x, true), u = wrong(x, y); if (w) bad.push([s, w]); if (u) bad.push([s, "nonsense: " + u]); if (!w && !u && z.r && y.r) { const f = (r) => JSON.stringify([r.bad.map((q) => [q.id, r2(q.diff)]), r.gaps.map((q) => [q.id, q.gap])]); if (f(z.r) !== f(y.r)) bad.push([s, "other headings, other result"]); } hist[z.asked.length] = (hist[z.asked.length] || 0) + 1; asked += z.asked.length; likely += z.likely; if (z.r) { planted += x.e.filter((d) => Math.abs(d) > 1.001).length; found += z.r.bad.length; } }
  if (process.env.BLIND || bad.length) console.log(JSON.stringify({ files: COUNT, bad: bad.length, questions: hist, each: +(asked / COUNT).toFixed(2), likelyTrue: +(likely / asked).toFixed(3), planted, found })); assert.deepEqual(bad.slice(0, 8), []);
});
