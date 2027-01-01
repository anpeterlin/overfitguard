/*
 * OverfitGuard — browser audit engine (pure JavaScript, no dependencies).
 *
 * A faithful port of the Python library's core (core.py): Deflated Sharpe Ratio
 * (Bailey & Lopez de Prado, 2014) + a sealed out-of-sample holdout. Runs entirely
 * in the browser so a strategy's returns never leave the user's machine.
 *
 * Parity with the Python library is verified in _parity/ — the normal quantile
 * uses Wichura's AS 241 (the same algorithm as Python's statistics.NormalDist),
 * and skew/kurtosis replicate pandas' bias-corrected estimators exactly.
 *
 * Works as a browser global (window.OverfitGuard) or a CommonJS module.
 */
(function (root) {
  "use strict";

  var EULER_GAMMA = 0.5772156649015329;
  var TRADING_DAYS = 252;
  var SQRT2 = Math.SQRT2;

  // ---- normal CDF (Abramowitz & Stegun 7.1.26 erf, |err| < 1.5e-7) ----
  function erf(x) {
    var t = 1 / (1 + 0.3275911 * Math.abs(x));
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t
      - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }
  function normCdf(x) { return 0.5 * (1 + erf(x / SQRT2)); }

  // ---- normal inverse CDF: Wichura AS 241 (ports CPython statistics.inv_cdf) ----
  function normInvCdf(p) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var q = p - 0.5, r, num, den;
    if (Math.abs(q) <= 0.425) {
      r = 0.180625 - q * q;
      num = (((((((2.5090809287301226727e3 * r + 3.3430575583588128105e4) * r + 6.7265770927008700853e4) * r
        + 4.5921953931549871457e4) * r + 1.3731693765509461125e4) * r + 1.9715909503065514427e3) * r
        + 1.3314166789178437745e2) * r + 3.3871328727963666080e0) * q;
      den = (((((((5.2264952788528545610e3 * r + 2.8729085735721942674e4) * r + 3.9307895800092710610e4) * r
        + 2.1213794301586595867e4) * r + 5.3941960214247511077e3) * r + 6.8718700749205790830e2) * r
        + 4.2313330701600911252e1) * r + 1.0);
      return num / den;
    }
    r = (q <= 0) ? p : 1 - p;
    r = Math.sqrt(-Math.log(r));
    if (r <= 5.0) {
      r = r - 1.6;
      num = (((((((7.74545014278341407640e-4 * r + 0.0227238449892691845833) * r + 0.241780725177450611770) * r
        + 1.27045825245236838258) * r + 3.64784832476320460504) * r + 5.76949722146069140550) * r
        + 4.63033784615654529590) * r + 1.42343711074968357734);
      den = (((((((1.05075007164441684324e-9 * r + 5.47593808499534494600e-4) * r + 0.0151986665636164571966) * r
        + 0.148103976427480074590) * r + 0.689767334985100004550) * r + 1.67638483018380384940) * r
        + 2.05319162663775882187) * r + 1.0);
    } else {
      r = r - 5.0;
      num = (((((((2.01033439929228813265e-7 * r + 2.71155556874348757815e-5) * r + 0.0012426609473880784386) * r
        + 0.0265321895265761230930) * r + 0.296560571828504891230) * r + 1.78482653991729133580) * r
        + 5.46378491116411436990) * r + 6.65790464350110377720);
      den = (((((((2.04426310338993978564e-15 * r + 1.42151175831644588870e-7) * r + 1.84631831751005468180e-5) * r
        + 7.86869131145613259100e-4) * r + 0.0148753612908506148525) * r + 0.136929880922735805310) * r
        + 0.599832206555887937690) * r + 1.0);
    }
    var x = num / den;
    return q < 0 ? -x : x;
  }

  // ---- basic stats ----
  function clean(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i] === null || arr[i] === '' || typeof arr[i] === 'object' || typeof arr[i] === 'boolean' ? NaN : Number(arr[i]);   // a blank is not a 0% return
      if (isFinite(v)) out.push(v);
    }
    return out;
  }
  function mean(a) {
    var s = 0; for (var i = 0; i < a.length; i++) s += a[i];
    return s / a.length;
  }
  function stdDdof1(a) {
    var n = a.length; if (n < 2) return 0;
    var m = mean(a), s = 0;
    for (var i = 0; i < n; i++) { var d = a[i] - m; s += d * d; }
    return Math.sqrt(s / (n - 1));
  }
  // pandas Series.skew(): adjusted Fisher-Pearson standardized moment coefficient.
  function pandasSkew(a) {
    var n = a.length; if (n < 3) return NaN;
    var m = mean(a), m2 = 0, m3 = 0;
    for (var i = 0; i < n; i++) { var d = a[i] - m; var d2 = d * d; m2 += d2; m3 += d2 * d; }
    if (m2 === 0) return 0;
    return (n * Math.sqrt(n - 1) / (n - 2)) * (m3 / Math.pow(m2, 1.5));
  }
  // pandas Series.kurt(): bias-corrected EXCESS kurtosis (normal -> 0).
  function pandasKurtExcess(a) {
    var n = a.length; if (n < 4) return NaN;
    var m = mean(a), m2 = 0, m4 = 0;
    for (var i = 0; i < n; i++) { var d = a[i] - m; var d2 = d * d; m2 += d2; m4 += d2 * d2; }
    if (m2 === 0) return 0;
    var adj = 3 * (n - 1) * (n - 1) / ((n - 2) * (n - 3));
    var numerator = n * (n + 1) * (n - 1) * m4;
    var denominator = (n - 2) * (n - 3) * m2 * m2;
    return numerator / denominator - adj;
  }

  function perPeriodSharpe(r) {
    if (r.length < 2) return 0;
    // A constant (zero-variance) series carries no risk-adjusted signal. Guard on the range (max ===
    // min) rather than the computed std: float rounding leaves the std of an effectively-constant
    // series at a tiny non-zero value, which would blow mean/std up to a spurious ~1e17 "infinite
    // Sharpe". Matches the Python library's np.ptp(r) == 0 guard, so a flat line -> Sharpe 0 in both.
    var lo = r[0], hi = r[0];
    for (var i = 1; i < r.length; i++) { if (r[i] < lo) lo = r[i]; else if (r[i] > hi) hi = r[i]; }
    if (hi === lo) return 0;
    var sd = stdDdof1(r);
    return sd > 0 ? mean(r) / sd : 0;
  }
  function annualizedSharpe(r, ppy) {
    ppy = ppy || TRADING_DAYS;
    return perPeriodSharpe(clean(r)) * Math.sqrt(ppy);
  }

  // Variance of the per-period Sharpe estimator (kurt is NON-excess: normal = 3).
  function srEstimatorVariance(sr, n, skew, kurt) {
    if (n < 2) return Infinity;
    return (1.0 - skew * sr + ((kurt - 1.0) / 4.0) * sr * sr) / (n - 1);
  }

  // Returns that carry over from one period to the next (smoothed or infrequently priced funds,
  // overlapping windows) hold less independent evidence than their count suggests. For an AR(1) series
  // the variance of the mean, and so of the Sharpe estimate, grows by (1+rho)/(1-rho) (Lo 2002).
  // Applied only when the lag-1 autocorrelation is positive and significant (one-sided 5%); 1 otherwise.
  function autocorrelationInflation(returns) {
    var r = clean(returns), n = r.length;
    if (n < 3) return { rho: 0, factor: 1 };
    if (r.every(function (x) { return x === r[0]; })) return { rho: 0, factor: 1 };   // flat: rounding noise only
    var m = mean(r), num = 0, den = 0;
    for (var i = 0; i < n; i++) { var d = r[i] - m; den += d * d; if (i) num += d * (r[i - 1] - m); }
    var rho = den > 0 ? num / den : 0;
    return { rho: rho, factor: carryOverFactor(rho, n) };
  }
  function carryOverFactor(rho, n) {
    if (!(rho > 1.645 / Math.sqrt(n))) return 1;
    var c = Math.min(rho, 0.95);
    return (1 + c) / (1 - c);
  }

  function expectedMaxSharpe(nTrials, srSd) {
    if (nTrials <= 1) return 0;
    var cap = 1.0 - 1e-15;
    var z1 = normInvCdf(Math.min(1.0 - 1.0 / nTrials, cap));
    var z2 = normInvCdf(Math.min(1.0 - 1.0 / (nTrials * Math.E), cap));
    return srSd * ((1.0 - EULER_GAMMA) * z1 + EULER_GAMMA * z2);
  }

  function deflatedSharpeRatio(returns, nTrials, ppy, varianceInflation) {
    ppy = ppy || TRADING_DAYS;
    var r = clean(returns), n = r.length;
    if (n < 3) return 0;
    var srPp = perPeriodSharpe(r);
    var skew = pandasSkew(r);
    var kurt = pandasKurtExcess(r) + 3.0;
    var vr = srEstimatorVariance(srPp, n, skew, kurt) * (varianceInflation || 1);
    if (!isFinite(vr) || vr <= 0) return 0;
    var srStarPp = expectedMaxSharpe(Math.max(Math.trunc(nTrials), 1), Math.sqrt(vr));
    return normCdf((srPp - srStarPp) / Math.sqrt(vr));
  }

  // DSR from SUMMARY STATISTICS (powers the public /tools calculator): identical math to
  // deflatedSharpeRatio, but the caller supplies the observed Sharpe + sample length + trial count +
  // skew/kurtosis instead of a raw series. `sharpe` may be annualized (pass ppy) or per-period (ppy=1);
  // `kurtosis` is NON-excess (a normal distribution = 3). Returns the DSR and the deflated threshold
  // (SR*) both per-period and annualized, so a UI can show "your Sharpe vs the bar it had to clear".
  // Two optional inputs replace what one series can't tell us. `trialVariance`: the variance of the trials' Sharpes, in
  // the same units as `sharpe` squared (the paper's V); without it, sampling noise stands in for it. `autocorrelation`:
  // lag-1, handled exactly as validate() does.
  // No set of returns has a kurtosis below its skewness squared plus 1. A little room for sample estimates.
  function possibleShape(skew, kurt) { return isFinite(skew) && kurt >= 0.95 * (skew * skew + 1); }
  function deflatedSharpeFromStats(opts) {
    opts = opts || {};
    var ppy = opts.ppy || 1;
    var n = Math.trunc(opts.periods);
    var nTrials = opts.trials == null ? 1 : Math.trunc(opts.trials);
    var skew = (opts.skew == null) ? 0 : Number(opts.skew);
    var kurt = (opts.kurtosis == null) ? 3 : Number(opts.kurtosis);
    var srPp = Number(opts.sharpe) / Math.sqrt(ppy);
    var bad = { dsr: NaN, srStarAnnual: NaN, srStarPerPeriod: NaN, srPerPeriod: srPp, variance: NaN, ok: false };
    var spread = opts.trialVariance == null ? null : Number(opts.trialVariance) / ppy, rho = Number(opts.autocorrelation || 0);
    if (!isFinite(srPp) || !(n >= 3) || !(nTrials >= 1) || (spread !== null && !(spread > 0)) || !(rho > -1 && rho < 1) || !possibleShape(skew, kurt)) return bad;
    var vr = srEstimatorVariance(srPp, n, skew, kurt) * carryOverFactor(rho, n);
    if (!isFinite(vr) || vr <= 0) return bad;   // non-normal inputs can make the estimator variance degenerate
    var sd = Math.sqrt(vr);
    var srStarPp = expectedMaxSharpe(nTrials, spread === null ? sd : Math.sqrt(spread));
    return {
      dsr: normCdf((srPp - srStarPp) / sd),
      srStarPerPeriod: srStarPp,
      srStarAnnual: srStarPp * Math.sqrt(ppy),
      srPerPeriod: srPp,
      variance: vr,
      ok: true
    };
  }

  // Minimum Track Record Length (Bailey & López de Prado 2012) from SUMMARY STATISTICS: the smallest
  // number of observations at which the Probabilistic Sharpe Ratio would exceed `confidence` for the
  // given Sharpe, against a benchmark Sharpe (SR*, default 0). `sharpe`/`benchmarkSharpe` may be
  // annualized (pass ppy) or per-period (ppy=1); `kurtosis` is NON-excess (normal = 3). Returns the
  // length in periods and in years. If the Sharpe does not exceed the benchmark, no record length ever
  // reaches the confidence level (ok:false): you cannot prove an edge that isn't there with more data.
  function minTrackRecordLength(opts) {
    opts = opts || {};
    var ppy = opts.ppy || 1;
    var conf = (opts.confidence == null) ? 0.95 : Number(opts.confidence);
    var skew = (opts.skew == null) ? 0 : Number(opts.skew);
    var kurt = (opts.kurtosis == null) ? 3 : Number(opts.kurtosis);
    var srPp = Number(opts.sharpe) / Math.sqrt(ppy);
    var srStarPp = (opts.benchmarkSharpe == null ? 0 : Number(opts.benchmarkSharpe)) / Math.sqrt(ppy);
    var bad = { minTRL: Infinity, years: Infinity, srPerPeriod: srPp, ok: false };
    if (!isFinite(srPp) || !isFinite(srStarPp) || !(conf > 0 && conf < 1) || !possibleShape(skew, kurt)) return bad;
    if (!(srPp > srStarPp)) return bad;                 // can never clear the bar with more data
    // bracket = Var-of-SR numerator = srEstimatorVariance(srPp, 2, ...) * 1
    var bracket = 1.0 - skew * srPp + ((kurt - 1.0) / 4.0) * srPp * srPp;
    if (!isFinite(bracket) || bracket <= 0) return bad; // degenerate non-normal inputs
    var z = normInvCdf(conf);
    var diff = srPp - srStarPp;
    var periods = 1.0 + bracket * (z / diff) * (z / diff);
    return { minTRL: periods, years: periods / ppy, srPerPeriod: srPp, ok: true };
  }

  function probabilisticSharpeRatio(returns, srStar, ppy) {
    srStar = srStar || 0.0; ppy = ppy || TRADING_DAYS;
    var r = clean(returns), n = r.length;
    if (n < 3) return 0;
    var srPp = perPeriodSharpe(r);
    var skew = pandasSkew(r);
    var kurt = pandasKurtExcess(r) + 3.0;
    var vr = srEstimatorVariance(srPp, n, skew, kurt);
    if (!isFinite(vr) || vr <= 0) return 0;
    var srStarPp = srStar / Math.sqrt(ppy);
    return normCdf((srPp - srStarPp) / Math.sqrt(vr));
  }

  // Python's round(): round-half-to-even, operating on the IEEE-754 double.
  function pyRound(x) {
    var f = Math.floor(x), d = x - f;
    if (d < 0.5) return f;
    if (d > 0.5) return f + 1;
    return (f % 2 === 0) ? f : f + 1;
  }

  // A share as "94.9%": rounded, but never up to a bar it is below (0.9497 must not read 95.0%). 99.9% is the most we show.
  function showPct(x, digits, bar) {
    if (typeof x !== "number" || !isFinite(x)) return "\u2014";
    var d = digits == null ? 1 : digits, step = Math.pow(10, -d), v = Number((x * 100).toFixed(d));
    (bar == null ? [50, 95] : [bar * 100]).forEach(function (b) { if (x * 100 < b && v >= b) v = b - step; });
    return (bar == null ? Math.min(99.9, v) : v).toFixed(d) + "%";
  }

  /** How many of `n` returns are scored separately: the last 35%, but each part keeps at least 30. */
  function holdoutCount(n, frac) { return n < 60 ? 0 : n - Math.min(Math.max(pyRound(n * (1.0 - (frac == null ? 0.35 : frac))), 30), n - 30); }

  function validate(returns, opts) {
    opts = opts || {};
    if (!Array.isArray(returns)) returns = [];  // tolerate null/undefined/non-array (treated as no data)
    var nTrials = opts.nTrials == null ? 1 : opts.nTrials;
    var holdoutFrac = opts.holdoutFrac == null ? 0.35 : opts.holdoutFrac;
    var ppy = opts.periodsPerYear == null ? TRADING_DAYS : opts.periodsPerYear;
    var benchmark = opts.benchmark == null ? null : opts.benchmark;

    var r = clean(returns), notes = [];
    if (r.length < 60) {
      return {
        verdict: "INSUFFICIENT_DATA", deflatedSharpe: 0, fullSharpe: 0, inSampleSharpe: 0,
        outOfSampleSharpe: 0, oosRetention: NaN, nTrials: Math.trunc(nTrials), nPeriods: r.length,
        holdoutFrac: holdoutFrac, nHoldout: 0, benchmarkSharpe: null, beatsBenchmarkOos: null,
        notes: ["Need >= 60 periods to say anything honest."]
      };
    }

    var split = r.length - holdoutCount(r.length, holdoutFrac);
    var isR = r.slice(0, split), oosR = r.slice(split);

    var ac = autocorrelationInflation(r);
    var dsr = deflatedSharpeRatio(r, nTrials, ppy, ac.factor);
    if (ac.factor > 1) {
      notes.push("Each period's return partly carries over into the next (autocorrelation " + ac.rho.toFixed(2)
        + "), so this record holds less independent evidence than its length suggests. The confidence is adjusted for that.");
    }
    var fullSr = annualizedSharpe(r, ppy);
    var isSr = annualizedSharpe(isR, ppy);
    var oosSr = annualizedSharpe(oosR, ppy);
    var retention = isSr > 0 ? oosSr / isSr : NaN;      // nothing to keep when the earlier part had no edge

    var benchSr = null, beatsOos = null;
    if (benchmark != null) {
      var b = clean(benchmark);
      // Never silently drop a benchmark, and never guess which periods line up (mirrors core.py).
      if (b.length !== r.length) {
        notes.push("Benchmark ignored: it has " + b.length + " periods but the strategy has " + r.length +
          ". Pass a benchmark covering exactly the same periods as the returns.");
      } else {
        benchSr = annualizedSharpe(b, ppy);
        beatsOos = annualizedSharpe(b.slice(split), ppy) < oosSr;
      }
    }

    var deflationOk = dsr >= 0.95;
    var oosAlive = oosSr > 1e-9;               // a holdout that sums to zero is not alive, whatever the rounding
    var oosHolds = oosSr >= 0.5 * isSr;

    var verdict;
    if (!oosAlive) {
      verdict = "FAILS_OUT_OF_SAMPLE";
      notes.push("The edge vanishes (or reverses) on data the search never saw — the classic mirage.");
    } else if (deflationOk && oosHolds) {
      verdict = "LIKELY_REAL";
      notes.push("Survives deflation for the trials tried AND holds up out-of-sample.");
    } else if (deflationOk) {
      verdict = "SURVIVES_DEFLATION_BUT_DECAYS_OOS";
      notes.push("Significant after deflation, but the edge shrinks out-of-sample — treat with caution.");
    } else if (dsr < 0.5) {
      verdict = "LIKELY_OVERFIT";
      notes.push("A search of " + Math.trunc(nTrials) + " trials would throw up a Sharpe this good by luck; "
        + "deflated probability is only " + showPct(dsr) + ".");
    } else {
      verdict = "INCONCLUSIVE";
      notes.push("Out-of-sample is positive, but at " + showPct(dsr) + " deflated confidence the "
        + "record is too short / the Sharpe too modest to prove real for the trials tried — promising, not "
        + "proven. Collect more track record before trusting it.");
    }
    if (oosAlive && !(isSr > 0)) {
      notes.push("The earlier part of the record shows no edge, so there was nothing for the final stretch to confirm.");
    }
    if (benchmark != null && beatsOos === false) {
      notes.push("Does NOT beat the benchmark out-of-sample — even if 'real', it isn't worth trading.");
    }

    return {
      verdict: verdict, deflatedSharpe: dsr, fullSharpe: fullSr, inSampleSharpe: isSr,
      outOfSampleSharpe: oosSr, oosRetention: retention, nTrials: Math.trunc(nTrials),
      nPeriods: r.length, holdoutFrac: holdoutFrac, nHoldout: r.length - split, benchmarkSharpe: benchSr,
      beatsBenchmarkOos: beatsOos, notes: notes
    };
  }

  // ---- multi-candidate screener: White's Reality Check (screen.py) ----
  // Deterministic parts (means, best, statistic, Sharpe) match the Python library exactly; the
  // bootstrap p-value uses randomness, so it agrees on verdict and lands within Monte-Carlo error
  // of Python's (a seeded JS RNG, since numpy's PCG64 stream can't be reproduced in the browser).
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function blockBootstrapIndex(n, block, rnd) {
    var out = new Array(n), filled = 0;
    while (filled < n) {
      var start = Math.floor(rnd() * n);
      var take = Math.min(block, n - filled);
      for (var i = 0; i < take; i++) out[filled + i] = (start + i) % n;
      filled += take;
    }
    return out;
  }
  // candidates: { name: [returns...] }. Rows with any non-finite value across candidates are dropped.
  function screen(candidates, opts) {
    opts = opts || {};
    if (!candidates || typeof candidates !== "object") candidates = {};  // tolerate null/undefined/non-object
    var nBootstrap = opts.nBootstrap == null ? 1000 : opts.nBootstrap;
    var block = opts.block == null ? null : Math.max(Math.trunc(opts.block), 1);   // null: chosen from n below
    var ppy = opts.periodsPerYear == null ? TRADING_DAYS : opts.periodsPerYear;
    var seed = (opts.seed == null ? 0 : opts.seed) >>> 0;

    var names = Object.keys(candidates), k = names.length;
    var cols = names.map(function (nm) { return candidates[nm].map(function (v) { return v == null || v === "" ? NaN : Number(v); }); });
    var nRaw = k ? Math.min.apply(null, cols.map(function (c) { return c.length; })) : 0;
    var F = [];
    for (var t = 0; t < nRaw; t++) {
      var row = new Array(k), ok = true;
      for (var j = 0; j < k; j++) { var v = cols[j][t]; if (!isFinite(v)) { ok = false; break; } row[j] = v; }
      if (ok) F.push(row);
    }
    var n = F.length;
    if (block == null) block = Math.max(1, Math.round(Math.cbrt(n)));
    if (n < 60 || k < 1) {
      return { verdict: "INSUFFICIENT_DATA", bestName: "", realityCheckPValue: 1.0, bestMeanAnnual: 0,
        bestSharpeAnnual: 0, bestLossShare: 0, nCandidates: k, nPeriods: n, nBootstrap: nBootstrap, block: block };
    }
    var means = new Array(k).fill(0), i, j;
    for (t = 0; t < n; t++) for (j = 0; j < k; j++) means[j] += F[t][j];
    for (j = 0; j < k; j++) means[j] /= n;
    var stds = new Array(k).fill(0);
    for (t = 0; t < n; t++) for (j = 0; j < k; j++) { var d = F[t][j] - means[j]; stds[j] += d * d; }
    for (j = 0; j < k; j++) stds[j] = Math.sqrt(stds[j] / (n - 1));
    // Each candidate is judged by its mean over its own volatility. Raw means would let the wildest candidate win and
    // hide a steady one. Resamples are scaled by their own volatility too, which keeps skewed returns honest.
    var score = means.map(function (m, j) {
      var lo = F[0][j], hi = lo; for (var i = 1; i < n; i++) { var v = F[i][j]; if (v < lo) lo = v; if (v > hi) hi = v; }
      return hi > lo && stds[j] > 0 ? m / stds[j] : 0;                 // a flat column: float noise must not become a Sharpe
    });
    var best = 0; for (j = 1; j < k; j++) if (score[j] > score[best]) best = j;

    var rnd = mulberry32(seed), ge = 0, boot = new Float64Array(nBootstrap * k), vol = new Float64Array(nBootstrap * k);
    for (var b = 0; b < nBootstrap; b++) {
      var idx = blockBootstrapIndex(n, block, rnd), sum = new Float64Array(k), sq = new Float64Array(k);
      for (i = 0; i < n; i++) { var from = F[idx[i]]; for (j = 0; j < k; j++) { var dv = from[j] - means[j]; sum[j] += dv; sq[j] += dv * dv; } }
      for (j = 0; j < k; j++) {
        boot[b * k + j] = sum[j] / n;
        vol[b * k + j] = Math.sqrt(Math.max(0, (sq[j] - sum[j] * sum[j] / n) / (n - 1)));
      }
    }
    // On short records a block bootstrap understates how much a mean can vary, which makes luck look
    // significant. Never let a candidate's resampled spread fall below its own standard error.
    var widen = new Array(k);
    for (j = 0; j < k; j++) {
      var bv = 0; for (b = 0; b < nBootstrap; b++) bv += boot[b * k + j] * boot[b * k + j];
      bv /= nBootstrap;
      var col = new Array(n); for (i = 0; i < n; i++) col[i] = F[i][j];
      var se2 = stds[j] * stds[j] / n * autocorrelationInflation(col).factor;
      widen[j] = bv > 0 ? Math.max(1, Math.sqrt(se2 / bv)) : 1;
    }
    for (b = 0; b < nBootstrap; b++) {
      var vmax = -Infinity;
      for (j = 0; j < k; j++) { var bm = stds[j] > 0 ? boot[b * k + j] * widen[j] / Math.max(vol[b * k + j], 1e-12 * stds[j]) : 0; if (bm > vmax) vmax = bm; }
      if (vmax >= score[best]) ge++;
    }
    var pValue = (ge + 1) / (nBootstrap + 1);
    var losses = 0; for (i = 0; i < n; i++) if (F[i][best] < 0) losses++;
    return {
      verdict: pValue < 0.05 ? "BEST_IS_SIGNIFICANT" : "NO_STRATEGY_BEATS_LUCK",
      bestName: names[best], realityCheckPValue: pValue, bestMeanAnnual: means[best] * ppy,
      bestSharpeAnnual: score[best] * Math.sqrt(ppy), bestLossShare: losses / n, nCandidates: k, nPeriods: n, nBootstrap: nBootstrap, block: block
    };
  }

  // ---- K-fold cross-validation of the out-of-sample Sharpe (core.py: kfold_oos_sharpe) ----
  // Splits the series into k contiguous folds and scores each; a real edge is positive in EVERY fold,
  // a front-loaded mirage is not. Fold boundaries match numpy's linspace(0,n,k+1).astype(int) (trunc).
  /** The most strategies tried for which this pass still holds, looking no further than `most`; null when it holds up to there. */
  function holdsUpTo(returns, nTrials, ppy, most) {
    var passes = function (n) { return validate(returns, { nTrials: n, periodsPerYear: ppy }).verdict === "LIKELY_REAL"; }, lo = nTrials, hi = most;
    if (passes(hi)) return null; while (hi - lo > 1) { var mid = Math.floor((lo + hi) / 2); if (passes(mid)) lo = mid; else hi = mid; } return lo;
  }
  var ZERO_NOTE = "Sharpe ratios are measured against zero. No interest rate or benchmark was taken off.";
  var WITHOUT_CASH = { FAILS_OUT_OF_SAMPLE: "FAILS OUT-OF-SAMPLE. Nothing would be left in the last part of the record", SURVIVES_DEFLATION_BUT_DECAYS_OOS: "SURVIVES, BUT DECAYS. The last part of the record would keep less than half of the earlier Sharpe ratio",
    INCONCLUSIVE: "INCONCLUSIVE. Luck could not be ruled out", LIKELY_OVERFIT: "LIKELY OVERFIT. Returns this good would often come from luck" };
  /** A pass that hangs on one return: the test again without the best one. At the least length, where leaving it out would only make the record too short, the average of the others takes its place. -> {at, value, passes} */
  function withoutBest(returns, nTrials, ppy) {
    var at = returns.reduce(function (b, x, i) { return x > returns[b] ? i : b; }, 0), rest = returns.filter(function (_, i) { return i !== at; }), test = function (r) { return validate(r, { nTrials: nTrials, periodsPerYear: ppy }).verdict; }, v = test(rest);
    if (v === "INSUFFICIENT_DATA") { var mean = rest.reduce(function (s, x) { return s + x; }, 0) / rest.length; v = test(returns.map(function (x, i) { return i === at ? mean : x; })); } return { at: at, value: returns[at], passes: v === "LIKELY_REAL" };
  }
  /** The same in words, or '' when the pass holds. when: the date of a return in words, by its place. */
  function bestNote(returns, nTrials, ppy, when) {
    var w = withoutBest(returns, nTrials, ppy), day = when && when(w.at) || "return " + (w.at + 1).toLocaleString("en-US");
    return w.passes ? "" : "Without its best " + ({ 252: "day", 52: "week", 12: "month", 4: "quarter" }[ppy] || "return") + " (" + day + ", " + (w.value < 0 ? "\u2212" : "+") + Math.abs(w.value * 100).toFixed(1) + "%), this record would not pass.";
  }
  /** What a reader of a passed result should know, in words: signed into a report from version 6. when: see bestNote. */
  function readerNotes(returns, nTrials, ppy, when) {
    var out = [ZERO_NOTE], best = bestNote(returns, nTrials, ppy, when), less = validate(returns.map(function (x) { return x - 0.04 / ppy; }), { nTrials: nTrials, periodsPerYear: ppy }).verdict, ac = autocorrelationInflation(clean(returns)), up = holdsUpTo(returns, nTrials, ppy, nTrials * 10);
    if (best) out.push(best); if (less !== "LIKELY_REAL") out.push("With 4% a year taken off for interest on cash, the result would be: " + (WITHOUT_CASH[less] || less) + ".");
    if (ac.factor > 1) out.push("Each return partly repeats the one before it (a correlation of " + ac.rho.toFixed(2) + "). That is common when holdings are hard to price, and it makes a record look steadier than it was. The Deflated Sharpe is lowered for this. The other Sharpe ratios are not.");
    if (up !== null) out.push("This result holds for up to " + up.toLocaleString("en-US") + (up === 1 ? " strategy" : " strategies") + " tried. With more, it would no longer pass.");
    return out;
  }

  function kfoldOosSharpe(returns, k, opts) {
    opts = opts || {};
    var embargo = Math.max(Math.trunc(opts.embargo == null ? 0 : opts.embargo), 0);
    var ppy = opts.periodsPerYear == null ? TRADING_DAYS : opts.periodsPerYear;
    k = Math.max(Math.trunc(k == null ? 5 : k), 2);
    var r = clean(returns), n = r.length, i;
    if (n < k * (2 * embargo + 2)) {
      return { k: k, embargo: embargo, foldSharpes: [], meanSharpe: 0, minSharpe: 0, stdSharpe: 0,
        fracFoldsPositive: 0, consistent: false, nPeriods: n };
    }
    var sharpes = [];
    for (i = 0; i < k; i++) {
      var lo = Math.trunc(n * i / k), hi = Math.trunc(n * (i + 1) / k);
      sharpes.push(annualizedSharpe(r.slice(lo + embargo, hi - embargo), ppy));
    }
    var sum = 0, mn = Infinity, pos = 0;
    for (i = 0; i < k; i++) { sum += sharpes[i]; if (sharpes[i] < mn) mn = sharpes[i]; if (sharpes[i] > 0) pos++; }
    var mean = sum / k, v = 0;
    for (i = 0; i < k; i++) { var d = sharpes[i] - mean; v += d * d; }
    return { k: k, embargo: embargo, foldSharpes: sharpes, meanSharpe: mean, minSharpe: mn,
      stdSharpe: k > 1 ? Math.sqrt(v / (k - 1)) : 0, fracFoldsPositive: pos / k,
      consistent: mn > 0, nPeriods: n };
  }

  // No strategy we could sign for has a yearly Sharpe ratio above 25. A win rate, a score or a column of prices does.
  function tooGood(res) { return Math.max(res.fullSharpe || 0, res.outOfSampleSharpe || 0) > 25; }

  var API = {
    validate: validate,
    tooGood: tooGood,
    screen: screen,
    kfoldOosSharpe: kfoldOosSharpe,
    deflatedSharpeRatio: deflatedSharpeRatio,
    deflatedSharpeFromStats: deflatedSharpeFromStats,
    minTrackRecordLength: minTrackRecordLength,
    probabilisticSharpeRatio: probabilisticSharpeRatio,
    annualizedSharpe: annualizedSharpe,
    autocorrelationInflation: autocorrelationInflation,
    showPct: showPct,
    holdoutCount: holdoutCount,
    readerNotes: readerNotes,
    bestNote: bestNote,
    ZERO_NOTE: ZERO_NOTE,
    possibleShape: possibleShape,
    normCdf: normCdf,
    normInvCdf: normInvCdf,
    pandasSkew: pandasSkew,
    pandasKurtExcess: pandasKurtExcess,
    TRADING_DAYS: TRADING_DAYS
  };

  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.OverfitGuard = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
