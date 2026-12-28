# Methods & limitations

This document states precisely what OverfitGuard computes, the assumptions behind each number, and
where those assumptions break. It is written for a reader doing technical due diligence on the tool.

All statistics operate on a plain series of **periodic, net-of-cost returns** in chronological order.
Nothing here depends on a data source, broker, or trading framework.

## Notation

- $r_1, \dots, r_n$ — the strategy's periodic returns.
- $\hat{SR}$ — the per-period Sharpe estimate $\bar r / s$, where $s$ is the sample standard deviation
  (`ddof=1`). Annualized by $\sqrt{P}$ with $P$ periods per year (252 daily, 52 weekly, 12 monthly).
- $\hat\gamma_3, \hat\gamma_4$ — sample skewness and (non-excess) kurtosis (pandas' bias-corrected
  estimators; the JS engine replicates them exactly).

## Zero-variance guard

A constant series has no risk-adjusted return, but floating-point rounding leaves $s$ just above zero,
which would make $\bar r / s$ explode to ~$10^{17}$. OverfitGuard decides "is this constant?" from the
**range** ($\max = \min$ / `np.ptp == 0`), not from whether $s$ rounds to zero, and returns Sharpe $0$.
This is enforced identically in the Python library and the browser engine and is covered by
regression sweeps over hundreds of thousands of constant values.

## Probabilistic Sharpe Ratio (PSR)

The variance of the Sharpe estimator under non-normal returns (Mertens 2002; Lo 2002):

$$\widehat{\mathrm{Var}}(\hat{SR}) = \frac{1 - \hat\gamma_3\,\hat{SR} + \frac{\hat\gamma_4 - 1}{4}\,\hat{SR}^2}{n-1}.$$

$\mathrm{PSR}(SR^\*) = \Phi\!\left(\dfrac{\hat{SR} - SR^\*}{\sqrt{\widehat{\mathrm{Var}}(\hat{SR})}}\right)$
measures how far the estimate stands above a threshold $SR^\*$, accounting for track-record length,
skew, and fat tails. It is one minus a p-value: if the true Sharpe were $SR^\*$, a value of 0.95 or more would
appear about 5% of the time. It is not the chance that the edge is real, which also depends on how common real
edges are. The usual bar is 0.95.

## Deflated Sharpe Ratio (DSR)

The DSR (Bailey & López de Prado 2014) is PSR measured against the **expected maximum** Sharpe of $N$
truly worthless strategies, not against zero:

$$SR^\*_N = \sqrt{\widehat{\mathrm{Var}}(\hat{SR})}\;\Big[(1-\gamma)\,\Phi^{-1}\!\big(1-\tfrac{1}{N}\big) + \gamma\,\Phi^{-1}\!\big(1-\tfrac{1}{N e}\big)\Big],$$

where $\gamma$ is the Euler–Mascheroni constant. The more configurations you tried ($N$), the higher
the bar. `validate(..., n_trials=N)` returns $\mathrm{PSR}(SR^\*_N)$.

**Key approximation (stated plainly).** The exact DSR scales $SR^\*_N$ by the **cross-sectional
variance of the $N$ trial Sharpes**. From a single return series that dispersion is unobservable, so
OverfitGuard substitutes the chosen strategy's own estimator variance $\widehat{\mathrm{Var}}(\hat{SR})$
as the proxy. Under the null of independent, equal-length trials this proxy $\approx 1/(n-1)$ matches
the true dispersion, and Monte-Carlo confirms the intended calibration (below). It can be wrong in **either
direction**. When the trials are near-copies of each other (a fine parameter grid) they spread less than the
proxy assumes, and the tool *over*-penalizes. When they are very different strategies, their Sharpes spread more
than sampling noise, and the tool *under*-penalizes: in the authors' own example (Sharpe 2.5, 1,250 days, 100
trials, skew -3, kurtosis 10) their variance of 0.5 gives a DSR of 0.900 where the proxy gives 0.976. The
website's calculator accepts that variance. When you have the actual candidate series, prefer `screen()`, which
uses their real cross-correlation.

## Sealed out-of-sample holdout

Deflation addresses multiplicity but not regime-fitting, so `validate()` also splits the series
chronologically (default: the last 35% of the record, never fewer than 30 returns, sealed as holdout; of 60 monthly returns, the last 30) and reports the
in-sample vs out-of-sample Sharpe and the retention ratio. The caller is responsible for having chosen
the strategy on the training portion only.

## K-fold cross-validation of the out-of-sample Sharpe

Because a single tail holdout is noisy, `kfold_oos_sharpe(returns, k=5, embargo=0)` splits the series
into `k` **contiguous** folds and reports the annualised Sharpe of each, plus `mean` / `min` / `std`,
the fraction of folds that are positive, and a strict `consistent` flag (**every** fold positive). It
is printed for information and does not change the verdict. A front-loaded mirage shows its decay here (a late
fold near zero or negative). A genuine but modest edge often has a losing fold too: about half the passes of a
true Sharpe of 1 did, over three years of simulated days. An optional `embargo` trims that many periods
from each end of every fold to blunt autocorrelation bleed at the boundaries — the returns-series
analogue of purging in López de Prado's purged K-fold. This is an **adaptation**, not model-CV: there
is no model training here, so "purging" reduces to the boundary embargo. Available on the CLI as
`validate ... --kfold K [--embargo E]`, and the JavaScript engine mirrors it to floating-point parity.

## The verdict ladder

Tested in this order (so a mirage that dies out-of-sample is caught first):

1. `FAILS_OUT_OF_SAMPLE` — out-of-sample Sharpe ≤ 0.
2. `LIKELY_REAL` — DSR ≥ 0.95 **and** out-of-sample retains ≥ 50% of the in-sample Sharpe.
3. `SURVIVES_DEFLATION_BUT_DECAYS_OOS` — DSR ≥ 0.95 but the edge shrinks out-of-sample.
4. `LIKELY_OVERFIT` — DSR < 0.5.
5. `INCONCLUSIVE` — the honest middle: positive out-of-sample, but 0.5 ≤ DSR < 0.95.
6. `INSUFFICIENT_DATA` — fewer than 60 periods.

## White's Reality Check (`screen`)

Given the return series of every candidate, `screen()` asks whether the *best* is genuinely good or the
luckiest of many (Sullivan, Timmermann & White 1999; White 2000). Each candidate is judged by its mean divided by
its own standard deviation, and the statistic is the highest of these, $\max_j \bar r_j / s_j$. White's original
uses raw means, which lets the most volatile candidate win and can hide a steady one. The null distribution comes
from a **circular moving-block bootstrap** (block length: the cube root of the number of periods; resampled spread
floored at each candidate's own standard error, so short records don't understate luck) centered on the observed
means, each resample divided by its own standard deviation. The reported p-value is $(\#\{v^\* \ge v_{\text{obs}}\}+1)/(B+1)$.
It counts the trials for you, so it cannot be fooled by an optimistic `n_trials`. Note it tests each
candidate's mean return against **zero**, not against a benchmark — screen excess-over-benchmark returns
if you want the latter. A p-value above 0.05 is not proof that none of the candidates works.

## Benchmark handling

When both files (or both pandas Series) have dates, the benchmark is matched to the strategy by date, and a file of
prices is converted to returns first. Without dates it must cover exactly the same number of periods. Otherwise the
command line stops and `validate` **skips it with a note**: which rows belong together would be a guess. The
benchmark never changes the verdict.

## Autocorrelated returns

Smoothed or infrequently priced returns, and returns over overlapping windows, carry over from one period
to the next, so the record holds less independent evidence than its length suggests. When the lag-1
autocorrelation $\rho$ is positive and significant ($\rho > 1.645/\sqrt n$), `validate` multiplies the
variance of the Sharpe estimate by $(1+\rho)/(1-\rho)$, the AR(1) result in Lo (2002), and adds a note.
`deflated_sharpe_ratio` on its own stays the textbook formula.

## Calibration evidence

Monte-Carlo over 20,000 pure-noise (zero-edge) series, $n=2000$:

- $P(\text{DSR} \ge 0.95 \mid \text{noise}, N{=}1) \approx 4.9\%$ — the intended ~5% false-positive bar.
- Mined best-of-$N$ noise with an **honest** `n_trials=N`: `LIKELY_REAL` in ~0–0.3% of runs.
- Smoothed zero-edge records (autocorrelation 0.4, 84 months): `LIKELY_REAL` in about 4% of runs.
- The expected-maximum formula is within 3% of the exact value from $N=3$ up and within 1% from $N=100$. At $N=2$
  it is about 8% too low.
- `screen` on noise with no edge (normal, correlated, autocorrelated, fat-tailed and skewed candidates, equal and
  unequal volatility, 84 to 1,000 periods): called significant in 2 to 7% of searches.
- `validate` in the Python library and in the JavaScript engine agree to <10⁻⁷. `screen` draws its random samples
  differently in each, so p-values differ slightly and a borderline search can come out either way.

## Limitations (read before trusting a verdict)

- **`INCONCLUSIVE` is common and is not "fake."** The tool holds a low false-positive line, which costs
  power: a genuine but modest edge over a short record will often read `INCONCLUSIVE`. More data is the
  cure, not a lower bar.
- **Under-reporting `n_trials` weakens deflation.** If a strategy was mined from many configs but you
  pass `n_trials=1`, the holdout is the only backstop. In simulation
  (strategies with no edge, the best of 10 to 1,000 kept and reported as one try, 84 to 1,250 returns), take the
  winners that beat the 95% bar. When the search never touched the last part, the holdout stopped about two thirds of
  them with 50 tries and about 80% with 200. When the winner was picked on the full record, it stopped only 16% to 33%,
  usually about a fifth to a quarter: most still passed. The number tried is what matters. State it honestly, or use
  `screen()` when you have the candidates' returns.
- **The multiplicity proxy** (above) can be too strict for near-copies and too lenient for very different trials; use
  `screen()` when you have the candidates' returns.
- **Interest on cash counts as return.** The Sharpe is measured against zero: audit returns in excess of cash.
- **A loss that hasn't happened yet can't be measured.** Strategies that win small and rarely lose big can
  look genuine until the first large loss is in the record. `screen` shares this: with one such candidate among ten,
  84 months and no edge anywhere, it was called significant about 20% of the time. Both reports warn when the winner
  lost money in under 10% of periods.
- **A single 35% holdout is noisy** — a genuine edge can miss it and a mirage can fluke it. Use
  `kfold_oos_sharpe(...)` (or `validate ... --kfold K`) to cross-validate across `K` contiguous
  sub-periods and see whether the edge is *consistent across time* (see below).
- **Markets that never close.** Yearly figures count 252 days. For returns on all 365 days, use `--periods 365`; the
  website shows a Sharpe about 17% too low. The verdict is the same.
- **`screen()` tests mean-vs-zero**, not vs a benchmark.
- OverfitGuard is **research/due-diligence tooling, not financial advice.** `LIKELY_REAL` means "you
  have earned the right to believe it," not "trade this."

## References

- Bailey, D. H., & López de Prado, M. (2014). *The Deflated Sharpe Ratio: Correcting for Selection Bias,
  Backtest Overfitting, and Non-Normality.* Journal of Portfolio Management.
- Mertens, E. (2002). *Comments on Variance of the IID Estimator in Lo (2002).*
- Lo, A. W. (2002). *The Statistics of Sharpe Ratios.* Financial Analysts Journal.
- Sullivan, R., Timmermann, A., & White, H. (1999). *Data-Snooping, Technical Trading Rule Performance,
  and the Bootstrap.* Journal of Finance.
- White, H. (2000). *A Reality Check for Data Snooping.* Econometrica.
