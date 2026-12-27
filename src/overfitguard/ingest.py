"""Turn a CSV into the right series of returns, or say plainly why it can't.

The audit seals the LAST 35% of the series, so reading the wrong column or the wrong date order gives a
confident verdict about the wrong thing. This is the website's reader (web/ingest.js) in Python, rule for rule:
the same separators, headings, dates, columns and units. tests/test_ingest.py compares the two on the same files.
"""
from __future__ import annotations

import calendar
import functools
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, timedelta

import numpy as np
import pandas as pd

FREQUENCY = {252: "daily", 52: "weekly", 12: "monthly", 4: "quarterly"}
_UNIT = {252: "trading day", 52: "week", 12: "month", 4: "quarter"}
_NOT_THE_STRATEGY = re.compile(
    r"bench|s ?& ?p|\bspx?\b|\bspy\b|nasdaq|\bqqq\b|msci|russell|\bindex\b|risk ?free|\brf\b|alpha|\bbeta\b|cumul|"
    r"\bcum\b|\bytd\b|\bitd\b|draw ?down|\bdd\b|volume|factor|\btrades?\b|\bcount\b|quantity|\bqty\b|\bfees?\b|"
    r"commission|\bswap\b")
_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
_MON = "(" + "|".join(_MONTHS) + r")[a-z]*\.?"
_BLANK = re.compile(r"(|-+|\u2013|\u2014|\.|n\.?/?a\.?|#n/a|nan|null|none)$", re.IGNORECASE)
_SUMMARY_ROW = re.compile(r"(grand )?(total|sum|average|avg|mean|median|std|st\.? ?dev|ytd|cumulative|annuali[sz]ed|"
                          r"sharpe|min|max)\b", re.IGNORECASE)
_PERCENT_NAME = re.compile(r"%|percent|\bpct\b")
_NAMED_BALANCE = re.compile(r"close|price|equity|balance|\bnav\b|value|index", re.IGNORECASE)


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
    return v / 100 if pct else v


def _is_euro(cells: list[str]) -> bool:
    """Does this column use a decimal comma? Only when a cell can't be read any other way and none disagrees."""
    yes = False
    for cell in cells:
        s = re.sub(r"[^\d.,]", "", cell)
        c, d = s.rfind(","), s.rfind(".")
        if d > c and (c >= 0 or not re.fullmatch(r"[1-9]\d{0,2}(\.\d{3})+", s)):
            return False
        if c > d and (d >= 0 or (s.find(",") == c and not re.fullmatch(r"[1-9]\d{0,2},\d{3}", s))):
            yes = True
    return yes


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
        return bool(re.fullmatch(r"\d{8}", s))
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

    if share(r"(19|20)\d{2}(0[1-9]|1[0-2])"):
        return written(r"(\d{4})(\d{2})", lambda m: f"{m[1]}-{m[2]}")
    if share(r"\d{8}") and not share(r"(19|20)\d{2}(0[1-9]|1[0-2])\d{2}"):
        return written(r"(\d{2})(\d{2})(\d{4})", lambda m: f"{m[1]}/{m[2]}/{m[3]}")
    if share(r"\d{6}"):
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
    return pd.DatetimeIndex(pd.to_datetime(np.asarray(days, dtype="int64"), unit="D", origin="unix"))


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


def _rows(text: str) -> tuple[list[list[str]], bool]:
    """(cells per line, whether a separator split them). Blank lines are dropped."""
    lines = [ln.lstrip("\ufeff\u200b").strip(" ") for ln in re.split(r"\r\n|\n|\r", text)]
    lines = [ln for ln in lines if ln.strip()]
    sample, sep = lines[:40], None
    if sum(map(_is_number, sample)) < math.ceil(len(sample) * 0.8):
        for cand in ("\t", ";", ","):
            counts = [len(_split(ln, cand)) for ln in sample]
            m = _mode(counts)
            if m >= 2 and counts.count(m) >= math.ceil(len(sample) * 0.6):
                sep = cand
                break
    if sep:
        return [[c.strip() for c in (_split(ln, sep) if '"' in ln else ln.split(sep))] for ln in lines], True
    out = []
    for ln in lines:
        ln = re.sub("([$\u00a3\u20ac]) +", r"\1", re.sub(" +%", "%", ln.strip()))
        out.append([ln] if ln[0] == '"' == ln[-1] else re.split(r"[ \t]+", ln))
    return out, False


def _head_and_data(rows: list[list[str]], wide: bool) -> tuple[list[str] | None, list[list[str]]]:
    """(headings, data rows). Titles and account details above the headings go, and so do totals below the data."""
    width, head = _mode([len(r) for r in rows]), -1
    for i, row in enumerate(rows[:-1][:25]):
        filled = [c for c in row if c]
        if filled and not any(_is_number(c) or _looks_like_date(c) for c in filled) \
                and (not wide or (len(row) == width and len(filled) >= min(2, width))):
            head = i
        elif len(row) == width and any(map(_looks_like_date, filled)) and any(map(_is_number, filled)):
            break                                              # data started
    if head < 0 and any(c and not _is_number(c) and not _looks_like_date(c) for c in rows[0]):
        head = 0
    data = rows[head + 1:]
    while len(data) > 1 and _SUMMARY_ROW.match(data[-1][0]):
        data = data[:-1]
    return (rows[head] if head >= 0 and len(rows[head]) == width else None), data


def _month_of(s: str) -> int:
    """Which month a heading names: 1 for "Jan", "January" or "1"; 0 for none."""
    m = re.fullmatch(_MON, s.strip(), re.IGNORECASE)
    if m:
        return _MONTHS.index(m[1].lower()) + 1
    return int(s) if re.fullmatch(r"0?[1-9]|1[0-2]", s.strip()) else 0


def _upright(rows: list[list[str]]) -> list[list[str]] | None:
    """A year-by-month table turned on its side (years across the top, months down), put the usual way round."""
    for h, row in enumerate(rows[:-2][:25]):
        years = [c for c in row[1:] if c]
        below = [r for r in rows[h + 1:] if _month_of(r[0])]
        if len(years) < 2 or not all(re.fullmatch(r"(19|20)\d{2}", y) for y in years) or not 2 <= len(below) <= 12:
            continue
        at = {_month_of(r[0]): r for r in reversed(below)}
        return [["Year", *_MONTHS]] + [[y] + [(at[m][c] if m in at and c < len(at[m]) else "") for m in range(1, 13)]
                                       for c, y in enumerate(row) if c and y]
    return None


def _fund_table(rows: list[list[str]], split: bool) -> Table | None:
    """Fund-style performance table: Year | Jan ... Dec | YTD."""
    turned = _upright(rows)
    if turned:
        rows, split = turned, True
    for h, row in enumerate(rows[:25]):
        numbered = bool(re.fullmatch(r"(year|yr)?", row[0], re.IGNORECASE))
        cols = [next((c for c, v in enumerate(row) if _month_of(v) == m and (numbered or not v[0].isdigit())), -1)
                for m in range(1, 13)]
        if -1 in cols:
            continue
        by_year: dict[int, list[str]] = {}
        notes = []
        for r in rows[h + 1:]:
            ym = re.match(r"((?:19|20)\d{2})\b", r[0])
            if not ym:
                continue
            if int(ym[1]) in by_year:
                notes = ["some years appear more than once; the first row for each was used."]
                continue
            if not split and len(r) < len(row):                # pasted with spaces: blank months collapsed
                cells = r[1:]
                cells = cells[:len(cells) - max(0, len(row) - 13)]
            else:
                cells = [r[c] if c < len(r) else "" for c in cols]
            by_year[int(ym[1])] = cells
        every = [c for y in sorted(by_year) for c in by_year[y]]
        euro = _is_euro(every)
        values = {y: [_clean_number(c, euro) for c in by_year[y]] for y in sorted(by_year)}
        flat = [(y, m, v) for y, vs in values.items() for m, v in enumerate(vs, 1) if not math.isnan(v)]
        if len(flat) < 2:
            continue
        name = "year-by-month table"
        frame = pd.DataFrame({name: [v for _, _, v in flat]})
        signed = frozenset([name]) if _has_pct(every) else frozenset()
        if any(len(vs) != 12 for vs in values.values()):       # blanks collapsed: can't tell which months
            return Table(frame, None, 0, notes, signed, "asc")
        dates = pd.DatetimeIndex([f"{y}-{m:02d}-{calendar.monthrange(y, m)[1]}" for y, m, _ in flat])
        return Table(frame.set_axis(dates, axis=0), dates, 0, notes, signed, "asc")
    return None


def _hidden_days(cols: list[list[str]], header: list[str] | None) -> tuple[list[int], list[str]] | None:
    """Dates that don't look like dates: Excel day numbers, Unix timestamps, Year and Month columns.
    Returns (the columns used, one date string per row)."""
    if not header or len(cols) < 2:
        return None

    def most(cells, ok):
        return len(cells) > 1 and sum(bool(ok(v)) for v in cells) / len(cells) > 0.8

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
    for c, h in enumerate(header):
        if not re.search(r"date|time|\bday\b|\bts\b", h) or _column_rank(h) < 9:
            continue
        for lo, hi, unit, origin in ((2e4, 8e4, "D", "1899-12-30"), (3e8, 4e9, "s", "unix"),
                                     (3e11, 4e12, "ms", "unix")):
            def ok(s, lo=lo, hi=hi):
                return bool(re.fullmatch(r"\d+(\.\d+)?", s)) and lo <= float(s) < hi
            if most(cols[c], ok):
                return [c], [f"{pd.to_datetime(float(s), unit=unit, origin=origin):%Y-%m-%d}" if ok(s) else ""
                             for s in cols[c]]
    return None


# A heading that can only mean a date. Its column is never a return, and a file that has one but no dates we can use
# says so.
_DATE_HEAD = re.compile(
    r"\W*((as of|trade|trading|value|valuation|pricing|price|nav|settle(ment)?|effective|reporting|report|performance|"
    r"month|period|quarter|week|year|fiscal|calendar|start|end|begin(ning)?|close|exit|transaction|posting|record|"
    r"ending|iso)\W+)*(dates?|datum|datetime|month|mth|period|week|wk|day|time|timestamp|year|yr|quarter|qtr|"
    r"yyyymm(dd)?|yearmonth|yearmo|caldt)(\W*(end(ing|ed)?|no\.?|num|number|#|of (the )?(month|year)))*\W*")
_BPS = re.compile(r"\bbps?\b|basis points?")


def _find_dates(cols: list[list[str]], filled: list[list[str]], header: list[str] | None
                ) -> tuple[list[int], list[str] | None, str]:
    """(the columns dates take up, one date string per row or None, what is wrong when a heading promises dates that
    can't be used). A trade's result belongs to the day it closed."""
    if len(cols) < 2:
        return [], None, ""
    head = (header or []) + [""] * (len(cols) - len(header or []))
    used, pick, raw = [], -1, None
    for i, col in enumerate(cols):
        cells = _date_cells(col)
        said = [c for c in cells if not _BLANK.match(c)]
        if not said or sum(map(_is_date, said)) <= 0.8 * len(said):
            continue
        if _column_rank(head[i]) < 9 and all(map(_is_number, filled[i])):
            continue                                           # a balance of 201,801 is not January 2018
        used.append(i)
        closes = [bool(re.search(r"exit|clos", head[c])) for c in (i, pick)]
        if pick < 0 or closes[0] and not closes[1]:
            pick, raw = i, cells
    if pick >= 0:
        return used, raw, ""
    hidden = _hidden_days(cols, header)
    if hidden:
        return hidden[0], hidden[1], ""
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
    return ([] if len(used) == len(cols) else used), None, unread


_OPENING = re.compile(r"(?:entry|open|in)\b", re.IGNORECASE)
_CLOSING = re.compile(r"(?:exit|close|out|in/out)\b", re.IGNORECASE)
_CASH_MOVE = re.compile(r"(?:balance|credit|deposit|withdrawal)\b", re.IGNORECASE)
_TRADE_HEADER = re.compile(r"(trade ?(#|no\.?|num|number)|ticket|deal|exit (time|price|date)|close (time|price))$")


def _result_rows(data: list[list[str]], header: list[str] | None) -> tuple[list[list[str]], bool]:
    """(rows that are results, is this a trade list?). TradingView repeats the profit on the entry row, and
    MetaTrader books deposits in the Profit column."""
    trades = any(_TRADE_HEADER.match(h) for h in header or [])
    for col in zip(*data):
        opening, closing = [bool(_OPENING.match(v)) for v in col], [bool(_CLOSING.match(v)) for v in col]
        cash = [bool(_CASH_MOVE.match(v)) for v in col]
        if any(opening) and any(closing) and sum(opening) + sum(closing) > 0.8 * len(data):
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


def _column_rank(name: str) -> float:
    """Lower is better. Periodic returns beat profit amounts, which beat balances and prices."""
    if not name:
        return 9.0
    other, basis = _NOT_THE_STRATEGY.search(name), basis_of(name)
    if basis == "mtd":
        return 3.7
    if not other and basis:
        return 22.0
    if not other and re.search(r"total return", name):
        return 3.5                         # often the total since the start, so a daily or monthly column wins
    ret = re.search(r"return|\brets?\b|performance", name)
    pct = re.search(r"%|percent|pct|\bchange\b|\bchg\b|\bgain", name)
    rank = (2 if ret else 3 if pct else 4 if re.search(r"pnl|p ?& ?l|p/l|profit", name)
            else 5 if re.search(r"adj.*close", name)
            else 6 if re.search(r"equity|balance|\bnav\b|net liq|account value|total value", name)
            else 7 if re.search(r"\bclose\b|\bprice\b", name) else 9.0)
    if rank == 9:
        return 20.0 if other else 9.0
    net = re.search(r"\bnet|after fee", name)
    return rank + (20 if other else 0) - (0.5 if net else 0) - (0.2 if ret and pct else 0)


def read_table(path: str) -> Table:
    """Read a CSV: numeric columns only, dates taken out, oldest row first."""
    try:
        with open(path, "rb") as fh:
            blob = fh.read()
    except FileNotFoundError:
        raise SystemExit(f"File not found: {path}") from None
    if blob[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = blob.decode("utf-16", errors="replace")
    else:
        try:
            text = blob.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = blob.decode("cp1252", errors="replace")
    rows, split = _rows(text)
    if not rows:
        raise SystemExit(f"No rows found in {path}.")
    fund = _fund_table(rows, split)
    if fund:
        return fund
    names, data = _head_and_data(rows, split)
    if not data:
        raise SystemExit(f"No rows found in {path}.")
    width = max(len(r) for r in data)
    usual = _mode([len(r) for r in data])
    if split and sum(len(r) == usual for r in data) < 0.8 * len(data):
        raise SystemExit(f"Could not read {path} as a table. Save it as a CSV with one header row, or one number "
                         "per line.")
    header = [n.lower().replace("_", " ") for n in names] if names else None
    data, trades = _result_rows([r + [""] * (width - len(r)) for r in data], header)
    if not data:
        raise SystemExit(f"No rows found in {path}.")
    cols = [list(c) for c in zip(*data)]
    names = [(names[i] if names and i < len(names) else "") or (f"column {i + 1}" if not names else f"cfg_{i}")
             for i in range(width)]
    filled = [[v for v in c if not _BLANK.match(v)] for c in cols]

    used, raw, unread = _find_dates(cols, filled, header)

    out, signed = {}, set()
    for i in range(width):
        if i in used or not filled[i]:
            continue
        n = _to_number(cols[i])
        if n.notna().sum() <= 0.8 * len(filled[i]):
            continue
        # Whole numbers in the first column that only ever climb (or fall) are a row number, never returns.
        if i == 0 and width > 1 and len(n) > 2 and n.notna().all() and (n % 1 == 0).all():
            step = np.diff(n.to_numpy())
            if (step > 0).all() or (step < 0).all():
                continue
        name, k = names[i], 2
        while name in out:
            name, k = f"{names[i]} ({k})", k + 1
        out[name] = n
        if _has_pct(cols[i]):
            signed.add(name)
    if not out:
        raise SystemExit(f"No numeric return column found in {path}.")
    frame, signed = pd.DataFrame(out), frozenset(signed)

    if raw is None:
        return Table(frame, None, 0, [], signed, "unread" if unread else None, unread)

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
        return Table(frame, None, 0, [], signed, "unread", unread, spacing_of(days)[0] if bad else None)
    dates, notes = _index(days), []
    if len(days) > 1 and (trades or (len(days) - 1 - up - down) > 0.1 * (len(days) - 1)):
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
        return Table(daily, pd.DatetimeIndex(daily.index), len(frame), [note], signed, "asc")
    if up and down:
        return Table(frame, None, 0, [f"the dates in {path} are not in order. Sort the file by date and run it again: "
                                      "the test depends on the most recent data being last."], signed, "unsorted",
                     freq=spacing_of(days)[0])
    order = "asc"
    if down:
        frame, dates, order = frame.iloc[::-1], dates[::-1], "reversed"
        notes.append(f"{path} lists the newest date first; reading it oldest first.")
    return Table(frame.set_axis(dates, axis=0), dates, 0, notes, signed, order)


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


# --- the days a market is closed: the website's calendar -----------------------------------------------------------

_ONCE = {date.fromisoformat(d).toordinal() - 719163 for d in (
    "1985-09-27 1994-04-27 2001-09-11 2001-09-12 2001-09-13 2001-09-14 2004-06-11 2007-01-02 2012-10-29 2012-10-30 "
    "2018-12-05 2025-01-09").split()}
_1986 = date(1986, 1, 1).toordinal() - 719163


def _day(y: int, m: int, d: int) -> int:
    return date(y, m, d).toordinal() - 719163


def _weekday(d: int) -> int:
    return (d + 3) % 7                                        # Monday is 0


def _nth(y: int, m: int, weekday: int, n: int) -> int:
    first = _day(y, m, 1)
    return first + (weekday - _weekday(first)) % 7 + 7 * (n - 1)


@functools.cache
def _holidays(y: int) -> frozenset[int]:
    """New York's holidays. A New Year's Day on a Saturday is not made up."""
    def near(m, d):
        t = _day(y, m, d)
        return t + {5: -1, 6: 1}.get(_weekday(t), 0)

    a, b, c = y % 19, y // 100, y % 100                       # Easter
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    k = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m, d = divmod(h + k - 7 * ((a + 11 * h + 22 * k) // 451) + 114, 31)
    may = _day(y, 5, 31)
    out = {near(7, 4), near(12, 25), _nth(y, 2, 0, 3), _day(y, m, d + 1) - 2, may - _weekday(may), _nth(y, 9, 0, 1),
           _nth(y, 11, 3, 4)}
    if _weekday(_day(y, 1, 1)) != 5:
        out.add(near(1, 1))
    if y >= 1998:
        out.add(_nth(y, 1, 0, 3))
    if y >= 2022:
        out.add(near(6, 19))
    return frozenset(out)


def trading_day(d: int) -> bool:
    """Was New York open? `d` counts days since 1970."""
    return _weekday(d) < 5 and d not in _holidays(date.fromordinal(d + 719163).year) and d not in _ONCE


def _open_weekdays(days: range, has: set[int]) -> list[bool]:
    """Which days of the week this record trades, Monday first. A weekend day trades when half of them have rows. A
    weekday is closed only where a weekend day trades and it never has one."""
    of = Counter(map(_weekday, days))
    on = Counter(_weekday(d) for d in days if d in has)
    ends = [w for w in (5, 6) if on[w] > of[w] / 2]
    return [w in ends if w > 4 else not (ends and of[w] > 3 and on[w] <= of[w] * 0.05) for w in range(7)]


def missed_days(days: list[int]) -> list[int]:
    """The days a daily file should have a row for and doesn't: `calendar()` and `missedDays()` of the website. New
    York's calendar is only known from 1986. Another country's holidays are not, so a file from there is questioned
    only when far more weekdays are missing than its holidays can explain."""
    has, a, b = set(days), days[0], days[-1]
    first, last = date.fromordinal(a + 719163).year, date.fromordinal(b + 719163).year
    # Which days of the week trade is learned year by year, because markets change them.
    usual, weeks = _open_weekdays(range(a, b + 1), has), {}
    for y in range(first, last + 1):
        span = range(max(a, _day(y, 1, 1)), min(b, _day(y, 12, 31)) + 1)
        weeks[y] = _open_weekdays(span, has) if sum(_weekday(d) == 0 for d in span) > 7 else usual

    def trades(d):
        return weeks[min(last, max(first, date.fromordinal(d + 719163).year))][_weekday(d)]

    def bond(d):                                               # Columbus Day and Veterans Day: bonds only
        y = date.fromordinal(d + 719163).year
        v = _day(y, 11, 11)
        return d == _nth(y, 10, 0, 2) or d == v + (_weekday(v) == 6)

    every, weekdays = all(usual), [d for d in range(a, b + 1) if _weekday(d) < 5 and trades(d)]
    shut, bonds = [d for d in weekdays if not trading_day(d)], [d for d in weekdays if bond(d)]
    ny = sum(d in has for d in shut) <= len(shut) / 4
    no_bonds = ny and len(bonds) > 1 and sum(d in has for d in bonds) <= len(bonds) / 4

    def never(d):                                              # a date with no row in any other year is a holiday there
        t, seen = date.fromordinal(d + 719163), 0
        for y in range(first, last + 1):
            u = _same_day(y, t)
            if u == d or u < a or u > b or not trades(u):
                continue
            if u in has:
                return False
            seen += 1
        return seen > 0

    def due(d):
        if not trades(d):
            return False
        t = date.fromordinal(d + 719163)
        if all(weeks[t.year]):
            return True
        if not trading_day(d) if _weekday(d) < 5 else (t.month, t.day) in ((12, 24), (12, 25), (12, 31), (1, 1)):
            return False
        return not (no_bonds and bond(d)) and (ny or not never(d))

    start = max(a, _1986)
    rows = Counter(map(_weekday, days))
    gone = [d for d in range(max(a + 1, start), b + 1) if d not in has and rows[_weekday(d)] > 0.01 * len(days)
            and due(d)]
    shut = [d for d in range(start, b + 1) if _weekday(d) < 5 and not trading_day(d)]
    ones = [d in has for d in shut if (date.fromordinal(d + 719163).month, date.fromordinal(d + 719163).day) == (1, 1)]
    # A file with a row every weekday has New Year's Day too, which no country's market does.
    own = sum(ones) > len(ones) / 2 and sum(d in has for d in shut) >= 0.9 * len(shut)
    return gone if every or ny or own or len(gone) > 10 + 6 * (b - start) / 365.25 else []


def _same_day(y: int, t: date) -> int:
    """The same date in another year; February 29 becomes March 1, as on the website."""
    return _day(y, 3, 1) if (t.month, t.day) == (2, 29) and not calendar.isleap(y) else _day(y, t.month, t.day)


def check_dates(dates: pd.DatetimeIndex) -> tuple[int | None, list[str]]:
    """(periods per year, or None; problems). Silence about missing months would be a false clean bill."""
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
    gone = missed_days(days) if ppy == 252 else []
    wide = [i for i in np.flatnonzero(gaps > limit) if not (gone and days[i] >= _1986)]
    if len(wide) or gone:
        n = int(sum(max(1, round(gaps[i] / per) - 1) for i in wide)) + len(gone)
        after = dates[wide[0]] if len(wide) else dates[max(i for i, d in enumerate(days) if d < gone[0])]
        problems.append(f"{n} {unit}{'s are' if n > 1 else ' is'} missing"
                        f"{', starting' if n > 1 else ''} after {after:%Y-%m-%d}. Add the missing returns, or "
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


# --- what the numbers are ------------------------------------------------------------------------------------------


FACTOR = ("looks like growth factors, such as 1.004 for a gain of 0.4%, not returns.\n"
          "Subtract 1 from each value (if they are near 100, divide by 100 first). If 1.004 means\n"
          "1.004%, add percent signs.")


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


def prepare(values: pd.Series, signed: bool, ppy: int | None) -> Prepared:
    """What must happen before this column can be audited. Values under a heading with a percent sign ("Return %")
    become decimals, unless that would leave less than 1% of movement a year."""
    name = str(values.name)
    basis = basis_of(name)
    if (basis, ppy) in (("mtd", 12), ("qtd", 4)):
        basis = None                                       # the month so far, read at month end, is the month's return
    mid = float(np.sort(values.abs().to_numpy())[len(values) // 2]) if len(values) else 0.0
    heading = name.lower().replace("_", " ")
    points = bool(_BPS.search(heading)) and not signed
    scaled = points or (bool(_PERCENT_NAME.search(heading)) and not signed
                        and (basis == "cum" or mid * (ppy or 252) >= 1))
    if scaled:
        values = values / (10_000 if points else 100)
    kind = "total" if basis == "cum" else basis or kind_of(values.to_numpy())
    curve = kind == "levels" and not _NAMED_BALANCE.search(name) and values.max() < 1000  # nothing says it is a balance
    units = total_units(values.to_numpy(), signed or scaled, curve) if kind == "total" or curve else []
    return Prepared("total" if curve else kind, values, scaled, units)


def candidates_as_returns(frame: pd.DataFrame, table: Table | None = None) -> tuple[pd.DataFrame, str]:
    """(returns, note). A balance or price column would win every search, so convert those; refuse money."""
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
        kinds[c] = kind = "total" if basis == "cum" else basis or kind_of(nums.to_numpy())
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
    return out.iloc[1:], f"{len(done)} of {frame.shape[1]} columns hold {what}; converted to the change each period."
