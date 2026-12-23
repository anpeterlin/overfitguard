"""
Command-line interface: `overfitguard validate ...` and `overfitguard screen ...`.

    overfitguard validate returns.csv --trials 250 [--benchmark spy.csv] [--html out.html]
    overfitguard screen candidates.csv [--bootstrap 2000] [--block N] [--html out.html]

CSV format: `validate` reads the column that looks like the strategy's periodic returns (or the one you name) and
says which; `screen` reads every numeric column as one candidate. Dates set the order and the frequency.
"""
from __future__ import annotations

import argparse
import re
import sys

import pandas as pd

from overfitguard.core import kfold_oos_sharpe, validate
from overfitguard.ingest import (
    FREQUENCY,
    Table,
    candidates_as_returns,
    check_dates,
    kind_of,
    pick_column,
    read_table,
)
from overfitguard.report import html_report
from overfitguard.screen import screen

_ACTIVITY = re.compile(r"(volume|vol|qty|quantity|trades?|count|# ?trades)$", re.IGNORECASE)   # never a strategy


def _note(text: str) -> None:
    print(f"note: {text}", file=sys.stderr)


def _load(path: str) -> Table:
    table = read_table(path)
    for n in table.notes:
        _note(n)
    return table


def _read_csv(path: str) -> pd.DataFrame:
    """The numeric columns of a CSV, oldest row first, indexed by date when it has one."""
    return _load(path).frame


def _one_series(df: pd.DataFrame, column: str | None) -> pd.Series:
    return df[pick_column(df, column)].dropna()


def _as_returns(values: pd.Series, args: argparse.Namespace) -> pd.Series:
    """Refuse to audit account balances or money amounts as if they were returns."""
    if args.capital is not None:
        if not args.capital > 0:
            raise SystemExit("--capital must be more than 0: the account value you started with.")
        return values / (args.capital + values.cumsum().shift(1, fill_value=0.0))
    if args.balances:
        return values.pct_change().iloc[1:]
    kind = "returns" if args.as_is else kind_of(values.to_numpy())
    if kind == "levels":
        raise SystemExit(f"Column {str(values.name)!r} looks like account balances, prices or a growth curve, "
                         "not returns.\n"
                         "Add --balances to convert it to returns, --column to read another column, or --as-is to "
                         "use it unchanged.")
    if kind == "money":
        raise SystemExit(f"Column {str(values.name)!r} looks like profit and loss in money, not returns.\n"
                         "Add --capital 100000 (the account value you started with) to convert it, --column to read "
                         "another column, or --as-is to use it unchanged.")
    if kind == "percent":
        _note("these look large for returns. If 0.4 means 0.4%, the verdict is the same, but write returns as "
              "0.004 to be safe.")
    return values


def _frequency(table: Table, given: int | None) -> int:
    """Periods per year: what the user says, else what the dates say, else daily, and never silently."""
    found, problems = check_dates(table.dates) if table.dates is not None else (None, [])
    for problem in problems:
        _note(problem)
    if given is not None:
        if found and given != found and not (found == 252 and given in (365, 260, 261, 250)):
            _note(f"your dates look {FREQUENCY[found]}, but --periods is {given}.")
        return given
    if found:
        return found
    _note("assuming daily returns (252 a year). For weekly add --periods 52, for monthly --periods 12.")
    return 252


def _emit(result, html_path: str | None, kfold=None) -> None:
    print(result.report())
    if kfold is not None:
        print("\n" + kfold.report())
    if html_path:
        with open(html_path, "w", encoding="utf-8") as fh:
            fh.write(html_report(result, kfold=kfold))
        print(f"\nHTML report written to {html_path}")
    # CLI -> hosted-product bridge: point library users to the browser app (screener UI, saved
    # history, shareable reports). The free library stays fully functional without it.
    print("\n→ Screen a whole grid or keep a shareable audit history in your browser: "
          "https://overfitguard.com/web")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="overfitguard",
                                     description="An honest reality-check for trading strategies.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    v = sub.add_parser("validate", help="judge ONE strategy (Deflated Sharpe + sealed holdout)")
    v.add_argument("csv", help="CSV of the strategy's periodic (net-of-cost) returns")
    v.add_argument("--trials", type=int, default=None,
                   help="how many configurations you TRIED (be honest; assumes 1, the most flattering, if left out)")
    v.add_argument("--column", default=None,
                   help="name of the returns column (default: the one that looks like returns)")
    v.add_argument("--balances", action="store_true", help="the column holds balances or prices: convert to returns")
    v.add_argument("--capital", type=float, default=None,
                   help="the column holds profit and loss in money: convert to returns from this starting value")
    v.add_argument("--as-is", action="store_true", help="use the column unchanged, whatever it looks like")
    v.add_argument("--benchmark", default=None, help="CSV of benchmark returns (e.g. buy-and-hold)")
    v.add_argument("--holdout", type=float, default=0.35, help="tail fraction sealed as out-of-sample")
    v.add_argument("--periods", type=int, default=None,
                   help="periods per year: 252 daily, 52 weekly, 12 monthly (default: read from the dates)")
    v.add_argument("--kfold", type=int, default=0,
                   help="also run K-fold out-of-sample cross-validation with this many folds (0 = off)")
    v.add_argument("--embargo", type=int, default=0, help="periods trimmed from each fold end in --kfold")
    v.add_argument("--html", default=None, help="also write a self-contained HTML report here")

    s = sub.add_parser("screen", help="judge a WHOLE search (White's Reality Check)")
    s.add_argument("csv", help="CSV whose columns are the returns of every candidate you tried")
    s.add_argument("--as-is", action="store_true", help="use every column unchanged, whatever it looks like")
    s.add_argument("--bootstrap", type=int, default=1000, help="bootstrap resamples")
    s.add_argument("--block", type=int, default=None,
                   help="moving-block length in periods (default: from record length)")
    s.add_argument("--periods", type=int, default=None,
                   help="periods per year: 252 daily, 52 weekly, 12 monthly (default: read from the dates)")
    s.add_argument("--html", default=None, help="also write a self-contained HTML report here")

    d = sub.add_parser("demo", help="run a built-in example on synthetic data — a real verdict, no files needed")
    d.add_argument("--trials", type=int, default=500, help="how many configurations the example 'tried'")

    args = parser.parse_args(argv)
    if getattr(args, "trials", None) is not None and args.trials < 1:
        parser.error("--trials must be 1 or more: how many configurations you tried, counting this one")
    if getattr(args, "periods", None) is not None and args.periods < 1:
        parser.error("--periods must be 1 or more")

    if args.cmd == "validate":
        table = _load(args.csv)
        raw = _one_series(table.frame, args.column)
        returns = _as_returns(raw, args)
        periods = _frequency(table, args.periods)
        when = f", {table.dates[0]:%Y-%m-%d} to {table.dates[-1]:%Y-%m-%d}" if table.dates is not None else ""
        print(f"Read {len(returns):,} {FREQUENCY.get(periods, 'periodic')} returns from {str(raw.name)!r}{when}.\n")
        if args.trials is None:
            _note("no --trials given, so this assumes you only ever tried 1 configuration, the most flattering "
                  "assumption. Add --trials with your honest count.")
        bench = _one_series(_read_csv(args.benchmark), None) if args.benchmark else None
        result = validate(returns, n_trials=args.trials or 1, holdout_frac=args.holdout,
                          benchmark=bench, periods_per_year=periods)
        kfold = (kfold_oos_sharpe(returns, k=args.kfold, embargo=args.embargo,
                                  periods_per_year=periods) if args.kfold else None)
        _emit(result, args.html, kfold=kfold)
    elif args.cmd == "demo":
        # A self-contained example: a backtest that looks great in-sample, then decays out-of-sample.
        import numpy as np
        rng = np.random.default_rng(7)
        n, cut = 800, 520
        mu = np.where(np.arange(n) < cut, 0.0012, -0.0003)
        returns = pd.Series(mu + 0.009 * rng.standard_normal(n))
        print("Demo: auditing a backtest that looks great in-sample, then decays out-of-sample "
              f"(as if you tried {args.trials} configurations)…\n")
        _emit(validate(returns, n_trials=args.trials), None)
    else:
        table = _load(args.csv)
        skip = [c for c in table.frame.columns if _ACTIVITY.match(str(c).strip())]
        frame = table.frame if args.as_is or len(skip) == table.frame.shape[1] else table.frame.drop(columns=skip)
        if not args.as_is:
            frame, note = candidates_as_returns(frame)
            if note:
                _note(note)
        result = screen(frame, n_bootstrap=args.bootstrap, block=args.block,
                        periods_per_year=_frequency(table, args.periods))
        _emit(result, args.html)
    return 0


if __name__ == "__main__":
    sys.exit(main())
