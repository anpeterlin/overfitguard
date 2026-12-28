"""The website audits with web/overfitguard.js; the library with core.py. They must agree."""
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pytest

from overfitguard import screen, validate
from overfitguard.core import autocorrelation_inflation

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
