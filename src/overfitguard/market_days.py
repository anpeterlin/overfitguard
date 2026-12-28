"""The days a market is closed, and what a daily record leaves out or has too much of: the website's calendar
(web/ingest.js) in Python, rule for rule. Days are whole numbers counted from 1 January 1970, as numpy counts them.
"""
from __future__ import annotations

import calendar
import functools
import math
from dataclasses import dataclass
from datetime import date

_EPOCH = date(1970, 1, 1).toordinal()


def day(y: int, m: int, d: int) -> int:
    return date(y, m, d).toordinal() - _EPOCH


def _date(d: int) -> date:
    return date.fromordinal(d + _EPOCH)


def weekday(d: int) -> int:
    return (d + 3) % 7                                        # Monday is 0


def _listed(text: str) -> frozenset[int]:
    return frozenset(day(*map(int, s.split("-"))) for s in text.split())


# New York closed on these days for a funeral, an attack or a storm.
_ONCE = _listed("1985-09-27 1994-04-27 2001-09-11 2001-09-12 2001-09-13 2001-09-14 2004-06-11 2007-01-02 2012-10-29 "
                "2012-10-30 2018-12-05 2025-01-09")
_LONDON = _listed("1995-05-01 1995-05-08 1999-12-31 2002-05-27 2002-06-03 2002-06-04 2011-04-29 2012-05-28 2012-06-04 "
                  "2012-06-05 2020-05-04 2020-05-08 2022-05-30 2022-06-02 2022-06-03 2022-09-19 2023-05-08")
_TOKYO = _listed("2019-04-30 2019-05-01 2019-05-02 2019-10-22 2020-07-20 2020-07-23 2020-07-24 2020-08-10 2020-08-11 "
                 "2020-10-12 2021-07-19 2021-07-22 2021-07-23 2021-08-09 2021-08-11 2021-10-11 2020-10-01")
_1986 = day(1986, 1, 1)                                       # New York's older holidays aren't in our calendar


def _nth(y: int, m: int, wd: int, n: int) -> int:
    first = day(y, m, 1)
    return first + (wd - weekday(first)) % 7 + 7 * (n - 1)


def _easter(y: int) -> int:
    a, b, c = y % 19, y // 100, y % 100
    h = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    k = (32 + 2 * (b % 4) + 2 * (c // 4) - h - c % 4) % 7
    m, d = divmod(h + k - 7 * ((a + 11 * h + 22 * k) // 451) + 114, 31)
    return day(y, m, d + 1)


@functools.cache
def _holidays(y: int) -> frozenset[int]:
    """New York's holidays. A New Year's Day on a Saturday is not made up."""
    def near(m, d):
        t = day(y, m, d)
        return t + {5: -1, 6: 1}.get(weekday(t), 0)

    may = day(y, 5, 31)
    out = {near(7, 4), near(12, 25), _nth(y, 2, 0, 3), _easter(y) - 2, may - weekday(may), _nth(y, 9, 0, 1),
           _nth(y, 11, 3, 4)}
    if weekday(day(y, 1, 1)) != 5:
        out.add(near(1, 1))
    if y >= 1998:
        out.add(_nth(y, 1, 0, 3))
    if y >= 2022:
        out.add(near(6, 19))
    return frozenset(out)


def trading_day(d: int) -> bool:
    """Was New York open?"""
    return weekday(d) < 5 and d not in _holidays(_date(d).year) and d not in _ONCE


_MARKETS = ("ny", "bond", "none", "xmas", "london", "toronto", "frankfurt", "tokyo")


@functools.cache
def _shuts(market: str, y: int) -> dict[int, str]:
    """The weekdays a market is closed in a year: {day: the name of its rule}. '?' marks a day that was moved or added
    once, or differs between sources: a row there is neither missing nor too much. 'xmas' closes only for New Year's Day
    and Christmas, as futures markets and some reports do."""
    out: dict[int, str] = {}

    def put(name, t):
        if weekday(t) < 5:
            out[t] = name

    def last(m):                                              # the last Monday
        t = day(y, m, calendar.monthrange(y, m)[1])
        return t - weekday(t)

    def after(t):
        return t + {5: 2, 6: 1}.get(weekday(t), 0)

    def maybe(days):
        for t in days:
            if _date(t).year == y:
                put("?", t)

    def boxing():
        c = day(y, 12, 25)
        w = weekday(c)
        put("xmas", c + 2 if w > 4 else c)
        put("boxing", c + 3 if w in (4, 5) else c + 1)

    good_friday, easter_monday = _easter(y) - 2, _easter(y) + 1
    if market in ("ny", "bond"):
        for t in _holidays(y):
            x = _date(t)
            put("good friday" if t == good_friday else f"ny{x.month}{'b' if x.month == 12 or x.day > 24 else ''}", t)
        for t in _ONCE:
            if _date(t).year == y:                            # a futures or bond record may have a row then
                put("?", t)
        if market == "bond":
            v = day(y, 11, 11)
            put("columbus", _nth(y, 10, 0, 2))
            put("veterans", v + (weekday(v) == 6))
            if weekday(v) == 5:
                put("?", v - 1)
    elif market == "xmas":
        put("new year", day(y, 1, 1))
        put("xmas", day(y, 12, 25))
        for t in (day(y, 1, 1), day(y, 12, 25)):
            if weekday(t) > 4:
                put("?", t + (2 if weekday(t) == 5 else 1))
                put("?", t - (1 if weekday(t) == 5 else 2))
        if weekday(day(y + 1, 1, 1)) == 5:
            put("?", day(y, 12, 31))
        put("?", good_friday)                                 # futures markets rest on some of these
        maybe(_ONCE)
    elif market == "london":
        put("new year", after(day(y, 1, 1)))
        put("good friday", good_friday)
        put("easter", easter_monday)
        put("may", _nth(y, 5, 0, 1))
        put("spring", last(5))
        put("summer", last(8))
        boxing()
        maybe(_LONDON)
    elif market == "toronto":
        put("new year", after(day(y, 1, 1)))
        if y >= 2008:
            put("family", _nth(y, 2, 0, 3))
        put("good friday", good_friday)
        put("victoria", day(y, 5, 24) - weekday(day(y, 5, 24)))
        put("canada", after(day(y, 7, 1)))
        put("civic", _nth(y, 8, 0, 1))
        put("labour", _nth(y, 9, 0, 1))
        put("thanks", _nth(y, 10, 0, 2))
        boxing()
        maybe((day(2001, 9, 11), day(2001, 9, 12)))
    elif market == "frankfurt":
        for m, d in ((1, 1), (5, 1), (12, 24), (12, 25), (12, 26), (12, 31)):
            put(f"{m},{d}", day(y, m, d))
        put("good friday", good_friday)
        put("easter", easter_monday)
        put("?", _easter(y) + 50)
        put("?", day(y, 10, 3))
        maybe((day(2017, 10, 31),))
    elif market == "tokyo":
        drift = 0.242194 * (y - 1980) - (y - 1980) // 4
        spring, autumn = math.floor(20.8431 + drift), math.floor(23.2488 + drift)
        fixed = [(2, 11), (2, 23), (3, spring), (4, 29), (5, 3), (5, 4), (5, 5), (9, autumn), (11, 3), (11, 23),
                 (12, 23)]
        if y >= 2016:
            fixed.append((8, 11))
        if y < 2003:
            fixed.append((9, 15))
        if 1996 <= y < 2003:
            fixed.append((7, 20))
        if y < 2000:
            fixed += [(1, 15), (10, 10)]
        unsure = (3, 9, 12) if y >= 2020 else (2, 3, 9, 12)
        for m, d in fixed:
            put("?" if m in unsure and d != 11 else f"{m},{d}", day(y, m, d))
        if y >= 2000:
            put("age", _nth(y, 1, 0, 2))
            put("sports", _nth(y, 10, 0, 2))
        if y >= 2003:
            put("marine", _nth(y, 7, 0, 3))
            put("aged", _nth(y, 9, 0, 3))
        for m, d in fixed:                                    # a holiday on a Sunday moves to the next free day
            t = day(y, m, d)
            if weekday(t) == 6:
                while t in out or weekday(t) == 6:
                    t += 1
                put("?", t)
        aged = _nth(y, 9, 0, 3)
        if y >= 2003 and day(y, 9, autumn) - aged == 2:
            put("?", aged + 1)
        for m, d in ((1, 1), (1, 2), (1, 3), (12, 31)):
            put(f"new year{m},{d}", day(y, m, d))
        maybe(_TOKYO)
        if weekday(day(y, 1, 1)) == 6 or weekday(day(y, 1, 2)) == 6:
            put("?", day(y, 1, 3))
            put("?", day(y, 1, 2))
    return out


@dataclass
class DayCheck:
    missing: list[int]               # days the record should have a row for
    extra: list[int]                 # days whose return needs a word, because the market looks closed
    sure: bool                       # False when another country's holidays could explain the missing ones, so ask


@dataclass
class _Fit:
    rules: dict
    cost: float
    shut: int = 0
    on: int = 0


class _Tally:
    """Per day of the week: how many days there were, how many have a row, and how many a return."""
    def __init__(self):
        self.of, self.on, self.live = [0] * 7, [0] * 7, [0] * 7


def _week(t: _Tally) -> list[bool]:
    """A weekend day trades when half of them have rows. A weekday is closed only where a weekend day trades and it
    never has one."""
    ends = [w for w in (5, 6) if t.on[w] > t.of[w] / 2]
    return [w in ends if w > 4 else not (ends and t.of[w] > 3 and t.on[w] <= t.of[w] * 0.05) for w in range(7)]


def day_check(days: list[int], returns: list[float] | None = None) -> DayCheck:
    """The days a daily record leaves out, and those with a return although its market looks closed: at weekends in a
    record without weekend rows, or on holidays if they are far better than ordinary days. The calendar is the
    one its own rows fit best: New York, US bonds, London, Toronto, Frankfurt, Tokyo, another country, every weekday,
    every day, or a week of its own such as Sunday to Friday. `returns`: a row of 0 on a closed day means nothing."""
    has, a, b = set(days), days[0], days[-1]
    first, last = _date(a).year, _date(b).year
    size = sorted(abs(x) for x in returns or () if x)
    tiny = 0.02 * size[len(size) // 2] if size else 0.0
    live = {d: 1.0 if returns is None else returns[i] for i, d in enumerate(days)
            if returns is None or abs(returns[i]) > tiny}
    whole, tally = _Tally(), {y: _Tally() for y in range(first, last + 1)}
    for d in range(a, b + 1):
        w = weekday(d)
        for t in (tally[_date(d).year], whole):
            t.of[w] += 1
            t.on[w] += d in has
            t.live[w] += d in live
    # How often a weekday row has a return at all; and far fewer returns than that, beyond chance.
    busy = sum(whole.live[:5]) / sum(whole.on[:5]) if sum(whole.on[:5]) else 1.0

    def quiet(lives, rows):
        e = busy * rows
        return lives < 0.9 * e - 2 * math.sqrt(e * (1 - busy))

    # Which days of the week trade is learned year by year, because markets change them.
    usual = _week(whole)
    weeks = {y: _week(t) if t.of[0] > 3 else usual for y, t in tally.items()}
    every = all(usual)

    def week_of(d):
        return weeks[min(last, max(first, _date(d).year))]

    def trades(d):
        return week_of(d)[weekday(d)]

    # Which market's closed days fit best? New York, unless a few days say otherwise. Every weekday without a row that
    # it calls open counts against it, and every return on a day it calls closed.
    start, sleepy = max(a, _1986), max(0.0, 1 - 5 * (1 - busy))
    weekdays = [d for d in range(start, b + 1) if weekday(d) < 5 and trades(d) and not all(week_of(d))]
    best, best_fit, best_open = "", None, set()
    for m in _MARKETS:
        f = _Fit({}, {"ny": 0.0, "none": 2.5, "xmas": 2.5}.get(m, 0.5))
        shut = {} if m == "none" else {d: r for y in range(first, last + 1) for d, r in _shuts(m, y).items()
                                       if _date(d).year == y}
        for d in weekdays:
            r = shut.get(d)
            if r and r != "?":
                u = f.rules.setdefault(r, [0, 0, 0])
                u[0] += 1
                u[1] += d in has
                u[2] += d in live
        opened, rows, lives = set(), 0, 0                     # a holiday with a return every time is a trading day
        for name, (n, on, live_on) in f.rules.items():
            if n > 1 and on == n and live_on and not quiet(live_on, n):
                opened.add(name)
                f.cost += n
            else:
                rows, lives = rows + on, lives + live_on
            f.shut += n
        shown = quiet(lives, rows)                            # rows of 0 on its holidays say nothing
        f.on = (lives if shown else rows) + sum(f.rules[k][1] for k in opened)
        for d in weekdays:
            r = shut.get(d)
            if r == "?" or r in opened:
                continue
            if r:
                f.cost += (d in live) if shown else (d in has)
            elif d not in has:
                f.cost += 1
            elif returns is not None and d not in live:
                f.cost += sleepy
        if best_fit is None or f.cost < best_fit.cost:
            best, best_fit, best_open = m, f, opened
    named = not every and best not in ("none", "xmas") and best_fit.on <= best_fit.shut / 3

    def rule(d):
        return "" if best == "none" else _shuts(best, _date(d).year).get(d, "")

    def closed(d):
        return bool(rule(d)) and rule(d) not in best_open

    # Only the United States closes for these. A record without a return on any of them is from there, so a day it
    # leaves out is missing, not a holiday.
    own = [t for y in range(first, last + 1) for t in _holidays(y) if start <= t <= b and trades(t)
           and (_date(t).month in (6, 7, 11) or _date(t).month == 1 and _date(t).day > 10)]
    kept = sum(t not in live for t in own)                    # one stray return doesn't make it another country
    us = named and best in ("ny", "bond") and kept > 1 and len(own) - kept <= max(1.0, len(own) / 10)

    @functools.cache
    def never(d):
        """A day that never has a row on the same date, the same Monday of the month or the same day after
        Easter in other years is a holiday there."""
        x, w = _date(d), weekday(d)
        tail = x.day + 7 > calendar.monthrange(x.year, x.month)[1]

        def last_of(y):
            t = _nth(y, x.month, w, 5)
            return t if _date(t).month == x.month else t - 7

        rules = [lambda y: _nth(y, x.month, w, (x.day - 1) // 7 + 1), lambda y: _easter(y) + d - _easter(x.year),
                 *([last_of] if tail else []), *(functools.partial(_same_day, _date(d - s)) for s in range(3))]
        for same in rules:
            seen = 0
            for y in range(first, last + 1):
                if y == x.year:
                    continue
                t = same(y)
                if weekday(t) == 5:
                    t += -1 if t - 1 not in has else 2
                elif weekday(t) == 6:
                    t += 1
                if a <= t <= b and not (named and closed(t)):
                    if t in has:
                        seen = 0
                        break
                    seen += 1
            if seen > (1 if us else 0):
                return True
        return False

    def expected(d):
        if not trades(d):
            return False
        if all(week_of(d)):
            return True
        x, end = _date(d), weekday(d) > 4
        if (x.month, x.day) in ((12, 25), (1, 1)) or end and (x.month, x.day) in ((12, 24), (12, 31)):
            return False                                      # no market needs a row then
        return end or not closed(d) and (d in has or not never(d))

    # Far better than the record's other returns, beyond chance: copies of good days, not an account that moves a little
    # while its market rests.
    moves, mean, var = [d for d in days if d in live], 0.0, 0.0
    for d in moves:
        mean += live[d] / len(moves)
    for d in moves:
        var += (live[d] - mean) * (live[d] - mean) / len(moves)

    def better(chosen):
        total = 0.0
        for d in chosen:
            total += live[d] - mean
        return returns is not None and len(chosen) > 0 and total > 3.5 * math.sqrt(var * len(chosen))

    rows = [d for d in moves if not all(week_of(d))]
    groups = [[d for d in rows if d >= start and weekday(d) < 5 and not trading_day(d)],
              [d for d in rows if weekday(d) < 5 and closed(d)],
              *([d for d in moves if weekday(d) == w and trades(d)] for w in (5, 6))]
    odd = {d for g in groups if better(g) for d in g}

    # Rows on days of the week this record doesn't trade. A record kept to the last day of each month has those at month
    # ends.
    def off(d):
        return _date(d + 1).day == 1 and not trades(d)

    ends = [d for d in days if off(d)]
    monthly = len(ends) >= 0.9 * sum(off(d) for d in range(a, b + 1)) and not better([d for d in ends if d in live])
    odd.update(d for d in rows if not trades(d) and not (monthly and off(d)))
    missing = [d for d in range(max(a + 1, start), b + 1) if d not in has and expected(d)]
    return DayCheck(missing, [d for d in days if d in odd], every or us or named and not missing)


def early_gap(days: list[int]) -> int:
    """Trading days missing before 1986. We don't know each holiday that far back, but we know how many days there were:
    every weekday for a record with rows on nearly all of today's holidays, else New York's days, give or take the old
    ones. 0: none that we can tell."""
    end = min(days[-1], _1986 - 1)
    if days[0] >= end:
        return 0
    has = {d for d in days if d <= end and weekday(d) < 5}
    week = [d for d in range(days[0], end + 1) if weekday(d) < 5]
    rest = [d for d in week if not trading_day(d)]
    every, years = sum(d in has for d in rest) > len(rest) * 0.85, (end - days[0]) / 365.25
    gap = len(week) - (0 if every else len(rest)) - len(has)
    return gap if gap > (1 + years / 2 if every else 3 + 4.5 * years) else 0


def _same_day(t: date, y: int) -> int:
    """The same date in another year; February 29 becomes March 1, as on the website."""
    return day(y, 3, 1) if (t.month, t.day) == (2, 29) and not calendar.isleap(y) else day(y, t.month, t.day)
