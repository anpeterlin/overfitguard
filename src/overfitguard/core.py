"""
OverfitGuard core — the Deflated Sharpe Ratio + sealed out-of-sample holdout, from first principles.

No dependency on any data source, broker, or trading framework: everything here operates on a plain
series of periodic returns. The maths follows Bailey & López de Prado, "The Deflated Sharpe Ratio"
(2014): a Sharpe ratio is only credible once it is penalised for (a) the number of strategies you
tried, (b) the length of the track record, and (c) the non-normality (skew/fat tails) of the returns.
We add a chronological holdout because deflation catches multiplicity but not regime-fitting.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from statistics import NormalDist

import numpy as np
import pandas as pd

from overfitguard.ingest import FREQUENCY, kind_of, spacing_of

_NORM = NormalDist()
_EULER_GAMMA = 0.5772156649015329
_NEED_PERIODS = ("Pass periods_per_year: 252 for daily returns, 52 for weekly, 12 for monthly or 4 for quarterly. Read "
                 "as daily, monthly returns would show a Sharpe ratio 4.6 times too high.")


# ---------------------------------------------------------------------------
# Sharpe primitives.
# ---------------------------------------------------------------------------


def _clean(returns: pd.Series | np.ndarray) -> np.ndarray:
    r = pd.Series(returns).astype(float)
    return r[np.isfinite(r)].to_numpy()


def _per_period_sharpe(r: np.ndarray) -> float:
    if r.size < 2:
        return 0.0
    # A constant (zero-variance) series carries no risk-adjusted signal. Guard on the range (max ==
    # min) rather than the computed std: float rounding leaves np.std of an *effectively* constant
    # series at ~1e-19 instead of exactly 0, which would blow mean / std up to a spurious ~1e17
    # "infinite Sharpe" and mislabel a flat line as a stellar strategy.
    if float(np.ptp(r)) == 0.0:
        return 0.0
    sd = float(np.std(r, ddof=1))
    return float(np.mean(r) / sd) if sd > 0 else 0.0


def frequency_of(returns: object, given: int | None = None) -> tuple[int, str]:
    """(periods per year, a note when `given` doesn't fit the dates). `given` decides; without it the dates do, when
    `returns` has a DatetimeIndex or a PeriodIndex. Never a guess: without either this raises ValueError."""
    index = getattr(returns, "index", None)
    if isinstance(index, pd.PeriodIndex):
        index = index.to_timestamp()
    if not isinstance(index, pd.DatetimeIndex):
        if given is None:
            raise ValueError(f"Your returns have no dates, so there is no telling how often they come. {_NEED_PERIODS}")
        return given, ""
    dates = index[~index.isna()]
    found = spacing_of([d.toordinal() for d in dates])[0]
    if given is None:
        if found is None:
            raise ValueError(f"The dates of your returns don't show how often they come. {_NEED_PERIODS}")
        return found, ""
    if found is None or found == given or found == 252 and given in (365, 360, 261, 260, 250):
        return given, ""
    return given, f"The dates look {FREQUENCY[found]}, but periods_per_year is {given}. The yearly figures use {given}."


def annualized_sharpe(returns: pd.Series | np.ndarray, periods_per_year: int | None = None) -> float:
    """Annualised Sharpe ratio of a periodic return series (zero risk-free; same convention throughout). The frequency
    comes from the dates in the index; without dates, pass `periods_per_year`."""
    return _per_period_sharpe(_clean(returns)) * math.sqrt(frequency_of(returns, periods_per_year)[0])


def _sr_estimator_variance(sr: float, n: int, skew: float, kurt: float) -> float:
    """Variance of the (per-period) Sharpe estimator given non-normality (kurt is NON-excess: normal=3).
    This is the denominator of the Probabilistic Sharpe Ratio, so PSR and the deflation share one model."""
    if n < 2:
        return float("inf")
    return (1.0 - skew * sr + ((kurt - 1.0) / 4.0) * sr * sr) / (n - 1)


def probabilistic_sharpe_ratio(
    returns: pd.Series | np.ndarray, sr_star: float = 0.0, periods_per_year: int | None = None
) -> float:
    """P(true Sharpe > `sr_star`), accounting for track-record length, skew and kurtosis.

    `sr_star` is an ANNUALISED threshold Sharpe (0 = "better than nothing"); any other needs dates in the index or
    `periods_per_year`. Returns a probability in
    [0, 1]; >= 0.95 is the usual bar.
    """
    r = _clean(returns)
    n = r.size
    if n < 3:
        return 0.0
    sr_pp = _per_period_sharpe(r)
    skew = float(pd.Series(r).skew())
    kurt = float(pd.Series(r).kurt()) + 3.0  # pandas gives EXCESS kurtosis; formula wants non-excess
    var = _sr_estimator_variance(sr_pp, n, skew, kurt)
    if not math.isfinite(var) or var <= 0:
        return 0.0
    sr_star_pp = sr_star / math.sqrt(frequency_of(returns, periods_per_year)[0]) if sr_star else 0.0
    return float(_NORM.cdf((sr_pp - sr_star_pp) / math.sqrt(var)))


def autocorrelation_inflation(returns: pd.Series | np.ndarray) -> tuple[float, float]:
    """(lag-1 autocorrelation, factor by which it inflates the variance of the Sharpe estimate).

    Returns that carry over from one period to the next (smoothed or infrequently priced funds,
    overlapping windows) hold less independent evidence than their count suggests. For an AR(1) series
    the variance grows by (1+rho)/(1-rho) (Lo 2002). The factor is 1 unless the autocorrelation is
    positive and significant (one-sided 5%).
    """
    r = _clean(returns)
    if r.size < 3 or np.ptp(r) == 0:  # flat: only rounding noise
        return 0.0, 1.0
    d = r - r.mean()
    den = float((d * d).sum())
    rho = float((d[1:] * d[:-1]).sum()) / den if den > 0 else 0.0
    if not rho > 1.645 / math.sqrt(r.size):
        return rho, 1.0
    c = min(rho, 0.95)
    return rho, (1.0 + c) / (1.0 - c)


def show_pct(x: float, digits: int = 1, bar: float | None = None) -> str:
    """A share as "94.9%": rounded, but never up to a bar it is below (0.9497 must not read 95.0%).
    Without a `bar` this is a confidence: its bars are 50% and 95%, and 99.9% is the most we show."""
    if not math.isfinite(x):
        return "\u2014"
    v = round(x * 100, digits)
    for b in (50.0, 95.0) if bar is None else (bar * 100,):
        if x * 100 < b <= v:
            v = b - 10.0 ** -digits
    return f"{min(99.9, v) if bar is None else v:.{digits}f}%"


def _expected_max_sharpe(n_trials: int, sr_estimator_sd: float) -> float:
    """Expected MAXIMUM per-period Sharpe from `n_trials` truly-worthless strategies (true Sharpe = 0).
    This is the bar a real edge must clear: if your best backtest isn't better than the best fluke a
    search this wide throws up, it is a fluke. (Bailey & López de Prado, eq. for E[max].)"""
    if n_trials <= 1:
        return 0.0
    # Guard the tail probabilities away from 1.0: once n_trials > ~1e16, `1 - 1/n_trials` rounds to
    # exactly 1.0 in float64 and NormalDist().inv_cdf(1.0) raises. Cap at ~8 sigma so an absurd trial
    # count just yields a very high (finite) bar — DSR -> 0 -> LIKELY_OVERFIT — instead of crashing.
    cap = 1.0 - 1e-15
    z1 = _NORM.inv_cdf(min(1.0 - 1.0 / n_trials, cap))
    z2 = _NORM.inv_cdf(min(1.0 - 1.0 / (n_trials * math.e), cap))
    return sr_estimator_sd * ((1.0 - _EULER_GAMMA) * z1 + _EULER_GAMMA * z2)


def deflated_sharpe_ratio(
    returns: pd.Series | np.ndarray, n_trials: int, periods_per_year: int | None = None,
    *, variance_inflation: float = 1.0,
) -> float:
    """How far the Sharpe stands above luck AFTER penalising for `n_trials` configurations tried.

    Deflated Sharpe = PSR measured against the expected-maximum Sharpe of `n_trials` worthless
    strategies, not against zero. The more you searched, the higher the bar. Returns a number in
    [0, 1]: a strategy with no edge would score 0.95 or more about 5% of the time. It is one minus a
    p-value, not the chance that the edge is real. `variance_inflation` widens
    the estimator variance for autocorrelated returns (`validate` sets it; see autocorrelation_inflation).
    `periods_per_year` changes nothing here and is kept for older code.
    """
    r = _clean(returns)
    n = r.size
    if n < 3:
        return 0.0
    sr_pp = _per_period_sharpe(r)
    skew = float(pd.Series(r).skew())
    kurt = float(pd.Series(r).kurt()) + 3.0
    var = _sr_estimator_variance(sr_pp, n, skew, kurt) * variance_inflation
    if not math.isfinite(var) or var <= 0:
        return 0.0
    sr_star_pp = _expected_max_sharpe(max(int(n_trials), 1), math.sqrt(var))
    return float(_NORM.cdf((sr_pp - sr_star_pp) / math.sqrt(var)))


# ---------------------------------------------------------------------------
# The verdict.
# ---------------------------------------------------------------------------


def often(periods_per_year: int | None) -> str:
    """" (monthly)", or nothing when it isn't known."""
    return f" ({FREQUENCY.get(periods_per_year, f'{periods_per_year} a year')})" if periods_per_year else ""


ZERO_NOTE = "Sharpe ratios are measured against zero. No interest rate or benchmark was taken off."


@dataclass(frozen=True)
class ValidationResult:
    verdict: str
    deflated_sharpe: float           # confidence after n_trials: no edge scores >= 0.95 about 5% of the time
    full_sharpe: float               # annualised, whole sample
    in_sample_sharpe: float          # annualised, training portion
    out_of_sample_sharpe: float      # annualised, sealed holdout (the "next message")
    oos_retention: float             # oos / in-sample (1.0 = no decay); nan if in-sample was not positive
    n_trials: int
    n_periods: int
    holdout_frac: float
    benchmark_sharpe: float | None
    beats_benchmark_oos: bool | None
    notes: tuple[str, ...]
    n_holdout: int = 0               # how many of the last returns were scored separately
    periods_per_year: int | None = None      # what the yearly figures use

    def report(self) -> str:
        pct = show_pct(self.deflated_sharpe)
        lines = [
            "=== OverfitGuard — strategy reality check ===",
            f"VERDICT: {self.verdict}",
            f"Deflated Sharpe, P(SR > deflated null) after {self.n_trials} trials: {pct}"
            f"  {'PASS' if self.deflated_sharpe >= 0.95 else 'FAIL'} (bar 95%)",
            f"Sharpe — full {self.full_sharpe:.2f} | in-sample {self.in_sample_sharpe:.2f} "
            f"| out-of-sample {self.out_of_sample_sharpe:.2f} (retained {show_pct(self.oos_retention, 0, 0.5)})",
            f"Track record: {self.n_periods} periods{often(self.periods_per_year)}" + (
                f", the last {self.n_holdout:,} of them scored separately" if self.n_holdout else ""),
        ]
        if self.benchmark_sharpe is not None:
            beats = "yes" if self.beats_benchmark_oos else "NO"
            lines.append(f"Benchmark Sharpe {self.benchmark_sharpe:.2f} | beats it out-of-sample: {beats}")
        lines.extend("  - " + n for n in self.notes)
        if self.n_holdout:
            lines.append(f"  - {ZERO_NOTE}")
        lines.append("Not financial advice — a statistical estimate, not a guarantee of future results.")
        return "\n".join(lines)


def _in_order(returns: pd.Series | np.ndarray) -> pd.Series | np.ndarray:
    """Oldest first, when there are dates to tell: the last part of the record is scored separately."""
    dated = isinstance(returns, pd.Series) and isinstance(returns.index, (pd.DatetimeIndex, pd.PeriodIndex))
    if not dated or returns.index.is_monotonic_increasing:
        return returns
    return returns.iloc[np.argsort(returns.index.asi8, kind="stable")]


def _same_dates(returns: pd.Series | np.ndarray, benchmark: pd.Series | np.ndarray) -> pd.Series | np.ndarray:
    """The benchmark over the strategy's own dates, when both are dated Series. Otherwise unchanged."""
    if not all(isinstance(x, pd.Series) and isinstance(x.index, pd.DatetimeIndex) for x in (returns, benchmark)):
        return benchmark
    if benchmark.index.has_duplicates:
        return benchmark
    kept = returns[np.isfinite(returns.astype(float))]
    return benchmark.reindex(kept.index)


def validate(
    returns: pd.Series | np.ndarray,
    n_trials: int = 1,
    *,
    holdout_frac: float = 0.35,
    benchmark: pd.Series | np.ndarray | None = None,
    periods_per_year: int | None = None,
) -> ValidationResult:
    """Honest reality-check of a strategy's periodic (already net-of-cost) return series.

    Args:
        returns: the strategy's per-period returns, in chronological order. With a DatetimeIndex or PeriodIndex the
            frequency is read from the dates.
        n_trials: how many strategy configurations you TRIED before choosing this one. Be honest — a
            grid of 500 parameter sets is 500 trials, and the deflation scales with it. Under-count
            this and you are lying to yourself.
        holdout_frac: fraction of the tail sealed as out-of-sample, though each part keeps at least 30 returns (of 60
            monthly returns, the last 30 are scored separately, not 21). The search must never have touched
            it (that is your responsibility — pass the returns of the config chosen on the training part).
        benchmark: optional buy-and-hold (or any) benchmark returns. Two Series with dates are matched by date;
            otherwise it must cover exactly the same periods as `returns`, or it is ignored with a note.
        periods_per_year: 252 daily, 52 weekly, 12 monthly, 4 quarterly. Needed when `returns` has no dates: there is
            no default, because monthly returns read as daily would show a Sharpe 4.6 times too high.

    Returns:
        A ValidationResult whose `.verdict` is one of LIKELY_REAL / SURVIVES_DEFLATION_BUT_DECAYS_OOS /
        INCONCLUSIVE / FAILS_OUT_OF_SAMPLE / LIKELY_OVERFIT / INSUFFICIENT_DATA, plus `.report()`.
    """
    if not n_trials >= 1:  # 0 would quietly be treated as 1, the most flattering count
        raise ValueError("n_trials must be 1 or more: how many configurations you tried, counting this one")
    notes: list[str] = []
    ordered = _in_order(returns)
    if ordered is not returns:
        returns = ordered
        notes.append("The dates were not in order. The returns were put in date order first, oldest to newest.")
    if benchmark is not None:
        benchmark = _same_dates(returns, benchmark)
    r = _clean(returns)
    if r.size >= 60:                                  # with fewer there is no yearly figure
        periods_per_year, odd = frequency_of(returns, periods_per_year)
        notes += [odd] if odd else []
    if kind_of(r) in ("factor", "levels", "total"):
        notes.append("These numbers look like balances, prices, growth factors or a running total, not returns. If "
                     "they are, the result below means nothing: convert them to the change each period first.")
    if r.size < 60:
        return ValidationResult("INSUFFICIENT_DATA", 0.0, 0.0, 0.0, 0.0, math.nan, int(n_trials),
                                int(r.size), holdout_frac, None, None,
                                ("Need >= 60 periods to say anything honest.",))

    split = int(round(r.size * (1.0 - holdout_frac)))
    split = min(max(split, 30), r.size - 30)
    is_r, oos_r = r[:split], r[split:]

    rho, inflation = autocorrelation_inflation(r)
    dsr = deflated_sharpe_ratio(r, n_trials, periods_per_year, variance_inflation=inflation)
    if inflation > 1.0:
        notes.append(f"Each period's return partly carries over into the next (autocorrelation {rho:.2f}), so "
                     "this record holds less independent evidence than its length suggests. The confidence is "
                     "adjusted for that.")
    full_sr = annualized_sharpe(r, periods_per_year)
    is_sr = annualized_sharpe(is_r, periods_per_year)
    oos_sr = annualized_sharpe(oos_r, periods_per_year)
    retention = float(oos_sr / is_sr) if is_sr > 0 else math.nan  # nothing to keep when the earlier part had no edge

    bench_sr: float | None = None
    beats_oos: bool | None = None
    if benchmark is not None:
        b = _clean(benchmark)
        # Never silently drop a benchmark, and never guess which periods line up.
        if b.size != r.size:
            notes.append(f"Benchmark ignored: it has {b.size} periods but the strategy has {r.size}. "
                         "Pass a benchmark covering exactly the same periods as the returns.")
        else:
            bench_sr = annualized_sharpe(b, periods_per_year)
            beats_oos = bool(annualized_sharpe(b[split:], periods_per_year) < oos_sr)

    deflation_ok = dsr >= 0.95
    oos_alive = oos_sr > 1e-9          # a holdout that sums to zero is not alive, whatever the rounding
    oos_holds = oos_sr >= 0.5 * is_sr  # retains at least half the in-sample edge

    # Order matters: an edge that DIES out-of-sample is the clearest mirage, so test it first —
    # otherwise reserve LIKELY_OVERFIT for deflation clearly failing, and INCONCLUSIVE (not overfit!)
    # for the honest middle ground where the record is simply too short to prove either way.
    if not oos_alive:
        verdict = "FAILS_OUT_OF_SAMPLE"
        notes.append("The edge vanishes (or reverses) on data the search never saw — the classic mirage.")
    elif deflation_ok and oos_holds:
        verdict = "LIKELY_REAL"
        notes.append("Survives deflation for the trials tried AND holds up out-of-sample.")
    elif deflation_ok:
        verdict = "SURVIVES_DEFLATION_BUT_DECAYS_OOS"
        notes.append("Significant after deflation, but the edge shrinks out-of-sample — treat with caution.")
    elif dsr < 0.5:
        verdict = "LIKELY_OVERFIT"
        notes.append(f"A search of {n_trials} trials would throw up a Sharpe this good by luck; deflated "
                     f"probability is only {show_pct(dsr)}.")
    else:
        verdict = "INCONCLUSIVE"
        notes.append(f"Out-of-sample is positive, but at {show_pct(dsr)} deflated confidence the record "
                     "is too short / the Sharpe too modest to prove real for the trials tried — promising, "
                     "not proven. Collect more track record before trusting it.")
    if oos_alive and not is_sr > 0:
        notes.append("The earlier part of the record shows no edge, so there was nothing for the final stretch to "
                     "confirm.")
    if benchmark is not None and beats_oos is False:
        notes.append("Does NOT beat the benchmark out-of-sample — even if 'real', it isn't worth trading.")

    return ValidationResult(verdict, dsr, full_sr, is_sr, oos_sr, retention, int(n_trials), int(r.size),
                            holdout_frac, bench_sr, beats_oos, tuple(notes), int(oos_r.size),
                            periods_per_year)


# ---------------------------------------------------------------------------
# K-fold cross-validation of the out-of-sample Sharpe.
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class KFoldResult:
    k: int
    embargo: int
    fold_sharpes: tuple[float, ...]      # annualised Sharpe of each contiguous fold
    mean_sharpe: float
    min_sharpe: float
    std_sharpe: float
    frac_folds_positive: float           # share of folds with Sharpe > 0
    consistent: bool                     # True iff EVERY fold is positive (min > 0)
    n_periods: int

    def report(self) -> str:
        if not self.fold_sharpes:
            return f"K-fold OOS cross-validation: INSUFFICIENT_DATA (need more periods for {self.k} folds)."
        folds = ", ".join(f"{s:.2f}" for s in self.fold_sharpes)
        tail = (f", embargo {self.embargo}" if self.embargo else "")
        return "\n".join([
            f"K-fold OOS cross-validation ({self.k} folds{tail}), for information, not part of the verdict:",
            f"  per-fold Sharpe: [{folds}]",
            f"  mean {self.mean_sharpe:.2f} | min {self.min_sharpe:.2f} | std {self.std_sharpe:.2f} "
            f"| positive in {self.frac_folds_positive * 100:.0f}% of folds",
            "  " + ("CONSISTENT — the edge is positive in every sub-period."
                    if self.consistent else
                    "NOT consistent — the edge is absent or negative in at least one sub-period."),
        ])


def kfold_oos_sharpe(
    returns: pd.Series | np.ndarray,
    k: int = 5,
    *,
    embargo: int = 0,
    periods_per_year: int | None = None,
) -> KFoldResult:
    """Cross-validate a strategy's out-of-sample Sharpe across ``k`` contiguous sub-periods.

    A single tail holdout is noisy: a genuine edge can miss it and a mirage can fluke it. This splits
    the return series into ``k`` contiguous folds and reports the annualised Sharpe of each, so you can
    see whether the edge is *consistent across time* rather than concentrated in one lucky window. An
    optional ``embargo`` trims that many periods from each end of every fold to blunt autocorrelation
    bleed at the boundaries (the returns-series analogue of purging in López de Prado's purged K-fold).

    Args:
        returns: the strategy's per-period returns, in chronological order.
        k: number of contiguous folds (coerced to >= 2).
        embargo: periods trimmed from each end of every fold before it is scored.
        periods_per_year: 252 daily, 52 weekly, 12 monthly, 4 quarterly. Read from the dates in the index; needed
            without them.

    Returns:
        A KFoldResult with per-fold Sharpes and summary stats (``mean/min/std``,
        ``frac_folds_positive``, and ``consistent`` = every fold positive), plus ``.report()``.
        Too little data for ``k`` scorable folds yields an empty result (``consistent`` False).
    """
    r = _clean(_in_order(returns))
    k = max(int(k), 2)
    embargo = max(int(embargo), 0)
    min_per_fold = 2 * embargo + 2  # need at least a couple of scorable points per fold after trimming
    if r.size < k * min_per_fold:
        return KFoldResult(k, embargo, (), 0.0, 0.0, 0.0, 0.0, False, int(r.size))
    periods_per_year = frequency_of(returns, periods_per_year)[0]
    bounds = np.linspace(0, r.size, k + 1).astype(int)
    sharpes: list[float] = []
    for i in range(k):
        lo, hi = int(bounds[i]), int(bounds[i + 1])
        seg = r[lo + embargo: hi - embargo] if embargo else r[lo:hi]
        sharpes.append(annualized_sharpe(seg, periods_per_year))
    arr = np.asarray(sharpes, dtype=float)
    return KFoldResult(
        k, embargo, tuple(float(s) for s in arr),
        float(arr.mean()), float(arr.min()),
        float(arr.std(ddof=1)) if arr.size > 1 else 0.0,
        float((arr > 0).mean()), bool(arr.min() > 0), int(r.size),
    )
