# OverfitGuard

[![PyPI](https://img.shields.io/pypi/v/overfitguard)](https://pypi.org/project/overfitguard/)
[![CI](https://github.com/anpeterlin/overfitguard/actions/workflows/ci.yml/badge.svg)](https://github.com/anpeterlin/overfitguard/actions/workflows/ci.yml)
[![Python](https://img.shields.io/pypi/pyversions/overfitguard)](https://pypi.org/project/overfitguard/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/anpeterlin/overfitguard/blob/main/LICENSE)

**An honest reality-check for trading strategies.** Before you risk a dollar on a backtest, answer the
one question that actually matters: *is this a real edge, or did I fool myself?*

Search hard enough over historical data and you will **always** find something that looks brilliant
in-sample — by pure luck. OverfitGuard applies the discipline that separates a real edge from a
data-mined mirage, and it **refuses to bless anything that can't survive it**:

- **Deflated Sharpe Ratio** *(Bailey & López de Prado, 2014)* — penalizes your Sharpe for how many
  strategies you tried, how long your track record is, and how fat-tailed your returns are.
- **Sealed out-of-sample holdout** — the "does it still work on data it has never seen" test that
  catches regime-fitting the deflation math can't.
- **White's Reality Check** *(Sullivan, Timmermann & White)* — judges a *whole search* at once: was the
  best of your 500 configs real, or just the luckiest?

Two independent defenses on a single strategy, plus a family-wise test for a search. Dependency-light
(just `numpy`/`pandas`), framework-agnostic, and it never sees your data source, broker, or secret sauce.

## For investment firms

The website also checks [advertised backtests](https://www.overfitguard.com/proof) and [track records](https://www.overfitguard.com/track-record-check),
and builds [fact sheets](https://www.overfitguard.com/fact-sheet). A separate set of fee tools is listed in the [sitemap](https://www.overfitguard.com/sitemap).
All of them run in your browser; client files are not uploaded.
Their code is in `web/`, and their tests in `web/_parity/`. [What we receive and what we don't](https://www.overfitguard.com/your-data).

## Try it without installing

The same engine runs free in your browser — nothing to install, and your returns never leave the page:

- **[Audit a strategy](https://www.overfitguard.com/web/)** — paste a column of returns, get a verdict.
- **[Is my backtest overfit?](https://www.overfitguard.com/is-my-backtest-overfit)** — the warning signs and the three tests that settle it.
- **[Deflated Sharpe Ratio calculator](https://www.overfitguard.com/tools/deflated-sharpe-ratio-calculator)** · **[Minimum Track Record Length calculator](https://www.overfitguard.com/tools/minimum-track-record-length-calculator)** — the math from a few summary stats.

## Install

```bash
pip install overfitguard
# or from source:
pip install -e ".[test]"
```

Use 0.6.0 or newer. Older versions misread some files, for example losses written `(0.40%)` (see the
[changelog](https://github.com/anpeterlin/overfitguard/blob/main/CHANGELOG.md)). To update: `pip install --upgrade overfitguard`.

Then see a real verdict in one command — no data or setup required:

```bash
overfitguard demo
```

## Library — 30 seconds

```python
import numpy as np, pandas as pd
from overfitguard import validate, screen

# Example data — swap in your own returns (one per period), with their dates as the index:
rng = np.random.default_rng(0)
days = pd.bdate_range("2021-01-04", periods=1000)
my_returns = pd.Series(0.0004 + 0.01 * rng.standard_normal(1000), index=days)
spy_returns = pd.Series(0.0003 + 0.009 * rng.standard_normal(1000), index=days)
all_candidate_returns = pd.DataFrame({f"cfg_{i}": 0.01 * rng.standard_normal(1000) for i in range(20)}, index=days)

# One strategy — be honest about how many configs you tried:
result = validate(my_returns, n_trials=250, benchmark=spy_returns)
print(result.verdict)             # LIKELY_REAL / INCONCLUSIVE / LIKELY_OVERFIT / ...
print(result.report())

# A whole search — was the best candidate real?
print(screen(all_candidate_returns).report())   # candidates = DataFrame, one column each
```

The dates say how often your returns come: daily, weekly, monthly or quarterly. Returns without dates need
`periods_per_year`, and there is no default. Monthly returns read as daily would show a Sharpe ratio 4.6 times too high.

```python
import numpy as np
from overfitguard import validate

monthly = np.random.default_rng(1).normal(0.01, 0.03, 84)          # seven years of months, no dates
print(validate(monthly, n_trials=1, periods_per_year=12).report())  # 252 daily, 52 weekly, 12 monthly, 4 quarterly
```

## Command line

```bash
overfitguard demo                                  # built-in example, no files needed
overfitguard validate examples/mirage_returns.csv --trials 500 --html report.html
overfitguard screen candidates.csv --bootstrap 2000 --html screen.html
```

`validate` reads your return column and the frequency from the dates, and prints what it read. A file without dates
needs `--periods 12` (monthly; 252 daily, 52 weekly, 4 quarterly). If part of the file looks like a return and can't be
read, such as a cell with text, it names the cell and stops; `--allow-unread` goes on without it. A return far larger than all the others stops it too: `--confirm-large` says that it is right. If the file has several columns of numbers and
none is plainly the net return, it lists them and asks for `--column`. If it has rows for several names, such as accounts or a fund
and its index, it lists the names and asks for `--name`; `--name all` means that they are one record that was renamed. If it has several columns of dates and the days don't show which one ends each period, it asks for `--date-column`. If the numbers look like a total that starts again each year, it stops; `--period-returns` says that each is the return of its own period. If its years begin in another month than January, such as July, and the file can't say which, it asks for `--first-month 2024-07`. If a column of whole numbers could be account numbers or a count, it asks for `--count`. If your file has account balances or prices add `--balances`; if it has the
return since the start add `--cumulative`; if it has profit and loss in money add `--capital 100000` (the value you
started with). `--benchmark spy.csv` takes returns or prices and matches them to your strategy by date.

`--html` writes a self-contained, theme-aware report you can open in any browser or hand to a client.
See two real outputs without installing anything: a **[caught mirage](https://github.com/anpeterlin/overfitguard/blob/main/examples/mirage_report.html)**
(`FAILS_OUT_OF_SAMPLE`) and a **[genuine edge](https://github.com/anpeterlin/overfitguard/blob/main/examples/sample_report.html)** (`LIKELY_REAL`) — proof
the verdict swings both ways. Regenerate them with `python examples/build_reports.py`, or run `validate` on the
matching `*_returns.csv` with `--kfold 5` and `--trials 500` (mirage) or `--trials 300` (genuine edge).

## The verdicts

| Verdict | Meaning |
|---|---|
| `LIKELY_REAL` | Survives deflation for the trials you tried **and** holds up out-of-sample. |
| `SURVIVES_DEFLATION_BUT_DECAYS_OOS` | Significant, but the edge shrinks on unseen data. Caution. |
| `INCONCLUSIVE` | Out-of-sample positive, but too short / too modest to prove for the trials tried. |
| `FAILS_OUT_OF_SAMPLE` | The edge vanishes or reverses on data the search never saw — the classic mirage. |
| `LIKELY_OVERFIT` | A search that wide would produce a Sharpe this good by luck. |
| `BEST_IS_SIGNIFICANT` / `NO_STRATEGY_BEATS_LUCK` | (search screen) the best candidate beats — or doesn't — what that many random tries throw up. |

## Why it's honest

The number that fools most people is the **in-sample Sharpe** — and OverfitGuard treats a high one as
*expected*, not as evidence. Be honest about how many you tried: the last part of the record is scored separately,
but that stops only about a fifth to a quarter of the strategies that were picked by luck on the whole record. Most of
them still pass it.

> It will not tell you that you found alpha. It will tell you whether you have *earned the right to
> believe it* — which is rarer, and worth far more.

## Learn the ideas — the companion course

**[Fooled by Backtests](https://github.com/anpeterlin/overfitguard/blob/main/course/README.md)** is a short, free course that teaches these defenses *by
using this tool* on real data — including a research program that rigorously tested a dozen strategy
families and found buy-and-hold beat essentially all of them. It ends with **[hands-on
labs](https://github.com/anpeterlin/overfitguard/blob/main/course/labs/README.md)**: manufacture a mirage and watch it get caught, screen 250 candidates for
the one real edge, and — the capstone — **audit your own strategy in one command.**

## Limitations & how to read the verdict

OverfitGuard is deliberately a **skeptic**. Understand these before you use it (the full treatment,
with formulas and calibration evidence, is in **[docs/METHODS.md](https://github.com/anpeterlin/overfitguard/blob/main/docs/METHODS.md)**):

- **`INCONCLUSIVE` is common, and it does *not* mean "fake."** The engine is tuned for a low
  false-positive rate (≈5% at the 95% bar, confirmed by Monte-Carlo calibration), which costs it
  power: a *genuine* edge with a modest Sharpe or a short track record — especially one found after
  many trials — will often read `INCONCLUSIVE`. That is the honest answer ("promising, not proven"),
  not a rejection. More data is the cure.
- **A `LIKELY_REAL` at `n_trials=1` is still a 5%-false-positive test.** If you under-report how many
  configurations you tried, you are weakening the deflation — the sealed holdout is a weak backstop, and most
  strategies picked by luck on the whole record pass it. Be honest with `n_trials`.
- **`screen()` tests each candidate's mean return against zero (cash), not against a benchmark.** It
  compares them by return for the volatility they took, and
  answers "does the best of these have positive expected return beyond luck?" — not "does it beat
  buy-and-hold." Bring your own benchmark by screening excess-over-benchmark returns.
  `NO_STRATEGY_BEATS_LUCK` is not proof that none of them works.
- **Smoothed or overlapping returns are adjusted for.** When each period partly carries over into the next,
  the record holds less independent evidence than its length suggests; `validate` widens the uncertainty
  accordingly (Lo 2002) and says so.
- **Audit returns in excess of cash.** Interest earned on cash looks like a small, steady edge.
- **Approximations, stated plainly:** the deflation's multiplicity bar uses the strategy's own Sharpe
  estimator variance as a proxy for the dispersion of your trial Sharpes, which makes the bar too high for near-copies
  and too low for very different strategies; and the default out-of-sample
  check is a *single* 35% holdout, which is itself noisy — to see each sub-period, use
  `kfold_oos_sharpe(returns, k=5)` or `overfitguard validate ... --kfold 5`. That is printed for information and does
  not change the verdict.
- It is a **research / due-diligence tool, not financial advice.** `LIKELY_REAL` means "you have earned
  the right to believe it," not "trade this."

## Project layout

```
overfitguard/
  pyproject.toml            # pip-installable, exposes the `overfitguard` CLI
  web/home.html             # the home page of www.overfitguard.com
  obeloro/                  # the pages of www.obeloro.com (same server code and scripts; vercel.json picks by host)
  src/overfitguard/         # core.py · screen.py · report.py · cli.py
  tests/                    # core, screener, CLI, and parity with the browser engine
  examples/                 # quickstart.py + two sample HTML reports (a catch and a pass)
  course/                   # "Fooled by Backtests" — 5 chapters + hands-on labs + capstone
  docs/METHODS.md           # the maths, calibration evidence, and limitations in full
  .github/workflows/ci.yml  # tests on 3.9 / 3.11 / 3.12
```

## License

MIT. OverfitGuard is a research/due-diligence tool — it does not give financial advice, and
`LIKELY_REAL` is not a recommendation to trade.
