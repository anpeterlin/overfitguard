"""Turn a CSV into the right series of returns, or say plainly why it can't.

The audit scores the LAST part of the series separately, so reading the wrong column or the wrong date order gives a
confident verdict about the wrong thing. This is the website's reader (web/ingest.js) in Python, rule for rule:
the same separators, headings, dates, columns and units. tests/test_ingest.py compares the two on the same files.
"""
from __future__ import annotations

import calendar
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import NamedTuple

import numpy as np
import pandas as pd

from .market_days import _1986, day_check, early_gap, trading_day
from .market_days import day as _day

FREQUENCY = {252: "daily", 52: "weekly", 12: "monthly", 4: "quarterly"}
_UNIT = {252: "trading day", 52: "week", 12: "month", 4: "quarter"}
_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
_MON = "(" + "|".join(_MONTHS) + r")[a-z]*\.?"
_BLANK = re.compile("(|-+|[*\u2022\u00b7\u2219\u25cf\u2013\u2014]|" r"\.|n\.?/?a\.?|#n/a|nan|null|none)$",
                    re.IGNORECASE)
_SUMMARY_ROW = re.compile(r"(grand )?(total|sum|average|avg|mean|median|std|st\.? ?dev|ytd|cumulative|annuali[sz]ed|"
                          r"sharpe|min|max)\b", re.IGNORECASE)
_PERCENT_NAME = re.compile(r"%|percent|\bpct\b")
# A value per unit falls when the fund pays something out.
UNIT = re.compile(r"\bnavs?\b|net asset value|\b(unit|share)s? (value|price)|(price|value) per (unit|share)",
                  re.IGNORECASE)
_NAMED_BALANCE = re.compile(r"close|price|equity|balance|\bnav\b|value|index", re.IGNORECASE)


@dataclass
class Left:
    """Part of a file that looks like data and wasn't used. `stop`: a return may be missing."""
    text: str
    why: str
    line: int = 0
    to: int = 0
    at: int = -1                     # its column in the file, counted from 0
    cell: bool = False
    stop: bool = False
    column: str | None = None        # it belongs to this column only

    def where(self) -> str:
        if self.cell:
            place = f"cell {_letter(self.at)}{self.line}"
        elif self.line:
            place = f"rows {self.line} to {self.to}" if self.to else f"row {self.line}"
        else:
            place = f"column {_letter(self.at)}"
        return f"{place} {self.text!r}" if self.text else place


def _letter(i: int) -> str:
    """A column as Excel names it: 0 is A."""
    out, i = "", i + 1
    while i > 0:
        out, i = chr(65 + (i - 1) % 26) + out, (i - 1) // 26
    return out


def name_unused(left: list[Left], most: int = 5) -> str:
    """The first few by place and reason, then how many more."""
    groups: list[tuple[str, list[str]]] = []
    for u in left[:most]:
        if groups and groups[-1][0] == u.why:
            groups[-1][1].append(u.where())
        else:
            groups.append((u.why, [u.where()]))
    more = len(left) - most
    return "; ".join(f"{', '.join(at)} ({why})" for why, at in groups) + (f"; and {more:,} more" if more > 0 else "")


class _Row(list):
    """The cells of one line: which line of the file it is, and which cells had a mark, such as * or (e)."""
    line: int = 0
    marks: dict[int, str] = {}
    figure: bool = False      # a figure about the record, below it or between its rows


@dataclass
class Table:
    """A CSV's numeric columns, oldest row first, with what its dates say about it."""
    frame: pd.DataFrame
    dates: pd.DatetimeIndex | None = None
    trades: int = 0                  # rows of a trade list, already added up by weekday
    notes: list[str] = field(default_factory=list)
    signed: frozenset[str] = frozenset()      # columns whose cells carry percent signs
    order: str | None = None         # asc, reversed, unsorted, unread, or None without dates
    unread: str = ""                 # what is wrong with dates that could not be used
    freq: int | None = None          # periods per year, as far as the dates show it
    no_day: bool = False             # the dates name a month or a quarter, not a day
    sparse: list[str] = field(default_factory=list)      # columns with many cells that are not numbers
    unused: list[Left] = field(default_factory=list)     # what looks like data and wasn't read
    marked: dict[str, list[str]] = field(default_factory=dict)      # column: the returns with a mark
    fits: bool = False               # the yearly totals beside the returns only fit percents
    sums: bool = False               # every column is a return since the start, whatever its heading says
    beside: dict[str, list[str]] = field(default_factory=dict)      # column: what the file writes about its returns

    def left_out(self, columns: list[str]) -> list[Left]:
        """What wasn't read of these columns and around them."""
        return [u for u in self.unused if u.column is None or u.column in columns]


# --- numbers -------------------------------------------------------------------------------------------------------


def _clean_number(s: str, euro: bool = False) -> float:
    """A number as people write it: 0.4%, $1,234.50, (120.00), (0.40%), 12.5- and, in a `euro` column, 0,004."""
    s = s.strip("\ufeff\u200b \t\u00a0")
    if len(s) >= 2 and s[0] == '"' == s[-1]:
        s = s[1:-1].replace('""', '"').strip()
    if not s:
        return math.nan
    pct = "%" in s
    s = re.sub("[\u2212\u2012\u2013\u2014]", "-", s)
    s = re.sub(r"^(usd|eur|gbp|chf)\s*", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[%\s$\u00a3\u20ac\u00a5\u20b9'\u2019]", "", s)
    neg = False
    if re.fullmatch(r"\(.*\)", s):
        neg, s = True, s[1:-1]
    elif re.fullmatch(r"[\d.,]+-", s):
        neg, s = True, s[:-1]
    c, d = s.rfind(","), s.rfind(".")
    if c >= 0 and d >= 0:
        if not re.fullmatch(r"[-+]?[1-9]\d{0,2}((,\d{2,3})*,\d{3}(\.\d*)?|(\.\d{3})+,\d*)", s):
            return math.nan
        s = s.replace(".", "").replace(",", ".") if c > d else s.replace(",", "")
    elif c >= 0:
        grouped = re.fullmatch(r"[-+]?[1-9]\d{0,2}(,\d{3})+", s)
        s = s.replace(",", "") if grouped and not (euro and s.count(",") == 1) else s.replace(",", ".", 1)
    elif d >= 0 and euro and re.fullmatch(r"[-+]?[1-9]\d{0,2}(\.\d{3})+", s):
        s = s.replace(".", "")
    if not re.fullmatch(r"[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?", s, re.IGNORECASE):
        return math.nan
    v = float(s)
    if not math.isfinite(v):
        return math.nan
    v = -abs(v) if neg else v
    return float(f"{v / 100:.15g}") if pct else v          # 2.01% is 0.0201, not 0.020099999999999996


def _is_euro(cells: list[str]) -> bool:
    """Does this column use a decimal comma? Only when a cell can't be read any other way and none disagrees."""
    yes = False
    for cell in cells:
        s = re.sub(r"[^\d.,]", "", cell)
        if not re.fullmatch(r"\d*([.,]\d{3})*([.,]\d+)?", s):
            continue                                           # "0.4.6" and "n.a." say nothing
        c, d = s.rfind(","), s.rfind(".")
        if d > c and (c >= 0 or not re.fullmatch(r"[1-9]\d{0,2}(\.\d{3})+", s)):
            return False
        if c > d and (d >= 0 or (s.find(",") == c and not re.fullmatch(r"[1-9]\d{0,2},\d{3}", s))):
            yes = True
    return yes


def _one_unit(cells: list[str], euro: bool = False, headed: bool = False) -> tuple[bool, int]:
    """Some cells with a percent sign and others without: 0.9 beside 1.2% is 0.9%, and 0.009 beside it is 0.9% too.
    (percent signs?, what a cell without one is divided by)."""
    with_sign, without = [], []
    for c in cells:
        x = _clean_number(c, euro)
        if x == x and x:
            (with_sign if "%" in c else without).append(abs(x))
    if not with_sign or not without:
        return bool(with_sign), 1
    k = sorted(without)[len(without) // 2] / sorted(with_sign)[len(with_sign) // 2]
    return True, 100 if headed or abs(math.log(k / 100)) < abs(math.log(k)) else 1


def _share(x: float, by: int) -> float:
    return float(f"{x / by:.15g}")


# A return as people mark it: an estimate, or a note below the table. "-14.80% (e)", "1.2*", "0.4% est." and a date such
# as "Oct 2026 (e)".
_NOTE_MARK = re.compile("\\s*(\\*+|[\u2020\u2021\u00a7]+|[\u00b9\u00b2\u00b3\u2070-\u207f\u1d43-\u1d6a\u1d9c-\u1dbf]+|"
                        r"[(\[](?:est\.?|estimated?|prelim\.?|preliminary|[a-z]|\d{1,2})[)\]])$", re.IGNORECASE)
_WORD_MARK = re.compile(r"\s*\b(est\.?|estimated?|prelim\.?|preliminary)$", re.IGNORECASE)
_LETTER_MARK = re.compile(r"(.*[.,]\d+%?\)?|.*%\)?)\s*e$", re.IGNORECASE)
_ACTUAL = re.compile("(\\(?[-+\u2212]?\\d[\\d.,]*\\s?%?\\)?%?)\\s?A$")      # A: actual, not an estimate
_INNER_MARK = re.compile("\\((.*\\d%?)[*\u2020\u2021]+\\)$")
_MARK_END = re.compile(r"[^\d%.,\-]$|est\.$|prelim\.$", re.IGNORECASE)
_BARE_YEAR = re.compile(r"(19|20)\d{2}$")


def _unmark(c: str) -> str | None:
    """The cell without its mark, or None when it has none or is neither a number nor a date."""
    if len(c) > 80 or not _MARK_END.search(c) or not re.search(r"\d", c):
        return None
    before = t = c.strip()
    while True:
        m = _NOTE_MARK.search(t)
        if not m or not m.start():
            break
        t = t[:m.start()]
    if t == before:
        word, one, inner = _WORD_MARK.search(t), _LETTER_MARK.match(t), _INNER_MARK.match(t)
        t = t[:word.start()] if word and word.start() else one[1] if one else f"({inner[1]})" if inner else t
    return t if t != before and not _BARE_YEAR.match(t) and (_is_number(t) or _looks_like_date(t)) else None


# Words that say there is no return to read, like a blank cell.
_NOTHING = re.compile(r"(pending|tbd|tba|n\.?m\.?|inception|launch(ed)?|start(ed)?|closed|holiday|market closed|"
                      r"no trad(es?|ing)|not (yet )?(available|reported|launched|started)|unavailable)$", re.IGNORECASE)


def _said(c: str) -> bool:
    return not _BLANK.match(c) and not _NOTHING.match(c)


def _numeric(c: str) -> bool:
    return _is_number(c) and not _BARE_YEAR.match(c)


# Rows of figures about the record: "Average", "Best month", "Fund volatility". "Total return" and "Low volatility" can
# name a strategy.
_STAT_CORE = frozenset(
    "total sum subtotal average avg mean median std stdev stddev deviation volatility vol annualized annualised cagr "
    "cumulative cum inception ytd itd sharpe sortino calmar treynor beta alpha correlation corr squared tracking skew "
    "skewness kurtosis best worst max maximum min minimum highest lowest largest smallest positive negative winning "
    "losing drawdown dd count aum assets fee fees".split())
_STAT_MORE = _STAT_CORE | frozenset(
    "grand st dev standard annual annualy compound compounded since to date ratio information r error var high low up "
    "down win wins loss losses gain gains month months monthly quarter quarters year years yearly yr yrs number no of "
    "percent pct p s return returns ror for the in period periods rate risk free and under management net gross fund "
    "portfolio strategy composite index benchmark after before per end day days one three five ten current "
    "latest".split())


def _statistic(name: str) -> bool:
    words = set(re.findall(r"[a-z]+", name.lower()))
    if not words or re.search(r"total returns?\W*$|^\W*(low|min(imum)?|managed) vol", name, re.IGNORECASE):
        return False
    return bool(words & _STAT_CORE) and words <= _STAT_MORE


def _row_text(row: list[str]) -> str:
    t = ", ".join([c for c in row if c][:4])
    return t if len(t) <= 60 else t[:59] + "\u2026"


def _to_number(col: pd.Series | list[str]) -> pd.Series:
    """One column of text as numbers, NaN where a cell isn't one."""
    cells = ["" if v is None else str(v) for v in col]
    fast = pd.to_numeric(pd.Series(cells, dtype=object), errors="coerce").astype(float)
    fast = fast.where(np.isfinite(fast))
    if fast.isna().any():
        euro = _is_euro(cells)
        return pd.Series([_clean_number(c, euro) for c in cells], dtype=float)
    return fast


def _is_number(s: str) -> bool:
    return not math.isnan(_clean_number(s))


def _has_pct(cells: list[str]) -> bool:
    return any(re.search(r"\d\s*%", c) for c in cells)


# --- dates ---------------------------------------------------------------------------------------------------------

_WEEKDAY = re.compile(r"^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+(?=\S)", re.IGNORECASE)
_DATE_SHAPES = [re.compile(p, re.IGNORECASE) for p in (
    r"(?P<y>\d{4})[-\s]?q(?P<q>[1-4])$",
    r"q(?P<q>[1-4])[-\s']*(?P<y>\d{4})$",
    r"(?P<q>[1-4])[-\s]?q[-\s']*(?P<y>\d{4}|\d{2})$",
    r"q(?P<q>[1-4])[-\s']+(?P<y>\d{2})$",
    r"(?P<y>\d{4})[-\s]?w(?P<w>\d{1,2})$",
    r"(?P<y>\d{4})[-\s]?m(?P<m>\d{1,2})$",
    r"(?P<y>\d{4})[-/.\s]*(?P<n>" + _MON + r")(?:[-/\s]+(?P<d>\d{1,2}))?(?!\d)",
    r"(?P<y>\d{4})[-/.](?P<m>\d{1,2})(?:[-/.](?P<d>\d{1,2}))?(?!\d)",
    r"(?P<y>(?:19|20)\d{2})(?P<m>\d{2})(?P<d>\d{2})$",
    r"(?P<a>\d{1,2})([-/.])(?P<b>\d{1,2})\2(?P<y>\d{4}|\d{2})(?!\d)",
    r"(?P<m>\d{1,2})[-/](?P<y>\d{4})$",
    r"(?P<d>\d{1,2})[-/.\s]*(?P<n>" + _MON + r")[-/\s,']*(?P<y>\d{4}|\d{2})(?!\d)",
    r"(?P<n>" + _MON + r")\s+(?P<d>\d{1,2}),?\s+(?P<y>\d{4})(?!\d)",
    r"(?P<n>" + _MON + r")[-/\s,']*(?P<y>\d{4}|\d{2})$",
)]
_LOOKS_DATED = re.compile(
    r"\d{4}[-/.]\d{1,2}([-/.]\d{1,2}|$)|\d{1,2}([-/.])\d{1,2}\2\d{2,4}(\D|$)|\d{1,2}[-/]\d{4}$|"
    r"\d{1,2}[-/\s](" + "|".join(_MONTHS) + r")|(" + "|".join(_MONTHS) + r")[a-z]*\.?[-/\s]*\d|\d{8}$|"
    r"\d{4}[-\s]?q[1-4]$|q[1-4][-\s']*\d{4}$", re.IGNORECASE)


_ORDINAL = re.compile(r"^(\d{1,2}|[a-z]{3,9}\.?\s+\d{1,2})(st|nd|rd|th)\b( of\b)?", re.IGNORECASE)   # 31st of January


def _iso_week(y: int, w: int) -> int | None:
    """The Friday of a numbered week, in days since 1970."""
    if not 1 <= w <= 54:
        return None
    jan4 = date(y, 1, 4)
    return (jan4 - timedelta(days=jan4.weekday()) + timedelta(days=7 * (w - 1) + 4)).toordinal() - 719163


def _parse_day(s: str, day_first: bool) -> int | None:
    """Days since 1970, or None. `day_first` settles 03/04/2024."""
    s = _ORDINAL.sub(r"\1", _WEEKDAY.sub("", s.strip()))
    for shape in _DATE_SHAPES:
        found = shape.match(s)
        if not found:
            continue
        g = found.groupdict()
        y = int(g["y"])
        if g.get("w"):
            return _iso_week(y, int(g["w"]))
        if g.get("q"):
            m, d = int(g["q"]) * 3, 1
        elif g.get("a"):
            m, d = (int(g["b"]), int(g["a"])) if day_first else (int(g["a"]), int(g["b"]))
        else:
            m = _MONTHS.index(g["n"][:3].lower()) + 1 if g.get("n") else int(g["m"])
            d = int(g.get("d") or 1)
        if y < 100:
            y += 2000 if y < 70 else 1900
        if not (1 <= m <= 12 and 1 <= y and 1 <= d <= calendar.monthrange(y, m)[1]):
            return None                                       # February 30 is a typing mistake, not March 2
        return date(y, m, d).toordinal() - 719163
    return None


def _looks_like_date(s: str) -> bool:
    s = _WEEKDAY.sub("", s.strip())
    if re.fullmatch(r"\d+(\.\d+)?", s):
        return bool(re.fullmatch(r"(19|20)\d{2}(0[1-9]|1[0-2])([0-2]\d|3[01])", s))
    return bool(_LOOKS_DATED.match(s)) or _is_date(s)


def _is_date(s: str) -> bool:
    return _parse_day(s, False) is not None or _parse_day(s, True) is not None


def _read_days(raw: list[str]) -> tuple[list[int | None], int, int, int]:
    """(days, ups, downs, unread). Tries month-first and day-first and keeps the reading that runs in one direction.
    If both do (01/01, 01/02, 01/03), day-first wins only when it spaces the dates evenly and month-first doesn't."""
    readings = []
    for day_first in (False, True):
        days = [_parse_day(x, day_first) for x in raw]
        step = [b - a for a, b in zip(days, days[1:]) if a is not None and b is not None]
        up, down, bad = sum(s > 0 for s in step), sum(s < 0 for s in step), days.count(None)
        gaps = sorted(abs(s) for s in step)
        uneven = gaps[-1] / (gaps[len(gaps) // 2] or 1) if gaps else 0
        readings.append((2 * bad + min(up, down), uneven, (days, up, down, bad)))
    (messy0, uneven0, month_first), (messy1, uneven1, day_first_) = readings
    return day_first_ if messy1 < messy0 or (messy1 == messy0 and uneven1 * 2 < uneven0) else month_first


def _gap(days: list[int | None]) -> int:
    steps = sorted(abs(b - a) for a, b in zip(days, days[1:]) if a is not None and b is not None)
    return steps[len(steps) // 2] if steps else 0


_SPAN = re.compile("(\\S.*?\\d)\\s*(?:\\bto\\b|through|\u2013|\u2014| - )\\s*(\\S.*\\d)$", re.IGNORECASE)


def _date_cells(cells: list[str]) -> list[str]:
    """Styles that only a whole column can settle: 201801, 18-Jan (a year or a day?), 01/18 (which half is the year?),
    180131, 01312018, and 2018.1 for October where a spreadsheet dropped the zero. Two-digit styles are read only when
    that gives one row a month."""
    cells = [c.strip() for c in cells]
    filled = [c for c in cells if not _BLANK.match(c)]

    def share(shape):
        return len(filled) > 4 and sum(bool(re.fullmatch(shape, c, re.IGNORECASE)) for c in filled) > 0.8 * len(filled)

    def written(shape, to):
        found = [re.fullmatch(shape, c, re.IGNORECASE) for c in cells]
        return [to(m) if m else c for m, c in zip(found, cells)]

    def monthly(out):
        days, up, down, bad = _read_days(out)
        return bad <= 0.2 * len(out) and min(up, down) == 0 and 28 <= _gap(days) <= 31

    def year(yy):
        return ("20" if int(yy) < 70 else "19") + yy

    spans = [_SPAN.match(c) for c in filled]
    if len(filled) > 1 and sum(bool(m and _is_date(m[1]) and _is_date(m[2])) for m in spans) > 0.8 * len(filled):
        return written(_SPAN.pattern, lambda m: m[2])      # 1/1/2019 - 1/31/2019 is the return up to its last day

    if share(r"(19|20)\d{2}(0[1-9]|1[0-2])"):
        return written(r"(\d{4})(\d{2})", lambda m: f"{m[1]}-{m[2]}")
    if share(r"([0-2]\d|3[01]){2}(19|20)\d{2}") and not share(r"(19|20)\d{2}(0[1-9]|1[0-2])\d{2}"):
        return written(r"(\d{2})(\d{2})(\d{4})", lambda m: f"{m[1]}/{m[2]}/{m[3]}")
    if share(r"\d{2}(0[1-9]|1[0-2])([0-2]\d|3[01])"):
        return written(r"(\d{2})(\d{2})(\d{2})", lambda m: f"{year(m[1])}-{m[2]}-{m[3]}")
    if share(r"(19|20)\d{2}\.\d{1,2}") and any(re.search(r"\.0\d$", c) for c in filled):
        return written(r"(\d{4})\.1", lambda m: f"{m[1]}-10")
    if share(r"\d{2}[-/\s]" + _MON):
        out = written(r"(\d{2})[-/\s]" + _MON, lambda m: f"{m[2]} {year(m[1])}")
        if monthly(out):
            return out
    if share(r"\d{1,2}[-/]\d{1,2}"):
        for month, yy in ((1, 2), (2, 1)):
            out = written(r"(\d{1,2})[-/](\d{1,2})", lambda m, a=month, b=yy: f"{year(m[b].zfill(2))}-{m[a]}")
            if monthly(out):
                return out
    return cells


# A date that names no day: 2018-01, Jan 2018, 2018Q1, 2018W05. Several rows with the same one say nothing about their
# order or spacing.
_NO_DAY = re.compile(r"\d{4}[-/.\s]?\d{1,2}$|\d{1,2}[-/]\d{4}$|.*(\dq|q\d|\d{4}[-\s]?[mw]\d)|[a-z]+\W*\d{2,4}$|"
                     r"\d{4}\W*[a-z]+\.?$", re.IGNORECASE)


def _index(days: list[int]) -> pd.DatetimeIndex:
    # pandas before 3 holds only the years 1678 to 2261. A year outside them is a typing error: check_dates says so.
    near = np.clip(np.asarray(days, dtype="int64"), _day(1700, 1, 1), _day(2260, 1, 1))
    return pd.DatetimeIndex(pd.to_datetime(near, unit="D", origin="unix"))


# --- rows and headings ---------------------------------------------------------------------------------------------


def _split(line: str, sep: str) -> list[str]:
    if sep == "\t":
        return line.split(sep)
    out, cur, quoted, i = [], "", False, 0
    while i < len(line):
        ch = line[i]
        if quoted:
            if ch == '"' and line[i + 1:i + 2] == '"':
                cur, i = cur + '"', i + 1
            elif ch == '"':
                quoted = False
            else:
                cur += ch
        elif ch == '"':
            quoted = True
        elif ch == sep:
            out.append(cur)
            cur = ""
        else:
            cur += ch
        i += 1
    return [*out, cur]


def _mode(counts: list[int]) -> int:
    n = Counter(counts)
    return max(n, key=lambda k: (n[k], k)) if n else 0


_SPACED_MARK = re.compile("([\\d%)]) +(\\*+|[\u2020\u2021]+|\\((?:e|est\\.?|estimated?|p|prelim\\.?|preliminary)\\)|"
                          "est\\.?|prelim\\.?|e)(?=\\s|$)", re.IGNORECASE)      # "-1.2% (e)"


def _rows(text: str) -> tuple[list[list[str]], bool]:
    """(cells per line, whether a separator split them). Blank lines are dropped."""
    every = [ln.lstrip("\ufeff\u200b").strip(" ") for ln in re.split(r"\r\n|\n|\r", text)]
    numbers, lines = [i for i, ln in enumerate(every, 1) if ln.strip()], [ln for ln in every if ln.strip()]
    sample, sep = lines[:40], None

    def row(i, cells):
        out, marks = _Row(cells), {}
        for k, c in enumerate(out):
            actual = _ACTUAL.match(c)
            if actual:
                c = out[k] = actual[1].strip()
            plain = _unmark(c)
            if plain is not None:
                out[k] = plain
                marks[k] = c.strip()[len(plain):].strip()
        out.line, out.marks = numbers[i], marks
        return out

    if sum(_is_number(ln) and not re.search(r"\S\t\s*\S", ln) for ln in sample) < math.ceil(len(sample) * 0.8):
        months = [cand for cand in ("\t", ";", ",") if any(
            len(set(map(_month_of, _split(ln, cand))) - {0}) == 12 for ln in sample)]
        for cand in months[:1] or ("\t", ";", ","):      # Jan to Dec, whatever stands below
            counts = [len(_split(ln, cand)) for ln in sample]
            m = _mode(counts)
            if months or m >= 2 and counts.count(m) >= math.ceil(len(sample) * 0.6):
                sep = cand
                break
        for cand in () if sep else ("\t", ";", ","):      # a small table among titles and notes
            wide = [r for r in (_split(ln, cand) for ln in sample) if len(r) > 1]
            m = _mode([len(r) for r in wide]) if wide else 0
            full = sum(len(r) == m and any(_is_number(c) or _looks_like_date(c.strip()) for c in r[1:]) for r in wide)
            if full >= max(1 if m > 12 else 4, (0.12 if m > 12 else 0.35) * len(sample)):
                sep = cand
                break
    if sep:
        return [row(i, [c.strip() for c in (_split(ln, sep) if '"' in ln else ln.split(sep))])
                for i, ln in enumerate(lines)], True
    out = []
    for i, ln in enumerate(lines):
        ln = _SPACED_MARK.sub(r"\1\2", re.sub("([$\u00a3\u20ac]) +", r"\1", re.sub(" +%", "%", ln.strip())))
        out.append(row(i, [ln] if ln[0] == '"' == ln[-1] else re.split(r"[ \t]+", ln)))
    return out, False


def _dates_of(data: list[_Row], names: list[str] | None) -> list[str] | None:
    """One date string per row, or None without dates."""
    if not data:
        return None
    width = max(map(len, data))
    cols = [[r[c] if c < len(r) else "" for r in data] for c in range(width)]
    header = [n.lower().replace("_", " ") for n in names] if names else None
    return _find_dates(cols, [[v for v in c if not _BLANK.match(v)] for c in cols], header)[1]


def _period_of(s: str) -> tuple[int, int] | None:
    """The quarter, half or year that a total is of, such as "2019 Total", "FY2019" or "Q1 2019": its first and last
    month, counted from year 0."""
    t = re.sub(r"\b(sub-?total|total|ytd|year|annual|yearly|full|calendar|fiscal|quarter|quarterly|half|returns?|"
               r"to date|average|avg|cumulative|sum|for|of|the)\b", " ", s.lower())
    t = re.sub(r"[^a-z0-9]+", " ", t).strip()
    m = re.fullmatch(r"(?:fy|cy)? ?((?:19|20)\d{2})", t)
    if m:
        return int(m[1]) * 12, int(m[1]) * 12 + 11
    for shape in (r"q(?P<q>[1-4]) ?(?P<y>(19|20)\d{2})", r"(?P<y>(19|20)\d{2}) ?q(?P<q>[1-4])",
                  r"(?P<q>[1-4]) ?q ?(?P<y>(19|20)\d{2})"):
        m = re.fullmatch(shape, t)
        if m:
            at = int(m["y"]) * 12 + int(m["q"]) * 3 - 3
            return at, at + 2
    m = re.fullmatch(r"h([12]) ?((?:19|20)\d{2})", t)
    return (int(m[2]) * 12 + int(m[1]) * 6 - 6, int(m[2]) * 12 + int(m[1]) * 6 - 1) if m else None


def _figures(data: list[_Row], used: list[int], raw: list[str]) -> list[tuple[str, bool] | None]:
    """The rows with a number that are no part of the record: why, and must it stop a test? None for the others."""
    whole = []
    for r, v in zip(data, raw):
        own = " ".join(filter(None, (r[c] for c in used if c < len(r))))
        whole.append(None if _is_date(v) and "q" not in v.lower() else
                     _period_of(own) or (None if _is_date(v) else _period_of(next(filter(None, r), ""))))
    days = _read_days([v if _is_date(v) and not w else "" for v, w in zip(raw, whole)])[0]
    fine = [i for i, d in enumerate(days) if d is not None]
    if len(fine) < 4 or len(fine) < sum(map(bool, whole)):
        return [None] * len(data)
    there = {when.year * 12 + when.month - 1 for when in (date(1970, 1, 1) + timedelta(days=days[i]) for i in fine)}
    monthly = len(there) > 0.9 * len(fine)

    def here(t: str) -> bool:      # a month, or a day, that is in the file
        for d in (_parse_day(t, False), _parse_day(t, True)):
            if d is not None:
                when = date(1970, 1, 1) + timedelta(days=d)
                if when.year * 12 + when.month - 1 in there if monthly else d in days:
                    return True
        return False

    out: list[tuple[str, bool] | None] = []
    for i, r in enumerate(data):
        # "Best Month (Mar 2020)", "Growth of $10000": what is left without the date and the amount says what it is.
        w = _MONEY_LABEL.sub("$", next(filter(None, r), ""))
        said, bare = _DATED.findall(w), _DATED.sub(" ", w)
        why: tuple[str, bool] | None = None
        if days[i] is None and any(map(_numeric, r)):
            if whole[i]:
                why = (("a total of months that are in the file", False)
                       if there & set(range(whole[i][0], whole[i][1] + 1)) else
                       ("a total of months that aren't in the file", True))
            elif len(w.split()) > 3 and any(re.match(r"\d{3}\b", b) and re.search(r"\d$", a) for a, b in zip(r, r[1:])):
                why = "a line of text", False      # cut at the comma of $10,000
            elif _SUMMARY_ROW.match(w) or _statistic(bare) or _SO_FAR.match(w):
                why = "figures about the record", False
            # Below the record, a row that may be the last return stops a test: "November", "Estimate", "Most recent".
            # Any other is named.
            elif i >= fine[-1] and re.search("[a-z]{2}", w, re.IGNORECASE) and not (
                    _numeric(w) and not re.match("19|20", w)):
                late = bool(_LATEST.search(bare if said and all(map(here, said)) else w))
                why = "a row without a date" + " we can read" * late, late
                if said and all(map(here, said)) and _THIS_MONTH.fullmatch(bare):      # that month is in the file
                    why = "figures about the record", False
        out.append(why)
    return out


_MONEY_LABEL = re.compile(r"\$\s?[\d,.]+ ?[km]?\b", re.IGNORECASE)
_DATED = re.compile(r"\b(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}|(?:\d{1,2}[- ])?(?:" + "|".join(_MONTHS) +
                    r")[a-z]*\.?[- ](?:\d{1,2},? )?\d{4}|\d{1,2}[-/]\d{4}|\d{4}-\d{2})\b", re.IGNORECASE)
_SO_FAR = re.compile(r"\W*((life|year) to date|((current|latest) )?nav)\b", re.IGNORECASE)
_THIS_MONTH = re.compile(r"\W*(mtd|month[ -]to[ -]date|(this|current|latest|last) month)\W*", re.IGNORECASE)
_LATEST = re.compile(r"\b(mtd|to date|current|this|latest|recent|newest|stub|partial|est|estimated?|flash|prelim|"
                     r"preliminary|provisional|(un)?audited|sept|" + "|".join(_MONTHS) + "|"
                     + "|".join(calendar.month_name[1:]) + r")\b|\d{4}|\d[-/.]\d|"
                     r"^\W*((final|last|new) )?(month|week|day|quarter|period)\W*$", re.IGNORECASE)


def _as_row(cells: list[str], like: _Row) -> _Row:
    row = _Row(cells)
    row.line, row.marks = like.line, like.marks
    return row


def _year_lines(rows: list[_Row]) -> list[_Row]:
    """A line with only a year above the months it covers: "2019", then "January, 0.46%". The year goes to each month,
    and its line goes away."""
    def month(c):
        return _month_of(c) if re.search("[a-z]", c, re.IGNORECASE) else 0

    said = [[c for c in r if c] for r in rows]
    alone = [f[0] if len(f) == 1 and _BARE_YEAR.fullmatch(f[0]) else "" for f in said]
    first = next((i for i, y in enumerate(alone) if y), None)
    mc = None if first is None else next((c for r in rows[first:] for c, v in enumerate(r) if month(v)), None)
    if mc is None:
        return rows
    out, seen, year, last, step, stray = [], set(), "", 0, 0, False      # stray: figures below the last month
    for r, y, f in zip(rows, alone, said):
        if y:
            if y in seen or stray:
                return rows
            seen.add(y)
            year, last = y, 0
            continue
        m = month(r[mc]) if mc < len(r) else 0
        if not m or not year:
            stray = stray or bool(year) and any(map(_numeric, r)) and not _SUMMARY_ROW.match(f[0])
            out.append(r)
            continue
        if stray or last and (m - last) * (step or m - last) <= 0:
            return rows
        step, last = m - last if last else step, m
        r = _as_row(list(r), r)
        r[mc] += " " + year
        out.append(r)
    return out if step else rows


def _broker_rows(rows: list[_Row]) -> tuple[list[_Row], bool] | None:
    """A file of Interactive Brokers: each row begins with its section, then Header, Data, SubTotal or Total. (the rows
    of the one section with a dated list of returns, or of values; are they running totals?). None for other files."""
    if all(not r[0] for r in rows):
        rows = [_as_row(r[1:], r) for r in rows]
    kinds = [r[1].lower() if len(r) > 2 else "" for r in rows]
    if len(rows) < 5 or "header" not in kinds or "data" not in kinds or sum(
            k in ("header", "data", "subtotal", "total", "notes") for k in kinds) <= 0.6 * len(rows):
        return None
    parts: list[tuple[str, list[_Row]]] = []
    for r, k in zip(rows, kinds):
        if k == "header":
            parts.append((r[0], [_as_row(r[2:], r)]))
        elif k == "data" and parts and parts[-1][0] == r[0]:
            parts[-1][1].append(_as_row(r[2:], r))

    def listed(words):
        for name, (head, *body) in parts:
            at = next((i for i, c in enumerate(head) if re.fullmatch("date|month|period", c, re.IGNORECASE)), None)
            if at is None or not any(re.search(words, c, re.IGNORECASE) for c in head):
                continue
            days = [r[at] if at < len(r) else "" for r in body]
            if len(days) > 2 and all(map(_is_date, days)) and len(set(days)) == len(days):
                yield name, [head, *body]

    found = list(listed(r"returns?\b|\btwr\b|\bmwr\b")) or list(listed(r"\bnav\b|net asset value"))
    return (found[0][1], "cumulative" in found[0][0].lower()) if len(found) == 1 else ([], False)


_ACROSS = ("the file has a column for each month. Put the dates in one column and the returns beside them, one row for "
           "each month.")


# The name of a month in German, French, Spanish, Italian, Portuguese or Dutch.
_ABROAD = re.compile(
    r"jan|ene|gen|janv|janvier|januar[iy]?|janeiro|enero|genn?aio|feb|febr|fev|fevr|fevrier|februar[iy]?|febrero|febbraio|"
    r"fevereiro|mar|mars|marz|maerz|maart|mrt|marzo|marco|apr|abr|avr|avril|abril|aprile?|mai|may|mayo|mei|mag|maggio|"
    r"maio|jun|juni|juin|june|junio|giu|giugno|junho|jul|juli|juil|juillet|julio|july|lug|luglio|julho|aug|ago|aout|"
    r"august(us)?|agosto|sep|sept|set|sett|settembre|septembre|septiembre|september|setembro|okt|oct|ott|out|oktober|"
    r"october|octobre|octubre|ottobre|outubro|nov|novembre|noviembre|november|novembro|dez|dec|dic|dezember|december|"
    r"decembre|diciembre|dicembre|dezembro")


def _abroad(rows: list[_Row]) -> str:
    """What to do when the names of the months, above the columns or in the dates, aren't English."""
    def month(c):
        return _ABROAD.fullmatch("".join(x for x in unicodedata.normalize("NFD", c) if not unicodedata.combining(x)))

    def bad(cells, least):
        names = [x for x in (re.sub("[\\d\\s.,;:/'\u2019()-]+", " ", c.lower()).strip() for c in cells) if x]
        found = [x for x in names if month(x)]
        return (len(found) >= max(least, 0.7 * len(names)) and len(set(found)) > 3
                and not all(re.fullmatch(_MON, x, re.IGNORECASE) for x in found))
    if any(sum(map(bool, r)) > 9 and bad(r, 10) for r in rows[:25]) or any(
            bad([r[k] for r in rows if k < len(r)], 4) for k in (0, 1)):
        return "the names of the months must be in English: Jan, Feb, Mar and so on. Change them in your file."
    return ""


def _cannot_read(rows: list[_Row]) -> str:
    """Files that hold no single record of returns in their rows: what to do instead."""
    if not rows:
        return ("this looks like a statement of Interactive Brokers with many small tables, and there is no one list "
                "of returns in it. In Interactive Brokers, open PortfolioAnalyst, make a report with only the daily or "
                "monthly returns of the account, save it as CSV and run this on that file.")
    for i, r in enumerate(rows[:25]):
        when = []
        for c in r:
            m = re.search(r"\b(19|20)\d{2}[-/.](0[1-9]|1[0-2])\b", c)
            c = m[0] if m and re.search("[a-z]", c, re.IGNORECASE) else c
            if re.search("[a-z]|[-/]", c, re.IGNORECASE) and _is_date(c) or re.fullmatch(
                    r"(19|20)\d{2}(0[1-9]|1[0-2])", c):
                when.append(c)
        if len(when) > 5 and len(when) > 0.6 * sum(map(bool, r)) and len(set(when)) == len(when) and any(
                sum(map(_numeric, b)) > 0.5 * len(when) and not any(map(_BARE_YEAR.fullmatch, b[:2]))
                for b in rows[i + 1:i + 4]):
            return _ACROSS
    return ""


_ESTIMATE = re.compile(r"\W*(e|est|estimated?|p|prelim|preliminary|provisional|flash)\W*", re.IGNORECASE)
_SURE = re.compile(r"\W*(f|a|final|actual|confirmed|official)\W*", re.IGNORECASE)


def _estimates(cols: list[list[str]], header: list[str] | None) -> list[bool]:
    """Which rows a column of its own marks as estimates: "Status: Estimate", or E beside F under "Est/Final"."""
    for i, col in enumerate(cols):
        said = [v for v in col if not _BLANK.match(v)]
        if any(map(_ESTIMATE.fullmatch, said)) and all(_ESTIMATE.fullmatch(v) or _SURE.fullmatch(v) for v in said) and (
                any(re.search(r"\w{3}", v) for v in said) or header and re.search(
                    r"\b(stat(us|e)?|est(imated?)?|final|prelim(inary)?|actual|flag)\b", header[i])):
            return [bool(_ESTIMATE.fullmatch(v)) for v in col]
    return []


# Rows for several names in one list: the accounts of a household, a fund and its index, a composite that was renamed.
# Headings of what was traded, whose rows add up; of facts that aren't names; and of names.
_COUNTED = re.compile(      # how many accounts there are, and not their numbers
    r"\b(number|no\.?|num|count) of\b|# of\b|\bcount\b|"
    r"^\W*(accounts|accts|portfolios|composites|funds|clients|households|families)\W*$")
_TRADED = re.compile(r"\b(symbol|ticker|instrument|market|contract|security|cusip|isin|sedol|sector|asset class|side|"
                     r"direction|action|order|trade|currency|ccy|exchange)\b")
_FACT = re.compile(r"\b(status|state|notes?|comments?|remarks?|flag|custodian|broker|administrator|auditor|manager|"
                   r"source|currency|ccy|final|estimated?|benchmark name|as of)\b|\best\b")
_NAMED = re.compile(r"\b(accounts?|acct|a/c|portfolio|composite|fund|strategy|client|household|family|entity|"
                    r"partnership|sleeve|mandate|program(me)?|product|model|series|vehicle|class|name|investor|owner)\b")
_CODE = re.compile(r"(?!.*(\b(number|no\.?) of|# of)\b)(.*\b(account|acct|a/c|portfolio|composite|fund|client|"
                   r"household|entity|series|class|trade|order|row|deal|ticket) ?(number|no\b\.?|num|nbr|ids?|code|#)"
                   r".*|.*(\b(number|no\.?|num|nbr|ids?|code)|#)\W*)$")
_NO_NAME = re.compile(r"benchmark|index|\b(number|no\.?) of|# of|\btype\b")
_STATE = re.compile(
    r"\W*(final|actual|estimated?|est|prelim(inary)?|audited|unaudited|revised|confirmed|pending|live|open|closed|yes|"
    r"no|y|n|f|e|p|a|true|false|x|buy|sell|long|short|bought|sold|usd|eur|gbp|chf|cad|aud|jpy)\W*", re.IGNORECASE)
_CALENDAR = re.compile(
    r"\W*((fiscal|calendar|year|quarter|qtr|month|week|half|day|fy|cy|ye|yr|q[1-4]|[1-4]q|[hw]\d{1,2}|mon|tue|wed|thu|"
    r"fri|sat|sun|(mon|tues|wednes|thurs|fri|satur|sun)day|jan[a-z]*|feb[a-z]*|mar(ch)?|apr(il)?|may|june?|july?|"
    r"aug(ust)?|sep[a-z]*|oct(ober)?|nov[a-z]*|dec[a-z]*|\d{1,2}|(fy|cy|ye|q[1-4])?(19|20)?\d{2}([hq][1-4])?|"
    r"(19|20)\d{2})(\W+|$))+", re.IGNORECASE)


def _id_column(cells: list[str], head: str, days: list[str] | None) -> bool:
    """Do these whole numbers say whose row it is, as account numbers do? Its heading says number, code or ID; or, under
    a heading that names something, each comes back once for each date, or stands in one block. A value moves from row
    to row. `cells`: "" for a blank. `days`: the date of each row."""
    at = [i for i, v in enumerate(cells) if v]
    if not at or not all(re.fullmatch("[0-9]+", cells[i]) for i in at):
        return False
    when = [(days[i] or "").strip() for i in at] if days else [""] * len(at)
    pairs = [(d, cells[i]) for d, i in zip(when, at) if d]
    most = max(Counter(d for d, _ in pairs).values(), default=0)
    runs = 1 + sum(cells[a] != cells[b] for a, b in zip(at, at[1:]))
    k = len({cells[i] for i in at})
    blocks = k == 1 or (k <= 2 * most and len(pairs) - len(set(pairs)) <= 0.05 * len(at) if most > 1 else
                        runs == k and k <= len(at) / 6)
    if _CODE.match(head):
        return blocks or not (_NAMED.search(head) and k > 0.5 * len(at) and len(at) > 3)
    return blocks


def _row_numbers(v: np.ndarray, head: str) -> bool:
    """Whole numbers that count the rows: each one more than the last, or a clock that runs on. A value that only ever
    rises is no row number."""
    step = np.diff(v)
    if len(v) < 3 or (v % 1 != 0).any() or not ((step > 0).all() or (step < 0).all()):
        return False
    return bool(not re.search("[a-z]{2}", head) or v[0] > 1e9 or _CODE.match(head) or re.fullmatch(
        r"\W*(index|row|rows|sr|line|obs(ervation)?|trades?|bars?|timestamp|time|unix|epoch|seq(uence)?|step)\W*", head)
        or (abs(step) == 1).all())


class _Label(NamedTuple):
    """A column that may hold names: its cells, how many different ones, its heading and place."""
    cells: list[str]
    count: int
    head: str
    at: int
    strong: bool
    words: bool
    whole: bool
    poor: bool      # a ticker, a status, a part of the calendar: a name only when nothing else tells the rows apart
    code: bool = False      # account or portfolio numbers


class _Names(NamedTuple):
    """The names of a file. `renamed`: no date is there twice, so they may be one record. `fact`: a column beside the
    record, which changes over time. `panel`: every date has every name."""
    heads: list[str]
    cols: list[int]
    names: list[Name]
    renamed: bool
    fact: bool
    panel: bool
    twice: bool      # one name has several rows on a day
    gaps: bool      # the names don't all have a row for each day


class Name(NamedTuple):
    """A name in the file: its cells, its rows, and the days it runs between."""
    cells: list[str]
    rows: list[int]
    first: int
    last: int

    def __str__(self) -> str:
        return ", ".join(filter(None, self.cells)) or "rows without a name"


_ONE_NAME = re.compile(
    r"\W*(the )?(account|acct|a/c|portfolio|composite|fund|client|strategy|mandate|sleeve|program(me)?|vehicle|"
    r"entity)\W*")


def _counting(cells: list[str], head: str) -> str:
    """Whole numbers in date order that stay for a while and then move a little are a count, such as 5, 6 and 7
    accounts, whatever the heading. Numbers of accounts jump. 'count', 'ask' when it could be either, or ''."""
    v = [c for c in cells if c]
    if len(v) < 4 or not all(re.fullmatch(r"(?!0\d)[0-9]{1,5}", c) for c in v):
        return ""
    n = list(map(int, v))
    moves = [(a, b) for a, b in zip(n, n[1:]) if a != b]
    small = sum(abs(b - a) <= max(5, 0.25 * max(a, b)) for a, b in moves)
    k, runs = len(set(n)), len(moves) + 1
    if k < 2 or runs > 0.6 * len(v) or small < 0.8 * len(moves) or runs == 2 and _CODE.match(head):
        return ""
    sure = _COUNTED.search(head) or (k > 2 or runs > k) and not _CODE.match(head) and not _ONE_NAME.fullmatch(head)
    return "count" if sure else "ask"


def _names_in(data: list[_Row], header: list[str] | None, used: list[int], raw: list[str] | None, title: str,
              counted: dict[int, tuple[str, str] | None] | None = None) -> _Names | None:
    """Which rows belong to which name. `title`: the text above the first part, when the names stand on lines of their
    own. `counted` is told which columns count something (None), or may: from what to what."""
    at = [i for i, v in enumerate(raw or []) if _is_date(v)]
    if len(at) < 4:
        return None
    n, labels = len(data), []

    def repeats(some: list[_Label]) -> int:
        return len(at) - len({(raw[i].strip(), *(x.cells[i] for x in some)) for i in at})

    def add(cells, head, c, strong, poor=False, code=False):
        here = [cells[i] for i in at]
        said, kinds = [v for v in here if v], set(here)
        few = len(kinds) <= 0.2 * len(at)
        if len(kinds) < 2 or len(kinds) > 0.6 * len(at) or all(map(_looks_like_date, said)):
            return
        poor = bool(poor or not strong and not few and sum(map(_statistic, kinds)) > len(kinds) / 2
                    or not (code and _CODE.match(head)) and all(map(_STATE.fullmatch, said))
                    or not code and all(_CALENDAR.fullmatch(v) or _looks_like_date(v) for v in said))
        labels.append(_Label(cells, len(kinds), head, c, strong, any(re.search("[A-Za-z]{2}", v) for v in said),
                             len(said) >= 0.95 * len(at), poor, code))

    twice, slack = repeats([]), int(0.05 * len(at))
    by_date = [i for _, i in sorted((d or 0, i) for d, i in zip(_read_days([raw[i] for i in at])[0], at))]
    for c in range(max(map(len, data))):
        h = header[c] if header and c < len(header) else ""
        if c in used:
            continue
        poor = bool(_TRADED.search(h) or _FACT.search(h))
        cells = [r[c] if c < len(r) else "" for r in data]
        cells = ["" if _BLANK.match(v) else re.sub("\\s*[*\u2020\u2021]+$", "", v.strip()) for v in cells]
        some = [v for v in cells if v]
        strong = not h or bool(_NAMED.search(h)) and not _NO_NAME.search(h)
        if not some:
            continue
        digits = sum(map(_is_number, some)) > len(some) / 2
        if digits:
            if not _id_column(cells, h, raw):
                continue
            kind = _counting([cells[i] for i in by_date], h) if header and not twice and counted is not None else ""
            if kind == "ask" and (_NAMED.search(h) or _CODE.match(h)):
                v = [cells[i] for i in by_date if cells[i]]
                counted[c] = (v[0], v[-1])
            if kind == "count":
                counted[c] = None
                continue
            poor = poor or not _NAMED.search(h) and not _CODE.match(h)
        # 8123-4567, U1234567, C01 or ****1234 under "Account" is a name too.
        named = bool(_NAMED.search(h)) and not _COUNTED.search(h)
        add(cells, h, c, strong, poor, named)
        if strong and h and len(some) < n and cells[at[0]]:      # typed once, above its other rows
            last, down = "", []
            for v in cells:
                last = v or last
                down.append(last)
            add(down, h, c, strong, poor, named)
    part, starts, own = title, 0, []
    for i, r in enumerate(data):
        said = [c for c in r if c]
        if i < at[-1] and not _is_date(raw[i]) and len(said) == 1 and not _numeric(said[0]) and len(
                said[0]) < 80:
            part, starts = said[0], starts + 1
        own.append(part)
    if starts:
        add(own, "", -1, True)

    def tell(some):      # what tells the rows of one date apart
        most = min(slack, twice / 4)
        fine = sorted((x for x in some if repeats([x]) <= most), key=lambda x: (x.count, not x.words, not x.strong))
        every = [x for i, x in enumerate(some) if not any(y.at == x.at for y in some[i + 1:])]
        if fine or len(every) < 2 or repeats(every) > most:
            return fine[:1]
        for x in sorted(every, key=lambda x: (x.strong, -x.count)):
            less = [y for y in every if y is not x]
            if less and repeats(less) <= most:
                every = less
        return every

    def panel(some):
        return len(at) > 0.9 * len({tuple(x.cells[i] for x in some) for i in at}) * len({raw[i].strip() for i in at})

    def steady(some):      # one row for each day from first to last, as a fund has: the trades of a day come and go
        place = {d: i for i, d in enumerate(dict.fromkeys(raw[i].strip() for i in at))}
        by: dict[tuple, list[int]] = {}
        for i in at:
            by.setdefault(tuple(x.cells[i] for x in some), []).append(place[raw[i].strip()])
        return sum(len(v) for v in by.values() if len(v) > 19 and len(v) > 0.9 * (max(v) - min(v) + 1)) > 0.9 * len(at)

    good = [x for x in labels if not x.poor]
    pick: list[_Label] = []
    if twice > slack or twice and any(x.strong for x in good):
        pick = tell(good)
        if not pick and twice > slack:
            # A column of tickers, or of anything else, still says which rows belong together, unless they are the
            # trades of some days.
            pick = tell(labels)
            order, up, down, _ = _read_days([raw[i] for i in at])
            if pick and spacing_of(list(set(order)))[0] == 252 and not (up and down) and not panel(pick) \
                    and not steady(pick):
                pick = []
    elif not twice:
        in_time = [i for _, i in sorted(zip(_read_days([raw[i] for i in at])[0], at))]

        def runs(x):
            return 1 + sum(x.cells[a] != x.cells[b] for a, b in zip(in_time, in_time[1:]))

        pick = sorted((x for x in good if x.whole and (x.words or x.code) and (
                          x.strong or runs(x) == x.count and x.count < 7)),
                      key=lambda x: (not x.strong, x.count))[:1]
    if not pick:
        return None
    days, by = _read_days([v if _is_date(v) else "" for v in raw])[0], {}
    for i in at:
        by.setdefault(tuple(x.cells[i] for x in pick), []).append(i)
    names = [Name(list(k), v, min(d), max(d)) for k, v in by.items()
             for d in [[days[i] for i in v if days[i] is not None] or [0]]]
    if not twice:
        names.sort(key=lambda x: x.first)
    return _Names([x.head for x in pick], [x.at for x in pick], names, not twice,
                  not twice and not pick[0].strong, panel(pick), repeats(pick) > 0.02 * len(at),
                  not steady(pick))


_OWNED = re.compile(r"\b(accounts?|acct|portfolios?|composites?|funds?|clients?|households?|family|entity|partnership|"
                    r"ticker|class|series)\b", re.IGNORECASE)
_PROFIT = re.compile("pnl|p ?& ?l|p/l|profit")
_RESULTS = re.compile(r"\breturns?\b|\brets?\b|performance|%|percent|\bpct\b|pnl|p ?& ?l|p/l|profit|\bresults?\b|"
                      r"\bgains?\b|\bloss\b|\bamount\b")
_TRADE_LIST = re.compile(r"\b(entry|exit|qty|quantity|contracts|lots?|commissions?|setups?|playbook|patterns?|"
                         r"sessions?|tags?)\b|^(side|direction|action|shares)$|^(opened|closed?|open) "
                         r"(date|time|price)$|^trade (#|no\.?|number|id|time|price)$")


def _is_value(head: str) -> bool:
    """A price, a NAV or the value of an account: never added up, whatever the rows are."""
    return 5 <= _column_rank(head) < 8 or bool(re.search(r"\b(market|ending|closing|opening|beginning) value\b", head))


def _trade_rows(found: _Names, header: list[str], data: list[_Row]) -> bool:
    """Are the rows of these names the trades of some days, and not one result for each day? Headings say it (entry,
    quantity, setup), or several rows of one name on a day, or what was traded, unless each name has its own, as a fund
    has its ticker."""
    if found.twice or any(map(_TRADE_LIST.search, header)):
        return True
    for c, h in enumerate(header):
        if c in found.cols or not _TRADED.search(h) or re.search(
                r"date|time|\b(currency|ccy|sector|asset class|exchange|market)\b", h) or found.panel and not any(
                    map(_PROFIT.search, header)):
            continue
        has = [{data[i][c] for i in x.rows if c < len(data[i]) and data[i][c]} for x in found.names]
        if any(len(v) > 1 for v in has) or sum(map(len, has)) > len(set().union(*has)):
            return True
    return False


def _journal(found: _Names, header: list[str] | None, days: list[int | None], data: list[_Row]) -> tuple[bool, bool]:
    """(Can the results of all the names be added up by day? Is the file a journal of trades, with a name for each,
    such as its setup?) Such a file hides losses on open trades, whichever name is chosen."""
    if found.renamed or not header or spacing_of(list({d for d in days if d is not None}))[0] not in (252, None):
        return False, False
    percent, trades = re.compile("%|percent|pct"), _trade_rows(found, header, data)
    money = any(_PROFIT.search(h) and not percent.search(h) for h in header) and not any(
        _IS_RETURN.search(h) or _column_rank(h) < 5 and percent.search(h) for h in header)
    sums = any(_RESULTS.search(h) and not _is_value(h) for h in header) and (
        trades or money or found.gaps and not any(map(_OWNED.search, found.heads)))
    return sums, sums and trades and not (found.panel and any(map(_OWNED.search, found.heads)))


_GROSS_ROW = re.compile(r"\W*((returns? )?before[ -]fees?|gross( of fees?| returns?| performance)?)\W*", re.IGNORECASE)
_NET_ROW = re.compile(r"\W*((returns? )?after[ -]fees?|net( of fees?| returns?| performance)?)\W*", re.IGNORECASE)


def _fee_rows(names: list) -> bool:
    """Do the rows tell returns before fees from returns after fees, and nothing else?"""
    a = [str(x) for x in names]
    return len(a) == 2 and any(map(_GROSS_ROW.fullmatch, a)) and any(map(_NET_ROW.fullmatch, a))


def _chosen(found: _Names, name: str | None, path: str, sums: bool) -> tuple[list[int], str]:
    """The rows of the name asked for, or of all when they are one record, and a note. Stops with a list otherwise."""
    heads, names, renamed = found.heads, found.names, found.renamed
    if found.fact:
        said = [repr(str(x)) for x in names]
        return [i for x in names for i in x.rows], (
            f"the column {heads[0]!r} changes over time" + (f", from {said[0]} to {said[1]}." if len(said) == 2 else
                                                             f": {', '.join(said)}."))
    asked = (name or "").strip().lower()
    if name == "":
        if not renamed:
            raise SystemExit(f"{path} has rows for {len(names)} names, such as {str(names[0])!r} and "
                             f"{str(names[1])!r}. The screener compares columns: give each version its own column, "
                             "with one row for each date.")
        asked = "all"
    if renamed and asked == "all":
        listed = ", ".join(repr(str(x)) for x in names)
        return [i for x in names for i in x.rows], (
            f"the rows of {path} have {len(names)} names, one after the other: {listed}. "
            "You said that they are one record.")
    if sums and asked == "all" and name:
        return [i for x in names for i in x.rows], (
            f"used the rows of all {len(names)} names in {path}, added up by day, as you asked.")
    hit = [x for x in names if str(x).lower() == asked] if name is not None else []
    if len(hit) == 1:
        rest = [repr(str(x)) for x in names if x is not hit[0]]
        more = f" and {len(rest) - 5} more" if len(rest) > 5 else ""
        return hit[0].rows, f"used the rows for {str(hit[0])!r}. Not included: {', '.join(rest[:5])}{more}."

    def iso(d):
        return f"{date(1970, 1, 1) + timedelta(days=d):%Y-%m-%d}"
    where = f" in {' and '.join(repr(h) for h in heads if h)}" if any(heads) else ""
    listed = "\n".join(f"  {str(x)!r}, {len(x.rows):,} row{'s' * (len(x.rows) != 1)}, {iso(x.first)} to {iso(x.last)}"
                       for x in names)
    raise SystemExit(f"{path} has no rows named {name!r}. It has:\n{listed}" if name is not None else
                     f"The names of the rows in {path}{where} change over time:\n{listed}\nIf they are one record that "
                     "was renamed, add --name all. Otherwise choose one with --name." if renamed else
                     f"{path} has rows for returns before fees and rows for returns after fees:\n{listed}\nChoose the "
                     f"ones after fees with --name {next(str(x) for x in names if _NET_ROW.fullmatch(str(x)))!r}."
                     if _fee_rows(names) else
                     f"{path} has rows for {len(names)} names{where}, with the same dates:\n{listed}\nChoose your own "
                     f"returns after fees with --name, such as --name {str(names[0])!r}."
                     + (" For all of them, added up by day, add --name all." if sums else ""))


def _two_heads(rows: list[_Row], head: int, width: int) -> None:
    """Headings in two rows, "Class A" over "Gross" and "Net": each column gets both, "Class A Gross". Not for a line of
    text above the table, which begins in the first column."""
    if head < 1:
        return
    low, up = rows[head], rows[head - 1]
    names = [c.lower() for c in low[1:] if c]
    if len(low) != width or len(up) != width or sum(map(bool, up)) < 2 or any(
            _is_number(c) or _looks_like_date(c) or ":" in c for c in up if c):
        return
    at = int(not low[0] and not (head + 1 < len(rows) and rows[head + 1][0]))      # an empty column before everything
    if up[at] and len(set(names)) == len(names) or any(a and not b for a, b in zip(up, low)):
        return
    over, both = "", list(low)
    for i, c in enumerate(low):
        over = up[i] or over
        if i and c and over and (up[i] or not _beside(c.lower())) and over.lower() not in c.lower():
            both[i] = f"{over} {c}"
    rows[head] = _as_row(both, low)


def _head_and_data(rows: list[_Row], wide: bool) -> tuple[list[str] | None, list[_Row], list[_Row], list[_Row]]:
    """(headings, data rows, the totals below the data, the rows above the headings)."""
    width, head = _mode([len(r) for r in rows]), -1

    def begun(i):      # three rows with a number under the same heading: headings further down are of another part
        below = rows[i:i + 3]
        return len(below) == 3 and all(len(r) == width for r in below) and any(
            h and all(_numeric(r[c]) for r in below) for c, h in enumerate(rows[head][:width]))

    for i, row in enumerate(rows[:-1][:25]):
        if wide and head >= 0 and begun(i):
            break
        filled = [c for c in row if c]
        if filled and not any(_is_number(c) or _looks_like_date(c) for c in filled) \
                and (not wide or (len(row) == width and len(filled) >= min(2, width))):
            head = i
        elif len(row) == width and any(map(_looks_like_date, filled)) and any(map(_is_number, filled)):
            break                                              # data started
    if head < 0 and any(c and not _is_number(c) and not _looks_like_date(c) for c in rows[0]):
        head = 0
    if wide:
        _two_heads(rows, head, width)
    data, tail = rows[head + 1:], []
    raw = _dates_of(data, rows[head] if head >= 0 and len(rows[head]) == width else None) if wide else None
    first = [next(filter(None, r), "") for r in data]      # a sheet may begin with an empty column
    # Below the record: totals, statistics and notes. A row with a date where the others have theirs is a row of the
    # record, whatever it is called: "Total Portfolio", "Max Growth".
    while len(data) > 1:
        r, k = data[-1], len(data) - 1
        w = first[k]
        if raw and _is_date(raw[k]) and not (first.count(w) == 1 and k > 11 and _statistic(w)
                                             and raw.index(raw[k]) < k):
            break
        total = _SUMMARY_ROW.match(w) or wide and not _looks_like_date(w) and _statistic(w)
        note = wide and w and not any(_is_number(c) or _looks_like_date(c) for c in r)
        if not total and not note:
            break
        data.pop()
        if total and any(map(_numeric, r)):
            r.figure = True
            tail.insert(0, r)
    return (rows[head] if head >= 0 and len(rows[head]) == width else None), data, tail, rows[:max(head, 0)]


def _month_of(s: str) -> int:
    """Which month a heading names: 1 for "Jan", "January" or "1"; 0 for none."""
    s = re.sub("[*\u2020\u2021]+$", "", s.strip())
    m = re.fullmatch(_MON, s, re.IGNORECASE)
    if m:
        return _MONTHS.index(m[1].lower()) + 1
    return int(s) if re.fullmatch(r"0?[1-9]|1[0-2]", s) else 0


_YEAR = re.compile(r"((?:19|20)\d{2})\b", re.ASCII)      # also in "2022\u00b9"


def _title_above(rows: list[list[str]], i: int, start: int, a: int = 0, b: int | None = None, two: bool = False) -> str:
    """The text just above row `i`, back to row `start`: what a table is called. `a` to `b`: only those columns."""
    lines: list[str] = []
    for r in range(i - 1, start - 1, -1):
        cells = [c for c in rows[r][a:b] if c]
        if cells and (re.match(r"[^:]{2,30}: *\S", cells[0]) and not re.search(
                r"\b(net|gross|returns?)\b", cells[0], re.IGNORECASE) or re.match(
                    r"\W*confidential\b", cells[0], re.IGNORECASE)):
            continue                                           # "Currency: USD" is no title
        if len(lines) == (2 if two else 1) or any(_is_number(c) or _YEAR.match(c) or _month_of(c) for c in cells):
            break
        if cells:
            lines.insert(0, " ".join(cells))
    return ", ".join(lines)


# A note in the year's cell, "2024 YTD" or "2019 (partial)", names no series.
_YEAR_NOTE = re.compile(r"\W*(ytd|to date|partial|part|since|from|as of|through|est|e|p|prelim|cont|final|audited|"
                        r"unaudited|total|year|calendar|fiscal|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z']*\b",
                        re.IGNORECASE)
_NO_TITLE = re.compile(r"(\W*(year|yr|month|mon|period|date|fiscal|financial|calendar|return|monthly|time|series|class|"
                       r"type|name|by|and)s?\b\W*)+", re.IGNORECASE)
_TOTALS = re.compile(r"\W*((ytd|fytd|year|yr|annual|yearly|total|full|calendar|fiscal|financial|cy|fy|q|qtr|quarter|"
                     r"h|half|[1-4]q|[12]h|\d+|return|returns|net|gross|fund|to|date|end|itd|since|inception|cum|cumulative|%)\W*)+$",
                     re.IGNORECASE)


@dataclass
class _YearTable:
    title: str
    years: dict[int, list[str]] = field(default_factory=dict)
    at: dict[int, list[tuple[_Row, int] | None]] = field(default_factory=dict)      # where each cell stands
    rows: list[_Row] = field(default_factory=list)
    head: str = ""                   # the title above it, when its own name is a row's
    over: str = ""                   # the text above it
    name: str = ""                   # what its rows are named
    names: list[str] = field(default_factory=list)      # the same, cell by cell
    mute: list[int] = field(default_factory=list)       # columns of Yes and No about something else
    cols: list[int] = field(default_factory=list)
    sets: list[list[int]] = field(default_factory=list)
    yc: int = 0
    turned: bool = False
    h: int = 0
    start: int = 0
    notes: list[_About] = field(default_factory=list)      # what the file writes about its years


@dataclass
class _Loose:
    row: _Row
    months: bool
    why: str
    above: bool


def _beside_year(c: str) -> str:
    """What a year's cell says beside the year: "backtest" in "2019 (backtest)"."""
    s = re.sub(r"^\(([^()]*)\)?$", r"\1", re.sub(r"^[^A-Za-z(]+", "", c[4:])).strip()
    return s if re.search("[A-Za-z]", s) else ""


def _spans(years: list[int]) -> str:
    """"2019 to 2022", or "2019, 2021 to 2022"."""
    out: list[list[int]] = []
    for y in sorted(set(years)):
        if out and y == out[-1][1] + 1:
            out[-1][1] = y
        else:
            out.append([y, y])
    return ", ".join(str(a) if a == b else f"{a} to {b}" for a, b in out)


# Words that change what a record is, and words for the opposite. Each is tied to the returns it stands beside or above;
# a loose line is only quoted. The website uses the same rules (unreal in web/ingest.js).
_UNREAL = re.compile(r"hypothetic|back-?\s?test|simulat|pro[ -]?forma|\bpaper[ -](trad|accounts?\b|portfolio|record|"
                     r"return|performance)|\btheoretical (return|performance|result|record|portfolio)", re.IGNORECASE)
_LIVE = re.compile(r"\b(live|actual|real[ -](money|time|account|trading))\b", re.IGNORECASE)
_NOT_LIVE = re.compile(r"\W*(model(l?ed)?|demo|sim|test(ing)?|practice)\W*")
_FILLER = (r"(a|an|any|the|of|or|and|nor|on|in|by|from|be|been|is|are|was|were|it|this|these|those|our|other|such|as|"
           r"us(e|es|ed|ing)|includ\w*|contain\w*|show\w*|present\w*|based|represent\w*|reflect\w*|consist\w*|derived|"
           r"months?|returns?|results?|performance|records?|data|figures?|numbers?|here|above|below|file|table)")
_DENIED = re.compile(r"\b(no|not|never|non|none|nothing|without|nor|neither|exclud\w+|(is|are|was|were|does|do|did)n't)"
                     r"\b(\W+" + _FILLER + r")*\W*$")
_LEFT_OUT = re.compile(r"[\w-]*( [\w-]+){0,3}? (((is|are|was|were|has been|have been) )(not|never) (included|shown|"
                       r"presented|used|part|in)|((is|are|was|were|has been|have been) )?(excluded|omitted|removed))\b")
_MONEY_IN = (      # the growth of a hypothetical $10,000 says nothing about the returns
    re.compile(r"\b(growth|value) (of|in)\b[^;]{0,40}?\bhypothetical\b"),
    re.compile(r"\bhypothetical (?:(?!return|perform|result|record|trad|back|simul)[a-z-]+ ){0,4}"
               "(?:(?:us|usd)? ?[$\u20ac\u00a3] ?\\d|usd ?\\d|\\d{1,3},\\d{3}|10{3,}\\b)"),
    re.compile(r"\bhypothetical ((initial|starting|original|single|one-time|lump[ -]sum) )*(investments?|investors?|"
               r"dollars?|shareholders?|clients?)\b(?! (return|perform|result|record))"),
    re.compile(r"\bwhether\b[^,]*"),
    re.compile(r"\b(no|not|never|non|nor)[ -](yet )?(an? )?(live|actual|real)( (money|trading|accounts?|returns?|"
               r"performance|results?))*\b"))
_SIGN = re.compile("([*\u2020\u2021\u00a7]+|[\u00b9\u00b2\u00b3]|[(\\[]\\w{1,2}[)\\]])")
_SENTENCE = re.compile(r"\b(is|are|was|were|has|have|had|does|do|did|may|might|should|will|would|can|see|refer|begins?|"
                       r"starts?|ends?|before|after|until|prior|through)\b", re.IGNORECASE)
_YES = re.compile("\\W*(y|yes|true|t|x|1|\u2713|\u2714)\\W*$", re.IGNORECASE)
_NO = re.compile(r"\W*(n|no|false|f|0)\W*$", re.IGNORECASE)


_FEE_IS = r"(?:pro[ -]?forma|simulated|hypothetical|model(?:l?ed)?)"
_FEE_A = re.compile(
    r"\b" + _FEE_IS + r"[\s-]+(?:(?:" + _FEE_IS + r"|management and performance|highest|maximum|max|annual|yearly|"
    r"quarterly|monthly|management|advisory|advis[eo]r|investment|performance|incentive|wrap|total|client|fund|all-in|"
    r"percent|bps|basis|points?|an?|the|\d[\d.]*%?)\s+){0,5}(?:fees?|expenses?|charges?)\b", re.IGNORECASE)
_FEE_B = re.compile(
    r"((?:before|after|gross of|net of|excluding)\s+(?:\w+\s+){0,2})?\b(?:fees?|expenses?)(?:\s+(?:is|are|was|were)\s+"
    r"(?:an?\s+)?|\s*[(:]\s*)" + _FEE_IS + r"\b(?!\s+(?:returns?|perf|results?|record|port))", re.IGNORECASE)


def _fee_words(s: str) -> str:
    """The text without "simulated fee" or "fees are hypothetical": there the word is about what was taken off."""
    return _FEE_B.sub(lambda m: m[0] if m[1] else " ", _FEE_A.sub(" ", s))


def _model_fee(s: str) -> bool:
    """Does it say that a fee is a model fee? Actual returns less a model fee may be shown: they aren't unreal."""
    return _fee_words(s) != s and not re.search(r"\b(no|not|never)\b", s, re.IGNORECASE)


def _unreal(s: str, live: bool = False) -> bool:
    """Does this text say that returns weren't earned in a real account? Not when it denies it, and not for the growth
    of a hypothetical $10,000. `live`: other cells of its column say "Live", so "Model" says the opposite."""
    s = _fee_words(s.lower()).replace("\u2018", "'").replace("\u2019", "'")
    s = re.sub(r",\s*(in any (way|case|sense)|by any means|at all|of course|however|in fact)\s*,", " ", s)
    if re.fullmatch(r"\W*paper\W*", s) or live and _NOT_LIVE.fullmatch(s):
        return True
    for part in re.split(r"[.!?](?=\s|$)|;", s) if _UNREAL.search(s) else []:
        for say in _MONEY_IN:
            part = say.sub(" ", part)
        end, no = 0, False
        for m in _UNREAL.finditer(part):
            before = re.split(r"[,:]|\b(?:but|only|while|although)\b", part[:m.start()])[-1]
            no = bool(no and re.fullmatch(r"[a-z]*([\s,/]+(?!but|only|is\b|are\b)[a-z]+){0,3}[\s,/]*",
                                          part[end:m.start()])
                      or _DENIED.search(before) or _LEFT_OUT.match(part[m.end():]))
            if not no:
                return True
            end = m.end()
    return False


def _yes_no(head: str, cells: list[str]) -> bool:
    """Does this column say with 1 and 0 which returns are hypothetical, or live?"""
    return bool(cells and (_unreal(head) or _LIVE.search(head)) and not re.search("return|perf|%", head, re.IGNORECASE)
                and all(c in ("0", "1") for c in cells))


def _titled(s: str) -> bool:
    """Is a line the title of what stands below it, and not a sentence about something else?"""
    fees = re.sub(r"\b(before|after)( \w+){0,2} (fees?|tax(es)?|expenses?)\b", "", s, flags=re.IGNORECASE)
    return len(s) <= 90 and len(s.split()) < 13 and not (re.search(r"[.;!?](\s|$)", s) or _LIVE.search(s)
                                                         or _SENTENCE.search(fees))


def _counted(k: list[int], at: list, of: str) -> str:
    """"60 returns, from January 2019 to December 2023". `k`: which of the returns, in order of date. `at`: the day of
    each, its month, or the number of its row."""
    n, one = len(k), len(k) == 1

    def say(x):
        return f"{x:,}" if isinstance(x, int) else x

    first, last, row = say(at[k[0]]), say(at[k[-1]]), isinstance(at[k[0]], int)
    out = f"{n:,} {of[:-1] if one else of}"
    if not first:
        return out
    if one:
        return f"{out}{', in row ' if row else ': '}{first}"
    if k[-1] - k[0] + 1 > n:
        return f"{out} between {'rows ' * row}{first} and {last}"
    return f"{out}, {'in rows' if row else 'from'} {first} to {last}"


def _line_text(row: _Row, lines: list[str]) -> str:
    """A line of the file as it was written: splitting it at its commas can cut a sentence in two."""
    some = [c for c in row if c]
    whole = lines[row.line - 1] if row.line and len(some) > 1 and row.line <= len(lines) else ""
    return whole.strip(" \t,;|\ufeff") if whole and '"' not in whole else ", ".join(some)


def _stop(text: str) -> str:
    return repr(text) if text[-1:] in ".!?" else f"{text!r}."


def _quoted(texts: list[str]) -> str:
    """At most three of the texts of a column, and how many more there are."""
    n = len(texts) - 3
    more = f", or one of {n:,} other text{'s' if n > 1 else ''}," if n > 0 else ""
    return " or ".join(map(repr, texts[:3])) + more


def _loose_line(text: str) -> str:
    return f"the file says: {_stop(text)} Check whether it is about these returns."


class _About(NamedTuple):
    """What a file writes about some of a table's years: the sentence, the text it quotes, and their rows."""
    says: str
    text: str = ""
    rows: tuple = ()
    unreal: bool | None = None
    counted: bool = False


def _about_years(t: _YearTable, found: list[tuple], inner: list[tuple[int, str]]) -> list[_About]:
    """What stands between the rows of a table, or beside its years: "Hypothetical" above 2019, "2019 (backtest)",
    "2019*"."""
    mine = [x for x in found if any(x[5] is r for r in t.rows)]
    end = mine[-1][4] if mine else -1
    out = list(t.notes)
    for k, (r, text) in enumerate(inner):
        below = inner[k + 1][0] if k + 1 < len(inner) else math.inf
        under = [x for x in mine if r < x[4] < below]
        if r < end and under and text not in t.title and text not in t.head:
            out.append(_About(f"{text!r} stands above {_spans([x[0] for x in under])} in the table.", text,
                              tuple(x[5] for x in under), counted=_status(text)))
    marks: dict[str, list[tuple]] = {}
    for x in mine:
        c = x[5][t.yc] if t.yc < len(x[5]) else ""
        if not _YEAR.match(c):
            continue
        m = re.match("\\s*([*\u2020\u2021\u00a7]+|[\u00b9\u00b2\u00b3])", c[4:])
        own = c[4:].strip()
        said = m[1] if m else own if re.match(r"(est(imated?)?|e|p|prelim(inary)?|final|(un)?audited)\b",
                                              _beside_year(c), re.IGNORECASE) or (
            _unreal(own) and own not in [n.text for n in t.notes]) else ""
        if said:
            marks.setdefault(said, []).append(x)
    for m, some in marks.items():
        years, rows = _spans([x[0] for x in some]), tuple(x[5] for x in some)
        if re.search("[A-Za-z]", m):
            out.append(_About(f"{m!r} stands beside {years} in the table.", m, rows, counted=_status(m)))
            continue
        says = [text for r, text in inner if r > end and text.startswith(m) and text[len(m):len(m) + 1] != m]
        out.append(_About(f"the file puts a mark beside {years} in the table.", "", rows, any(map(_unreal, says))))
        out += [_About(f"the file says: {_stop(text)}", text, unreal=False) for text in says]
    return out


def _two_years(c: str) -> bool:
    """2019/20 or 2019-2020."""
    m = re.fullmatch("(\\d{4})\\s?[-/\u2013]\\s?(\\d{2}|\\d{4})", c)
    return bool(m) and (int(m[1]) + 1) % 100 == int(m[2]) % 100


def _first_month(t: _YearTable) -> int:
    """The first month of a table whose months begin elsewhere than January, such as 7, when they run on; or 0."""
    if not t.cols or t.turned:
        return 0
    order = [m for _, m in sorted((c, m) for m, c in enumerate(t.cols))]
    return order[0] + 1 if order[0] and order == [(order[0] + i) % 12 for i in range(12)] else 0


def _calendar_years(t: _YearTable, path: str, first: str | None) -> None:
    """Puts such a table in calendar years. `first`: "2019-07", the month the person says a row begins with. The file
    says it if it writes 2019/20, or if the other way its last months are still to come."""
    m0, years = _first_month(t), sorted(t.years)
    if not m0 or not years:
        return
    if any(len(v) < 12 for v in t.years.values()):
        raise SystemExit(f"{path}: The months of your table don't begin with January, and some rows have fewer than "
                         "twelve cells, so we can't tell which months they are. Save the table as a CSV and run it "
                         "on that.")

    def ahead(add):
        return any(_is_number(v) and _still_open(_month_end(y + add + (m < m0), m), 12)
                   for y in years for m, v in enumerate(t.years[y], 1))

    row = years[-1]
    if all(t.yc < len(r) and _two_years(r[t.yc]) for r in t.rows) or ahead(-1) and not ahead(0):
        add = 0
    elif ahead(0) and not ahead(-1):
        add = -1
    elif first in (f"{row - 1}-{m0:02d}", f"{row}-{m0:02d}"):
        add = int(first[:4]) - row
        t.notes.append(_About(f"you said that the row {row} begins with {calendar.month_name[m0]} {first[:4]}.",
                              unreal=False))
    else:
        raise SystemExit(f"{path}: the months of your table begin with {calendar.month_name[m0]}. Does the row {row} "
                         f"begin in {row - 1} or in {row}? Add --first-month {row - 1}-{m0:02d} or --first-month "
                         f"{row}-{m0:02d}.")
    cells: dict[int, list[str]] = {}
    at: dict[int, list] = {}
    for y in years:
        for m, (v, where) in enumerate(zip(t.years[y], t.at[y]), 1):
            to = y + add + (m < m0)
            cells.setdefault(to, [""] * 12)[m - 1] = v
            at.setdefault(to, [None] * 12)[m - 1] = where
    t.years = {y: v for y, v in cells.items() if any(v)}
    t.at = {y: at[y] for y in t.years}


def _month_end(y: int, m: int) -> date:
    return date(y, m, calendar.monthrange(y, m)[1])


_FISCAL = re.compile("(?:FY|F\\.Y\\.|fiscal(?: year)?) ?['\u2019]?((?:20|19)?\\d{2})", re.IGNORECASE)


def _fiscal_names(rows: list[_Row]) -> list[_Row]:
    """FY2020 or FY20 before months that begin with July, say, is the year 2020: which months it holds is asked."""
    h = -1
    for r in rows[:25]:
        h += 1
        at = [i for i, c in enumerate(r) if _month_of(c)]
        if len(at) > 11 and _month_of(r[at[0]]) != 1 and any(re.search("[a-z]", r[i], re.IGNORECASE) for i in at):
            break
    else:
        return rows
    out = rows[:h + 1]
    for r in rows[h + 1:]:
        r = _as_row(list(r), r)
        for k, c in enumerate(r[:at[0]]):
            m = _FISCAL.fullmatch(c)
            if m:
                r[k] = m[1] if len(m[1]) > 2 else ("19" if int(m[1]) > 69 else "20") + m[1]
        out.append(r)
    return out


def _plain_heads(rows: list[_Row]) -> list[_Row]:
    """The months of a table, or its years, as real dates: 2019-01-01 to 2019-12-01 above the columns, 2019-12-31 before
    the row. Written as Jan and 2019."""
    rows = _fiscal_names(rows)
    iso = re.compile(r"((?:19|20)\d{2})-(\d{2})-(\d{2})")

    def twelve(r):
        d = [m for m in map(iso.match, r) if m]
        return len(d) == 12 and all(int(m[2]) == i and m[1] == d[0][1] for i, m in enumerate(d, 1))

    h = next((i for i, r in enumerate(rows[:25]) if twelve(r)), None)
    head = h if h is not None else next((i for i, r in enumerate(rows[:25]) if sum(
        bool(re.search("[a-z]", c, re.IGNORECASE)) and _month_of(c) > 0 for c in r) > 11), None)
    if head is None:
        return rows
    start = next(i for i, c in enumerate(rows[head]) if (iso.match(c) if h is not None else _month_of(c)))
    for yc in range(start):
        v = [r[yc] for r in rows[head + 1:] if yc < len(r) and (iso.match(r[yc]) or _BARE_YEAR.fullmatch(r[yc]))]
        if len(v) > 1 and all(x[4:] == v[0][4:] for x in v):
            break
    else:
        return rows
    out = rows[:head]
    for i, r in enumerate(rows[head:]):
        r = _as_row(list(r), r)
        if not i and h is not None:
            r[:] = [calendar.month_abbr[int(iso.match(c)[2])] if iso.match(c) else c for c in r]
        elif i and yc < len(r) and iso.match(r[yc]):
            r[yc] = r[yc][:4]
        out.append(r)
    return out


def _row_name(row: _Row, yc: int, lo: int, split: bool, before: list[str]) -> str:
    c = row[yc] if yc < len(row) else ""
    if _YEAR.match(c):
        own = _beside_year(c)
        named = any(not _is_number(v) and not _BLANK.match(v) for v in row[yc + 1:lo]) if split else False
        own = "" if _YEAR_NOTE.match(own) or named and _unreal(own) else own
    else:
        own = "" if _BLANK.match(c) or _is_number(c) else c
    between = [v for v in (row[yc + 1:lo] if split else []) if not _is_number(v) and not _BLANK.match(v)]
    return re.sub("\\s*[*\u2020\u2021\u00b9\u00b2\u00b3]+$", "", " ".join(filter(None, [*before, own, *between])))


_REMARK = re.compile(r"\b(notes?|comments?|remarks?|events?)\b", re.IGNORECASE)
_AUDITED = re.compile(r"\b(un-?)?audited\b", re.IGNORECASE)


def _status(s: str) -> bool:
    """Words such as "Backtest", "Live" and "Audited": they say what returns are, and name no series."""
    return bool(_unreal(s) or _LIVE.search(s) or _AUDITED.search(s))


def _plain_text(v: str) -> str:
    return re.sub("\\s*[*\u2020\u2021\u00b9\u00b2\u00b3]+$", "", v)


def _text_cells(row: _Row, yc: int, since: int, lo: int, hi: float, before: list[str]) -> dict[int, tuple[str, str]]:
    """The cells of text beside a year, each in its column: what stands there, and what stands there or was typed once
    above it, before the years."""
    own = _row_name(row, yc, yc + 1, True, [])
    out = {k: (_plain_text(v), _plain_text(v)) for k, v in enumerate(row)
           if k >= since and k != yc and (k < lo or k > hi) and v and not _numeric(v) and not _BLANK.match(v)
           and _plain_text(v)}
    if own:
        out[yc] = (own, own)
    for k, v in enumerate(before, since):
        if v:
            out[k] = (out.get(k, ("", ""))[0], _plain_text(v))
    return out


def _apart(found: list[tuple], title, yc: int, head: list[str]) -> list[_YearTable]:
    """The rows under one heading as one or more tables: a year that comes twice starts another. `found`: (year, cells,
    where they stand, label, row number, row, cells of text). A text in every row, such as "Net" or "S&P 500", is part
    of the table's name, and so is what tells two rows of a year apart. Any other text says something about the years
    where it stands, and about no others. `head`: the headings."""
    twice = len({x[0] for x in found}) < len(found)
    cols = sorted({k for x in found for k in x[6]})
    mute: list[int] = []
    answers: dict[int, str] = {}                               # a column of Yes and No is about its heading
    for k, h in enumerate(head):
        v = [c for c in (x[5][k] if k < len(x[5]) else "" for x in found) if c and not _BLANK.match(c)]
        if k == yc or not v or not h or not all(_YES.match(c) or _NO.match(c) for c in v):
            continue
        if _status(h):
            if re.search("return|perf|%", h, re.IGNORECASE):
                continue
            answers[k] = h
        elif any(map(_numeric, v)) or not any(len(c) > 1 for c in v):
            continue
        else:
            mute.append(k)
        cols = [c for c in cols if c != k]

    def text(x, k):
        return x[6].get(k, ("", ""))[1 if twice else 0]

    def by(keys) -> list[list[tuple]]:
        groups: dict[tuple, list[tuple]] = {}
        for x in found:
            groups.setdefault(tuple(text(x, k) for k in keys), []).append(x)
        return list(groups.values())

    def once(groups):
        return all(len({x[0] for x in g}) == len(g) for g in groups)

    def make(some: list[tuple], over: str, keys: list[int] | None = None) -> _YearTable:
        names: list[str] = []
        notes: dict[tuple, tuple[list[str], list[int], list]] = {}
        for k in cols:
            v = [text(x, k) if keys else x[6].get(k, ("", ""))[0] for x in some]
            once_named = k != yc and not _REMARK.search(head[k] if k < len(head) else "") and not any(v[1:])
            if v[0] and (once_named or len(set(v)) == 1) or keys and k in keys:
                names += [v[0]] if v[0] else []
                continue
            for x in some:
                said = x[6].get(k, ("", ""))[0]
                if said:
                    own = x[5][yc][4:].strip() if k == yc and _YEAR.match(x[5][yc]) and _beside_year(x[5][yc]) else ""
                    _, years, rows = notes.setdefault((k, own or said), ([], [], []))
                    years.append(x[0])
                    rows.append(x[5])
        out = []
        for (_, said), (_, years, rows) in notes.items():
            out.append(_About(f"{said!r} stands beside {_spans(years)} in the table.", said, tuple(rows),
                              counted=_status(said)))
        for k, h in answers.items():
            no = not _unreal(h) and bool(_LIVE.search(h))
            on = [x for x in some if k < len(x[5]) and x[5][k] and not _BLANK.match(x[5][k])
                  and (_NO if no else _YES).match(x[5][k])]
            if on:
                says = _quoted(list(dict.fromkeys(x[5][k] for x in on)))
                out.append(_About(f"the column {h!r} says {says} beside {_spans([x[0] for x in on])} in the table.", "",
                                  tuple(x[5] for x in on), no or _unreal(h), True))
        own = " ".join(names)
        t = _YearTable(own or over if keys else ", ".join(filter(None, [over, own])), over=over, name=own, names=names,
                       head=over if keys and own else "", notes=out, mute=mute)
        for y, cells, at, _, _, row, _ in some:
            t.years[y], t.at[y] = cells, at
            t.rows.append(row)
        return t

    if twice and cols and once(by(cols)):                      # 2020 Gross, 2020 Net, 2021 Gross
        keys = cols
        for k in reversed(cols):
            less = [x for x in keys if x != k]
            groups = by(less)
            if once(groups) and any(len({text(x, k) for x in g}) > 1 for g in groups):
                keys = less
        return [make(g, title(found[0][4], True), keys) for g in by(keys)]
    if twice and any(a[0] == b[0] for a, b in zip(found, found[1:])):
        rounds: dict[int, list[tuple]] = {}
        seen: dict[int, int] = {}
        for x in found:
            seen[x[0]] = seen.get(x[0], 0) + 1
            rounds.setdefault(seen[x[0]], []).append(x)
        return [make(g, "") for g in rounds.values()]
    parts: list[list[tuple]] = [[]]
    up = len(found) > 1 and found[1][0] > found[0][0]
    for i, x in enumerate(found):
        if twice and i and (x[0] > found[i - 1][0]) != up:
            parts.append([])
            if i + 1 < len(found):
                up = found[i + 1][0] > x[0]
        parts[-1].append(x)
    return [make(g, title(g[0][4], not i)) for i, g in enumerate(parts)]


def _year_tables(rows: list[_Row], split: bool, loose: list[_Loose]) -> list[_YearTable]:
    """Every table with a row for each year and a column for each month, or turned on its side. A file may hold several,
    gross above net. `loose` gets the rows of the file that belong to none. The website reads them the same way
    (yearTables in ingest.js)."""
    heads: list[tuple[int, list[list[int]], bool]] = []
    for h, row in enumerate(rows):
        twelve = [int(c) for c in row if re.fullmatch("[0-9]{1,2}", c)]      # 1 to 12 above rows that hold a year
        numbered, sets = twelve == list(range(1, 13)) and any(
            _YEAR.match(c) and not (i < len(row) and _month_of(row[i]))
            for r in rows[h + 1:h + 4] for i, c in enumerate(r[:4])), []
        for i, c in enumerate(row):
            m = _month_of(c)
            if m and (numbered or not c[0].isdigit()):
                at = next((s for s in sets if m not in s), None)
                if at is None:
                    sets.append(at := {})
                at[m] = i
        full = [[s[m] for m in range(1, 13)] for s in sets if len(s) == 12]
        if full:
            heads.append((h, full, False))
    if not heads:
        for h, row in enumerate(rows[:-1]):
            cols = [i for i, c in enumerate(row) if i and c]
            if len(cols) > 2 and not _BARE_YEAR.fullmatch(row[cols[0]]):
                cols = cols[1:]                                # the heading of the months, after a blank column
            if len(cols) < 2 or not all(_BARE_YEAR.fullmatch(row[i]) for i in cols):
                continue
            mc = next((c for c in range(cols[0]) if any(c < len(r) and _month_of(r[c]) for r in rows[h + 1:h + 4])), -1)
            if mc >= 0:
                heads.append((h, [cols, [mc]], True))
    if not heads or heads[0][0] > 24:
        return []
    out: list[_YearTable] = []
    start, used, miss = 0, set(), {}
    for n, (h, sets, turned) in enumerate(heads):
        end = heads[n + 1][0] if n + 1 < len(heads) else len(rows)
        last, blocks = h, []

        def naming(c, line=rows[h]):
            return "" if _NO_TITLE.fullmatch(line[c]) else line[c]

        used.add(h)
        if turned:
            parts: list[dict[int, int]] = [{}]
            mc = sets[1][0]
            named = naming(mc)
            for r in range(h + 1, end):
                m = _month_of(rows[r][mc]) if mc < len(rows[r]) else 0
                if m:
                    if m in parts[-1]:
                        parts.append({})
                    parts[-1][m] = last = r
                    used.add(r)
            for k, p in enumerate(parts):
                t = _YearTable(_title_above(rows, min(p.values()), h + 1) if k else
                               named or _title_above(rows, h, start), rows=[rows[r] for r in p.values()])
                for c in sets[0]:
                    y = int(rows[h][c])
                    t.at[y] = [(rows[p[m]], c) if m in p else None for m in range(1, 13)]
                    t.years[y] = [at[0][c] if at and c < len(at[0]) else "" for at in t.at[y]]
                blocks.append(t)
        else:
            many = len(sets) > 1
            for s, cols in enumerate(sets):
                lo, hi = min(cols), max(cols)
                since = max([c for c in sets[s - 1] if c < lo], default=-1) + 1 if s else 0
                # The column of the years: the one before the months with the most of them. A blank column, or the names
                # of the rows, may stand before it.
                full = [r for r in rows[h + 1:end] if any(c < len(r) and _numeric(r[c]) for c in cols)]
                has = [sum(bool(_YEAR.match(r[k]) and (_two_years(r[k]) or not re.match(r"\d{4}[-/.]\d", r[k])))
                           for r in full)
                       for k in range(since, lo)]
                yc = since + has.index(max(has)) if any(has) else 0 if s else since
                named = naming(yc)
                inner: list[tuple[int, str]] = []
                found = _year_rows(rows, h, end, cols, yc, split, not s, miss, since, inner,
                                   hi if s == len(sets) - 1 else math.inf)
                if found:
                    last = max(last, *(f[4] for f in found))
                    used.update(f[4] for f in found)

                def title(i, first, a=yc if many else 0, b=hi + 1 if many else None, h=h, start=start, own=named,
                          many=many):
                    if first or many:
                        return ", ".join(filter(None, [_title_above(rows, h, start, a, b), "" if many else own]))
                    return _title_above(rows, i, h + 1)

                if found:
                    for t in _apart(found, title, yc, rows[h] if split else []):
                        t.cols, t.sets, t.yc = cols, sets, yc
                        t.notes = _about_years(t, found, inner)
                        blocks.append(t)

        def plain(t):
            t = re.sub(r"\(?\bcont(inued|'d|d|\.)?\)?", "", t.lower())
            return re.sub(r"[^a-z0-9]+", " ", t).strip()

        # The same table going on under a repeated heading, on the next page of a statement.
        if out and len(blocks) == 1 and out[-1].turned == turned and not set(blocks[0].years) & set(out[-1].years) and (
                not blocks[0].title or plain(blocks[0].title) == plain(out[-1].title)):
            out[-1].years.update(blocks[0].years)
            out[-1].at.update(blocks[0].at)
            out[-1].rows += blocks[0].rows
            out[-1].notes += blocks[0].notes
        else:
            for t in blocks:
                t.turned, t.h, t.start = turned, h, start
            out += blocks
        start = last + 1
    # Two with one name: the line above it may tell them apart ("Fund A", then "Monthly returns").
    names = [t.title for t in out]
    for t in out:
        if t.title and names.count(t.title) > 1:
            t.title = f"{t.head}, {t.title}" if t.head else _title_above(rows, t.h, t.start, two=True) or t.title
    for r, row in enumerate(rows):
        if r not in used and any(map(_numeric, row)):
            why = miss.get(r, "")
            loose.append(_Loose(row, bool(why) and why != "figures about the record", why, r < heads[0][0]))
    return out


_PERIOD_WORD = re.compile(
    r"\b(ytd|itd|qtd|mtd|inception|annuali[sz]ed|cumulative|trailing|years?|yrs?|months?|mos?|\d+[my])\b",
    re.IGNORECASE)
_OTHER_BLOCK = re.compile(r"trailing|annuali[sz]ed|since inception|period returns?|summary|statistics", re.IGNORECASE)


def _other_heads(rows: list[_Row], r: int, end: int, split: bool, yc: int) -> bool:
    """Does another table begin in row `r`? Two or more headings that aren't months, above the numbers of the row that
    comes next: "1 Month, 3 Month, YTD"."""
    row, line = rows[r], " ".join(rows[r])
    if split and len(list(filter(_BARE_YEAR.fullmatch, row))) > 1 and not any(map(_numeric, row)):
        return True                                            # figures for whole years
    if not split:
        return not re.search(r"%|\d\.\d", line) and len(_PERIOD_WORD.findall(line)) > 1
    text = {i for i, c in enumerate(row)
            if re.search(r"[a-z0-9]", c, re.IGNORECASE) and not _numeric(c) and not _BLANK.match(c)}
    if any(map(_numeric, row)) or yc < len(row) and _BARE_YEAR.match(row[yc]) or len(text) < 2:
        return False
    for below in rows[r + 1:min(end, r + 4)]:
        at = {i for i, c in enumerate(below) if _numeric(c)}
        if at:
            return len(at & text) > len(at) / 2
    return False


def _year_rows(rows: list[_Row], h: int, end: int, cols: list[int], yc: int, split: bool, first: bool,
               miss: dict[int, str], since: int = 0, inner: list[tuple[int, str]] | None = None,
               hi: float = math.inf) -> list[tuple]:
    """The rows below heading `h` that hold a year's months: (year, cells, where they stand, label, row number, row,
    the cells of text beside them). `hi`: the last column of this table, if none stands to the right of it.
    `miss` gets why another row with numbers isn't one. `since`: the first column of this table. `inner` gets the lines
    of text between them."""
    found: list[tuple] = []
    carried: dict[int, str] = {}
    over, orphan = 0, False
    last: dict[int, str] = {}

    def own(c):
        return bool(c) and not _numeric(c) and not _BLANK.match(c)

    def cell(row, c):
        return row[c] if c < len(row) else ""

    def filled(row):
        return [c for c in cols if c < len(row) and _said(row[c])]

    for r in range(h + 1, end):
        row = rows[r]
        year = _YEAR.match(cell(row, yc))
        before = []
        for i in range(since, yc) if split and year else ():      # a name typed once, before the years
            if own(cell(row, i)):
                last[i] = cell(row, i)
            before.append(last.get(i, ""))
        label, numbers = _row_name(row, yc, min(cols), split, before), [c for c in cols if _numeric(cell(row, c))]
        line = list(filter(None, row)) if split else [" ".join(row)]
        if inner is not None and not over and not year and not any(map(_numeric, row)) and len(line) == 1 and re.search(
                "[A-Za-z]{2}", line[0]) and not _month_of(line[0]):
            inner.append((r, line[0]))
        # Another table begins: figures for whole years, or months in other columns.
        months = [(i, _month_of(c)) for i, c in enumerate(row) if _month_of(c) and not c[0].isdigit()]
        if len(months) > 2:
            if any(cols[m - 1] != i for i, m in months):
                over = 2
            continue
        if not numbers and _other_heads(rows, r, end, split, yc):
            over = 1
            continue
        if over:
            if first and over > 1 and (year or len(numbers) > 1) and any(map(_numeric, row)):
                miss[r] = "under months in other columns"
            elif first and year and len(numbers) > 3 and int(year[1]) not in [x[0] for x in found]:
                miss[r] = "a year below other headings"
            continue
        if year:
            y = int(year[1])
        else:
            # The year is typed once, for the fund and its benchmark: a row without one belongs to the year above.
            if not split:
                few = sum(map(_numeric, row))
                if first and few > 5 and not _statistic(" ".join(c for c in row if not _numeric(c))):
                    miss[r] = "no year in the row"
                continue
            here, blank = filled(row), not _said(cell(row, yc))
            if not numbers and (not blank or len(here) < 6):
                continue
            low = label.lower()
            if _statistic(label) or label and not _MARKET.search(low) and _OTHER.search(low) and \
                    not _IS_RETURN.search(low):
                miss[r] = "figures about the record"
                continue
            prev = found[-1] if found else None
            like = filled(prev[5]) if prev else []
            gap = prev and row.line - rows[r - 1].line > 1 and label not in [x[3] for x in found]
            if not prev and blank:
                orphan = True                                  # the year stands below its rows, or nowhere
            if _statistic(next(filter(None, row), "")):
                miss[r] = "figures about the record"
                continue
            if not prev or gap or orphan or not (blank or not like or len(here) > 5 or here == like):
                if (blank or len(here) > 5) and not _OTHER_BLOCK.search(_title_above(rows, r, h + 1)):
                    miss[r] = "no year in the row"
                continue
            y = prev[0]
            if not (len(here) > 2 and here == like):
                carried[r] = "no year in the row" if blank or len(here) > 5 else ""
        if not split and len(row) < len(rows[h]):              # pasted with spaces: blank months collapsed
            cells = row[1:]
            cells = cells[:len(cells) - max(0, len(rows[h]) - 13)]
            at = [(row, i + 1) for i in range(len(cells))]
        else:
            cells, at = [cell(row, c) for c in cols], [(row, c) for c in cols]
        found.append((y, cells, at, label, r, row, _text_cells(row, yc, since, min(cols), hi, before) if split else {}))
    # A row without a year belongs to the year above when its name comes back under other years, or it fills exactly the
    # same months.
    for x in list(found):
        if x[4] in carried and not any(z[3] == x[3] and z[0] != x[0] for z in found):
            miss.update({x[4]: carried[x[4]]} if carried[x[4]] else {})
            found.remove(x)
    # Names before the years go down to the next one, unless that would give one name two rows for a year.
    if yc > since and len({(x[0], x[3]) for x in found}) < len(found):
        found = [(*x[:3], _row_name(x[5], yc, min(cols), split, [c for c in x[5][since:yc] if own(c)]), *x[4:6],
                  {k: (v, v) for k, (v, _) in x[6].items()}) for x in found]
    # Figures for whole years below the table: the same years again with one or two numbers each.
    full: dict[int, int] = {}
    out = []
    for x in found:
        n = sum(map(_said, x[1]))
        if not x[3] and full.get(x[0], 0) > max(5, n + 3) and n < 4:
            continue
        full[x[0]] = max(full.get(x[0], 0), n)
        out.append(x)
    return out


def _growth_of(table: Table, dated: list[tuple[int, _Loose]]) -> bool:
    """Do dated rows beside the table say the same: the value after each month, growing by the table's returns?"""
    if table.dates is None:
        return False
    own = table.frame.iloc[:, 0]
    scale = 100 if not table.signed and looks_percent(own.to_numpy(), 12) else 1
    by = {(d.year, d.month): x / scale for d, x in zip(table.dates, own)}
    value: dict[tuple[int, int], float] = {}
    places = 0
    for d, x in dated:
        n = [c for c in x.row[1:] if _numeric(c)]
        if len(n) == 1 and "%" not in n[0]:
            when = date(1970, 1, 1) + timedelta(days=d)
            value[when.year, when.month] = _clean_number(n[0])
            places = max(places, len(n[0].rpartition(".")[2]) if re.search(r"\.\d+$", n[0]) else 0)
    months = sorted(value)
    if len(months) < max(11, len(dated)) or any(not value[m] > 0 or m not in by for m in months):
        return False
    for a, b in zip(months, months[1:]):
        near = 2e-4 + 10 ** -places / min(value[a], value[b])
        if near >= 0.006 or abs(value[b] / value[a] - 1 - by[b]) >= near:
            return False
    return True


def _beside_table(rows: list[_Row], split: bool, t: _YearTable, last: date | None, loose: list[_Loose], table: Table
                  ) -> list[Left]:
    """What else the file holds beside this table: rows of returns that have no place in it, a second set of months,
    figures for whole years."""
    out: list[Left] = []

    def day(row):
        c = next(filter(None, row), "")
        if not _looks_like_date(c):
            return None
        d = _parse_day(c, False)
        return _parse_day(c, True) if d is None else d

    dated = [(d, x) for d, x in ((day(x.row), x) for x in loose) if d is not None]
    # A record of its own beside the table, or one more month below it. The dates of a table of losses come in no order.
    steps = [b[0] - a[0] for a, b in zip(dated, dated[1:])]
    run = len(dated) > 11 and (all(s > 0 for s in steps) or all(s < 0 for s in steps)) \
        and spacing_of([d for d, _ in dated])[0]
    if run:
        same = _growth_of(table, dated)
        out.append(Left(_row_text(dated[0][1].row), "the same record as a value for each month" if same else
                        "rows with dates, beside the table", dated[0][1].row.line, to=dated[-1][1].row.line,
                        stop=not same))
    for x in loose:
        d, some = day(x.row), [c for c in x.row if c]
        if run and d is not None:
            continue
        when = date(1970, 1, 1) + timedelta(days=d) if d is not None else None
        later = bool(when and last and (when.year, when.month) > (last.year, last.month) and len(some) > 1)
        if x.months or later:
            out.append(Left(_row_text(x.row), x.why or "a month outside the table", x.row.line, stop=True))
        elif not x.above and not (_TOTALS.match(some[0]) and not _numeric(some[0])
                                  and not re.fullmatch(r"\W*((net|gross|fund|returns?)\W*)+", some[0], re.IGNORECASE)):
            out.append(Left(_row_text(x.row), x.why or "outside the table", x.row.line))
    if not split or t.turned:
        return out
    inside, head = {c for s in t.sets for c in s} | {t.yc}, rows[t.h]
    for c in range(max(map(len, [head, *t.rows]))):
        got = [r for r in t.rows if c < len(r) and _numeric(r[c])]
        if c in inside or not got or c + 1 in [min(s) for s in t.sets] and all(_YEAR.match(r[c]) for r in got):
            continue
        name = head[c] if c < len(head) else ""
        if _month_of(name) and not name[0].isdigit():
            out.append(Left(name, "months of a second table without all twelve", at=c, stop=True))
            continue
        whole = percents = plain = 0
        for r in got:
            months = [v for v in (_clean_number(r[k]) for k in t.cols if k < len(r)) if v == v]
            total, year = math.prod(1 + v for v in months) - 1, _clean_number(r[c])
            whole += abs(total - year) < 0.006
            plain += abs(total - year) <= 0.02
            percents += abs(100 * math.prod(1 + v / 100 for v in months) - 100 - year) < 0.06
        # "0.04" in January and 1.38 for the year: only percents add up to that.
        if not table.signed and name and _TOTALS.match(name) and percents > max(1, 0.8 * len(got)) \
                and plain < 0.5 * len(got):
            table.fits = True
        if not (name and _TOTALS.match(name)) and whole <= len(got) / 2:
            cells = [r[c] for r in t.rows if c < len(r) and r[c] and not _BLANK.match(r[c])]
            if not _AUDITED.search(name) and not _yes_no(name, cells):
                out.append(Left(name, "figures beside the months", at=c))
    return out + [Left(head[c], "text beside the months", at=c) for c in t.mute]


def _table_notes(rows: list[_Row], split: bool, t: _YearTable, last: date | None, tables: list[_YearTable],
                 lines: list[str], euro: bool) -> list[str]:
    """What the file writes about the returns of this table: in its title and the names of its rows, beside and above
    its years, and in loose lines. The title of another table says nothing about it."""
    at, of, sign = [], [], []
    for y in sorted(t.years):
        for m, (v, where) in enumerate(zip(t.years[y], t.at[y]), 1):
            if not math.isnan(_clean_number(v, euro)) and not (last and (y, m) > (last.year, last.month)):
                at.append(f"{calendar.month_name[m]} {y}" if last else "")
                of.append(where and where[0])
                sign.append(where[0].marks.get(where[1]) if where else None)
    every, live = list(range(len(at))), any(_LIVE.search(n.text) and not _unreal(n.text) for n in t.notes)
    out, more, said = [], [], [n.text for n in t.notes if n.text]
    for n in t.notes:
        some = [i for i in every if any(of[i] is r for r in n.rows)]
        unreal = _unreal(n.text, live) if n.unreal is None else n.unreal
        out.append(n.says + (f" That is {_counted(some, at, 'returns')}." if (unreal or n.counted) and some else ""))

    def tell(where, text):
        if text not in said and (_unreal(text) or _model_fee(text)):
            said.append(text)
            more.append(f"{text!r} stands {where} {_counted(every, at, 'returns')}." if _titled(text) else
                        _loose_line(text))

    tell("above", t.over)
    for name in t.names:
        on = [r for r in t.rows if any(name in c for c in r)]
        if not _status(name) or not on or len(on) == len(t.rows):
            tell("beside", name)
        elif name not in said:                                 # quoted with its place: it says nothing about the others
            said.append(name)
            years = _spans([y for y in t.years if any(w and any(w[0] is r for r in on) for w in t.at[y])])
            first = len(on) == 1 and on[0] is t.rows[0]
            some = [i for i in every if any(of[i] is r for r in on)]
            out.append(f"{name!r} stands beside {years}{', the first row of the table.' if first else ' in the table.'}"
                       f" That is {_counted(some, at, 'returns')}.")
    top, alone = min(x.h for x in tables), all(x.h == t.h for x in tables)
    filled = [i for i, r in enumerate(rows) if any(r)]
    near = max((i for i in filled if i < top), default=-1)
    for i in filled:
        r = rows[i]
        whole = _line_text(r, lines) if split else " ".join(r)
        cells = [c for c in (r if split else [whole]) if _unreal(c) or _model_fee(c)]
        if not cells or any(c in said for c in cells) or not (_unreal(whole) or _model_fee(whole)) or any(
                map(_numeric, r)) and len(next(filter(None, r)).split()) < 4:
            continue
        if split and i == t.h:                                 # the heading of a column beside the months is no title
            tell("above", r[t.yc])
            continue
        if all(map(_titled, cells)):
            if i < top and alone or i == t.h:
                for c in cells:
                    tell("above", c)
                continue
            if i == near or i >= top and any(any(map(_numeric, rows[k])) for k in filled if k > i):
                continue                                       # the title of another table
        if whole in said:
            continue
        said.append(whole)
        m = _SIGN.match(whole)
        some = [k for k in every if m and sign[k] == m[1]]
        more += [f"the file puts a mark beside {_counted(some, at, 'returns')}.", f"the file says: {_stop(whole)}"] \
            if some else [_loose_line(whole)]
    return out + more


def _fund_table(rows: list[_Row], split: bool, path: str, column: str | None = None, first_month: str | None = None,
                lines: list[str] | None = None) -> Table | None:
    """Fund-style performance table: Year | Jan ... Dec | YTD. With several in one file, `column` is the title of the
    one to read. `first_month`: see _calendar_years."""
    found: list[tuple[str, Table, str]] = []
    loose: list[_Loose] = []
    short: list[Left] = []
    rows = _plain_heads(rows) if split else rows
    every_table = _year_tables(rows, split, loose)
    for t in every_table:
        _calendar_years(t, path, first_month)
        by_year = t.years
        every = [c for y in sorted(by_year) for c in by_year[y]]
        euro = _is_euro(every)
        percent, by = _one_unit(every, euro)
        values = {y: [_share(_clean_number(c, euro), 1 if "%" in c else by) for c in by_year[y]]
                  for y in sorted(by_year)}
        flat = [(y, m, v) for y, vs in values.items() for m, v in enumerate(vs, 1) if not math.isnan(v)]
        if len(flat) < 2:
            short += [Left(_row_text(r), "only one return under this name", r.line, stop=True) for r in t.rows
                      if any(map(_numeric, r))]
            continue
        name = t.title or f"table {len(found) + 1}"
        if any(name == other for other, *_ in found):
            name += f" ({len(found) + 1})"
        frame = pd.DataFrame({name: [v for _, _, v in flat]})
        signed = frozenset([name]) if percent else frozenset()
        twelve = all(len(vs) == 12 for vs in values.values())
        unread, marks = [], []
        for y, vs in values.items():
            for m, (c, v, at) in enumerate(zip(by_year[y], vs, t.at[y]), 1):
                if at and not math.isnan(v) and at[1] in at[0].marks:
                    marks.append((y, m))
                elif math.isnan(v) and _said(c) and (re.search(r"\d", c) or not (
                        twelve and _still_open(date(y, m, calendar.monthrange(y, m)[1]), 12))):
                    unread.append(Left(c, "not a number we can read", at[0].line, at=at[1], cell=twelve, stop=True))
        if not twelve:                                         # blanks collapsed: can't tell which months
            table = Table(frame, None, 0, [], signed, "asc")
        else:
            dates = pd.DatetimeIndex([f"{y}-{m:02d}-{calendar.monthrange(y, m)[1]}" for y, m, _ in flat])
            table = _ended(Table(frame.set_axis(dates, axis=0), dates, 0, [], signed, "asc", no_day=True), 12)
        last = table.dates[-1].date() if table.dates is not None else None
        table.unused = unread + _beside_table(rows, split, t, last, loose, table)
        table.notes += _table_notes(rows, split, t, last if twelve else None, every_table, lines or [], euro)
        table.marked = {name: [f"{date(y, m, 1):%B %Y}" for y, m in marks
                               if not last or (y, m) <= (last.year, last.month)]}
        first = next(c for c in every if not math.isnan(_clean_number(c, euro)))
        found.append((name, table, f"{name!r}, {min(by_year)} to {max(by_year)}, first entry {first}"))
    if not found:
        return None
    for _, table, _ in found:
        table.unused += [u for u in short if u.line not in [x.line for x in table.unused]]
    if len(found) == 1:
        name, table, _ = found[0]
        if column is None or column.strip().lower() != name.lower():
            plain = "year-by-month table"
            table.frame = table.frame.rename(columns={name: plain})
            table.signed = frozenset([plain]) if table.signed else table.signed
            table.marked = {plain: table.marked[name]}
        return table
    for name, table, _ in found:
        if column is not None and column.strip().lower() == name.lower():
            return table
    raise SystemExit(f"{path} has {len(found)} tables of monthly returns:\n  " + "\n  ".join(t for *_, t in found)
                     + "\nChoose your own returns after fees with --column and the name of the table"
                     + _example([name for name, *_ in found]) + ".")


def _example(names: list[str]) -> str:
    """Such as --column 'Net': only when one of the names says that it is net of fees."""
    net = [n for n in names if _is_net(n.lower())]
    return f", such as --column {net[0]!r}" if len(net) == 1 else ""


def _closing(days: list[date], ppy: int | None) -> list[date]:
    """The day that says whether each period has ended: for months, the end of the month the date stands for. A return
    may be dated a day or three late, or before the first of the next month, because that day was a weekend: the file's
    other dates show the habit. The website and the server use the same rule (monthsOf in web/ingest.js)."""
    if ppy != 12:
        return days
    month = [12 * d.year + d.month - 1 for d in days]
    start = [d.day < 4 for d in days]
    end = [d.day > calendar.monthrange(d.year, d.month)[1] - 3 for d in days]
    if any(start) and any(end) and sum(start) + sum(end) >= 0.8 * len(days):
        closes = sum(end) >= 0.1 * (sum(start) + sum(end))
        month = [m - closes if s else m + 1 - closes if e else m for m, s, e in zip(month, start, end)]
    return [date(m // 12, m % 12 + 1, calendar.monthrange(m // 12, m % 12 + 1)[1]) for m in month]


def _still_open(day: date, ppy: int, today: date | None = None) -> bool:
    """Is the period this date stands for still running? A month or quarter has ended on its last weekday. A week dated
    Monday runs to its Friday, and one dated Sunday ends that day. The website and the server use the same rule."""
    today = today or datetime.now(timezone.utc).date()
    if ppy == 252:
        return day > today + timedelta(days=1)
    if ppy == 52:
        end = day + timedelta(days={0: 4, 5: -1}.get(day.weekday(), 0))
    else:
        m = day.month + (2 if ppy == 4 and day.day == 1 and day.month % 3 == 1 else 0)
        end = date(day.year, m, calendar.monthrange(day.year, m)[1])
        while end.weekday() > 4:
            end -= timedelta(days=1)
    return today < end


def _ended(table: Table, ppy: int | None) -> Table:
    """Without the last row if its month, week or quarter hasn't ended, and a note that says so."""
    if table.dates is None or ppy not in (52, 12, 4) or len(table.dates) < 3:
        return table
    before, last = _closing([d.date() for d in table.dates], ppy)[-2:]
    if _still_open(last, ppy) and not _still_open(before, ppy):
        table.frame, table.dates = table.frame.iloc[:-1], table.dates[:-1]
        name = f"the week of {last:%Y-%m-%d}" if ppy == 52 else f"{'the quarter of ' * (ppy == 4)}{last:%B %Y}"
        table.notes.append(f"left out {name}, because it hasn't ended yet.")
    return table


def _hidden_days(cols: list[list[str]], header: list[str] | None) -> tuple[list[int], list[str] | dict] | None:
    """Dates that don't look like dates: Excel day numbers, Unix timestamps, Year and Month columns.
    Returns (the columns used, one date string per row, or for each column of day numbers its own)."""
    if not header or len(cols) < 2:
        return None

    rows = list(zip(*cols))

    def most(cells, ok):      # notes and figures below the record, and lines without a number, say nothing about dates
        fits = [bool(ok(v)) for v in cells]
        if not any(fits):
            return False
        w = [f for k, f in enumerate(fits[:len(fits) - fits[::-1].index(True)])
             if any(_is_number(c) and c != cells[k] for c in rows[k])]
        return len(w) > 1 and sum(w) / len(w) > 0.8 and sum(fits) > 0.4 * len(fits)

    def find(name):
        shape = re.compile(name + (r"( ?(no\.?|num|number))?" if "day" not in name and "year|" not in name else ""))
        return next((i for i, h in enumerate(header) if shape.fullmatch(h.strip())), -1)

    def numbers(c):
        found = [re.fullmatch(r"[mqwp]?\s*(\d{1,3})", v.strip(), re.IGNORECASE) for v in cols[c]]
        return [int(m[1]) if m else None for m in found]

    def top(v):
        return max((x for x in v if x is not None), default=0)

    year = find(r"(fiscal |calendar )?(year|yr|yyyy)")
    month, quarter = find(r"(month|mon|mo|mm|mth)( name)?"), find(r"(quarter|qtr|q)")
    week, period = find(r"(iso )?(week|wk|ww)( of year)?"), find(r"(period|per)")
    day = find(r"(day|dd|dom)( of (the )?(month|year))?")
    if year >= 0 and most(cols[year], lambda v: re.fullmatch(r"(19|20)\d{2}", v)):
        ys = cols[year]

        def part(c, mark):
            return [year, c], [f"{y}{mark}{x}" if x is not None else "" for y, x in zip(ys, numbers(c))]

        if period >= 0 and month < 0 and quarter < 0 and week < 0:
            most_seen = top(numbers(period))
            if most_seen > 12:
                week = period
            elif most_seen > 4:
                month = period
            else:
                quarter = period
        if month >= 0:
            ms = [_month_of(re.sub(r"^m(?=\d)", "", v, flags=re.IGNORECASE)) for v in cols[month]]
            ds = numbers(day) if day >= 0 else None
            if ds and most(ds, lambda x: x is not None and 1 <= x <= 31):
                return [year, month, day], [f"{y}-{m}-{'' if d is None else d}" if m else ""
                                            for y, m, d in zip(ys, ms, ds)]
            return [year, month], [f"{y}-{m}" if m else "" for y, m in zip(ys, ms)]
        if week >= 0:
            return part(week, "W")
        if quarter >= 0:
            return part(quarter, "Q")
        if day >= 0 and top(numbers(day)) > 31:
            return [year, day], [f"{date(int(y), 1, 1) + timedelta(days=x - 1)}" if x and x <= 366 else ""
                                 for y, x in zip(ys, numbers(day))]
        return [year], [f"{y}-01" for y in ys]
    every = {}
    for c, h in enumerate(header):
        if not re.search(r"date|time|\bday\b|\bts\b", h) or _column_rank(h) < 9:
            continue
        for lo, hi, unit, origin in ((2e4, 8e4, "D", "1899-12-30"), (3e8, 4e9, "s", "unix"),
                                     (3e11, 4e12, "ms", "unix")):
            def ok(s, lo=lo, hi=hi):
                return bool(re.fullmatch(r"\d+(\.\d+)?", s)) and lo <= float(s) < hi
            if most(cols[c], ok):
                every[c] = [f"{pd.to_datetime(float(s), unit=unit, origin=origin):%Y-%m-%d}" if ok(s) else ""
                            for s in cols[c]]
                break
    return (list(every), every) if every else None


# A heading that can only mean a date. Its column is never a return, and a file that has one but no dates we can use
# says so.
_DATE_HEAD = re.compile(
    r"\W*((as of|trade|trading|value|valuation|pricing|price|nav|settle(ment)?|effective|reporting|report|performance|"
    r"month|period|quarter|week|year|fiscal|calendar|start|end|begin(ning)?|close|exit|transaction|posting|record|"
    r"ending|iso)\W+)*(dates?|datum|datetime|month|mth|period|week|wk|day|time|timestamp|year|yr|quarter|qtr|"
    r"yyyymm(dd)?|yearmonth|yearmo|caldt)(\W*(end(ing|ed)?|no\.?|num|number|#|of (the )?(month|year)))*\W*")
_SAYS_DATE = re.compile(r"\b(dates?|months?|period|days?|week|quarter|year|time)\b")
_DECIMAL = re.compile(r"\bdecimals?\b|\bfraction")
_BPS = re.compile(r"\bbps?\b|basis points?")


# Several columns of dates: which one holds the day a return ends? The numbers decide, or the person. A heading may only
# suggest the first choice, and a heading that speaks against the numbers means a question.
_CLOSES = re.compile(r"exit|clos|\bend(ing)?\b|end ?dates?\b|\bto\b|through|\bthru\b")
_OPENS = re.compile(r"begin|start|from|prior|prev|open|since|first|last")
_PLAIN_DAY = re.compile(
    r"\W*((as of|month|quarter|period|week|year|valuation|value|pricing|price|nav|performance|returns?|reporting)\W*)*"
    r"(dates?|end(ing|ed)?( date)?|day|month|datum)\W*")
_ELSE_DAY = re.compile(r"next|settl|publi|report|paid|\bpay|post|\bdue\b|print|creat|updat|receiv|entered|expir|matur")


class _Dated(NamedTuple):
    """How one of several columns of dates was chosen. `how`: 'later' (one period after another), 'same' (each says the
    same), 'named' (an end by its heading that never comes before the others), 'chosen', 'only', or '': ask."""
    at: int
    how: str
    cols: list[tuple[int, list[str]]]


class _Found(NamedTuple):
    """The columns dates take up, one date string per row or None, what is wrong when a heading promises dates that
    can't be used, and which of several columns it is."""
    used: list[int]
    raw: list[str] | None
    unread: str
    of: _Dated | None = None


def _ends_at(a: list[int | None], b: list[int | None]) -> bool:
    """Does each stretch from a to b end where the next begins? Then b is its end: the same column moved by one row, or
    the start and the end of each period."""
    to: dict[int, int] = {}
    both = [(x, y) for x, y in zip(a, b) if x is not None and y is not None]
    clash = sum(to.setdefault(x, y) != y for x, y in both)
    line = sorted(to.items())
    if len(line) < 3 or clash > 0.02 * len(both):
        return False
    over = sum(y < x or y > after for (x, y), (after, _) in zip(line, [*line[1:], (math.inf, 0)]))
    # Nothing between them but a weekend or a holiday.
    near = sum(y <= after and after - y <= 8 and not any(trading_day(d) for d in range(y + 1, after))
               for (_, y), (after, _) in zip(line, line[1:]))
    return over <= 0.02 * len(line) and near >= 0.8 * (len(line) - 1) and sum(y > x for x, y in line) > len(line) / 2


def _end_dates(cols: list[tuple[int, list[str]]], head: list[str]) -> _Dated:
    """Which of these columns holds the day a return ends."""
    days = {c: _read_days([v if _is_date(v) else "" for v in v_])[0] for c, v_ in cols}
    coarse = {c: all(_NO_DAY.match(v.strip()) for v in v_ if _is_date(v)) for c, v_ in cols}
    count = {c: len({d for d in v if d is not None}) for c, v in days.items()}
    most = max(count.values())
    # The quarter of each month, or the day the fund began, isn't the day of a return.
    some = [c for c, _ in cols if count[c] >= 0.5 * most and (count[c] > 1 or most < 2)]
    monthly = spacing_of(list({d for d in days[some[0]] if d is not None}))[0] == 12

    def both(a, b, ok):
        pairs = [(x, y) for x, y in zip(days[a], days[b]) if x is not None and y is not None]
        return len(pairs) > 2 and sum(ok(x, y) for x, y in pairs) >= 0.98 * len(pairs)

    def month(d):
        return (date(1970, 1, 1) + timedelta(days=d)).strftime("%Y-%m")

    def same(a, b):
        loose = monthly or coarse[a] or coarse[b]
        return both(a, b, lambda x, y: x == y or loose and month(x) == month(y))

    first = next((c for c in some if _CLOSES.search(head[c])), some[0])
    some = [c for c in some if not coarse[c] or not any(not coarse[x] and same(c, x) for x in some)]
    if len(some) == 1:
        return _Dated(some[0], "same", cols)
    ends = {(a, b): _ends_at(days[a], days[b]) for a in some for b in some if a != b}
    end = [b for b in some if all(a == b or ends[a, b] or same(a, b) for a in some)]
    last = next((b for b in end if not any(x != b and ends[b, x] for x in end)), None)
    if last is not None:
        before = [a for a in some if a != last and ends[a, last]]
        if not before:
            return _Dated(last, "same", cols)
        against = _ELSE_DAY.search(head[last]) or not _PLAIN_DAY.fullmatch(head[last]) and not _CLOSES.search(
            head[last]) and any(_PLAIN_DAY.fullmatch(head[a]) and not _OPENS.search(head[a]) for a in before)
        return _Dated(last, "later", cols) if not against or all(same(a, last) for a in before) else _Dated(
            first, "", cols)
    if _CLOSES.search(head[first]) and all(a == first or not _CLOSES.search(head[a]) and both(
            a, first, lambda x, y: y >= x) for a in some):
        return _Dated(first, "named", cols)
    return _Dated(first, "", cols)


def _find_dates(cols: list[list[str]], filled: list[list[str]], header: list[str] | None, when: int | None = None
                ) -> _Found:
    """Where the dates are. A trade's result belongs to the day it closed. `when`: the column the person chose."""
    if len(cols) < 2:
        return _Found([], None, "")
    head = (header or []) + [""] * (len(cols) - len(header or []))
    used, every = [], []

    def choose(some):
        if len(some) < 2:
            return _Dated(some[0][0], "only", some)
        return _Dated(when, "chosen", some) if when in [c for c, _ in some] else _end_dates(some, head)

    for i, col in enumerate(cols):
        cells = _date_cells(col)
        said, there = [c for c in cells if not _BLANK.match(c)], list(map(_is_date, cells))
        if not any(there):
            continue
        # Notes and figures below the last date say nothing about the column.
        top = sum(not _BLANK.match(c) for c in cells[:len(cells) - there[::-1].index(True)])
        if sum(there) <= 0.8 * top or sum(there) <= 0.4 * len(said):
            continue
        whole = bool(header) and all(re.fullmatch("[0-9]+", v) for v in filled[i])
        says = bool(_SAYS_DATE.search(head[i])) and not re.search(r"number of|\$", head[i])
        if whole and not says:
            v = [int(x) for x in filled[i]]
            rises = len(v) > 3 and v in (sorted(set(v)), sorted(set(v), reverse=True))
            says = rises and all(len(x) == 8 for x in filled[i])
            if not rises and (_CODE.match(head[i]) or _NAMED.search(head[i])):
                continue                                       # an account 20190131 is no day
        if _column_rank(head[i]) < 9 and not _DATE_HEAD.fullmatch(head[i]) and not (whole and says) and all(
                map(_is_number, filled[i])):
            continue                                           # a balance of 201,801 is not January 2018
        used.append(i)
        every.append((i, cells))
    if every:
        of = choose(every)
        return _Found(used, dict(every)[of.at], "", of)
    hidden = _hidden_days(cols, header)
    if hidden and isinstance(hidden[1], dict):
        of = choose(list(hidden[1].items()))
        return _Found(hidden[0], hidden[1][of.at], "", of)
    if hidden:
        return _Found(hidden[0], hidden[1], "")
    unread = ""
    for i, h in enumerate(header or []):
        strict, v = bool(_DATE_HEAD.fullmatch(h)), filled[i]
        if strict:
            used.append(i)
        if unread or len(v) <= 0.5 * len(cols[i]) or _column_rank(h) < 9:
            continue
        if strict or re.search(r"\b(date|month|period|week|day|year|quarter|datum)\b", h) \
                and sum(map(_is_number, v)) < 0.2 * len(v):
            unread = f"The dates in the column {h!r} could not be read (the first is {v[0]!r})."
    return _Found([] if len(used) == len(cols) else used, None, unread)


_OPENING = re.compile(r"(entry|open|in)( (long|short|buy|sell|trade|position))?$", re.IGNORECASE)
_CLOSING = re.compile(r"(exit|close|out|in/out)( (long|short|buy|sell|trade|position))?$", re.IGNORECASE)
_TRADE_WORDS = re.compile(r"#|\b(trades?|deals?|ticket|order|symbol|ticker|instrument|market|asset|contracts?|price|"
                          r"qty|quantity|lots?|size|shares|volume|commission|swap|type|p ?& ?l|pnl|profit)\b")
_CASH_MOVE = re.compile(r"(?:balance|credit|deposit|withdrawal)\b", re.IGNORECASE)
_TRADE_HEADER = re.compile(r"(trade ?(#|no\.?|num|number)|ticket|deal|exit (time|price|date)|close (time|price))$")


def _one_per_period(days: list[int | None]) -> bool:
    """One row for each day, week, month or quarter, hardly any left out: a record of returns, not a list of trades."""
    d, ppy = [x for x in days if x is not None], spacing_of(days)[0]
    return bool(ppy) and len(d) >= 0.9 * len(days) and len(set(d)) == len(d) and (
        max(d) - min(d)) / 365.25 * (261 if ppy == 252 else ppy) < 1.3 * len(d)


def _result_rows(data: list[list[str]], header: list[str] | None) -> tuple[list[list[str]], bool]:
    """(rows that are results, is this a trade list?). TradingView repeats the profit on the entry row, and
    MetaTrader books deposits in the Profit column."""
    trades = any(_TRADE_HEADER.match(h) for h in header or [])

    def paired():
        raw = _dates_of(data, header)      # a signal beside each month's return opens and closes nothing
        return (not header or any(map(_TRADE_WORDS.search, header))) and not (
            raw and _one_per_period(_read_days(raw)[0]))

    for col in zip(*data):
        opening, closing = [bool(_OPENING.match(v)) for v in col], [bool(_CLOSING.match(v)) for v in col]
        cash = [bool(_CASH_MOVE.match(v)) for v in col]
        if any(opening) and any(closing) and sum(opening) + sum(closing) > 0.8 * len(data) and paired():
            return [r for r, o, c in zip(data, opening, cash) if not o and not c], True
        if 0 < sum(cash) < len(data) / 2 and any(re.match(r"(?:buy|sell|long|short)\b", v, re.IGNORECASE) for v in col):
            return [r for r, c in zip(data, cash) if not c], trades
    return data, trades


def _by_weekday(frame: pd.DataFrame, dates: pd.DatetimeIndex) -> pd.DataFrame:
    """One row per weekday: results add up (no row = 0), balances keep the last value. Weekends move to Monday."""
    day = dates + pd.to_timedelta(np.where(dates.day_of_week >= 5, 7 - dates.day_of_week, 0), unit="D")
    every = pd.bdate_range(day.min(), day.max())
    out = {}
    for c in frame.columns:
        if basis_of(c) in ("cum", "cumpnl") or kind_of(frame[c].dropna().to_numpy()) in ("levels", "total"):
            out[c] = frame[c].groupby(day).last().reindex(every).ffill()
        else:
            out[c] = frame[c].groupby(day).sum().reindex(every, fill_value=0.0)
    return pd.DataFrame(out)


def basis_of(name: object) -> str | None:
    """Does a heading say the column is a running total? 'cum' since the start, 'cumpnl' the same in money, 'ytd', 'qtd'
    or 'mtd' for the year, quarter or month so far. Only a month-end 'mtd' figure is a period's own return."""
    s = re.sub(r"[_-]", " ", str(name).lower())
    if re.search(r"cumul|\bcum\b|inception|\bitd\b|\brunning\b", s):
        money = re.search(r"pnl|p ?& ?l|p/l|profit", s) and not re.search(r"%|percent|pct|return", s)
        return "cumpnl" if money else "cum"
    for basis, words in (("ytd", "year"), ("qtd", "quarter"), ("mtd", "month")):
        if re.search(rf"\b{basis}\b|{words} to date", s):
            return basis
    return None


# These words only sort the columns and pick the one we suggest. They never leave a column out: no list of words is ever
# complete. Benchmarks, rates, and returns measured against one are never suggested.
_MARKET = re.compile(
    r"bench|s ?& ?p|\bspx?\b|\bspy\b|nasdaq|\bqqq\b|msci|russell|\bindex\b|risk ?free|\brf\b|bloomberg|barclays|"
    r"aggregate|\bagg\b|\bblend|\bacwi\b|\beafe\b|ftse|\bdow\b|\bdjia\b|\bvix\b|stoxx|nikkei|topix|\bdax\b|"
    r"hang seng|wilshire|\bcrsp\b|t ?bills?\b|libor|\bsofr\b|\b(iwm|vti|voo|ivv|bnd|eem|efa|tlt)\b|\d\d ?/ ?\d\d\b|"
    r"\bexcess\b|\b(active|relative) (return|performance)|\bvs\b|\bversus\b|buy ?(and|&|n) ?hold")
# What else stands beside a strategy: accounts and assets, risk figures, the rest of a price or trade list. A heading
# that says it is a return is one.
_OTHER = re.compile(
    r"\balpha\b|\bbeta\b|cumul|\bcum\b|\bytd\b|\bitd\b|draw ?down|\bdd\b|volume|factor|\btrades?\b|\bcount\b|"
    r"quantity|\bqty\b|\bfees?\b|commission|\bswap\b|treasur|\baccounts\b|\bassets\b|\baum\b|\bflows?\b|"
    r"deposits?\b|withdraw|contribut|dispersion|std\b|deviation|volatil|sharpe|\bweight|exposure|turnover|"
    r"leverage|\bshares?\b|\bunits?\b|\blots?\b|\btax|dividend|^(open|high|low)( price)?$|\border\b|ticket|"
    r"\bs ?/ ?l\b|\bt ?/ ?p\b|\bstop\b|\btarget\b|\bmae\b|\bmfe\b|run ?up|duration|\bbars\b|\bwin ?rate|"
    r"\brolling\b")
_FEES = r"( all| advisory| management)* fees?"
_END = r"( of" + _FEES + r")?( ?\(?%\)?)?$"
_IS_RETURN = re.compile(r"returns?\b|\brets?\b|\btwrr?\b|time[ -]weighted|performance(?! fee)|\bnav\b|"
                        r"\b(net|gross)" + _END)
_NO_RETURN = re.compile(r"asset|liq|flow|exposure|position|income|worth|value|p ?& ?l|pnl|profit|contribut|sales|"
                        r"dividend|addition|withdraw|deposit|transfer")
_BENCHMARK = re.compile(
    r"(the )?(bench(mark)?|index|market|risk ?free|rf|s ?& ?p( ?500)?|sp ?500|nasdaq([ -]?100| composite)?|"
    r"(msci )?(acwi|eafe)|msci( all country)? (world|em|emerging markets|usa)|russell ?[123],?000|"
    r"dow( jones)?( industrial average)?|djia|ftse ?(100|all[ -]share)|"
    r"(bloomberg )?(barclays )?(us )?agg(regate)?( bond)?|t[ -]?bills?|vix|spx|spy|qqq)"
    r"( index)?( (total|net|price))?( (return|ret)s?| tr| %| \(%\))*")


def _beside(name: str) -> bool:
    plain = re.sub(r"\b(net|gross|after|before)( of)?" + _FEES + r"\b", r"\1", name)
    return bool(_MARKET.search(name) or _BENCHMARK.fullmatch(name.strip())
                or _OTHER.search(plain) and not _IS_RETURN.search(name))


def _is_net(name: str) -> bool:
    """"Net", "Composite Net", "Dividend Growth Net": what clients earned. Not net assets, net flows or net profit in
    money."""
    net = re.search(r"\bnet" + _END, name) or (re.search(r"\bnet\b|after" + _FEES, name)
                                               and not _NO_RETURN.search(name))
    return bool(net) and not basis_of(name) and not _beside(name)


def _column_rank(name: str) -> float:
    """Lower is better. Periodic returns beat profit amounts, which beat balances and prices."""
    if not name:
        return 9.0
    basis, other = basis_of(name), _beside(name)
    if basis == "mtd":
        return 3.7
    if _is_net(name):
        return 1.3 if re.search(r"%|percent|pct", name) else 1.5
    if not other and basis:
        return 22.0
    if re.search(r"\b(advisory|management|performance|incentive|manager|custody|total) fees?$", name) and not re.search(
            r"\b(of|after|before|less)\b", name) or re.search(
                r"^gross (loss|profit)(es|s)?$|% ?(profitable|winning|winners|wins)", name):
        return 20.0                        # what was charged, and half of a profit
    if not other and re.search(r"total return", name):
        return 3.5                         # often the total since the start, so a daily or monthly column wins
    if not other and re.search(r"\b(price|income|principal|capital) returns?\b", name):
        return 3.6                         # a part of the whole
    ret = re.search(r"return|\brets?\b|performance|\btwrr?\b|time[ -]weighted", name)
    pct = re.search(r"%|percent|pct|\bchange\b|\bchg\b|\bgain", name)
    rank = (2 if ret else 3 if pct else 4 if re.search(r"pnl|p ?& ?l|p/l|profit", name)
            else 5 if re.search(r"adj.*close", name)
            else 6 if re.search(r"equity|balance|\bnav\b|net asset value|net liq|account value|total value", name)
            else 7 if re.search(r"\bclose\b|\bprice\b", name) else 9.0)
    if rank == 9 and re.search(r"\bgross\b|before" + _FEES, name) and not _NO_RETURN.search(name):
        rank = 2.7
    if rank == 9:
        own = re.search(r"\bstrateg|\bfund\b|portfolio|composite|\bmodel\b", name)
        return 20.0 if other else 8.5 if own else 9.0
    net = re.search(r"\bnet|after fee", name)
    rank = rank - (0.5 if net else 0) - (0.2 if ret and pct else 0)
    return rank + 20 if other and not re.search(r"account|adj.*close", name) else rank


@dataclass
class Guess:
    column: str
    ask: bool                        # more than one column of numbers
    clear: bool                      # the guess is good enough to suggest
    plain: bool                      # it is plainly the strategy's net return and the others plainly aren't a strategy


_OF_RETURN = set("my the daily weekly monthly quarterly strategy portfolio fund composite model account time weighted "
                 "net of after all advisory management fee fees return returns ret rets performance twr twrr pct "
                 "percent %".split())
_OWNER = set("account portfolio fund strategy composite model starting beginning ending end closing opening total "
             "market of net adj adjusted $ usd daily weekly monthly".split())
_BALANCE = set("value balance equity nav".split())
_AMOUNT = _BALANCE | set("assets aum cash volume vol qty quantity open high low close price drawdown dd accounts "
                         "deposits withdrawals flows contributions number p l pnl profit loss exposure turnover "
                         "sharpe positions holdings".split())
_TO_DATE = set("cumulative cum ytd qtd mtd itd inception since to date year month quarter".split())
_OF_TRADE = set("entry exit time commission commissions fee fees clearing exchange ip nfa swap tax taxes mae mfe etd "
                "bars duration run up runup % trade trades no order id ticket deal position size lots contracts shares "
                "stop take target s t p l tp sl cum cumulative net profit pnl".split())


def _says_net_return(name: str) -> bool:
    words = re.findall(r"[a-z$%]+", name)
    if not words or not set(words) <= _OF_RETURN or basis_of(name) or \
            any(w.startswith("fee") for w in words) and not {"of", "after"} & set(words):
        return False
    return bool(re.search(r"return|\brets?\b|performance|\btwrr?\b|\bnet" + _END + "|after" + _FEES, name))


def _no_strategy(name: str, best: str, trades: bool) -> bool:
    """Does every word of this heading say that it isn't a strategy's own return? One other word ("Lakeside Core
    Equity") may be a strategy's name. `best`: the heading we would suggest. `trades`: a list of trades, where costs,
    prices and running totals stand beside each result."""
    words = set(re.findall(r"[a-z$%]+", name))
    if not words:
        return False
    if _BENCHMARK.fullmatch(name.strip()) or re.fullmatch(r"(excess|active|relative)( net| gross)? returns?", name):
        return True
    if basis_of(name) and words <= _OF_RETURN | _TO_DATE:
        return True
    if {"gross", "before"} & words and _is_net(best) and (
            words <= _OF_RETURN | {"gross", "before"} or name.replace("gross", "net", 1) == best):
        return True
    if trades:
        return words <= _OWNER | _AMOUNT | _OF_TRADE and (_column_rank(name) >= 5 or basis_of(name) is not None)
    # "Policy Return" beside "NAV": the balance may be all the file has of the strategy
    if words & _BALANCE and not set(re.findall(r"[a-z$%]+", best)) <= _OF_RETURN | {"total"}:
        return False
    return words <= _OWNER | _AMOUNT and bool(words & _AMOUNT) and not {"value", "equity"} <= words


_CURRENCY = re.compile(r"\b(usd|eur|gbp|chf|cad|aud|jpy|sgd|hkd|nzd|sek|nok|dkk)\b")


def strategy_column(names: list[str], trades: bool = False) -> Guess:
    """Which of these headings is the strategy? The website asks whenever `ask` is set; nothing here can."""
    low = [str(n).lower().replace("_", " ") for n in names]
    money = [_CURRENCY.findall(n) for n in low]
    if money[0] and all(m == money[0] for m in money):      # "USD Gross", "USD Net": all in one currency
        low = [_CURRENCY.sub("", n).strip(" ()-") for n in low]
    adjusted = any(re.search(r"adj.*close", n) for n in low)
    rank = [_column_rank(n) + (20 if adjusted and n == "close" else 0) for n in low]
    best = min(rank)
    at = rank.index(best) if best < 9 else max(i for i, r in enumerate(rank) if r == best)
    it, once = low[at], rank.count(best) == 1
    alone = once and all(_no_strategy(n, it, trades) for i, n in enumerate(low) if i != at)
    clear = alone and bool(best < 8 and _IS_RETURN.search(it) and not _beside(it) and basis_of(it) != "cum"
                           or best < 4 and _is_net(it) or trades and best < 5)
    return Guess(names[at], len(names) > 1, clear, len(names) == 1 or clear and _says_net_return(it))


def _table_hint(names: list[str], first: list[str]) -> str:
    """Months across the top, in a form we can't place: how to write the table."""
    across = sum(not re.fullmatch(r"\d{1,2}", n) and bool(_month_of(n) or _looks_like_date(n) and
                                                          _parse_day(n, False) is not None) for n in names)
    if across > 13:
        return _ACROSS
    if across > 9:
        return ("this looks like a table with a row for each year and a column for each month, but there is no telling "
                "which years or months they are. Write each year as 2019 and each month as Jan.")
    quarter = r"\W*({0}q|q{0}|{1} (quarter|qtr))\W*"
    if len(list(filter(_YEAR.match, first))) > 1 and all(any(re.fullmatch(quarter.format(q, nth), n, re.IGNORECASE)
                                                             for n in names) for q, nth in
                                                         enumerate(("1st", "2nd", "3rd", "4th"), 1)):
        return ("this looks like a table with a row for each year and a column for each quarter. Put the quarters in "
                "one column, such as 2019 Q1, and the returns beside them, one row for each quarter.")
    years = r"\W*(fy|cy|ye|(fiscal|calendar) year|year)\W*(19|20)?\d{2}\W*"
    if len(names) > 1 and all(re.fullmatch(years, n, re.IGNORECASE) for n in names) and sum(map(bool, map(
            _month_of, first))) > 9:
        return ("this looks like a table with a column for each year and a row for each month, but there is no telling "
                "which years they are. Write each year as 2019.")
    return ""


def _list_notes(rows: list[_Row], above: list[_Row], names: list[str] | None, every: list[_Row], used: list[_Row],
                col: int, when: list[int], raw: list[str] | None, last: date | None, of: str, split: bool,
                lines: list[str], fact: int | None = None) -> tuple[list[str], list[str], set[int]]:
    """What a list writes about the returns that are used: in the cells beside them, in a line above some of them, in
    the title and the heading of their column, with a mark. Then its loose lines, and the columns that were quoted.
    Words in other columns' headings and above other rows say nothing about them. `every`: all rows of the record.
    `used`: those with a return in column `col`. `when`: the columns of the dates. `last`: the last day that is kept."""
    days = _read_days(raw)[0] if raw else []
    at: list = [r.line for r in used]
    if days and None not in days:
        month = spacing_of(days)[0] in (12, 4) or all(map(_NO_DAY.match, raw))
        order = [i for _, i in sorted(zip(days, range(len(days)))) if not last or not month or
                 date(1970, 1, 1) + timedelta(days=days[i]) <= _month_end(last.year, last.month)]
        used = [used[i] for i in order]
        dates = [date(1970, 1, 1) + timedelta(days=days[i]) for i in order]
        at = [f"{calendar.month_name[d.month]}{'' if month else f' {d.day},'} {d.year}" for d in dates]
    out: list[str] = []
    loose: list[str] = []
    said: set[str] = set()
    quoted: set[int] = set()

    def clean(c):
        return "" if _BLANK.match(c) else re.sub("\\s*[*\u2020\u2021]+$", "", c)

    def cell(r, c):
        return clean(r[c]) if c < len(r) else ""

    def tell(begin, hits, rest=""):
        k = [i for i, hit in enumerate(hits) if hit]
        if k:
            more = f", and {rest} the other {len(used) - len(k):,}" if rest and len(k) < len(used) else ""
            out.append(f"{begin} {_counted(k, at, of)}{more}.")
        return bool(k)

    # The lines of text between the rows: each stands above the rows that come next.
    under: dict[int, list[tuple[str, int, str]]] = {}
    texts: list[tuple[str, int, str]] = []
    over: list[tuple[str, int, str]] = []
    opened = False
    for r in rows[len(above) + bool(names):]:
        some = [c for c in r if c]
        if not some or getattr(r, "figure", False):
            continue
        if any(map(_numeric, r)) and len(some[0].split()) < 4 or any(map(_looks_like_date, some)):
            opened, under[id(r)] = True, over
            continue
        line = _line_text(r, lines) if split else " ".join(r), len(some), cell(r, col) if len(some) > 1 else ""
        over = [line] if opened else [*over, line]
        opened = False
        texts.append(line)
    heads = {id(x) for o in under.values() for x in o}
    mine = [under.get(id(r), []) for r in used]
    codes: dict[str, str] = {}
    for text, *_ in texts:
        m = re.match("\\W*([a-z]{1,3})\\W*(=|:|-|\u2013|means|denotes|indicates|is)\\W*(.+)$", text, re.IGNORECASE)
        if m and _unreal(m[3]) and m[1].lower() not in ("a", "an", "the", "no", "all"):
            codes[m[1].lower()] = text

    for c in range(max(map(len, every))):
        if c == col or c in when:
            continue
        h = names[c] if names and c < len(names) else ""
        full = [v for v in (cell(r, c) for r in every) if v]
        bad, good = _unreal(h), bool(_LIVE.search(h))
        both = good and bool(_UNREAL.search(h))
        if not full or sum(map(_numeric, full)) > 0.5 * len(full) and not _yes_no(h, full):
            continue
        v, live = [cell(r, c) for r in used], any(_LIVE.search(x) and not _unreal(x) for x in full)
        first = _UNREAL.search(h)[0][0].lower() if _UNREAL.search(h) else ""
        short = bad or both or all(len(x) < 4 for x in full)

        def says(x, h=h, bad=bad, good=good, both=both, live=live, first=first, short=short):
            w = re.sub(r"\W", "", x).lower()
            return bool(x) and bool(
                _unreal(x, live) or bad and not both and _YES.match(x) or good and not both and _NO.match(x)
                or (bad or both) and w == first and not _NO.match(x) or w in codes and short)

        # Typed once, above the rows it is for: "Backtest", blanks, "Live", blanks.
        if v and v[0] and live and "" in v and any(map(says, v)) and not any(a and b for a, b in zip(v, v[1:])):
            now, down = "", []
            for x in v:
                now = x or now
                down.append(now)
            v = down
        column = f"the column {h!r} says " if h else "a column without a heading says "
        kinds = list(dict.fromkeys(x for x in v if says(x)))
        on = [x for x in v if x]
        fees = list(dict.fromkeys(x for x in v if c != fact and _model_fee(x) and not says(x)))
        if fees:
            tell(column + _quoted(fees) + " beside", [x in fees for x in v])
        if kinds:
            tell(column + _quoted(kinds) + " beside", map(says, v))
            quoted.add(c)
            for x in kinds:
                text = codes.get(re.sub(r"\W", "", x).lower())
                if text and text not in said:
                    said.add(text)
                    out.append(f"the file says: {_stop(text)}")
        elif on and not fees and len(on) < len(v) and all(re.match(r"\W*(live|actual|real)\b", x, re.IGNORECASE) and
                                             len(x.split()) < 4 or good and _YES.match(x) for x in on):
            tell(column + _quoted(list(dict.fromkeys(on))) + " beside", v, "nothing beside")

    # The title, the headings and the lines above.
    own, apart = names[col] if names and col < len(names) else "", []
    titles: list[str] = []
    up = above[-1] if above else []
    group = bool(names) and len(up) == len(names) and sum(map(bool, up)) > 1 and (not up[0] or sum(map(bool, up)) > 2)
    for r in above:
        if r is up and group:
            title = next((r[k] for k in range(min(col, len(r) - 1), -1, -1) if r[k]), "")
            titles += [title] * (bool(title) and title not in own)
            continue
        whole = _line_text(r, lines) if split else " ".join(r)
        if whole and not any(map(_numeric, r)):
            if _titled(whole):
                titles += [c for c in (r if split else [whole]) if c and (
                    _unreal(whole) or _model_fee(whole) or not _UNREAL.search(c))]
            else:
                apart.append(whole)
    for text in [*titles, own]:
        if text not in said and (_unreal(text) or text != own and _model_fee(text)):
            said.add(text)
            tell(f"{text!r} stands above", [True] * len(used))
    for line in texts:
        text, n, sub = line
        has = [any(x is line for x in o) for o in mine]
        if text in said:
            continue
        if id(line) in heads and (n > 1 or _titled(text)):      # the headings of another part, or its title
            text = sub if n > 1 else text
            if _unreal(text) and text not in said:
                said.add(text)
                tell(f"{text!r} stands above", has)
            continue
        if _LIVE.search(text) and not _unreal(text) and len(text.split()) < 13 and any(has) and any(
                not o for o in mine) and not re.search(r"\b(no|not|never)\b", text, re.IGNORECASE):
            said.add(text)
            tell(f"{text!r} stands above", has, "not above")
        else:
            apart.append(text)
    for text in apart:
        if text in said or not (_unreal(text) or _model_fee(text)):
            continue
        said.add(text)
        m = _SIGN.match(text)
        if m and tell("the file puts a mark beside", [any(r.marks.get(c) == m[1] for c in (col, *when)) for r in used]):
            out.append(f"the file says: {_stop(text)}")
        else:
            loose.append(_loose_line(text))
    return out, loose, quoted


def _date_names(of: _Dated, names: list[str] | None) -> dict[int, str]:
    return {c: names[c] if names and c < len(names) and names[c] else f"column {c + 1}" for c, _ in of.cols}


def _date_choice(of: _Dated | None, names: list[str] | None, chosen: str | None, path: str, any_will_do: bool
                 ) -> int | None:
    """The column of dates the person chose, or None when the dates say it themselves. Stops when nothing does."""
    if of is None:
        if chosen:
            raise SystemExit(f"{path} has no column of dates named {chosen!r}.")
        return None
    called = _date_names(of, names)
    if chosen:
        hit = [c for c, n in called.items() if n.strip().lower() == chosen.strip().lower()]
        if len(hit) != 1:
            raise SystemExit(f"{path} has no column of dates named {chosen!r}. It has: "
                             f"{', '.join(map(repr, called.values()))}.")
        return hit[0]
    if of.how or any_will_do:
        return None
    raise SystemExit(f"{path} has several columns of dates: {' and '.join(map(repr, called.values()))}. Say which one "
                     "holds the day on which the period of each return ends, with --date-column NAME.")


def _date_note(of: _Dated, names: list[str] | None, path: str) -> str:
    called = {c: f"\u201c{n}\u201d" for c, n in _date_names(of, names).items()}
    rest = [n for c, n in called.items() if c != of.at]
    said = f"You chose {called[of.at]}." if of.how == "chosen" else f"The dates come from {called[of.at]}" + (
        ", which is one period later and so ends each period." if of.how == "later" else ".")
    return (f"{path} has {len(called)} columns of dates. {said} Not used: "
            f"{', '.join(rest[:-1]) + ' and ' * (len(rest) > 1) + rest[-1]}.")


def read_table(path: str, column: str | None = None, name: str | None = None, first_month: str | None = None,
               date_column: str | None = None, count: str | None = None) -> Table:
    """Read a CSV: numeric columns only, dates taken out, oldest row first. `column`: the table to read, when
    the file has several year-by-month tables. `name`: whose rows to read, when the file has rows for several names,
    or 'all' for one record that was renamed; '' for a screener, which compares columns. `first_month`: the
    month that the last row of a table begins with, when its years don't begin in January. `date_column`: the column
    with the day each return ends, when the file has several columns of dates and they don't say it themselves. `count`:
    a column of whole numbers that counts something, where it could be the number of an account."""
    try:
        with open(path, "rb") as fh:
            blob = fh.read()
    except FileNotFoundError:
        raise SystemExit(f"File not found: {path}") from None
    if blob[:4] in (b"PK\x03\x04", b"\xd0\xcf\x11\xe0"):
        raise SystemExit(f"{path} is a workbook, and this reads CSV files. Open it, choose Save As and CSV, and run it "
                         "on that file. Or use https://www.overfitguard.com/web/, which reads workbooks.")
    if blob[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = blob.decode("utf-16", errors="replace")
    else:
        try:
            text = blob.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = blob.decode("cp1252", errors="replace")
    if re.match(r"\s*(<!--.*?-->\s*)*<(!doctype|html|head|body|table|div)", text, re.IGNORECASE | re.DOTALL) or \
            re.search(r"^\W*(Closed Transactions:|Trade History Report|Strategy Tester Report)", text, re.MULTILINE):
        raise SystemExit(f"{path} is a web page or a trading statement, not a CSV. For a MetaTrader statement, use "
                         "https://www.overfitguard.com/web/, which reads its closed trades with commission and swap. "
                         "Or save your account's daily balance or returns as a CSV.")
    rows, split = _rows(text)
    if not rows:
        raise SystemExit(f"No rows found in {path}.")
    written = re.split(r"\r\n|\n|\r", text)
    fund = _fund_table(rows, split, path, column, first_month, written)
    if fund:
        return fund
    sums = False
    if split:
        broker = _broker_rows(rows)
        rows, sums = broker or (rows, False)
        rows = _year_lines(rows)
        hint = _cannot_read(rows) or _abroad(rows)
        if hint:
            raise SystemExit(f"{path}: {hint}")
    names, data, tail, above = _head_and_data(rows, split)
    if not data:
        raise SystemExit(f"No rows found in {path}.")
    width = max(len(r) for r in data)
    usual = _mode([len(r) for r in data])
    # A row that begins with words, such as "Average Month", may end early.
    if split and sum(len(r) == usual or len(r) < usual and not (_numeric(r[0]) or _looks_like_date(r[0])) for r in data
                     ) < 0.8 * len(data):
        raise SystemExit(f"Could not read {path} as a table. Save it as a CSV with one header row, or one number "
                         "per line.")
    header = [n.lower().replace("_", " ") for n in names] + [""] * (width - len(names)) if names else None
    for r in data:
        r.extend([""] * (width - len(r)))
    before = data
    data, trades = _result_rows(data, header)
    if not data:
        raise SystemExit(f"No rows found in {path}.")
    kept = set(map(id, data))
    unused = [Left(_row_text(r), "money in or out, not a result", r.line) for r in before
              if id(r) not in kept and any(map(_CASH_MOVE.match, r))]
    unused += [Left(_row_text(r), "figures about the record", r.line) for r in tail]
    hold, notes, every, renamed, added, when, days_from = [], [], data, None, False, None, None
    counted: dict[int, tuple[str, str] | None] = {}
    if split:
        cols = [list(c) for c in zip(*data)]
        found_days = _find_dates(cols, [[v for v in c if not _BLANK.match(v)] for c in cols], header)
        when = _date_choice(found_days.of, header and names, date_column, path, name == "")
        used, raw = _find_dates(cols, [[v for v in c if not _BLANK.match(v)] for c in cols], header, when)[:2]
        if raw:      # totals and figures between the rows of the record or below it, without a date
            drop = _figures(data, used, raw)
            unused += [Left(_row_text(r), x[0], r.line, stop=x[1]) for r, x in zip(data, drop) if x]
            for r, x in zip(data, drop):
                r.figure = bool(x) and x[0] != "a line of text"
            data, raw = [r for r, x in zip(data, drop) if not x], [v for v, x in zip(raw, drop) if not x]
        if raw and not trades:
            cols = [list(c) for c in zip(*data)]
            over = [c for r in [r for r in above if any(r)][-1:] for c in r if c]
            found = _names_in(data, header, _find_dates(cols, [[v for v in c if not _BLANK.match(v)] for c in cols],
                                                        header, when)[0], raw, over[0] if len(over) == 1 else "",
                              counted)
            for c, span in counted.items():
                if span is None or count and names and names[c].strip().lower() == count.strip().lower():
                    counted[c] = None
                    if found and found.cols == [c]:
                        found = None
                elif name is None:
                    raise SystemExit(f"Are the numbers under {names[c]!r} in {path} account numbers, or a count? They "
                                     f"change over time, from {span[0]} to {span[1]}.\nIf they are a count or a score, "
                                     f"add --count {names[c]!r}. If they are the numbers of accounts or funds, add "
                                     f"--name all when it is one record, or choose one with --name {span[1]}.")
            if found:
                days = _read_days([v if _is_date(v) else "" for v in raw])[0]
                sums_up, journal = _journal(found, header, days, data)
                added = sums_up and (name or "").strip().lower() == "all"
                keep, note = _chosen(found, name, path, sums_up)
                hold, trades = [] if found.fact else found.cols, trades or journal
                notes, renamed = [note], found.cols[0] if found.fact else None
                if found.fact:
                    keep.sort()
                elif name is not None and name.strip().lower() in ("", "all"):
                    keep.sort(key=lambda i: (days[i] is None, days[i] or 0, i))
                known = {i for x in found.names for i in x.rows}
                data = [data[i] for i in keep] + [r for i, r in enumerate(data)
                                                  if i not in known and any(map(_numeric, r))]
    if name and not hold:
        raise SystemExit(f"{path} has no rows for several names, so leave out --name.")
    cols = [list(c) for c in zip(*data)]
    names = [(names[i] if names and i < len(names) else "") or (f"column {i + 1}" if not names else f"cfg_{i}")
             for i in range(width)]
    filled = [[v for v in c if not _BLANK.match(v)] for c in cols]

    used, raw, unread, days_from = _find_dates(cols, filled, header, when)
    if days_from and len(days_from.cols) > 1:
        notes.insert(0, _date_note(days_from, names if header else None, path))
    stamps = raw

    out, signed, sparse, marked, places = {}, set(), [], {}, {}
    dated = [bool(raw) and _is_date(raw[k]) for k in range(len(data))]
    early = _estimates(cols, header) or [False] * len(data)

    def table(*args, **more):
        out = Table(*args, sparse=sparse, unused=unused, marked=marked, sums=sums, **more)
        out.notes[:0] = notes
        return tell(out)

    def tell(out):      # what the file writes about the returns that are used
        end = out.dates[-1].date() if out.dates is not None and not out.trades else None
        out.beside, loose, said = {}, [], set()
        for it, (i, at) in places.items():
            of = "trades" if out.trades else "returns" if _column_rank(it.lower()) < 4 else "rows"
            out.beside[it], more, where = _list_notes(
                rows, above, header and names, every, [data[k] for k in at], i, used,
                [stamps[k] for k in at] if stamps and not unread else None, end, of, split, written, renamed)
            loose += [x for x in more if x not in loose]
            said |= where
        if renamed in said:      # said better: how many, and from when to when
            out.notes.remove(notes[0])
        out.notes += loose
        return out

    for i in range(width):
        if i in used or i in hold or not filled[i] or added and header and _is_value(header[i]):
            continue
        if i in counted and counted[i] is None:
            unused.append(Left(names[i], "a count, not returns", at=i))
            continue
        if width > 2 and header and (_NAMED.search(header[i]) or _CODE.match(header[i])) and _id_column(
                ["" if _BLANK.match(v) else v for v in cols[i]], header[i], raw):
            count = _COUNTED.search(header[i]) and not (_to_number(filled[i]).abs() >= 1e5).any()
            unused.append(Left(names[i], "a count, not returns" if count else "account numbers or codes, not returns",
                               at=i))
            continue
        if header and _yes_no(header[i], filled[i]):           # a flag beside each return
            continue
        n = _to_number(cols[i])
        percent, by = _one_unit(cols[i], _is_euro(cols[i]), bool(header) and bool(_PERCENT_NAME.search(header[i])))
        if by > 1:
            n = pd.Series([_share(x, by) if x == x and "%" not in c else x for c, x in zip(cols[i], n)], dtype=float)
        share = n.notna().sum() / len(filled[i])
        if share <= 0.5:
            if sum(map(_numeric, cols[i])) > 1:
                unused.append(Left(names[i], "fewer than half of its cells are numbers", at=i))
            continue
        # Whole numbers in the first column with anything in it, that only ever climb (or fall), are a row number, never
        # returns.
        lines = n[[bool(c) and (x == x or sum(map(bool, r)) > 1) for c, x, r in zip(cols[i], n, data)]]
        if not any(filled[:i]) and width > i + 1 and lines.notna().all() and _row_numbers(
                lines.to_numpy(), header[i] if header else ""):
            unused.append(Left(names[i] if header else "", "row numbers", at=i))
            continue
        it, k = names[i], 2
        while it in out:
            it, k = f"{names[i]} ({k})", k + 1
        out[it], places[it] = n, (i, [k for k, x in enumerate(n) if x == x])
        if share <= 0.8:
            sparse.append(it)
        if percent:
            signed.add(it)
        # Text where a return should be. Without a date and without a digit it is a note.
        for k, (cell, x) in enumerate(zip(cols[i], n)):
            r = data[k]
            if x == x:
                if early[k] or i in r.marks or any(c in r.marks for c in used):
                    marked.setdefault(it, []).append(raw[k] if raw else f"row {r.line}")
            elif _said(cell) and (dated[k] or re.search(r"\d", cell) and (not raw or any(map(_numeric, r)))):
                unused.append(Left(cell, "not a number we can read", r.line, at=i, cell=split and width > 1, stop=True,
                                   column=it))
        if raw:
            unused += [Left(_row_text(r), "above the headings", r.line, stop=True, column=it) for r in above
                       if len(r) > i and _numeric(r[i]) and any(c < len(r) and _looks_like_date(r[c]) for c in used)]
    if not out:
        raise SystemExit(f"No numeric return column found in {path}.")
    hint = _table_hint([n for n in out if header], cols[0])
    if hint:
        raise SystemExit(f"{path}: {hint}")
    frame, signed = pd.DataFrame(out), frozenset(signed)

    if raw is None:
        return table(frame, None, 0, [], signed, "unread" if unread else None, unread)

    days, up, down, bad = _read_days(raw)
    if bad:      # a row with neither a date nor a number, such as the headings of the next section, isn't a return
        keep = [d is not None or some for d, some in zip(days, frame.notna().any(axis=1))]
        frame, raw = frame[keep].reset_index(drop=True), [r for r, k in zip(raw, keep) if k]
        days, up, down, bad = _read_days(raw)
    flat = len(days) - 1 - up - down - bad
    if bad:
        eg = raw[days.index(None)]
        unread = f"{bad} of the dates in {path} could not be read" + (f" (the first is {eg!r})." if eg else
                                                                      " (a row has no date).")
    elif flat > 0.1 * (len(days) - 1) and all(map(_NO_DAY.match, raw)):
        # Rows that share a month, a quarter or a year aren't several trades on one day.
        unread = (f"Several rows in {path} have the same date (such as {raw[0]!r}), so the dates don't show how often "
                  "your returns are measured. Give each row its full date.")
    if unread:
        if down and not up:
            frame = frame.iloc[::-1].reset_index(drop=True)
        return table(frame, None, 0, [], signed, "unread", unread, spacing_of(days)[0] if bad else None)
    # Months or weeks that come several times are several records, not trades to add up.
    once = sorted(set(days))
    if not trades and len(once) > 3 and len(days) - len(once) > 0.05 * len(days) and (
            spacing_of(once)[0] != 252 or up and down):
        eg = next(d for i, d in enumerate(days) if d in days[:i])
        raise SystemExit(f"{path} has more than one return for the same date, such as "
                         f"{date(1970, 1, 1) + timedelta(days=eg):%Y-%m-%d}, and there is no telling which belong "
                         "together. Keep one record, or add a column that names the record of each row.")
    dates, said = _index(days), []
    if len(days) > 1 and (trades or added or (len(days) - 1 - up - down) > 0.1 * (len(days) - 1)):
        if down and not up:
            frame, dates = frame.iloc[::-1].reset_index(drop=True), dates[::-1]
        elif down:
            by_day = np.argsort(dates.asi8, kind="stable")
            frame, dates = frame.iloc[by_day].reset_index(drop=True), dates[by_day]
        frame.index = range(len(frame))
        daily = _by_weekday(frame, dates)
        note = f"{path} {'is a list of trades' if trades else 'has several rows per day'}; added up by day."
        if trades:
            note += (" Days when no trade closed count as 0. A trade list hides losses on trades still open, so your "
                     "account's own daily returns are a fairer test.")
        return table(daily, pd.DatetimeIndex(daily.index), len(frame), [note], signed, "asc")
    if up and down:
        return table(frame, None, 0, [f"the dates in {path} are not in order. Sort the file by date and run it again: "
                                      "the test depends on the most recent data being last."], signed, "unsorted",
                     freq=spacing_of(days)[0])
    order = "asc"
    if down:
        frame, dates, order = frame.iloc[::-1], dates[::-1], "reversed"
        said.append(f"{path} lists the newest date first; reading it oldest first.")
    done = Table(frame.set_axis(dates, axis=0), dates, 0, said, signed, order, no_day=all(map(_NO_DAY.match, raw)),
                 sparse=sparse, unused=unused, marked=marked, sums=sums)
    done.notes[:0] = notes
    return tell(_ended(done, spacing_of(days)[0]))


def spacing_of(days: list[int | None]) -> tuple[int | None, int]:
    """(periods per year, days between dates), whatever their order."""
    gaps = np.sort(np.diff(np.sort(np.array([d for d in days if d is not None], dtype=float))))
    if len(gaps) < 4:
        return None, 0
    mid = int(gaps[len(gaps) // 2])
    for ppy, lo, hi in ((252, 1, 4), (52, 6, 8), (12, 28, 31), (4, 88, 93)):
        if lo <= mid <= hi:
            return ppy, mid
    return None, mid


def check_dates(dates: pd.DatetimeIndex, values: pd.Series | None = None) -> tuple[int | None, list[str]]:
    """(periods per year, or None; problems). Silence about missing months would be a false clean bill. `values`: the
    column to audit, so that a row of 0 on a holiday isn't taken for a return."""
    if len(dates) < 5:
        return None, []
    gaps = np.diff(dates.asi8 // {"ns": 86_400_000_000_000, "us": 86_400_000_000, "ms": 86_400_000,
                                  "s": 86_400}[getattr(dates, "unit", "ns")])
    if (gaps == 0).mean() > 0.1:
        return None, ["several rows share a date, so this looks like a list of trades. Total your results by day, week "
                      "or month first: the figures below assume one row per period."]
    days = [int(d) for d in np.cumsum([0, *gaps]) + _day(dates[0].year, dates[0].month, dates[0].day)]
    ppy, mid = spacing_of(days)
    if ppy is None:
        return None, [f"your dates are about {mid} days apart. This test needs one return per day, week, month or "
                      "quarter."]
    problems = []
    repeat, limit, per = {252: (0.5, 12, 1.4), 52: (4, 11, 7), 12: (15, 45, 30.44), 4: (60, 115, 91.3)}[ppy]
    unit = _UNIT[ppy]
    gone, extra, sure, early = [], [], True, 0
    # One wrong year: say so, instead of looking at every day in between.
    soon = pd.Timestamp.now() + pd.Timedelta(days=31)
    wild = days[0] < _day(1900, 1, 1) or dates[-1] > soon or gaps.max() > 400
    if ppy == 252 and not wild:
        found = day_check(days, None if values is None else _steps(values))
        gone, extra, sure = found.missing, found.extra, found.sure
        early = early_gap(days)
    wide = [i for i in np.flatnonzero(gaps > limit) if not (ppy == 252 and not wild and days[i] >= _1986)]
    n = int(sum(max(1, round(gaps[i] / per) - 1) for i in wide))
    if early > n:
        problems.append(f"about {early + len(gone):,} trading days are missing, most of them before 1986. Add the "
                        "missing returns, or enter 0 for any day with no trading. Leaving days out can make a record "
                        "look better than it was.")
    elif wide or gone:
        n += len(gone)
        after = dates[wide[0]] if wide else dates[max(i for i, d in enumerate(days) if d < gone[0])]
        # More than the holidays of any market could explain: see tooManyClosed in web/ingest.js.
        if not sure and not wide and n > 18 + 15 * (days[-1] - days[0]) / 365.25:
            problems.append(f"your file has no row for {n:,} weekdays, the first after {after:%Y-%m-%d}. That is more "
                            "than the holidays of any market we know. Add the missing returns, or enter 0 for any day "
                            "with no trading. Leaving days out can make a record look better than it was.")
        elif not sure and not wide:
            problems.append(f"your file has no row for {n:,} weekday{'s, the first' if n > 1 else ','} after "
                            f"{after:%Y-%m-%d}. Was your market closed {'on those days' if n > 1 else 'that day'}? If "
                            f"not, add the missing return{'s' if n > 1 else ''}: leaving days out can make a record "
                            "look better than it was.")
        else:
            problems.append(f"{n:,} {unit}{'s are' if n > 1 else ' is'} missing"
                            f"{', starting' if n > 1 else ''} after {after:%Y-%m-%d}. Add the missing returns, or "
                            f"enter 0 for any {unit} with no trading. Leaving periods out can make a record look "
                            "better than it was.")
    if extra:
        one = pd.Timestamp(extra[0], unit="D")
        eg = f"{one:%A, %B} {one.day}, {one.year}"
        problems.append(f"your file has a return on {len(extra):,} days when its market looks closed, such as {eg}. "
                        "Was your account open on those days? If not, correct the dates, or remove those rows if they "
                        "were copied." if len(extra) > 1 else
                        f"your file has a return on a day when its market looks closed: {eg}. Was your account open "
                        "that day? If not, correct the date, or remove that row if it was copied.")
    if ppy == 12:      # a month to date, read after the month ended
        *others, last = [d.days_in_month - d.day for d in dates]
        if last > 3 and sum(x < 4 for x in others) > 0.9 * len(others):
            problems.append(f"the last date, {dates[-1]:%Y-%m-%d}, is before the end of its month, and the other dates "
                            "are at the end of theirs. If that return covers only part of the month, remove the row.")
    twice = int((gaps < repeat).sum())
    if twice:
        problems.append(f"{twice} {unit}{'s appear' if twice > 1 else ' appears'} more than once. "
                        f"Keep one return for each {unit}.")
    old = sum(d < _day(1900, 1, 1) for d in days)
    if old:
        problems.append(f"{old} date{'s are' if old > 1 else ' is'} before 1900. Correct the dates.")
    ahead = sum(_still_open(d, ppy) for d in _closing([d.date() for d in dates], ppy))
    if ahead:
        problems.append(f"{ahead} date{'s are' if ahead > 1 else ' is'} in the future. "
                        "Leave out any projected returns.")
    return ppy, problems


def _steps(values: pd.Series) -> list[float]:
    """Each row's own change: a balance or a running total moves only by the difference with the row before."""
    v = values.to_numpy(dtype=float)
    if basis_of(values.name) in ("cum", "cumpnl") or kind_of(v) in ("levels", "total"):
        v = np.diff(v, prepend=v[:1])
    return v.tolist()


def pick_column(frame: pd.DataFrame, column: str | None = None, trades: bool = False, option: str = "--column") -> str:
    """The column to audit: the one named, or the one that is plainly the strategy's own return. Otherwise stop: a guess
    could audit the benchmark."""
    if column is not None:
        alike = [c for c in frame.columns if str(c).strip().lower() == column.strip().lower()]
        if column not in frame.columns and len(alike) == 1:
            return alike[0]
        if column not in frame.columns:
            raise SystemExit(f"Column {column!r} not found; available: {list(frame.columns)}")
        return column
    guess = strategy_column(list(frame.columns), trades)
    if not guess.plain:
        seen = "\n".join(f"  {str(c)!r}, first entry {frame[c].dropna().iloc[0]:.6g}" for c in frame.columns)
        raise SystemExit(f"This file has several columns of numbers:\n{seen}\nSay which one to read with {option}"
                         + (f", for example {option} {str(guess.column)!r}." if guess.clear else "."))
    return guess.column


# --- what the numbers are ------------------------------------------------------------------------------------------


FACTOR = ("looks like growth factors, such as 1.004 for a gain of 0.4%, not returns.\n"
          "Subtract 1 from each value (if they are near 100, divide by 100 first). If 1.004 means\n"
          "1.004%, add percent signs.")


def starts_again(values: np.ndarray, dates: pd.DatetimeIndex, ppy: int | None, many: bool = False) -> str:
    """Do these numbers start afresh each January, each quarter, each month or with a fiscal year, and add up in
    between, as "YTD" does? Whatever the heading says: each way of adding up is measured against ordinary returns, in
    which one month may also lean on the last. 'January', 'quarter', 'month', or the month a fiscal year begins in; ''
    when nothing speaks for it. `many`: one column among many, where chance has as many tries."""
    v, n = np.asarray(values, dtype=float), len(values)
    if n < 12 or len(dates) != n or not np.isfinite(v).all():
        return ""
    at = np.array([d.year * 12 + d.month - 1 for d in _closing([d.date() for d in dates], ppy or 0)])
    was, now = v[:-1] - v[:-1].mean(), v[1:] - v[1:].mean()
    plain = (now @ now) - ((was @ now) ** 2 / (was @ was) if was.any() else 0.0)
    parts = [(calendar.month_name[k + 1], (at - k) // 12) for k in range(0, 12, 3 if ppy == 4 else 1)]
    parts += [("quarter", (at - k) // 3) for k in range(3 if ppy != 4 else 0)]
    parts += [("month", at)] if ppy not in (4, 12) else []
    best, name = 0.0, ""
    for called, part in parts:
        fresh = part[1:] != part[:-1]
        if plain <= 0 or not fresh.any() or fresh.all():
            continue
        step = np.where(fresh, v[1:], np.diff(v))
        left = ((step - step.mean()) ** 2).sum()
        speaks = (n - 1) / 2 * math.log(plain / max(left, 1e-12 * plain))
        if speaks > best:
            best, name = speaks, called
    return name if best > (14 if many else 5 if n < 48 else 4 if n < 72 else 3) else ""


def kind_of(values: np.ndarray) -> str:
    """Are these returns, or 'factor's (1.004 for a gain of 0.4%, or 100.4), 'levels' (balances, prices, growth of
    $1), a running 'total', 'money' or whole 'percent's? Same rules as the website."""
    v = np.asarray(values, dtype=float)
    n = len(v)
    if n < 3:
        return "returns"
    size = np.sort(np.abs(v[v != 0]))
    positive, mid = float((v > 0).mean()), float(size[len(size) // 2]) if len(size) else 0.0
    # A balance or a running total starts each period where the last one ended, so its steps are small beside its
    # range. `loose` counts how far a series is from that: a few units for any such curve, about n for real returns.
    dev, step = float(((v - v.mean()) ** 2).sum()), np.abs(np.diff(v))
    loose = n * float((step ** 2).sum()) / dev / 2 if dev > 0 else float(n)
    free = n >= 30 and loose > 25                          # a fund that gains every month, not a curve
    if free and positive >= 0.98 and (abs(mid - 1) <= 0.02 or abs(mid - 100) <= 2):
        return "factor"
    if not free and (positive >= 0.98 and mid > 1.5 or positive >= 0.99 and 0.5 <= mid <= 1.8 and v.min() > 0.2):
        return "levels"
    if n >= 30 and loose < (25 if n >= 200 else 14) and np.abs(v).mean() >= 0.02 \
            and (n >= 200 or abs(v[0]) <= 5 * np.sort(step)[len(step) // 2]):
        return "total"
    return "money" if mid > 5 else "percent" if mid > 0.2 else "returns"


def looks_percent(values: np.ndarray, ppy: int) -> bool:
    """Could these be percents written without a sign? Typically above 20% a period, more than 100% of gain or 60% of
    movement a year, or a loss of half or more in one period."""
    kind, v = kind_of(values), np.asarray(values, dtype=float)
    return kind == "percent" or kind == "returns" and len(v) > 2 and bool(
        v.mean() * ppy > 1 or v.std() * math.sqrt(ppy) > 0.6 or v.min() <= -0.5)


def total_units(values: np.ndarray, signed: bool, always: bool = False) -> list[str]:
    """What a running total may mean: 'level' (1.05 times the start), 'decimal' (0.05 is up 5%), 'percent' (5 is up
    5%). More than one: the numbers alone can't settle it. `signed`: the cells carry percent signs."""
    v = np.asarray(values, dtype=float)
    first, lo, hi = float(v[0]), float(v.min()), float(np.abs(v).max())
    if (first == 1 and lo > 0) or (first == 100 and lo > 20):
        return ["level"]
    near = first > 0 and any(abs(first / b - 1) <= 0.2 for b in (1, 100)) and lo > first / 5
    out = ["level"] if near or lo > 5 or (always and lo > 0) else []
    if signed or hi <= 1:
        return out + ["decimal"] if lo > -1 else out
    if lo > -1 and hi <= 50:
        out.append("decimal")
    return out + ["percent"] if lo > -100 else out


def total_to_returns(values: pd.Series, unit: str, whole: bool = False) -> pd.Series:
    """The change each period, from a running total in the given unit. `whole`: a record that begins with its first
    period keeps that period, whose return is the total so far. A total that starts at 0, or far above anything one
    period earned, began earlier: its first row is only where we start."""
    w = {"level": values, "decimal": 1 + values, "percent": 1 + values / 100}[unit]
    out = w / w.shift(1).where(lambda x: x > 0) - 1
    first = float(w.iloc[0]) - 1
    size = np.sort(out.iloc[1:].abs().to_numpy())[(len(out) - 1) // 2]
    if whole and unit != "level" and first and abs(first) <= 8 * size:
        out.iloc[0] = first
        return out
    return out.iloc[1:]


@dataclass
class Prepared:
    kind: str                        # as kind_of, or 'cumpnl', 'ytd', 'qtd', 'mtd' from the heading
    values: pd.Series
    scaled: bool                     # "Return %" with plain numbers: divided by 100
    units: list[str]


def prepare(values: pd.Series, signed: bool, ppy: int | None, sums: bool = False, fits: bool = False) -> Prepared:
    """What must happen before this column can be audited. Values under a heading with a percent sign ("Return %")
    become decimals, unless that would leave less than 1% of movement a year. `sums`: they are returns since the start.
    `fits`: the yearly totals beside them only fit percents."""
    name = str(values.name)
    basis = "cum" if sums else basis_of(name)
    if (basis, ppy) in (("mtd", 12), ("qtd", 4)):
        basis = None                                       # the month so far, read at month end, is the month's return
    sizes = np.sort(values[values != 0].abs().to_numpy())      # days without a trade say nothing about the unit
    mid = float(sizes[len(sizes) // 2]) if len(sizes) else 0.0
    heading = name.lower().replace("_", " ")
    points = bool(_BPS.search(heading)) and not signed
    scaled = points or (bool(_PERCENT_NAME.search(heading)) and not signed
                        and (basis == "cum" or mid * (ppy or 252) >= 1))
    if scaled:
        values = (values / (10_000 if points else 100)).map(lambda x: float(f"{x:.15g}"))
    kind = "total" if basis == "cum" else basis or kind_of(values.to_numpy())
    if kind in ("percent", "returns"):
        big = not signed and not scaled and not _DECIMAL.search(heading) and (
            fits or looks_percent(values.to_numpy(), ppy or 252))
        kind = "percent" if big else "returns"
    curve = kind == "levels" and not _NAMED_BALANCE.search(name) and values.max() < 1000  # nothing says it is a balance
    units = total_units(values.to_numpy(), signed or scaled, curve) if kind == "total" or curve else []
    return Prepared("total" if curve else kind, values, scaled, units)


_TICKER = re.compile(r"[A-Z]{2,5}")


def benchmarks(names: list[str]) -> list[str]:
    """The columns with only a benchmark's name: not one of the versions tried. "SPY" may be, beside other tickers."""
    known = [n for n in names if _BENCHMARK.fullmatch(str(n).lower().replace("_", " ").strip())]
    rest = [n for n in names if n not in known]
    if any(_TICKER.fullmatch(str(n).strip()) for n in rest):
        known = [n for n in known if not _TICKER.fullmatch(str(n).strip())]
    return known if rest else []


def candidates_as_returns(frame: pd.DataFrame, table: Table | None = None) -> tuple[pd.DataFrame, str]:
    """(returns, note). A balance or price column would win every search, so convert those; refuse money."""
    left = benchmarks(list(frame.columns))
    if left:
        out, note = candidates_as_returns(frame.drop(columns=left), table)
        one = len(left) == 1
        return out, (f"left out {' and '.join(repr(str(n)) for n in left)}, because "
                     f"{'it is a benchmark' if one else 'they are benchmarks'} and not a version you tried. If you did "
                     f"try {'it, give the column' if one else 'them, give the columns'} another name, or add --as-is."
                     + (" Also " + note if note else ""))
    signed = table.signed if table else frozenset()
    monthly = table is not None and table.dates is not None and check_dates(table.dates)[0] == 12
    points = [c for c in frame.columns if _BPS.search(str(c).lower()) and c not in signed]
    if points:
        frame, signed = frame.copy(), signed | set(points)
        frame[points] = frame[points] / 10_000
    out, done, totals, kinds = frame.copy(), [], 0, {}
    for c in frame.columns:
        nums, basis = frame[c].dropna(), basis_of(c)
        basis = None if basis == "mtd" and monthly else basis
        basis = "cum" if table and table.sums else basis
        kinds[c] = kind = "total" if basis == "cum" else basis or kind_of(nums.to_numpy())
        again = "" if basis or kind == "levels" or table is None or table.dates is None or nums.size != len(
            table.dates) else starts_again(nums.to_numpy(), table.dates, check_dates(table.dates)[0], many=True)
        if again:
            raise SystemExit(f"Column {str(c)!r} looks like a running total that starts again each {again}. Leave it "
                             "out, or replace it with each period's own return.")
        if kind in ("ytd", "qtd", "mtd", "cumpnl"):
            raise SystemExit(f"Column {str(c)!r} is a running total. Leave it out, or replace it with each period's "
                             "own return.")
        if kind == "factor":
            raise SystemExit(f"Column {str(c)!r} {FACTOR}")
        if kind == "total":
            named = bool(re.search(r"%|percent", str(c), re.IGNORECASE))
            units = total_units(nums.to_numpy(), c in signed or named)
            if len(units) != 1:
                raise SystemExit(f"Column {str(c)!r} looks like a return added up since the start. Replace it with "
                                 "each period's own return.")
            out[c] = total_to_returns(frame[c] / 100 if named and c not in signed else frame[c], units[0])
            totals += 1
        elif kind == "levels":
            out[c] = total_to_returns(frame[c], "level")
        else:
            continue
        done.append(c)
    if "money" in kinds.values():
        name = next(c for c in frame.columns if kinds[c] == "money")
        raise SystemExit(f"Column {str(name)!r} looks like profit and loss in money, not returns. Divide each "
                         "amount by the account value at the time.")
    if done and table is not None and table.order in ("unsorted", "unread"):
        raise SystemExit("The dates are not in order or could not be read, and your columns hold balances or running "
                         "totals. Turning those into returns depends on the order of the rows. Sort the file by date "
                         "and run it again.")
    percent = sum(k == "percent" for k in kinds.values()) > len(kinds) / 2
    if percent:
        rest = [c for c in frame.columns if c not in done]
        out[rest] = out[rest] / 100
    if not done:
        return out, "read your numbers as percents (0.4 means 0.4%)." if percent else ""
    what = ("balances or running totals" if totals < len(done) else "returns added up since the start") if totals \
        else "balances or prices"
    return out.iloc[1:], f"{len(done)} of {frame.shape[1]} columns hold {what}; converted to the change each period."\
        + ("" if totals == len(done) else " Deposits and withdrawals count as gains and losses.")
