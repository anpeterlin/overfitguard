"""Turn a CSV into the right series of returns, or say plainly why it can't.

The audit seals the LAST 35% of the series, so reading the wrong column or the wrong date order gives a
confident verdict about the wrong thing. Column choice and date checks follow the website's reader
(web/ingest.js); tests/test_ingest.py compares the two on the same files.
"""
from __future__ import annotations

import re
import warnings
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

FREQUENCY = {252: "daily", 52: "weekly", 12: "monthly"}
_UNIT = {252: "trading day", 52: "week", 12: "month"}
_NOT_THE_STRATEGY = re.compile(
    r"bench|s ?& ?p|\bspx?\b|\bspy\b|nasdaq|\bqqq\b|msci|russell|\bindex\b|risk ?free|\brf\b|alpha|\bbeta\b|cumul|"
    r"\bcum\b|\bytd\b|\bitd\b|draw ?down|\bdd\b|volume|factor|\btrades?\b|\bcount\b|quantity|\bqty\b|\bfees?\b|"
    r"commission|\bswap\b")


@dataclass
class Table:
    """A CSV's numeric columns, oldest row first, with what its dates say about it."""
    frame: pd.DataFrame
    dates: pd.DatetimeIndex | None = None
    trades: int = 0                  # rows of a trade list, already added up by weekday
    notes: list[str] = field(default_factory=list)


def _to_number(col: pd.Series) -> pd.Series:
    """Numbers as people write them: 0.4%, $1,234.50, (120.00), and 0,004 with a decimal comma."""
    s = col.astype(str).str.strip().str.replace("\u2212", "-", regex=False)
    pct = s.str.endswith("%")
    s = s.str.replace(r"[%$\u00a3\u20ac\s]", "", regex=True)
    neg = s.str.match(r"^\(.*\)$")
    s = s.str.replace(r"[()]", "", regex=True)
    if s.str.match(r"^[-+]?\d+,\d+$").any() and not s.str.contains(".", regex=False).any() \
            and not s.str.match(r"^[-+]?[1-9]\d{0,2}(,\d{3})+$").all():
        s = s.str.replace(",", ".", regex=False)
    n = pd.to_numeric(s.str.replace(",", "", regex=False), errors="coerce")
    n = n.where(~neg, -n.abs()).where(~pct, n.where(~neg, -n.abs()) / 100)
    return n.where(np.isfinite(n))


def _days(text: pd.Series) -> pd.DatetimeIndex | None:
    """Calendar days, trying month-first and day-first and keeping the reading that runs in one direction."""
    text = text.astype(str).str.strip()
    if text.str.match(r"^[-+]?[\d.,%$()]+$").mean() > 0.5 and not text.str.match(r"^(19|20)\d{6}$").all():
        if not text.str.match(r"^\d{1,4}\.\d{1,2}\.\d{1,4}$").all():
            return None                                            # plain numbers
    best = None
    for day_first in (False, True):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            try:
                when = pd.to_datetime(text, errors="coerce", dayfirst=day_first, utc=True)
                if 0 < when.isna().sum() < len(text):  # pandas guessed one format from "May"
                    when = pd.to_datetime(
                        [pd.to_datetime(t, errors="coerce", dayfirst=day_first, utc=True) for t in text], utc=True)
            except (ValueError, OverflowError):
                continue
        d = pd.DatetimeIndex(when).tz_localize(None)
        bad = int(d.isna().sum())
        if bad > 0.2 * len(d):
            continue
        step = np.diff(d.normalize().asi8)
        messy = 2 * bad + min(int((step > 0).sum()), int((step < 0).sum()))
        if best is None or messy < best[0]:
            best = (messy, d.normalize())
    return None if best is None else best[1]


def _hidden_days(raw: pd.DataFrame) -> tuple[list, pd.DatetimeIndex] | None:
    """Dates that don't look like dates: Excel day numbers, Unix timestamps, Year and Month columns."""
    names = {c: str(c).strip().lower().replace("_", " ") for c in raw.columns}
    year = next((c for c in raw.columns if names[c] in ("year", "yr")), None)
    month = next((c for c in raw.columns if names[c] in ("month", "mon", "mo")), None)
    if year is not None and raw[year].astype(str).str.match(r"^(19|20)\d{2}$").all():
        text = raw[year].astype(str) + "-" + (raw[month].astype(str) if month is not None else "1") + "-1"
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            d = pd.DatetimeIndex(pd.to_datetime(text, errors="coerce"))
        if not d.isna().any():
            return [year] + ([month] if month is not None else []), d
    for c in raw.columns:
        if not re.search(r"date|time|\bday\b|\bts\b", names[c]) or _column_rank(names[c]) < 9:
            continue
        n = pd.to_numeric(raw[c], errors="coerce")
        if n.isna().any():
            continue
        kinds = ((2e4, 8e4, "D", "1899-12-30"), (3e8, 4e9, "s", "unix"), (3e11, 4e12, "ms", "unix"))
        for lo, hi, unit, origin in kinds:
            if n.between(lo, hi).all():
                return [c], pd.DatetimeIndex(pd.to_datetime(n, unit=unit, origin=origin)).normalize()
    return None


_OPENING = r"^(?:entry|open|in)\b"
_CLOSING = r"^(?:exit|close|out|in/out)\b"
_CASH_MOVE = r"^(?:balance|credit|deposit|withdrawal)\b"
_TRADE_HEADER = re.compile(r"(trade ?(#|no\.?|num|number)|ticket|deal|exit (time|price|date)|close (time|price))$")


def _result_rows(raw: pd.DataFrame) -> tuple[pd.DataFrame, bool]:
    """(rows that are results, is this a trade list?). TradingView repeats the profit on the entry row, and
    MetaTrader books deposits in the Profit column."""
    trades = any(_TRADE_HEADER.match(str(c).strip().lower()) for c in raw.columns)
    low = raw.apply(lambda s: s.astype(str).str.strip().str.lower())
    for c in raw.columns:
        opening, closing, cash = (low[c].str.contains(p, regex=True) for p in (_OPENING, _CLOSING, _CASH_MOVE))
        if opening.any() and closing.any() and (opening | closing).mean() > 0.8:
            return raw[~opening & ~cash], True
        if 0 < cash.sum() < len(raw) / 2 and low[c].str.contains(r"^(?:buy|sell|long|short)\b").any():
            return raw[~cash], True
    return raw, trades


def _by_weekday(frame: pd.DataFrame, dates: pd.DatetimeIndex) -> pd.DataFrame:
    """One row per weekday: results add up (no row = 0), balances keep the last value. Weekends move to Monday."""
    day = dates + pd.to_timedelta(np.where(dates.day_of_week >= 5, 7 - dates.day_of_week, 0), unit="D")
    every = pd.bdate_range(day.min(), day.max())
    out = {}
    for c in frame.columns:
        if kind_of(frame[c].dropna().to_numpy()) == "levels":
            out[c] = frame[c].groupby(day).last().reindex(every).ffill()
        else:
            out[c] = frame[c].groupby(day).sum().reindex(every, fill_value=0.0)
    return pd.DataFrame(out)


def _column_rank(name: str) -> float:
    """Lower is better. Periodic returns beat profit amounts, which beat balances and prices."""
    ret = re.search(r"return|\brets?\b|performance", name)
    pct = re.search(r"%|percent|pct|\bchange\b|\bchg\b|\bgain", name)
    rank = (2 if ret else 3 if pct else 4 if re.search(r"pnl|p ?& ?l|p/l|profit", name)
            else 5 if re.search(r"adj.*close", name)
            else 6 if re.search(r"equity|balance|\bnav\b|net liq|account value|total value", name)
            else 7 if re.search(r"\bclose\b|\bprice\b", name) else 9.0)
    avoid = 20 if _NOT_THE_STRATEGY.search(name) else 0
    if rank == 9:
        return avoid or 9
    return rank + avoid - (0.5 if re.search(r"\bnet|after fee", name) else 0) - (0.2 if ret and pct else 0)


def read_table(path: str) -> Table:
    """Read a CSV: numeric columns only, dates taken out, oldest row first."""
    try:
        with open(path, encoding="utf-8-sig", errors="replace") as fh:
            top = fh.readline()
        sep = next((d for d in ("\t", ";") if d in top), ",")
        cells = [c.strip().strip('"') for c in top.strip().split(sep)]
        headed = not all(re.match(r"^[-+(]?[$]?\d[\d.,/:%() -]*$", c) for c in cells if c)
        raw = pd.read_csv(path, sep=sep, dtype=str, header=0 if headed else None, keep_default_na=False,
                          encoding="utf-8-sig", encoding_errors="replace", skipinitialspace=True)
    except FileNotFoundError:
        raise SystemExit(f"File not found: {path}") from None
    except (pd.errors.ParserError, pd.errors.EmptyDataError):
        raise SystemExit(f"Could not read {path} as a table. Save it as a CSV with one header row, or one number "
                         "per line.") from None
    if not headed:
        raw.columns = [f"column {i + 1}" for i in range(raw.shape[1])]
    if raw.empty:
        raise SystemExit(f"No rows found in {path}.")

    raw, trades = _result_rows(raw)
    raw = raw.reset_index(drop=True)
    dates, used = None, []
    if raw.shape[1] > 1:
        # a trade's result belongs to the day it closed
        closing_first = sorted(raw.columns, key=lambda c: not re.search(r"exit|clos", str(c).lower()))
        for c in closing_first:
            d = _days(raw[c])
            if d is not None:
                dates, used = d, [c]
                break
        else:
            hidden = _hidden_days(raw)
            if hidden:
                used, dates = hidden
    frame = raw.drop(columns=used).apply(_to_number)
    text = raw.drop(columns=used).apply(lambda s: s.str.strip().ne(""))
    keep = [c for c in frame if frame[c].notna().any() and frame[c].notna().sum() > 0.8 * text[c].sum()]
    # Whole numbers in the first column that only ever climb (or fall) are a row number, never returns.
    if len(keep) > 1 and keep[0] == raw.columns[0] and len(frame) > 2:
        n = frame[keep[0]]
        step = np.diff(n.to_numpy(float))
        if n.notna().all() and (n % 1 == 0).all() and ((step > 0).all() or (step < 0).all()):
            keep = keep[1:]
    if not keep:
        raise SystemExit(f"No numeric return column found in {path}.")
    frame = frame[keep]
    if dates is None:
        return Table(frame)

    notes = []
    step = np.diff(dates.dropna().asi8)
    if dates.isna().any():
        return Table(frame, None, 0, [f"some dates in {path} could not be read, so check that the "
                                      "oldest row is first."])
    if len(step) and (trades or (step == 0).mean() > 0.1):
        if (step < 0).any() and not (step > 0).any():
            frame, dates = frame.iloc[::-1].reset_index(drop=True), dates[::-1]
        frame.index = range(len(frame))
        daily = _by_weekday(frame, dates)
        note = f"{path} {'is a list of trades' if trades else 'has several rows per day'}; added up by day."
        if trades:
            note += (" Days when no trade closed count as 0. A trade list hides losses on trades still open, so your "
                     "account's own daily returns are a fairer test.")
        return Table(daily, pd.DatetimeIndex(daily.index), len(frame), [note])
    if (step < 0).any() and (step > 0).any():
        return Table(frame, None, 0, [f"the dates in {path} are not in order. Sort the file by date and run it again: "
                                   "the test depends on the most recent data being last."])
    if (step < 0).any():
        frame, dates = frame.iloc[::-1], dates[::-1]
        notes.append(f"{path} lists the newest date first; reading it oldest first.")
    frame = frame.set_axis(dates, axis=0)
    return Table(frame, dates, 0, notes)


def check_dates(dates: pd.DatetimeIndex) -> tuple[int | None, list[str]]:
    """(periods per year, or None; problems). Silence about missing months would be a false clean bill."""
    if len(dates) < 5:
        return None, []
    gaps = np.diff(dates.asi8 // {"ns": 86_400_000_000_000, "us": 86_400_000_000, "ms": 86_400_000,
                                  "s": 86_400}[getattr(dates, "unit", "ns")])
    if (gaps == 0).mean() > 0.1:
        return None, ["several rows share a date, so this looks like a list of trades. Total your results by day, week "
                      "or month first: the figures below assume one row per period."]
    mid = int(np.sort(gaps)[len(gaps) // 2])
    ppy = 252 if mid <= 4 else 52 if 6 <= mid <= 8 else 12 if 28 <= mid <= 31 else None
    if ppy is None:
        return None, [f"your dates are about {mid} days apart. This test needs one return per day, week or month."]
    problems, (repeat, limit, per) = [], {252: (0.5, 12, 1.4), 52: (4, 11, 7), 12: (15, 45, 30.44)}[ppy]
    unit = _UNIT[ppy]
    wide = np.flatnonzero(gaps > limit)
    if wide.size:
        n = int(sum(max(1, round(g / per) - 1) for g in gaps[wide]))
        problems.append(f"{'about ' if ppy == 252 else ''}{n} {unit}{'s are' if n > 1 else ' is'} missing"
                        f"{', starting' if n > 1 else ''} after {dates[wide[0]]:%Y-%m-%d}. Add the missing returns, or "
                        f"enter 0 for any {unit} with no trading. Leaving periods out can make a record look better "
                        "than it was.")
    twice = int((gaps < repeat).sum())
    if twice:
        problems.append(f"{twice} {unit}{'s appear' if twice > 1 else ' appears'} more than once. "
                        f"Keep one return for each {unit}.")
    ahead = int((dates > pd.Timestamp.now() + pd.Timedelta(days=31)).sum())
    if ahead:
        problems.append(f"{ahead} date{'s are' if ahead > 1 else ' is'} in the future. "
                        "Leave out any projected returns.")
    return ppy, problems


def pick_column(frame: pd.DataFrame, column: str | None = None) -> str:
    if column is not None:
        if column not in frame.columns:
            raise SystemExit(f"Column {column!r} not found; available: {list(frame.columns)}")
        return column
    rank = {c: _column_rank(str(c).lower().replace("_", " ")) for c in frame.columns}
    best = [c for c in frame.columns if rank[c] == min(rank.values())]
    return best[0] if rank[best[0]] < 9 else best[-1]     # names that say nothing: the last column, as on the website


def candidates_as_returns(frame: pd.DataFrame) -> tuple[pd.DataFrame, str]:
    """(returns, note). A balance or price column would win every search, so convert those; refuse money."""
    kinds = {c: kind_of(frame[c].dropna().to_numpy()) for c in frame.columns}
    if "money" in kinds.values():
        name = next(c for c in frame.columns if kinds[c] == "money")
        raise SystemExit(f"Column {str(name)!r} looks like profit and loss in money, not returns. Divide each "
                         "amount by the account value at the time.")
    levels = [c for c in frame.columns if kinds[c] == "levels"]
    if not levels:
        if sum(k == "percent" for k in kinds.values()) > len(kinds) / 2:
            return frame / 100, "read your numbers as percents (0.4 means 0.4%)."
        return frame, ""
    out = frame.copy()
    for c in levels:
        out[c] = frame[c] / frame[c].shift(1).replace(0, np.nan) - 1
    return out.iloc[1:], (f"{len(levels)} of {frame.shape[1]} columns hold balances or prices; converted to the change "
                          "each period.")


def kind_of(values: np.ndarray) -> str:
    """Are these returns, or balances / a growth curve / money amounts / whole percents? Same rules as the website."""
    if len(values) < 3:
        return "returns"
    size = np.sort(np.abs(values[values != 0]))
    positive, mid = float((values > 0).mean()), float(size[len(size) // 2]) if len(size) else 0.0
    if positive >= 0.98 and mid > 1.5:
        return "levels"
    if positive >= 0.99 and 0.5 <= mid <= 1.8 and values.min() > 0.2:
        return "levels"
    return "money" if mid > 5 else "percent" if mid > 0.2 else "returns"
