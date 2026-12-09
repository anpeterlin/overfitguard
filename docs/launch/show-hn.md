# Show HN launch copy

Ready-to-post copy for a "Show HN" submission. HN does **not** render Markdown:
bare URLs auto-link, single asterisks render *italic*, and leading-dash lines
show as a plain list. The first-comment block below is written to paste as-is.

## Title (pick one)

Primary:

```
Show HN: OverfitGuard – tell if your trading backtest is overfit (open source)
```

Alternates:

```
Show HN: OverfitGuard – a statistical reality-check for trading backtests
Show HN: I open-sourced the overfitting checks that kill most backtests
```

## URL field

```
https://github.com/anpeterlin/overfitguard
```

The repo README opens with a one-click link to the no-install demo, so leading
with the code still gets people to a live verdict fast — and open source is the
right hook for this audience. (Alternative: submit the live app
`https://www.overfitguard.com/web/` instead, and put GitHub + pip in the first
comment. Trade-off: live site = more immediately playable; repo = stronger OSS
signal. Repo is the recommended default.)

## First comment — post immediately after submitting

```
Most trading backtests with a great Sharpe ratio fall apart live, and it's
almost never a bug — searching over enough parameters guarantees a
good-looking winner from pure noise. OverfitGuard runs the standard
statistical checks for that and refuses to bless a strategy that can't pass
them.

Three checks on a return series:

- Deflated Sharpe Ratio (Bailey & López de Prado 2014): penalizes your
  Sharpe for how many configs you tried, the sample length, and fat tails.

- Sealed out-of-sample holdout + k-fold: catches regime-fitting the
  deflation math alone misses.

- White's Reality Check: judges a whole search at once — was the best of
  your 500 configs real, or just the luckiest?

Try it with no install (returns never leave your browser):
https://www.overfitguard.com/web/
Or: pip install overfitguard  (then: overfitguard demo)

Limitations, since this crowd will ask:

- The DSR's multiplicity correction assumes roughly independent trials; on a
  fine correlated grid it over-penalizes — use the Reality Check (screen())
  with the real candidate series there.

- INCONCLUSIVE is a common, correct answer, not a bug. Holding a ~5%
  false-positive line costs power, so a genuine but modest edge on a short
  record often can't be proven yet. More data is the only fix.

- The hardest input is an honest trial count — the tool can't know how many
  configs you tried before the one you're testing.

Monte-Carlo calibration (20k noise series) and the Python/JS engine
agreement (<1e-7) are written up at https://www.overfitguard.com/methods

MIT, numpy/pandas only. I'd genuinely like to be told where the statistics
are wrong — that's why it's open.
```

## Posting tips

- Post Tue–Thu, roughly 8–10am ET.
- Reply fast and technically to every early comment — HN ranking is
  velocity-sensitive in the first hour.
- Never ask for upvotes.
- Expect the top threads to probe the DSR's independence assumption and the
  trial-count problem. Both are pre-conceded in the comment above, so engage by
  agreeing and pointing to `screen()` (White's Reality Check).
- Have the live demo and `overfitguard demo` open in a tab so you can answer
  "what does the output look like?" instantly.

## Supporting links to have ready

- Live audit (no install): https://www.overfitguard.com/web/
- Is my backtest overfit? (explainer): https://www.overfitguard.com/is-my-backtest-overfit
- Methods + calibration evidence: https://www.overfitguard.com/methods
- Deflated Sharpe Ratio calculator: https://www.overfitguard.com/tools/deflated-sharpe-ratio-calculator
- White's Reality Check explainer: https://www.overfitguard.com/whites-reality-check
