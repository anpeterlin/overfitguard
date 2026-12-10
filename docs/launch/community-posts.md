# Community posts — QuantConnect forum + r/algotrading

Teach-first drafts for the two organic channels in the growth plan. Both are
written to be **useful even if nobody clicks the link**, to disclose authorship
plainly, and to link only the free tool / open-source repo — **never the paid
tier**. Both invite the audience to find holes in the statistics, because this
crowd rewards that and punishes a pitch.

Ground rules baked into both drafts:

- Lead with the lesson, not the product. The tool is a footnote.
- Say "I built this" in the first person and add "not selling anything in this
  post" explicitly.
- Pre-concede the known limitations (trial count, DSR independence,
  INCONCLUSIVE) before anyone raises them.
- One link cluster, at the bottom.

---

## 1 · r/algotrading — standalone educational post

**Suggested flair:** Education (or Research). Post only if you already comment in
the sub; a first-ever post that is a tool link gets removed.

### Title (pick one)

```
A high backtest Sharpe is just the Sharpe of your luckiest trial — here's the math that tells you whether the edge is real
```

Alternates:

```
Your backtest isn't overfit because the curve looks good — it's overfit because of how many configs you tried. How to actually check.
PSA: if you optimized parameters, your reported Sharpe is inflated by a known, computable amount. Here's how to deflate it.
```

### Body

```
Most of us have shipped a strategy with a beautiful in-sample Sharpe that died
the moment it went live. It's usually not a bug. It's multiple testing.

If you tried 20 lookbacks x 15 thresholds and kept the best, that's 300 trials,
not one. The Sharpe you're staring at is the Sharpe of the *luckiest* of 300
draws — and even 300 draws from pure noise will throw up something that looks
great. Being impressed by it is like being impressed that the winning lottery
ticket had the winning numbers.

Three checks turn that suspicion into a number:

1. Deflated Sharpe Ratio (Bailey & Lopez de Prado, 2014). It asks: how good
   would the best of N *worthless* strategies look by luck alone, given your
   sample length and the fat tails in your returns? Then it makes your winner
   clear *that* bar instead of zero. The more configs you tried, the higher the
   bar. It spits out a probability; a common line is 0.95, and below ~0.5 you're
   probably looking at luck.

2. A sealed out-of-sample holdout (+ k-fold). Tune on the earlier data, seal the
   later third, look at it exactly once at the very end. A real edge keeps a
   meaningful fraction of its Sharpe out of sample; a mirage decays toward zero.
   The catch everyone violates: the moment you tweak the strategy after peeking
   at the holdout, it stopped being a holdout.

3. White's Reality Check. When you have a *family* of candidates, it bootstraps
   the whole family under the null that none has an edge and asks whether your
   champion beats what that many random tries would produce. It counts the trials
   for you, so an optimistic trial count can't flatter it.

Honest caveats, because they matter:

- The DSR's multiplicity correction assumes roughly independent trials. On a fine,
  correlated grid (lookback 19/20/21...) it over-penalizes — there the Reality
  Check on the actual candidate curves is the better tool.
- "Inconclusive" is a real, correct answer, not a failure. Holding a ~5%
  false-positive line costs statistical power, so a genuine-but-modest edge on a
  short record often just can't be proven yet. More data is the only fix, never a
  lower bar.
- The hardest input is an honest trial count. No tool can know how many variants
  you tried before the one you're testing — and it's always more than it feels.

I got tired of doing this by hand, so I built a free thing that runs all three on
a column of returns and hands back one verdict (LIKELY_REAL / INCONCLUSIVE /
LIKELY_OVERFIT / FAILS_OUT_OF_SAMPLE). It runs entirely in your browser — returns
are never uploaded — or you can pip install it and run it offline. It's MIT,
numpy/pandas only, and there's a Monte-Carlo calibration (20k noise series)
written up so you can check it's actually holding its false-positive rate.

Not selling anything here — no account, no paywall on the audit. I'm posting the
method because I'd genuinely like people who know this cold to tell me where the
statistics are wrong.

- Run it (no install): https://www.overfitguard.com/web/
- The write-up of the 7 signs + 3 tests: https://www.overfitguard.com/is-my-backtest-overfit
- Calibration + methods: https://www.overfitguard.com/methods
- Code: https://github.com/anpeterlin/overfitguard  (pip install overfitguard, then: overfitguard demo)

What's your experience — when a backtest died live, was it the trial count, a
regime fit, or costs that got you? And if you've run DSR on a correlated grid,
how do you handle the over-penalization?
```

### Posting tips (r/algotrading)

- Be an active commenter in the sub *before* this goes up. The mods and the
  crowd both punish drive-by self-promo; an account that only shows up to post a
  link gets removed and downvoted.
- Post Tue-Thu, morning US time. Reply technically and fast to the first few
  comments.
- Never ask for upvotes. Never link the Pro tier or mention price anywhere in the
  thread — the whole credibility of the post is that it's teaching, not selling.
- Expect pushback on (a) the trial-count problem and (b) DSR's independence
  assumption. Both are pre-conceded above; engage by agreeing and pointing at the
  Reality Check.

---

## 2 · r/algotrading — reusable reply for existing "is my backtest overfit?" threads

This is the lower-risk, higher-trust move: answer the question where it's already
being asked. Paste, then tailor the first sentence to their specific post.

```
The honest first answer is "probably, and here's how to find out for sure." A
high Sharpe after a parameter search isn't evidence of an edge — it's what the
search produces. The thing to compute is how good the best of all the configs you
tried would look by pure luck (that's the Deflated Sharpe Ratio: it penalizes
your Sharpe for the number of trials, the sample length and fat tails), then
confirm it survives on a sealed out-of-sample slice you never touched while
tuning.

Two things people miss: your trial count is almost always higher than it feels
(every variant counts, not just the final one), and "inconclusive" is a legitimate
result for a modest edge on a short record — not a reason to lower the bar.

If it helps, I built a free browser tool that runs those checks on a column of
returns (nothing uploaded, open source): https://www.overfitguard.com/web/ —
and the method is written up here: https://www.overfitguard.com/is-my-backtest-overfit
```

---

## 3 · QuantConnect forum

The QC crowd runs the Optimization feature constantly — sweeping parameter grids
and keeping the top Sharpe — which is exactly the multiple-testing trap. This post
meets them in that workflow.

**Suggested board:** Research & General Discussion. **Suggested title:**

```
After an optimization sweep, your "best" Sharpe is inflated by how many combinations you ran — a free way to deflate it
```

### Body

```
If you've used the Optimization feature, you've done this: run a few hundred
parameter combinations, sort by Sharpe, keep the top one. That top Sharpe is the
maximum over N backtests — and the max over N draws is biased upward even when
none of the N has a real edge. A grid of 300 combinations on pure noise will still
hand you a great-looking champion. So the number you carry forward to live is
systematically optimistic, and the size of the inflation is a function of N, your
sample length, and the fat tails in the returns.

There's established math for pricing that in:

1. Deflated Sharpe Ratio (Bailey & Lopez de Prado, 2014) — deflates your observed
   Sharpe for the number of trials, the track length and skew/kurtosis, and
   returns the probability the true Sharpe is positive. If you ran an optimization
   over N combinations, N is (at least) your trial count. A common bar is 0.95.

2. A sealed out-of-sample holdout + k-fold — tune on the earlier window, seal the
   later window, evaluate once. On QC: set your optimization/backtest window to the
   earlier period, lock the winner, then run it forward on the reserved slice a
   single time. The moment you go back and re-tune after seeing that slice, it's
   training data again.

3. White's Reality Check — when you keep a family of candidates rather than one, it
   bootstraps the whole family under the null of no edge and asks whether your
   champion beats what that many random tries would produce.

How to run it on a QC strategy: export the champion's daily returns (the backtest's
daily performance series), drop that column into the tool below, and set the trial
count to the number of combinations your optimization actually evaluated. It runs
all three checks and returns a single verdict
(LIKELY_REAL / INCONCLUSIVE / LIKELY_OVERFIT / FAILS_OUT_OF_SAMPLE). Browser-based,
returns never leave the page; or pip install it and script it alongside LEAN.

Caveats worth stating up front:
- The DSR assumes roughly independent trials. A fine, correlated grid (adjacent
  lookbacks, overlapping thresholds) violates that and the DSR over-penalizes — for
  that case, the Reality Check on the actual candidate curves is the honest tool.
- INCONCLUSIVE is a normal result for a modest edge on a short record. It means
  "not proven yet," and more data is the only cure.
- The number it can't know is your true trial count. If you optimized several times,
  or hand-tuned before the sweep, the real N is higher than the optimization report
  shows.

It's MIT-licensed and there's a Monte-Carlo calibration (20k noise series) plus a
Python/JS parity check written up, so you can verify it's holding its stated
false-positive rate rather than take my word for it.

Not a paid pitch — the audit is free and open source. I'd like people who run
optimizations at scale here to tell me whether the trial-count mapping (N
combinations -> DSR trials) matches how you think about it, and where it breaks.

- Run it: https://www.overfitguard.com/web/
- DSR calculator (just the first test): https://www.overfitguard.com/tools/deflated-sharpe-ratio-calculator
- Method + calibration: https://www.overfitguard.com/methods
- White's Reality Check explainer: https://www.overfitguard.com/whites-reality-check
- Code: https://github.com/anpeterlin/overfitguard
```

### Posting tips (QuantConnect)

- Tie every reply back to the QC workflow (Optimization runs, LEAN, exporting the
  daily returns series) — generic stats talk reads as off-topic here.
- The strongest follow-up is a concrete worked example: take one of your own
  optimization sweeps, show the raw best Sharpe vs. the deflated figure, and post
  the before/after. That's the kind of post this forum upvotes and staff notice.
- Same rule as everywhere: free tool and code only, never the paid tier.
