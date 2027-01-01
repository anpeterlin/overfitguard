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

import numpy as np
import pandas as pd

from overfitguard.core import kfold_oos_sharpe, validate
from overfitguard.ingest import (
    _BPS,
    FACTOR,
    FREQUENCY,
    UNIT,
    Table,
    basis_of,
    candidates_as_returns,
    check_dates,
    name_unused,
    pick_column,
    prepare,
    read_table,
    starts_again,
    total_to_returns,
)
from overfitguard.report import html_report
from overfitguard.screen import screen

_ACTIVITY = re.compile(r"(volume|vol|qty|quantity|trades?|count|# ?trades)$", re.IGNORECASE)   # never a strategy


_UNREAD = "go on when part of the file looks like a return and can't be read (it is named, and left out)"
_FIRST = ("for a table whose years begin in another month than January: the month its last row begins with, such as "
          "2024-07")
_said: list[str] = []            # this run's notes, so an HTML report can carry them too


def _note(text: str) -> None:
    _said.append(text[0].upper() + text[1:])
    print(f"note: {text}", file=sys.stderr)


def _load(path: str, column: str | None = None, name: str | None = None, first_month: str | None = None,
          date_column: str | None = None, count: str | None = None) -> Table:
    table = read_table(path, column, name, first_month, date_column, count)
    for n in table.notes:
        _note(n)
    return table


def _read_csv(path: str) -> pd.DataFrame:
    """The numeric columns of a CSV, oldest row first, indexed by date when it has one."""
    return _load(path).frame


def _all_used(table: Table, columns: list[str], args: argparse.Namespace) -> None:
    """Stop when part of the file looks like a return and wasn't read: a missing loss would make the result too good."""
    left = table.left_out([str(c) for c in columns])
    stop, rest = [u for u in left if u.stop], [u for u in left if not u.stop]
    if stop and not args.allow_unread:
        raise SystemExit(f"Not everything in the file that looks like a return was used:\n  {name_unused(stop)}.\n"
                         "Correct the file or remove what doesn't belong. Or add --allow-unread to go on without it.")
    if stop:
        _note(f"left out, because of --allow-unread: {name_unused(stop)}.")
    if rest:
        _note(f"also in the file, and not used: {name_unused(rest)}.")
    for n in dict.fromkeys(n for name in columns for n in table.beside.get(str(name), [])):
        _note(n)
    for name in columns:
        when = table.marked.get(str(name), [])
        if when:
            what, used = (("returns as estimates", "numbers were used as they are") if len(when) > 1 else
                          ("return as an estimate", "number was used as it is"))
            more = f"; and {len(when) - 6:,} more" if len(when) > 6 else ""
            _note(f"the file marks {len(when):,} {what} or with a note: {'; '.join(when[:6])}{more}. The {used}.")


def _one_series(df: pd.DataFrame, column: str | None, trades: bool = False, option: str = "--column") -> pd.Series:
    return df[pick_column(df, column, trades, option)].dropna()


_UNIT_MEANS = {"level": ("growth", "an account value or growth of $1"),
               "decimal": ("decimal", "up {0:.6g}% since the start"),
               "percent": ("percent", "up {1:.6g}% since the start")}
_FLOWS = " If it is an account value, deposits and withdrawals count as gains and losses."
_TO_DATE = {"cumpnl": "a running total of profit", "ytd": "the year so far", "qtd": "the quarter so far",
            "mtd": "the month so far"}


_PERIOD = {252: "day", 52: "week", 12: "month", 4: "quarter"}


def _when(returns: pd.Series, i: int, periods: int) -> str:
    """The month of a return, or its day, in words: for a month its name, even when its date is the 1st of the next."""
    if not isinstance(returns.index, pd.DatetimeIndex):
        return f"return {i + 1:,}"
    day = returns.index[i]
    if periods not in (4, 12):
        return f"{day:%B} {day.day}, {day.year}"
    starts = returns.index.day < 4
    ends = ~starts & (returns.index.day > returns.index.days_in_month - 3)
    near = starts.sum() + ends.sum()
    if starts.any() and ends.any() and near >= 0.8 * len(returns):      # closing days that fall on both sides
        closes = ends.sum() >= 0.1 * near
        if closes and starts[i]:
            day -= pd.DateOffset(months=1)
        elif not closes and ends[i]:
            day += pd.DateOffset(months=1)
    return f"{day:%B %Y}"


def _large(returns: pd.Series, periods: int) -> str:
    """Returns so much larger than the others that they may be a slip: above 50%, and more than ten times the typical
    size."""
    size = returns.abs()
    some = size[size > 0]
    if len(some) < 12:
        return ""
    typical = some.median()
    big = [i for i, x in enumerate(size) if x > 0.5 and x > 10 * typical]
    if not big:
        return ""
    listed = "; ".join(f"{_when(returns, i, periods)}: {returns.iloc[i]:+.1%}" for i in big[:5])
    return (("one return is" if len(big) == 1 else f"{len(big):,} returns are") + " far larger than the others, which "
            f"are usually around {typical:.1%}. {listed}{f'; and {len(big) - 5} more' if len(big) > 5 else ''}.")


def _without_best(returns: pd.Series, test) -> bool:
    """Does the record still pass without its best return? At the least length, where leaving it out would only make the
    record too short, the average of the others takes its place."""
    at = int(returns.to_numpy().argmax())
    rest = returns.drop(returns.index[at]) if returns.index.is_unique else returns[np.arange(len(returns)) != at]
    found = test(rest)
    if found == "INSUFFICIENT_DATA":
        less = returns.copy()
        less.iloc[at] = rest.mean()
        found = test(less)
    return found == "LIKELY_REAL"


def _as_returns(values: pd.Series, args: argparse.Namespace, table: Table, *, benchmark: bool = False) -> pd.Series:
    """Refuse to audit account balances, running totals or money amounts as if they were returns. A benchmark that is
    plainly prices is converted without asking."""
    name = repr(str(values.name))
    if not benchmark and args.capital is not None:
        if not args.capital > 0:
            raise SystemExit("--capital must be more than 0: the account value you started with.")
        account = args.capital + values.cumsum().shift(1, fill_value=0.0)
        # Below zero a loss divided by the account value would look like a gain.
        broke = (values != 0) & ~((account > 0) & (values > -account))
        if broke.any():
            at = values.index[broke.to_numpy()][0]
            when = f"on {at:%Y-%m-%d}" if table.dates is not None else f"in row {int(np.argmax(broke)) + 1:,}"
            raise SystemExit(f"The losses are larger than --capital {args.capital:,.0f}: nothing would be left {when}. "
                             "Use the account value you really started with. If money was added later, use a file "
                             "with the return of each period.")
        _note(f"converted {name} from profit amounts, on a starting value of {args.capital:,.0f}. If money was "
              "added or taken out after that, the result is wrong: use a file with the return of each period.")
        return (values / account.where(values != 0, 1.0)).where(values != 0, 0.0)
    if not benchmark and args.as_is:
        return values
    ready = prepare(values, str(values.name) in table.signed,
                    check_dates(table.dates)[0] if table.dates is not None else None, table.sums,
                    table.fits)
    values, kind, units = ready.values, ready.kind, ready.units
    if kind in _TO_DATE:
        raise SystemExit(f"Column {name} is {_TO_DATE[kind]}, not each period's own result. Add --column to read "
                         "another column, or use a file with one return per period.")
    if not (args.period_returns and not benchmark) and not basis_of(values.name) and kind not in ("levels", "factor") \
            and "level" not in units and table.dates is not None and not table.trades and \
            isinstance(values.index, pd.DatetimeIndex) and values.index.is_monotonic_increasing:
        again = starts_again(values.to_numpy(), values.index, check_dates(table.dates)[0])
        if again:
            raise SystemExit(f"Column {name} looks like a running total that starts again each {again}, not the return "
                             "of each period. Use a column or a file with the return of each period."
                             + ("" if benchmark else " If each number is the return of its own period, add "
                                                     "--period-returns."))
    if not benchmark and args.balances and "level" in (units or ["level"]):
        _note(f"converted {name} from balances or values. If they are account balances, deposits and withdrawals count "
              "as gains and losses." + (" If the values leave out distributions that were paid, so do the returns."
                                        if UNIT.search(str(values.name)) else ""))
        return total_to_returns(values, "level")
    if kind == "total" or units:
        given = None if benchmark else {"growth": "level"}.get(args.cumulative, args.cumulative)
        settled = len(units) == 1 and (benchmark or args.balances or given)
        unit = given if given in units else units[0] if settled else None
        if unit:
            out = total_to_returns(values, unit, whole=True)
            if out.isna().any():
                raise SystemExit(f"Column {name} falls to -100% or below, so it can't be converted to returns.")
            _note(f"converted {name} from a running total to the return of each period."
                  + (_FLOWS if unit == "level" and not benchmark else ""))
            return out
        last = float(values.iloc[-1])
        ways = [f"--cumulative {_UNIT_MEANS[u][0]} if {last:.6g} means "
                f"{_UNIT_MEANS[u][1].format(last * 100, last)}" for u in units]
        raise SystemExit(f"Column {name} looks like a running total or growth curve, not each period's own return.\n"
                         + ("Add --cumulative to convert it" if len(units) == 1 else "Add " + ",\nor ".join(ways))
                         + ("" if benchmark else ", --column to read another column, or --as-is to use it unchanged")
                         + ".")
    if kind == "factor":
        raise SystemExit(f"Column {name} {FACTOR}" + ("" if benchmark else "\nAdd --as-is to use it unchanged."))
    if kind == "levels":
        if benchmark:
            return total_to_returns(values, "level")
        raise SystemExit(f"Column {name} looks like account balances, prices or a growth curve, "
                         "not returns.\n"
                         "Add --balances to convert it to returns (in account balances, deposits and withdrawals would "
                         "count as gains and losses), --column to read another column, or --as-is to use it unchanged.")
    if kind == "money":
        raise SystemExit(f"Column {name} looks like profit and loss in money, not returns.\n"
                         + ("Use a benchmark file of returns or prices." if benchmark else
                            "Add --capital 100000 (the account value you started with) to convert it, if no money was "
                            "added or taken out after that, --column to read another column, or --as-is to use it "
                            "unchanged.\nIf they are percents (4.2 means 4.2%), write % in the heading, such as "
                            "'Return %'."))
    if ready.scaled:
        points = _BPS.search(name.lower())
        _note(f"read {name} as " + ("basis points (40 means 0.4%)." if points else "percents (0.4 means 0.4%)."))
    if kind in ("percent", "returns") and not ready.scaled and str(values.name) not in table.signed:
        if not benchmark and args.percent:
            _note(f"read {name} as percents, because of --percent (0.4 means 0.4%).")
            return values / 100
        if kind == "percent":
            if benchmark:
                return values / 100
            eg = float(values[values != 0].iloc[0])
            raise SystemExit(f"Are the numbers in column {name} percents? They have no percent sign and are large."
                             f"\nAdd --percent if {eg:.6g} means {eg:.6g}%, or --as-is if it means {eg * 100:.6g}%.")
    return values


def _benchmark(path: str, args: argparse.Namespace, returns: pd.Series, dated: bool, periods: int) -> pd.Series:
    """The benchmark's return over each of the strategy's own periods: matched by date when both files have dates."""
    try:
        table = _load(path, args.benchmark_column, args.benchmark_name, args.first_month, args.benchmark_date_column,
                      args.count)
    except SystemExit as stop:
        raise SystemExit(str(stop).replace("--name", "--benchmark-name").replace(
            "--date-column", "--benchmark-date-column")) from None
    raw = _one_series(table.frame, args.benchmark_column, option="--benchmark-column")
    _all_used(table, [raw.name], args)
    bench = _as_returns(raw, args, table, benchmark=True)
    if not (dated and table.dates is not None):
        if len(bench) == len(returns) - 1 == len(raw) - 1:      # prices: nothing before the first one
            bench = pd.Series([0.0, *bench])
        if len(bench) != len(returns):
            raise SystemExit(f"The benchmark has {len(bench)} periods and the strategy {len(returns)}, and without "
                             "dates in both files there is no telling which belong together. Add a date column "
                             "to both.")
        _note("matched the benchmark to the strategy row by row, because the files don't both have dates.")
        return pd.Series(bench.to_numpy(), index=returns.index)
    every = {4: "Q", 12: "M", 52: "W"}.get(periods, "D")
    growth = (1 + bench).cumprod()
    growth = growth.groupby(growth.index.to_period(every)).last()
    mine = returns.index.to_period(every)
    absent = int((~mine.isin(raw.index.to_period(every))).sum())
    if mine.has_duplicates or absent > 0.1 * len(mine):
        raise SystemExit(f"The benchmark has no figure for {absent} of the strategy's {len(mine)} periods, so they "
                         "can't be compared. Use a benchmark file that covers the same dates.")
    start = growth[growth.index < mine[0]]
    before = start.iloc[-1] if len(start) else 1.0
    filled = growth.reindex(growth.index.union(mine)).ffill().fillna(before)[mine]
    if absent:
        _note(f"the benchmark has no figure for {absent} of your periods; its return there was counted as 0.")
    return pd.Series(np.diff(np.concatenate([[before], filled.to_numpy()])) / np.concatenate(
        [[before], filled.to_numpy()[:-1]]), index=returns.index)


def _frequency(table: Table, given: int | None, values: pd.Series | None = None) -> int:
    """Periods per year: what the user says, else what the dates say. Never a guess: monthly returns read as daily
    would show a Sharpe 4.6 times too high."""
    if table.order == "unread":
        if given is None:
            raise SystemExit(f"{table.unread} Correct them and run it again. Or, if the oldest row is first, add "
                             "--periods 252 for daily, 52 for weekly, 12 for monthly or 4 for quarterly returns.")
        _note(f"{table.unread} Check that the oldest row is first.")
    found, problems = check_dates(table.dates, values) if table.dates is not None else (None, [])
    for problem in problems:
        _note(problem)
    if given is not None:
        if found and given != found and not (found == 252 and given in (365, 360, 260, 261, 250)):
            _note(f"your dates look {FREQUENCY[found]}, but --periods is {given}.")
        return given
    if table.dates is not None or table.order == "unsorted":
        found = found or table.freq
        if not found and len(table.frame) > 5:
            raise SystemExit("Your dates don't show how often your returns are measured. Correct them, or add "
                             "--periods 252 for daily, 52 for weekly, 12 for monthly or 4 for quarterly returns.")
    if found:
        dates = table.dates if found == 252 and not table.trades else None
        if dates is not None and (dates.day_of_week >= 5).mean() > 0.2:
            _note("your file has returns at weekends too. The yearly figures count 252 days a year, so for a market "
                  "that never closes the Sharpe shown is about 17% too low. Add --periods 365 for such a market. The "
                  "verdict is the same.")
        return found
    raise SystemExit("Your numbers have no dates. Add how often they are measured: --periods 252 for daily, 52 for "
                     "weekly, 12 for monthly or 4 for quarterly returns.")


def _emit(result, html_path: str | None, kfold=None) -> None:
    print(result.report())
    if kfold is not None:
        print("\n" + kfold.report())
    if html_path:
        with open(html_path, "w", encoding="utf-8") as fh:
            fh.write(html_report(result, kfold=kfold, notes=_said))
        print(f"\nHTML report written to {html_path}")
    # CLI -> hosted-product bridge: point library users to the browser app (screener UI, saved
    # history, shareable reports). The free library stays fully functional without it.
    print("\n→ Screen a whole grid or keep a shareable audit history in your browser: "
          "https://www.overfitguard.com/web/")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="overfitguard",
                                     description="An honest reality-check for trading strategies.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    v = sub.add_parser("validate", help="judge ONE strategy (Deflated Sharpe + sealed holdout)")
    v.add_argument("csv", help="CSV of the strategy's periodic (net-of-cost) returns")
    v.add_argument("--trials", type=int, default=None,
                   help="how many configurations you TRIED (be honest; assumes 1, the most flattering, if left out)")
    v.add_argument("--column", default=None,
                   help="name of the returns column, or of the table if the file has several year-by-month tables "
                        "(default: the one that looks like returns)")
    v.add_argument("--name", default=None,
                   help="whose rows to read, when the file has rows for several names, such as accounts or a fund and "
                        "its index; 'all' if they are one record that was renamed")
    v.add_argument("--date-column", default=None, metavar="NAME",
                   help="the column with the day on which the period of each return ends, when the file has several "
                        "columns of dates")
    v.add_argument("--count", default=None, metavar="NAME",
                   help="a column of whole numbers that counts something, when they could be the numbers of accounts")
    v.add_argument("--first-month", default=None, metavar="YYYY-MM", help=_FIRST)
    v.add_argument("--balances", action="store_true", help="the column holds balances or prices: convert to returns")
    v.add_argument("--cumulative", nargs="?", const="auto", choices=["auto", "decimal", "percent", "growth"],
                   help="the column holds the return since the start: convert to each period's own return. 0.44 is up "
                        "44%% in decimal, 44 in percent, 1.44 in growth")
    v.add_argument("--capital", type=float, default=None,
                   help="the column holds profit and loss in money: convert to returns from this starting value")
    v.add_argument("--percent", action="store_true", help="the numbers are percents without a sign: 0.4 means 0.4%%")
    v.add_argument("--period-returns", action="store_true",
                   help="each number is the return of its own period, also where the column looks like a total that "
                        "starts again each year or quarter")
    v.add_argument("--as-is", action="store_true", help="use the column unchanged, whatever it looks like")
    v.add_argument("--allow-unread", action="store_true", help=_UNREAD)
    v.add_argument("--confirm-large", action="store_true",
                   help="a return far larger than the others is right: run the test")
    v.add_argument("--benchmark", default=None,
                   help="CSV of benchmark returns or prices (e.g. buy-and-hold), matched by date")
    v.add_argument("--benchmark-column", default=None, help="name of the column to read in the benchmark file")
    v.add_argument("--benchmark-date-column", default=None, metavar="NAME",
                   help="the column of dates to use in the benchmark file")
    v.add_argument("--benchmark-name", default=None, help="whose rows to read in the benchmark file")
    v.add_argument("--holdout", type=float, default=0.35,
                   help="tail fraction scored separately, never fewer than 30 returns")
    v.add_argument("--periods", type=int, default=None,
                   help="periods per year: 252 daily, 52 weekly, 12 monthly, 4 quarterly (default: from the dates; "
                   "needed without them)")
    v.add_argument("--kfold", type=int, default=0,
                   help="also print the Sharpe of this many sub-periods, for information (0 = off)")
    v.add_argument("--embargo", type=int, default=0, help="periods trimmed from each fold end in --kfold")
    v.add_argument("--html", default=None, help="also write a self-contained HTML report here")

    s = sub.add_parser("screen", help="judge a WHOLE search (White's Reality Check)")
    s.add_argument("csv", help="CSV whose columns are the returns of every candidate you tried")
    s.add_argument("--first-month", default=None, metavar="YYYY-MM", help=_FIRST)
    s.add_argument("--as-is", action="store_true", help="use every column unchanged, whatever it looks like")
    s.add_argument("--allow-unread", action="store_true", help=_UNREAD)
    s.add_argument("--bootstrap", type=int, default=1000, help="bootstrap resamples")
    s.add_argument("--block", type=int, default=None,
                   help="moving-block length in periods (default: from record length)")
    s.add_argument("--periods", type=int, default=None,
                   help="periods per year: 252 daily, 52 weekly, 12 monthly, 4 quarterly (default: from the dates; "
                   "needed without them)")
    s.add_argument("--html", default=None, help="also write a self-contained HTML report here")

    d = sub.add_parser("demo", help="run a built-in example on synthetic data — a real verdict, no files needed")
    d.add_argument("--trials", type=int, default=500, help="how many configurations the example 'tried'")

    args = parser.parse_args(argv)
    _said.clear()
    if getattr(args, "trials", None) is not None and args.trials < 1:
        parser.error("--trials must be 1 or more: how many configurations you tried, counting this one")
    if getattr(args, "periods", None) is not None and args.periods < 1:
        parser.error("--periods must be 1 or more")

    if args.cmd == "validate":
        table = _load(args.csv, args.column, args.name, args.first_month, args.date_column, args.count)
        raw = _one_series(table.frame, args.column, table.trades > 0)
        _all_used(table, [raw.name], args)
        if table.dates is not None and not table.trades:
            table.dates = pd.DatetimeIndex(raw.index)         # a row without a number is a missing period
        periods = _frequency(table, args.periods, raw)
        returns = _as_returns(raw, args, table)
        when = ""
        if table.dates is not None:
            first, last = returns.index[0], returns.index[-1]
            if table.no_day and periods in (4, 12):           # "Nov 2026" is all of November
                first = first.replace(day=1) - pd.DateOffset(months=2 if periods == 4 else 0)
                last += pd.offsets.MonthEnd(0)
            when = f", {first:%Y-%m-%d} to {last:%Y-%m-%d}"
        large = "" if args.confirm_large else _large(returns, periods)
        if large:
            raise SystemExit(f"{large[0].upper()}{large[1:]} If this is right, add --confirm-large. If it is a "
                             "mistake, correct the file.")
        read = f"Read {len(returns):,} {FREQUENCY.get(periods, 'periodic')} returns from {str(raw.name)!r}{when}."
        print(read + "\n")
        _said.insert(0, read)
        if args.trials is None:
            _note("no --trials given, so this assumes you only ever tried 1 configuration, the most flattering "
                  "assumption. Add --trials with your honest count.")
        bench = (_benchmark(args.benchmark, args, returns, table.dates is not None, periods)
                 if args.benchmark else None)
        result = validate(returns, n_trials=args.trials or 1, holdout_frac=args.holdout,
                          benchmark=bench, periods_per_year=periods)
        if result.verdict == "LIKELY_REAL" and not _without_best(returns, lambda r: validate(
                r, n_trials=args.trials or 1, holdout_frac=args.holdout, periods_per_year=periods).verdict):
            at = int(returns.to_numpy().argmax())
            _note(f"without its best {_PERIOD.get(periods, 'return')} ({_when(returns, at, periods)}, "
                  f"{returns.iloc[at]:+.1%}), this record would not pass.")
        if result.verdict == "LIKELY_REAL" and validate(returns - 0.04 / periods, n_trials=args.trials or 1,
                                                        holdout_frac=args.holdout,
                                                        periods_per_year=periods).verdict != "LIKELY_REAL":
            _note("do these returns include interest on cash? Interest is not skill. With 4% a year taken off, this "
                  "would no longer be LIKELY_REAL. Subtract what your cash actually earned and run it again.")
        kfold = (kfold_oos_sharpe(returns, k=args.kfold, embargo=args.embargo,
                                  periods_per_year=periods) if args.kfold else None)
        _emit(result, args.html, kfold=kfold)
    elif args.cmd == "demo":
        # A self-contained example: a backtest that looks great in-sample, then decays out-of-sample.
        import numpy as np
        rng = np.random.default_rng(4)
        n, cut = 800, 520
        mu = np.where(np.arange(n) < cut, 0.0012, -0.0003)
        returns = pd.Series(mu + 0.009 * rng.standard_normal(n))
        print("Demo: auditing a backtest that looks great in-sample, then decays out-of-sample "
              f"(as if you tried {args.trials} configurations)…\n")
        _emit(validate(returns, n_trials=args.trials, periods_per_year=252), None)
    else:
        table = _load(args.csv, name="", first_month=args.first_month)
        skip = [c for c in table.frame.columns if _ACTIVITY.match(str(c).strip())]
        frame = table.frame if args.as_is or len(skip) == table.frame.shape[1] else table.frame.drop(columns=skip)
        if len(frame.columns) < len(table.frame.columns):
            _note(f"left out {' and '.join(repr(str(c)) for c in skip)}: not a return. Add --as-is to keep it.")
        few = [c for c in table.sparse if c in frame.columns]
        if few and len(few) < len(frame.columns):
            frame = frame.drop(columns=few)
            _note(f"left out {' and '.join(repr(str(c)) for c in few)}: too many of its cells are not numbers.")
        _all_used(table, list(frame.columns), args)
        if not args.as_is:
            frame, note = candidates_as_returns(frame, table)
            if note:
                _note(note)
        periods = _frequency(table, args.periods)
        result = screen(frame, n_bootstrap=args.bootstrap, block=args.block, periods_per_year=periods)
        if result.verdict == "BEST_IS_SIGNIFICANT" and screen(
                frame - 0.04 / periods, n_bootstrap=args.bootstrap, block=args.block,
                periods_per_year=periods).verdict != "BEST_IS_SIGNIFICANT":
            _note("do these returns include interest on cash? Interest is not skill. With 4% a year taken off, the "
                  "best candidate would no longer beat luck.")
        _emit(result, args.html)
    return 0


if __name__ == "__main__":
    sys.exit(main())
