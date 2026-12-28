"""Tests for the multi-candidate screener (White's Reality Check) and the HTML report."""
from __future__ import annotations

import numpy as np
import pandas as pd

from overfitguard import html_report, kfold_oos_sharpe, screen, validate


def _noise_search(seed: int, k: int = 300, n: int = 2600) -> pd.DataFrame:
    noise = np.random.default_rng(seed).normal(0.0, 0.01, (k, n))
    return pd.DataFrame({f"cfg_{i}": noise[i] for i in range(k)})


def test_pure_noise_search_finds_nothing():
    # The best of a large PURE-NOISE search must NOT be declared significant (that is the whole point).
    for seed in range(4):
        r = screen(_noise_search(seed), n_bootstrap=400, block=10, periods_per_year=252)
        assert r.verdict == "NO_STRATEGY_BEATS_LUCK"
        assert r.reality_check_p_value >= 0.05


def test_a_planted_real_edge_is_found_amongst_noise():
    # One candidate has a genuine edge, hidden among 300 noise strategies -> it should be flagged.
    df = _noise_search(1, k=300)
    df["cfg_real"] = np.random.default_rng(99).normal(0.0016, 0.010, len(df))  # strong planted edge
    r = screen(df, n_bootstrap=600, block=10, periods_per_year=252)
    assert r.verdict == "BEST_IS_SIGNIFICANT"
    assert r.best_name == "cfg_real"
    assert r.reality_check_p_value < 0.05


def test_screen_p_value_bounds_and_metadata():
    r = screen(_noise_search(2, k=50), n_bootstrap=300, periods_per_year=252)
    assert 0.0 < r.reality_check_p_value <= 1.0     # (+1 smoothing -> never exactly 0
    assert r.n_candidates == 50 and r.n_periods == 2600


def test_constant_best_column_reports_zero_sharpe_not_infinite():
    # A flat (zero-range) winning column has no risk-adjusted return, but float noise in numpy's std
    # would otherwise leak a spurious ~1e17 best_sharpe. Any constant best column -> Sharpe 0. The
    # values below are ones that leak WITHOUT the range guard (0.001 alone would pass on a broken build).
    for v in (0.001, -0.002, 0.0, 0.0007, 0.0035, -0.0078):
        df = pd.DataFrame({"flat": np.full(200, v), "lower": np.full(200, v - 0.05)})
        r = screen(df, n_bootstrap=100, periods_per_year=252)
        assert r.best_name == "flat"
        assert r.best_sharpe_annual == 0.0


def test_screen_insufficient_data():
    tiny = pd.DataFrame({"a": np.random.default_rng(0).normal(0, 0.01, 40)})
    assert screen(tiny).verdict == "INSUFFICIENT_DATA"


def test_html_report_is_self_contained_for_both_result_types():
    v = validate(pd.Series(np.random.default_rng(0).normal(0.001, 0.008, 2600)), n_trials=10, periods_per_year=252)
    s = screen(_noise_search(0, k=40), n_bootstrap=200, periods_per_year=252)
    for result in (v, s):
        page = html_report(result)
        assert page.startswith("<!doctype html>")
        assert result.verdict in page
        assert "http://" not in page and "https://" not in page  # no external resources -> self-contained


def test_html_report_embeds_kfold_block_and_stays_self_contained():
    r = pd.Series(np.random.default_rng(0).normal(0.001, 0.008, 2600))
    v = validate(r, n_trials=10, periods_per_year=252)
    page = html_report(v, kfold=kfold_oos_sharpe(r, k=5, periods_per_year=252))
    assert page.startswith("<!doctype html>")
    assert "cross-validation" in page and "consistent" in page.lower()  # CONSISTENT / NOT consistent
    assert "class='brand'" in page and "<svg" in page and "@media print" in page  # branded + printable
    assert "http://" not in page and "https://" not in page     # still self-contained (inline SVG, no xmlns URL)
    assert "cross-validation" not in html_report(v)             # absent when no kfold passed


def test_a_steady_edge_is_not_hidden_by_volatile_candidates():
    # Raw means let the wildest candidate win: a Sharpe 4 at 0.3% volatility lost to noise at 3%.
    rng = np.random.default_rng(4)
    noise = rng.normal(0, 0.03, (1000, 20))
    noise[:, 3] = rng.normal(0.0008, 0.003, 1000)
    res = screen(pd.DataFrame(noise).add_prefix("cfg_"), n_bootstrap=300, periods_per_year=252)
    assert (res.verdict, res.best_name) == ("BEST_IS_SIGNIFICANT", "cfg_3")


def test_skewed_and_unequal_noise_stays_near_the_five_percent_line():
    rng, fooled = np.random.default_rng(6), 0
    for t in range(300):
        noise = (1 - rng.exponential(size=(84, 10))) * np.exp(rng.uniform(np.log(0.003), np.log(0.03), 10))
        res = screen(pd.DataFrame(noise), n_bootstrap=200, seed=t, periods_per_year=12)
        fooled += res.verdict == "BEST_IS_SIGNIFICANT"
    assert fooled <= 24          # about 3%; scaling without re-estimating each resample's volatility gave 18%


def test_a_winner_that_never_lost_comes_with_a_warning():
    rng = np.random.default_rng(3)
    frame = pd.DataFrame({"steady": 0.01 + rng.normal(0, 0.002, 84), "other": rng.normal(0, 0.01, 84)})
    res = screen(frame, n_bootstrap=200, periods_per_year=252)
    assert res.verdict == "BEST_IS_SIGNIFICANT" and "a loss that hasn't happened yet" in res.report()
