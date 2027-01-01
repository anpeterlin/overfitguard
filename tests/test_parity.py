"""The website audits with web/overfitguard.js; the library with core.py. They must agree."""
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from overfitguard import screen, validate
from overfitguard.cli import _large, _when, _without_best
from overfitguard.core import autocorrelation_inflation
from overfitguard.ingest import starts_again

ENGINE = Path(__file__).resolve().parents[1] / "web" / "overfitguard.js"
JS = """
const OG = require(process.argv[1]);
const cases = JSON.parse(require('fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(c => { const v = OG.validate(c.r, { nTrials: c.n, periodsPerYear: c.ppy });
  return [v.verdict, v.deflatedSharpe, v.outOfSampleSharpe, v.notes, v.oosRetention]; })));
"""


def _smoothed(rng, n, rho, mu):
    x = np.zeros(n)
    for i in range(n):
        x[i] = rho * x[i - 1] + rng.normal(0, 0.01)
    return x + mu


@pytest.mark.skipif(shutil.which("node") is None or not ENGINE.exists(), reason="needs node and the web/ engine")
def test_python_and_browser_engines_agree():
    rng = np.random.default_rng(5)
    cases = [{"r": _smoothed(rng, int(rng.integers(60, 900)), rho, float(rng.uniform(-0.001, 0.004))).tolist(),
              "n": int(rng.choice([1, 5, 200])), "ppy": int(rng.choice([12, 52, 252]))}
             for rho in (-0.3, 0.0, 0.15, 0.4, 0.8, 0.99) for _ in range(25)]
    out = subprocess.run(["node", "-e", JS, str(ENGINE)], input=json.dumps(cases),
                         capture_output=True, text=True, check=True)
    adjusted = 0
    results = json.loads(out.stdout)
    assert len(results) == len(cases)
    for i, (verdict, dsr, oos, notes, kept) in enumerate(results):
        case = cases[i]
        res = validate(np.array(case["r"]), n_trials=case["n"], periods_per_year=case["ppy"])
        assert res.verdict == verdict
        assert res.deflated_sharpe == pytest.approx(dsr, abs=1e-7)
        assert res.out_of_sample_sharpe == pytest.approx(oos, abs=1e-7)
        assert (None if np.isnan(res.oos_retention) else pytest.approx(res.oos_retention, rel=1e-6)) == kept
        assert [n for n in res.notes if "running total" not in n] == notes
        adjusted += any("autocorrelation" in n for n in res.notes)
    assert 50 < adjusted < 120


BEST_JS = """
const OG = require(process.argv[1]), I = require(process.argv[1].replace('overfitguard.js', 'ingest.js'));
const cases = JSON.parse(require('fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(c => { const v = OG.validate(c.r, { nTrials: 1, periodsPerYear: c.ppy }).verdict,
  l = I.large(c.r), days = c.d.map(Date.parse), when = i => I.whenText(days, i, c.ppy);
  return [v === 'LIKELY_REAL' ? OG.bestNote(c.r, 1, c.ppy, when) : '',
    l.length ? I.largeAsk(l, days, c.ppy) : '']; })));
"""


@pytest.mark.skipif(shutil.which("node") is None or not ENGINE.exists(), reason="needs node and the web/ engine")
def test_the_best_return_and_the_huge_ones_agree():
    rng, cases = np.random.default_rng(12), []
    for k in range(120):
        ppy, n = (12, int(rng.integers(60, 110))) if k % 2 else (252, int(rng.integers(60, 400)))
        x = rng.normal(0.004, 0.02, n)
        for at in rng.integers(0, n, k % 4):
            x[at] = rng.uniform(0.3, 1.5) * rng.choice([1, 1, -0.6])
        days = pd.date_range("2015-01-01", periods=n, freq=["MS", "ME", "B"][0 if k % 3 and k % 2 else k % 2 or 2])
        cases.append({"r": x.tolist(), "ppy": ppy, "d": [f"{d:%Y-%m-%d}" for d in days]})
    out = subprocess.run(["node", "-e", BEST_JS, str(ENGINE)], input=json.dumps(cases), capture_output=True, text=True,
                         check=True)
    said = [0, 0]
    for case, (best, big) in zip(cases, json.loads(out.stdout)):
        r, ppy = pd.Series(case["r"], index=pd.DatetimeIndex(case["d"])), case["ppy"]
        mine = _large(r, ppy)
        assert (mine[:1].upper() + mine[1:]).replace("-", "\u2212") == big
        said[1] += bool(big)
        if validate(r, n_trials=1, periods_per_year=ppy).verdict == "LIKELY_REAL":
            holds = _without_best(r, lambda s, ppy=ppy: validate(s, n_trials=1, periods_per_year=ppy).verdict)
            assert holds == (best == "")
            said[0] += not holds
            assert holds or _when(r, int(r.argmax()), ppy) in best
    assert said[0] > 10 and said[1] > 30


def test_totals_that_start_again_agree():
    rng, cases = np.random.default_rng(13), []
    for freq, ppy, n in [("MS", 12, 30), ("MS", 12, 84), ("QS", 4, 32), ("7D", 52, 120), ("B", 252, 300)]:
        days = pd.date_range("2019-04-01", periods=n, freq=freq) + (pd.offsets.MonthEnd(0) if ppy < 13 else
                                                                    pd.Timedelta(0))
        for key in (None, days.year, days.year * 4 + days.quarter, days.year * 12 + days.month):
            for _ in range(8):
                v = pd.Series(rng.normal(0.2, 1, n))
                v = v if key is None else ((1 + v / 100).groupby(np.asarray(key)).cumprod() - 1) * 100
                cases.append({"v": v.tolist(), "days": [int(d.timestamp() * 1000) for d in days], "ppy": ppy})
    js = ("const I=require(process.argv[1]);const c=JSON.parse(require('fs').readFileSync(0));"
          "console.log(JSON.stringify(c.map(x=>I.startsAgain(x.v,x.days,x.ppy))))")
    out = subprocess.run(["node", "-e", js, str(ENGINE.parent / "ingest.js")], input=json.dumps(cases),
                         capture_output=True, text=True, check=True)
    mine = [starts_again(np.array(c["v"]), pd.to_datetime(c["days"], unit="ms"), c["ppy"]) for c in cases]
    assert json.loads(out.stdout) == mine
    assert {"January", "quarter", "month", ""} <= set(mine)


def test_carry_over_between_periods_lowers_confidence_not_noise():
    rng = np.random.default_rng(9)
    assert autocorrelation_inflation(rng.normal(0, 0.01, 500))[1] == 1.0
    rho, factor = autocorrelation_inflation(_smoothed(rng, 5000, 0.5, 0.0))
    assert rho == pytest.approx(0.5, abs=0.05) and factor == pytest.approx(3.0, abs=0.5)
    assert autocorrelation_inflation(np.full(100, 0.01))[1] == 1.0


SCREEN_JS = """
const OG = require(process.argv[1]);
const cases = JSON.parse(require('fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(c => { const r = OG.screen(c, { nBootstrap: 2000, periodsPerYear: 12 });
  return [r.realityCheckPValue, r.bestName, r.block]; })));
"""


@pytest.mark.skipif(shutil.which("node") is None or not ENGINE.exists(), reason="needs node and the web/ engine")
def test_screeners_agree_within_resampling_error():
    rng = np.random.default_rng(8)
    cases = [{f"c{j}": (_smoothed(rng, 84, rho, 0.0015 * (j == 0))).tolist() for j in range(6)}
             for rho in (0.0, 0.4) for _ in range(6)]
    out = subprocess.run(["node", "-e", SCREEN_JS, str(ENGINE)], input=json.dumps(cases),
                         capture_output=True, text=True, check=True)
    for case, (p, best, block) in zip(cases, json.loads(out.stdout)):
        res = screen(case, n_bootstrap=2000, periods_per_year=12)
        assert (res.best_name, res.block) == (best, block) and block == 4
        assert res.reality_check_p_value == pytest.approx(p, abs=0.06)


def test_screen_is_not_fooled_by_luck_on_short_records():
    rng = np.random.default_rng(4)
    fooled = sum(screen({j: rng.normal(0, 0.01, 84) for j in range(10)}, n_bootstrap=200, seed=t,
                        periods_per_year=12).verdict == "BEST_IS_SIGNIFICANT" for t in range(300))
    assert fooled <= 24  # 8% of 300: the fixed 20-period block gave 10-13%
