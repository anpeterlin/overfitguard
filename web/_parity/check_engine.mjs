// The statistics engine against answers it did not produce: published examples, scipy 1.17 / numpy, and arithmetic done by hand.
// Run: node --test web/_parity/check_engine.mjs
import test from "node:test";
import assert from "node:assert/strict";
import OG from "../overfitguard.js";
const near = (a, b, tol = 1e-9, what = "") => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what} ${a} is not ${b}`), many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
// Two records written as whole numbers, so scipy could be given exactly the same ones. A: skewed, no carry-over. C: each value stays for five periods.
const A = many(200, (i) => ((i * 37) % 101 - 46) / 5000 - (i % 17 === 3 ? 0.02 : 0)), C = many(200, (i) => ((Math.floor(i / 5) * 29) % 23 - 9) / 3000);
const mulberry32 = (a) => () => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = (r) => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }, noise = (seed, n) => { const r = mulberry32(seed); return many(n, () => gauss(r) / 100); };
const stat = (x) => { const m = x.reduce((s, v) => s + v, 0) / x.length; return { m, sd: Math.sqrt(x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1)) }; }, withT = (x, t) => { const { m, sd } = stat(x); return x.map((v) => v - m + t * sd / Math.sqrt(x.length)); };      // the same noise, moved to have exactly this t-statistic

test("inverse normal: the author's own check values, and scipy far into both tails", () => {
  near(OG.normInvCdf(0.25), -0.6744897501960817, 1e-15); near(OG.normInvCdf(0.001), -3.090232306167813, 1e-15); near(OG.normInvCdf(1e-20), -9.262340089798409, 1e-15);      // Wichura (1988), AS 241
  for (const [p, z] of [[1e-300, -37.0470962993612], [1e-100, -21.273453560965322], [1e-12, -7.034483825301131], [1e-11, -6.706023155495137], [2e-11, -6.604077590405635], [1e-9, -5.9978070150076865], [1e-6, -4.753424308822899], [0.01, -2.3263478740408408], [0.025, -1.9599639845400545], [0.05, -1.6448536269514729], [0.074, -1.4466320671589785], [0.076, -1.4325027208258116], [0.1, -1.2815515655446004], [0.4, -0.2533471031357997]]) {
    near(OG.normInvCdf(p), z, 1e-14, p); if (p > 1e-4) near(OG.normInvCdf(1 - p), -z, 1e-12, 1 - p); }
  assert.equal(OG.normInvCdf(0.5), 0); assert.equal(OG.normInvCdf(0), -Infinity); assert.equal(OG.normInvCdf(1), Infinity);
});

// The probability curve is the usual five-term one (Abramowitz and Stegun 7.1.26), good to 0.0000001. Screens show three decimals.
const PROB = 1.5e-7;
test("normal probabilities agree with scipy", () => {
  for (const [x, p] of [[-6, 9.865876450376946e-10], [-3, 0.0013498980316300933], [-1, 0.15865525393145707], [-0.5, 0.3085375387259869], [0, 0.5], [0.3, 0.6179114221889526], [1, 0.8413447460685429], [1.6448536269514722, 0.95], [2.5, 0.9937903346742238], [4, 0.9999683287581669]]) near(OG.normCdf(x), p, PROB, x);
});

test("skewness, kurtosis and the yearly Sharpe agree with scipy's unbiased figures and with a sum done by hand", () => {
  // 1, 2, 3, 6: mean 3, squares 4+1+0+9 = 14, cubes -8-1+0+27 = 18, fourths 16+1+0+81 = 98
  near(OG.pandasSkew([1, 2, 3, 6]), 4 * Math.sqrt(3) / 2 * 18 / 14 ** 1.5); near(OG.pandasKurtExcess([1, 2, 3, 6]), 4 * 5 * 3 * 98 / (2 * 1 * 14 ** 2) - 3 * 9 / 2); near(OG.annualizedSharpe([1, 2, 3, 6], 4), 3 / Math.sqrt(14 / 3) * 2);
  near(OG.pandasSkew(A), -1.0208842462794192); near(OG.pandasKurtExcess(A), 1.6546999807697258); near(OG.annualizedSharpe(A, 252), -0.8013349124398603); near(OG.annualizedSharpe(A), -0.8013349124398603);
  near(OG.pandasSkew(C), 0.04770553871228464); near(OG.pandasKurtExcess(C), -1.2547140620033241); near(OG.annualizedSharpe(C, 252), 3.8364922977114717);
  assert.ok(Number.isFinite(OG.pandasSkew([1, 2, 4]))); assert.ok(Number.isNaN(OG.pandasSkew([1, 2]))); assert.ok(Number.isNaN(OG.pandasKurtExcess([1, 2, 4]))); assert.equal(OG.pandasSkew([5, 5, 5, 5]), 0); assert.equal(OG.pandasKurtExcess([5, 5, 5, 5]), 0); near(OG.annualizedSharpe([0.01, 0.03], 1), Math.SQRT2);
  assert.equal(OG.annualizedSharpe(many(90, () => 0.001)), 0); assert.equal(OG.annualizedSharpe([0.01]), 0);      // a flat line, or one number, has no Sharpe
});

test("minimum track record: the paper's example, Sharpe 2 against 1 at 95%", () => {
  // Bailey and Lopez de Prado (2012): 2.73 years of daily returns, 2.83 of weekly, 3.24 of monthly
  for (const [ppy, years] of [[252, 2.73], [52, 2.83], [12, 3.24]]) { const r = OG.minTrackRecordLength({ sharpe: 2, benchmarkSharpe: 1, confidence: 0.95, ppy }); assert.equal(r.years.toFixed(2), years.toFixed(2)); near(r.minTRL, r.years * ppy); near(r.srPerPeriod, 2 / Math.sqrt(ppy)); }
  near(OG.minTrackRecordLength({ sharpe: 0.5, skew: -1, kurtosis: 5 }).minTRL, 1 + (1 + 0.5 + 0.25) * (1.6448536269514722 / 0.5) ** 2);      // per period, 95% and a bar of zero unless told otherwise
  for (const bad of [{ sharpe: NaN }, { sharpe: 1, benchmarkSharpe: NaN }, { sharpe: 1, confidence: 1 }, { sharpe: 1, confidence: 0 }, { sharpe: 1, benchmarkSharpe: 1 }, { sharpe: 1, skew: 2, kurtosis: 1 }]) { const r = OG.minTrackRecordLength(bad); assert.equal(r.ok, false); assert.equal(r.minTRL, Infinity); }
});

test("probabilistic and deflated Sharpe agree with scipy", () => {
  near(OG.probabilisticSharpeRatio(A, 0, 252), 0.23260563666797196, PROB); near(OG.probabilisticSharpeRatio(A), 0.23260563666797196, PROB); near(OG.probabilisticSharpeRatio(A, 1, 252), 0.05033253139519732, PROB); near(OG.probabilisticSharpeRatio(C, 1, 12), 0.2535965375283126, PROB);
  for (const [r, want] of [[A, [0.23260563666797196, 0.10564099387617593, 0.010586338619923351, 3.3681252094610085e-5]], [C, [0.9996756220789356, 0.998077533676176, 0.9668040427809994, 0.5616859937582787]]]) [1, 2, 10, 1000].forEach((n, i) => near(OG.deflatedSharpeRatio(r, n, 252), want[i], PROB, n));
  // The best of N worthless tries, from the paper: the largest of 100 standard normals is 2.51 on average, and its formula gives 0.4228 x 2.326 + 0.5772 x 2.680 = 2.53
  near(OG.deflatedSharpeFromStats({ sharpe: 0, periods: 1001, trials: 100 }).srStarPerPeriod * Math.sqrt(1000), 2.5306, 1e-3); near(OG.deflatedSharpeFromStats({ sharpe: 0, periods: 1001 }).dsr, 0.5);
  assert.equal(OG.deflatedSharpeRatio([0.01, 0.02], 1), 0); assert.equal(OG.probabilisticSharpeRatio([0.01, 0.02]), 0);
  for (const n of [1e6, 1e15, 1e20]) assert.ok(Number.isFinite(OG.deflatedSharpeFromStats({ sharpe: 0.1, periods: 1000, trials: n }).srStarPerPeriod), n);
});

test("carry-over between periods: measured as numpy does, used only when it is clearly there, and capped", () => {
  const c = OG.autocorrelationInflation(C); near(c.rho, 0.7726554359152483); near(c.factor, 7.797219357549366); const a = OG.autocorrelationInflation(A); near(a.rho, -0.2619156806278771); assert.equal(a.factor, 1);
  assert.deepEqual(OG.autocorrelationInflation([0.1, 0.2]), { rho: 0, factor: 1 }); assert.deepEqual(OG.autocorrelationInflation(many(80, () => 0.1)), { rho: 0, factor: 1 }); near(OG.autocorrelationInflation([1, 2, 4]).rho, -1 / 42);      // distances -4/3, -1/3, 5/3: (4 - 5) over (16 + 1 + 25)
  const cut = 1.645 / Math.sqrt(400), v = (rho) => OG.deflatedSharpeFromStats({ sharpe: 0.1, periods: 400, trials: 1, autocorrelation: rho }).variance; near(v(cut), v(0)); near(v(cut + 1e-9), v(0) * (1 + cut) / (1 - cut), 1e-6); near(v(0.99), v(0) * 39);      // (1+0.95)/(1-0.95)
});

test("the audit: split, figures and confidence agree with numpy and scipy", () => {
  const c = OG.validate(C, { nTrials: 10 }); assert.equal(c.nPeriods, 200); near(c.inSampleSharpe, 3.3831731627419153); near(c.outOfSampleSharpe, 4.640380042085405); near(c.fullSharpe, 3.8364922977114717); near(c.oosRetention, 4.640380042085405 / 3.3831731627419153); near(c.deflatedSharpe, 0.3619417355045156, PROB);
  assert.equal(c.verdict, "LIKELY_OVERFIT"); assert.match(c.notes.join(" "), /autocorrelation 0\.77\).*adjusted for that.*10 trials.*only 36\.2%/s); assert.equal(c.holdoutFrac, 0.35); near(OG.validate(C).deflatedSharpe, 0.8890184820192433, PROB); assert.equal(OG.validate(C).nTrials, 1);
  const a = OG.validate(A, { nTrials: 2 }); near(a.inSampleSharpe, -1.0599356427646298); near(a.outOfSampleSharpe, -0.2905105865587752); assert.ok(Number.isNaN(a.oosRetention)); near(a.deflatedSharpe, 0.10564099387617593, PROB); assert.equal(a.verdict, "FAILS_OUT_OF_SAMPLE"); assert.doesNotMatch(a.notes.join(" "), /autocorrelation/);
  near(OG.validate(C, { periodsPerYear: 12 }).fullSharpe, 3.8364922977114717 * Math.sqrt(12 / 252));
  // Where the record is cut: 65% of it, halves to the even number as Python does, and never fewer than 30 on either side. The switch from 0 to 1 shows which side each return is on.
  for (const [n, frac, cut] of [[100, 0.35, 65], [90, 0.35, 58], [70, 0.35, 40], [60, 0.35, 30], [95, 0.35, 62], [103, 0.35, 67], [127, 0.35, 83], [101, 0.5, 50], [103, 0.5, 52], [100, 0.9, 30], [100, 0.1, 70]]) { const x = many(n, (i) => (i < cut ? 0.01 : 0.02) + (i % 2 ? 1e-5 : -1e-5)), r = OG.validate(x, { holdoutFrac: frac }); assert.ok(r.inSampleSharpe > 1e4 && r.outOfSampleSharpe > 2e4, `${n}: ${r.inSampleSharpe} ${r.outOfSampleSharpe}`); }
  const few = OG.validate(many(59, (i) => (i % 3) / 100)); assert.equal(few.verdict, "INSUFFICIENT_DATA"); assert.equal(few.nPeriods, 59); assert.deepEqual([few.deflatedSharpe, few.fullSharpe, few.inSampleSharpe, few.outOfSampleSharpe], [0, 0, 0, 0]); assert.equal(OG.validate(null).nPeriods, 0); assert.match(few.notes[0], /60/); assert.notEqual(OG.validate(many(60, (i) => (i % 3) / 100)).verdict, "INSUFFICIENT_DATA"); assert.equal(OG.validate([null, "", ...many(59, (i) => i % 3)]).nPeriods, 59, "a blank is not a 0% return");
});

test("the audit: each verdict, from records made to deserve it", () => {
  const up = (n, m) => many(n, (i) => m + (i % 2 ? 0.01 : -0.01)), go = (r, o) => OG.validate(r, { periodsPerYear: 252, ...o });      // the mean over a swing of 1% each way
  assert.equal(go(up(400, 0.003)).verdict, "LIKELY_REAL"); assert.equal(go([...up(260, 0.004), ...up(140, 0.001)]).verdict, "SURVIVES_DEFLATION_BUT_DECAYS_OOS"); assert.equal(go([...up(260, 0.004), ...up(140, -0.001)]).verdict, "FAILS_OUT_OF_SAMPLE"); assert.equal(go(up(400, 0.0005)).verdict, "INCONCLUSIVE"); assert.equal(go(up(400, 0.0005), { nTrials: 100 }).verdict, "LIKELY_OVERFIT");
  assert.equal(go([...up(260, 0.004), ...up(140, 0.0021)]).verdict, "LIKELY_REAL"); assert.equal(go([...up(260, 0.004), ...up(140, 0.0019)]).verdict, "SURVIVES_DEFLATION_BUT_DECAYS_OOS");      // keeps at least half
  assert.equal(go([...up(260, 0.004), ...up(140, 0)]).verdict, "FAILS_OUT_OF_SAMPLE"); const late = go([...up(260, -0.0002), ...up(140, 0.004)]); assert.match(late.notes.join(" "), /nothing for the final stretch to confirm/); assert.ok(Number.isNaN(late.oosRetention)); assert.doesNotMatch(go(up(400, 0.003)).notes.join(" "), /nothing for the final stretch/);
  const weak = go([...up(260, 0.0003), ...up(140, 0.0006)]); assert.ok(weak.inSampleSharpe > 0 && weak.inSampleSharpe < 1); near(weak.oosRetention, 2, 0.01); assert.doesNotMatch(weak.notes.join(" "), /nothing for the final stretch/);      // a small edge is still an edge
  // Either side of the two bars, by scipy: 0.9470 and 0.9511 after one try; 0.5085 after ten and 0.4896 after eleven
  for (const [m, n, dsr, v] of [[0.00081, 1, 0.9469488780215819, "INCONCLUSIVE"], [0.00083, 1, 0.951125351785845, "LIKELY_REAL"], [0.0008, 10, 0.5085425089713003, "INCONCLUSIVE"], [0.0008, 11, 0.4895538862429343, "LIKELY_OVERFIT"]]) { const x = go(up(400, m), { nTrials: n }); near(x.deflatedSharpe, dsr, PROB); assert.equal(x.verdict, v, `${m} after ${n}`); }
  const s = noise(21, 400); for (let i = 1; i < 400; i++) s[i] += 0.2 * s[i - 1]; const f = OG.autocorrelationInflation(s).factor; assert.ok(f > 1 && f < 2); assert.match(OG.validate(s).notes.join(" "), /adjusted for that/);
});

test("the audit: a benchmark is used only when it covers the same periods", () => {
  const r = many(200, (i) => 0.002 + (i % 2 ? 0.01 : -0.01)), low = r.map((x) => x - 0.001), high = r.map((x) => x + 0.001);
  const l = OG.validate(r, { benchmark: low }), h = OG.validate(r, { benchmark: high }), s = OG.validate(r, { benchmark: low.slice(1) }), none = OG.validate(r); near(l.benchmarkSharpe, 0.001 / Math.sqrt(1e-4 * 200 / 199) * Math.sqrt(252)); assert.equal(l.beatsBenchmarkOos, true); assert.equal(h.beatsBenchmarkOos, false); assert.match(h.notes.join(" "), /Does NOT beat the benchmark/); assert.doesNotMatch(l.notes.join(" "), /benchmark/i);
  assert.equal(s.benchmarkSharpe, null); assert.match(s.notes.join(" "), /199 periods but the strategy has 200/); assert.equal(none.benchmarkSharpe, null); assert.equal(none.beatsBenchmarkOos, null); assert.equal(OG.validate(r, { benchmark: r }).beatsBenchmarkOos, false, "matching it is not beating it");
});

test("k-fold: folds cut and scored as numpy does, with and without a gap between them", () => {
  const run = (r, k, embargo, want, mean, sd) => { const f = OG.kfoldOosSharpe(r, k, { periodsPerYear: 12, embargo }); assert.equal(f.foldSharpes.length, want.length); want.forEach((w, i) => near(f.foldSharpes[i], w, 1e-9, `fold ${i}`)); near(f.meanSharpe, mean); near(f.stdSharpe, sd); assert.equal(f.minSharpe, Math.min(...f.foldSharpes)); assert.equal(f.fracFoldsPositive, want.filter((w) => w > 0).length / want.length); assert.equal(f.consistent, want.every((w) => w > 0)); assert.equal(f.k, k); assert.equal(f.nPeriods, 200); assert.equal(f.embargo, embargo); };
  run(A, 5, 0, [-0.2929750005055006, -0.07211954012428404, -0.2705095457684079, -0.2349374636345965, 0.023292396367228952], -0.16944983073311204, 0.1381872960974982); run(C, 5, 0, [0.2542457157513192, 1.2712285787565953, 0.7982618888460198, 0.4009530630617828, 1.4701612312265369], 0.8389700955284507, 0.5293081156648017);
  run(C, 3, 0, [0.2330839805253556, 1.4489547759891064, 0.8557434152642721], 0.8459273905929113, 0.6079948302170628); run(C, 7, 2, [-0.515650999957554, 1.2928135621483943, 1.1454216196864668, 2.544246363330648, -0.6473130757287995, 1.1230075961493842, 1.3034886517591235], 0.8922876739125234, 1.1201521472228975);
  const d = OG.kfoldOosSharpe(C); assert.equal(d.k, 5); near(d.foldSharpes[0], 0.2542457157513192 * Math.sqrt(21)); assert.equal(OG.kfoldOosSharpe(C, 1).k, 2); assert.equal(OG.kfoldOosSharpe(C, 5, { embargo: -3 }).embargo, 0);
  const flat = OG.kfoldOosSharpe([...many(20, () => 0), ...many(200, (i) => 0.01 + (i % 2) / 100)], 11); assert.equal(flat.foldSharpes[0], 0); assert.equal(flat.consistent, false, "a fold that made nothing is not a positive one"); assert.equal(flat.fracFoldsPositive, 10 / 11);
  assert.equal(OG.kfoldOosSharpe(C.slice(0, 10), 5).foldSharpes.length, 5); const no = OG.kfoldOosSharpe(C.slice(0, 9), 5); assert.deepEqual([no.foldSharpes.length, no.meanSharpe, no.consistent, no.nPeriods], [0, 0, false, 9]); assert.deepEqual([no.minSharpe, no.stdSharpe, no.fracFoldsPositive], [0, 0, 0]); assert.equal(OG.kfoldOosSharpe(C.slice(0, 29), 5, { embargo: 2 }).foldSharpes.length, 0); assert.equal(OG.kfoldOosSharpe(C.slice(0, 30), 5, { embargo: 2 }).foldSharpes.length, 5);
});

test("screener: the figures shown for the best candidate", () => {
  const r = OG.screen({ low: A, best: C, flat: many(200, () => 0.05) }, { nBootstrap: 200, periodsPerYear: 12 }); assert.equal(r.bestName, "best"); near(r.bestSharpeAnnual, 3.8364922977114717 / Math.sqrt(21)); near(r.bestMeanAnnual, C.reduce((s, x) => s + x, 0) / 200 * 12); assert.equal(r.bestLossShare, C.filter((x) => x < 0).length / 200); assert.deepEqual([r.nCandidates, r.nPeriods, r.nBootstrap, r.block], [3, 200, 200, 6]);      // the cube root of 200 is 5.85
  const d = OG.screen({ C }); near(d.bestSharpeAnnual, 3.8364922977114717); assert.equal(d.nBootstrap, 1000); assert.equal(OG.screen({ C: C.slice(0, 125) }).block, 5); assert.equal(OG.screen({ C }, { block: 7.9, nBootstrap: 50 }).block, 7); assert.equal(OG.screen({ C }, { block: 0, nBootstrap: 50 }).block, 1);
  const holes = OG.screen({ a: [null, "", "x", ...C], b: [0.01, 0.01, 0.01, ...A] }, { nBootstrap: 50 }); assert.equal(holes.nPeriods, 200, "a row is used only when every candidate has a number"); assert.equal(OG.screen({ a: C, b: A.slice(0, 90) }, { nBootstrap: 50 }).nPeriods, 90);
  const few = OG.screen({ C: C.slice(0, 59) }); assert.deepEqual(few, { verdict: "INSUFFICIENT_DATA", bestName: "", realityCheckPValue: 1, bestMeanAnnual: 0, bestSharpeAnnual: 0, bestLossShare: 0, nCandidates: 1, nPeriods: 59, nBootstrap: 1000, block: 4 }); assert.notEqual(OG.screen({ C: C.slice(0, 60) }, { nBootstrap: 50 }).verdict, "INSUFFICIENT_DATA"); for (const none of [{}, null, undefined, "x"]) assert.equal(OG.screen(none).verdict, "INSUFFICIENT_DATA");
  const flat = OG.screen({ a: many(80, () => 0.1), b: many(80, () => 0.1 + 0.2) }, { nBootstrap: 100 }); assert.equal(flat.bestSharpeAnnual, 0); assert.equal(flat.realityCheckPValue, 1); assert.equal(flat.verdict, "NO_STRATEGY_BEATS_LUCK");
});

test("screener: the p-value is the one probability theory gives, for one try, for many, and for copies", () => {
  const n = 400, O = { nBootstrap: 4000, block: 1 }, one = (t, extra = 1) => 1 - OG.normCdf(t / Math.sqrt(extra)), p = (c, o) => OG.screen(c, { ...O, ...o }).realityCheckPValue;
  for (const t of [0, 1, 1.5, 2.5]) near(p({ a: withT(noise(3, n), t) }), one(t), 0.02, `t ${t}`);      // one candidate: a one-sided test of its mean
  const crowd = (t, k) => Object.fromEntries(many(k, (j) => ["c" + j, withT(noise(50 + j, n), j === 4 ? t : -1)]));
  for (const [t, k] of [[2, 10], [3, 20], [2.5, 20]]) near(p(crowd(t, k)), 1 - OG.normCdf(t) ** k, 0.03, `best of ${k} at ${t}`);      // k unrelated tries: the largest of k normals
  const x = withT(noise(9, n), 1.8), copies = Object.fromEntries(many(12, (j) => ["c" + j, x])); assert.equal(p(copies), p({ a: x }), "twelve copies of one idea are one try");
  assert.equal(OG.screen(crowd(1.645, 1 + 4), O).verdict, "NO_STRATEGY_BEATS_LUCK"); assert.equal(OG.screen({ a: withT(noise(3, n), 1.9) }, O).verdict, "BEST_IS_SIGNIFICANT"); assert.equal(OG.screen({ a: withT(noise(3, n), 1.4) }, O).verdict, "NO_STRATEGY_BEATS_LUCK");
  // Carry-over: resampling day by day can't see it, so the spread is widened by the same factor as in the audit
  const s = noise(21, n); for (let i = 1; i < n; i++) s[i] += 0.6 * s[i - 1]; const slow = withT(s, 3), f = OG.autocorrelationInflation(slow).factor; assert.ok(f > 2.5 && f < 6); near(p({ a: slow }), one(3, f), 0.02); assert.ok(p({ a: slow }, { block: 40 }) > 0.02, "and longer blocks see it themselves");
  // The order of the columns can't matter, and the verdict follows the p-value, also close to 5%
  const a = noise(5, n), b = withT(noise(6, n), 1); assert.equal(p({ a, slow, b }), p({ slow, a, b })); assert.equal(p({ a, b, slow }), p({ slow, a, b })); let close = 0;
  for (let t = 1.55; t < 1.75; t += 0.01) { const x = OG.screen({ a: withT(noise(3, n), t) }, O); assert.equal(x.verdict === "BEST_IS_SIGNIFICANT", x.realityCheckPValue < 0.05); if (Math.abs(x.realityCheckPValue - 0.0525) < 0.0025) close++; } assert.ok(close, "none was close");
  const fall = many(80, (i) => (i ? 0.01 - i / 1e5 : 0.02)); assert.ok(OG.screen({ fall }, { nBootstrap: 50 }).bestSharpeAnnual > 10, "a record that starts at its best is not a flat one");
  // A certain winner: no resample reaches it, so the smallest p is 1 in (tries + 1), never 0
  near(p({ a: withT(noise(3, n), 12) }, { nBootstrap: 199 }), 1 / 200, 1e-12);
});

test("the calculators' figures: the page's own worked example, and what they assume when a box is empty", () => {
  const S = (o) => OG.deflatedSharpeFromStats(o), x = S({ sharpe: 2, periods: 1000, trials: 100, ppy: 252 }); near(x.srStarAnnual, 1.2760218597536155); near(x.dsr, 0.9244691421226459, PROB); near(x.srPerPeriod, 2 / Math.sqrt(252));
  const y = S({ sharpe: 1.2, periods: 60, trials: 8, ppy: 12, skew: -1, kurtosis: 6 }); near(y.srStarAnnual, 0.8049138935505147); near(y.dsr, 0.7630495237331663, PROB); near(S({ sharpe: 0.5, periods: 3 }).dsr, 0.7475074624530771, PROB); near(S({ sharpe: 0.5, periods: 3 }).variance, 1.125 / 2);      // (1 + 0.5 squared / 2) over 2
  for (const bad of [{ periods: 2 }, { periods: 100, trials: 0 }, { periods: 100, trialVariance: 0 }, { periods: 100, autocorrelation: -1 }, { periods: 100, autocorrelation: 1 }, { periods: 100, sharpe: NaN }, { periods: 100, sharpe: 1, skew: 2, kurtosis: 1 }, { periods: 100, sharpe: 1, skew: 2, kurtosis: 5 }]) { const r = S({ sharpe: 0.5, ...bad }); assert.equal(r.ok, false, JSON.stringify(bad)); assert.ok(Number.isNaN(r.dsr)); }
  assert.equal(S({ sharpe: 0.5, periods: 100, autocorrelation: -0.5 }).ok, true);
});
