"""
Multi-candidate screening — White's Reality Check (Sullivan, Timmermann & White; White 2000).

`validate()` judges ONE strategy after the fact, deflating by a trial count you report honestly.
`screen()` judges a WHOLE search at once: given the return series of every candidate you tried, it asks
whether the *best* one is genuinely good, or merely the luckiest of many. It uses the actual candidates
(and their cross-correlation), so it does not rely on you counting trials correctly — it counts them
for you and models how good "the best of these" would look if none of them had any edge at all.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pandas as pd

from overfitguard.core import autocorrelation_inflation, frequency_of, often

RARE_LOSS = 0.1
RARE_LOSS_NOTE = ("It lost money in very few periods. Strategies that win small and rarely lose big look like this "
                  "until the first large loss, and no test can see a loss that hasn't happened yet.")


@dataclass(frozen=True)
class ScreenResult:
    verdict: str                     # BEST_IS_SIGNIFICANT / NO_STRATEGY_BEATS_LUCK / INSUFFICIENT_DATA
    best_name: str
    reality_check_p_value: float     # P(the best is this good by luck | the whole search)
    best_mean_annual: float          # annualised mean return of the winner
    best_sharpe_annual: float
    n_candidates: int
    n_periods: int
    n_bootstrap: int
    block: int
    best_loss_share: float = 0.0     # share of the winner's periods that lost money
    periods_per_year: int | None = None      # what the yearly figures use
    note: str = ""

    def report(self) -> str:
        ok = self.reality_check_p_value < 0.05
        # 0.0497 is a pass, so don't print 0.050
        p = min(self.reality_check_p_value, 0.049) if ok else self.reality_check_p_value
        lines = [
            "=== OverfitGuard — search screen (White's Reality Check) ===",
            f"VERDICT: {self.verdict}",
            f"Best candidate: {self.best_name}  (annual return {self.best_mean_annual * 100:.1f}%, "
            f"Sharpe {self.best_sharpe_annual:.2f})",
            f"Reality-Check p-value: {p:.3f}  "
            f"{'PASS' if ok else 'FAIL'} (bar 0.05)",
            f"Searched {self.n_candidates} candidates over {self.n_periods} periods"
            f"{often(self.periods_per_year)} "
            f"({self.n_bootstrap} bootstraps, block {self.block}).",
            "  - " + ("The best strategy beats what a search this wide throws up by luck."
                     if ok else
                     "The best strategy is NOT distinguishable from the luckiest of this many random tries. That is "
                     "not proof that none of them works: a small edge can hide in a short record."),
        ]
        if self.note:
            lines.append(f"  - {self.note}")
        if ok and self.best_loss_share < RARE_LOSS:
            lines.append(f"  - {RARE_LOSS_NOTE}")
        return "\n".join(lines)


def _block_bootstrap_index(n: int, block: int, rng: np.random.Generator) -> np.ndarray:
    """Circular moving-block bootstrap indices of length `n` — preserves short-range autocorrelation."""
    out = np.empty(n, dtype=np.int64)
    filled = 0
    while filled < n:
        start = int(rng.integers(0, n))
        take = min(block, n - filled)
        out[filled:filled + take] = (np.arange(start, start + take) % n)
        filled += take
    return out


def screen(
    candidates: pd.DataFrame | dict[str, pd.Series],
    *,
    n_bootstrap: int = 1000,
    block: int | None = None,
    periods_per_year: int | None = None,
    seed: int = 0,
) -> ScreenResult:
    """Was the BEST strategy in a search real, or the luckiest of many? (White's Reality Check.)

    Args:
        candidates: return series of EVERY candidate you tried — a DataFrame (columns = candidates) or a
            dict {name: returns}. Aligned on their common dates.
        n_bootstrap: bootstrap resamples for the null distribution of the best statistic.
        block: moving-block length (periods) to preserve autocorrelation. Default: the cube root of the
            number of periods (4 for 84 months, 14 for ten years of days).
        periods_per_year: 252 daily, 52 weekly, 12 monthly, 4 quarterly. Read from the dates in the index; needed
            without them, because there is no safe default.
        seed: RNG seed for reproducibility.

    Returns:
        ScreenResult with `.verdict` BEST_IS_SIGNIFICANT / NO_STRATEGY_BEATS_LUCK / INSUFFICIENT_DATA
        and the family-wise Reality-Check p-value for the best performer.
    """
    df = pd.DataFrame(candidates).apply(pd.to_numeric, errors="coerce").dropna(how="any")
    F = df.to_numpy(dtype=float)
    n, k = F.shape
    block = max(1, round(n ** (1 / 3))) if block is None else max(int(block), 1)
    if n < 60 or k < 1:
        return ScreenResult("INSUFFICIENT_DATA", "", 1.0, 0.0, 0.0, int(k), int(n), n_bootstrap, block)

    periods_per_year, odd = frequency_of(df, periods_per_year)
    means = F.mean(axis=0)                      # per-candidate mean per period
    stds = F.std(axis=0, ddof=1)
    flat = (np.ptp(F, axis=0) == 0.0) | (stds <= 0)      # float noise in a constant column must not become a Sharpe
    # Each candidate is judged by its mean over its own volatility. Raw means would let the wildest candidate win and
    # hide a steady one. Resamples are scaled by their own volatility too, which keeps skewed returns honest.
    score = np.where(flat, 0.0, means / np.where(flat, 1.0, stds))
    best = int(np.argmax(score))
    best_name = str(df.columns[best])

    rng = np.random.default_rng(seed)
    boot, vol = np.empty((n_bootstrap, k)), np.empty((n_bootstrap, k))
    for b in range(n_bootstrap):
        # Centre by the observed means to impose the null (no candidate has a true edge).
        sample = F[_block_bootstrap_index(n, block, rng)] - means
        boot[b], vol[b] = sample.mean(axis=0), sample.std(axis=0, ddof=1)
    # On short records a block bootstrap understates how much a mean can vary, which makes luck look
    # significant. Never let a candidate's resampled spread fall below its own standard error.
    boot_var = (boot ** 2).mean(axis=0)
    se2 = stds ** 2 / n * np.array([autocorrelation_inflation(F[:, j])[1] for j in range(k)])
    widen = np.sqrt(np.maximum(1.0, np.divide(se2, boot_var, out=np.ones(k), where=boot_var > 0)))
    scaled = np.where(flat, 0.0, boot * widen / np.maximum(vol, np.where(flat, 1.0, 1e-12 * stds)))
    ge = int((scaled.max(axis=1) >= score[best]).sum())
    p_value = (ge + 1) / (n_bootstrap + 1)      # +1: never report an impossible p=0

    best_sharpe = float(score[best]) * math.sqrt(periods_per_year)
    verdict = "BEST_IS_SIGNIFICANT" if p_value < 0.05 else "NO_STRATEGY_BEATS_LUCK"
    return ScreenResult(verdict, best_name, float(p_value), float(means[best] * periods_per_year),
                        best_sharpe, int(k), int(n), int(n_bootstrap), int(block),
                        float((F[:, best] < 0).mean()), periods_per_year, odd)
