"""The same random files as web/_parity/check_worldreturns.mjs, read by the command line and answered honestly.
Each file carries its true record. The tool must give that record, or ask a question whose honest answer leads there,
or refuse for the real reason. By hand: WORLD=3000 FROM=100000 pytest tests/test_world.py, which names every seed it
got wrong."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from overfitguard import cli

ROOT = Path(__file__).resolve().parents[1]
EXPORT = """const { world } = await import(process.argv[1]); const from = +process.argv[2], n = +process.argv[3];
for (let s = from; s < from + n; s++) { const w = world(s); delete w.grid; w.refuse = w.refuse ? 1 : 0; delete w.says;
console.log(JSON.stringify(w)); }"""
ALARM = re.compile(r"missing|not in order|could not be read|in the future|before 1900|more than once|looks closed|"
                   r"no row for|don't show how often|days apart|Not everything")


def worlds(first, count):
    node = shutil.which("node")
    if not node:
        pytest.skip("the files are made with node")
    script = (ROOT / "web" / "_parity" / "worldreturns.mjs").as_uri()
    out = subprocess.run([node, "--input-type=module", "-e", EXPORT, script, str(first), str(count)], check=True,
                         capture_output=True, encoding="utf-8").stdout
    return [json.loads(line) for line in out.split("\n") if line]


class Wrong(Exception):
    """The tool asked something that has no true answer."""


class Read(Exception):
    """Raised in place of the test itself, with the returns that would be tested."""


def flat(s):
    return " ".join(s.split())


def only(found, what):
    if len(found) != 1:
        raise Wrong(f"{what}: {len(found)} answers fit")
    return found[0]


def answer(w, said):
    """What a person who knows the file adds to the command after this message."""
    first = w["truth"]["v"][0] * (1 if w["units"] == "decimal" else 100) if w.get("units") else None
    if "--name" in said and "rows for" in said or "change over time" in said:
        if not w["names"]:
            raise Wrong("asked for a name in a file without several")
        if w.get("renamed") or w.get("sums"):
            return ["--name", "all"]
        names = re.findall(r"^  (['\"])(.*)\1, [\d,]+ rows?, ", said, re.MULTILINE)
        mine = [n for _, n in names if all(x in w["who"] for x in n.split(", ")) and not any(
            a != w["who"] and all(x in a for x in n.split(", ")) for a in w["all"])]
        return ["--name", only(mine, "name")]
    if "tables of monthly returns" in said:
        label = w.get("rows") or w.get("table")
        if not label:
            raise Wrong("asked which table in a file with one")
        found = [(t, e) for _, t, e in re.findall(r"^  (['\"])(.*)\1, \d+ to \d+, first entry (\S+)", said,
                                                  re.MULTILINE) if label in t]
        found = [x for x in found if x[0] == label] or found
        if len(found) > 1:
            found = [x for x in found if abs(number(x[1]) - first) < 6e-3]
        return ["--column", only(found, "table " + label)[0]]
    if "--first-month" in said:
        if not w.get("first"):
            raise Wrong("asked which year a table begins in")
        return ["--first-month", w["first"]]
    if "several columns of numbers" in said:
        if w.get("single") or not w.get("column"):
            raise Wrong("asked which column in a file with one, or with a table")
        names = [n for _, n in re.findall(r"^  (['\"])(.*)\1, first entry ", said, re.MULTILINE)]
        return ["--column", only([n for n in names if flat(n) == flat(w["column"])], "column " + w["column"])]
    if "percents?" in said:
        if w["units"] == "signed" or w.get("values"):
            raise Wrong("asked about percents")
        return ["--percent"] if w["units"] == "percent" else ["--as-is"]
    if "--cumulative" in said:
        if w.get("answer") == "level":
            return ["--cumulative", "growth"] if "cumulative growth" in said else ["--balances"]
        if w.get("answer") != "total":
            return ["--as-is"]
        if "Add --cumulative to convert" in said:
            return ["--cumulative"]
        up = 100.0
        for x in w["truth"]["v"]:
            up *= 1 + x
        fits = [u for u, pct in re.findall(r"--cumulative (\w+) if \S+ means up (\S+)% since", said)
                if abs(float(pct) - up + 100) < 0.02 * abs(up - 100) + 0.02]
        return ["--cumulative", only(fits, "running total")]
    if "--balances" in said and w.get("answer") == "level":
        return ["--balances"]
    return None


def number(s):
    s = s.strip().replace("\u2212", "-")
    v = float(re.sub(r"[()$%+]", "", s).replace(",", "."))
    return -v if s.startswith("(") else v


def run(w, path, monkeypatch):
    """(returns or None, periods a year, the last message, the questions)."""
    def stop(returns, periods_per_year, **_):
        raise Read(returns, periods_per_year)

    monkeypatch.setattr(cli, "validate", stop)
    argv, asked = ["validate", str(path), "--trials", "1"], []
    while True:
        try:
            cli.main(argv)
        except Read as got:
            return (*got.args, "", asked)
        except SystemExit as said:
            more = answer(w, str(said))
            if not more:
                return None, None, str(said), asked
            if more in asked:
                raise Wrong("a question that comes back: " + str(said)) from None
            asked.append(more)
            argv += more


def faults(w, returns, periods, said, notes):
    v, when = w["truth"]["v"], w["truth"]["when"]
    if w["refuse"]:
        good = "a column for each month" in said or "for each month" in said or "Interactive Brokers" in said
        return [] if returns is None and good else ["read a file that can't be read" if returns is not None
                                                    else "refused for another reason: " + said]
    damage = w.get("damage")
    if returns is None:
        named = {"text": "not a number we can read", "twice": "same date", "month": "missing"}.get(damage)
        return [] if named and named in said else ["refused: " + said]
    if damage:
        named = {"twice": "more than once", "month": r"missing|no row for"}.get(damage, "not a number we can read")
        return [] if re.search(named, notes) else ["the damage isn't named: " + notes]
    if len(returns) != len(v):
        return [f"{len(returns)} returns, not {len(v)}"]
    out, near = [], w.get("near") or 1e-9
    off = next((i for i, (a, b) in enumerate(zip(returns, v)) if abs(a - b) > near), None)
    if off is not None:
        out.append(f"return {off} is {returns.iloc[off]}, not {v[off]}")
    if periods != w["truth"]["ppy"]:
        out.append(f"{periods} periods a year, not {w['truth']['ppy']}")
    k = 10 if w.get("exact") or w["truth"]["ppy"] != 12 else 7
    if w["truth"]["ppy"] != 4:
        days = [f"{d:%Y-%m-%d}"[:k] for d in returns.index]
        off = next((i for i, (a, b) in enumerate(zip(days, when)) if a != b[:k]), None)
        if off is not None:
            out.append(f"date {off} is {days[off]}, not {when[off]}")
    bad = ALARM.search(notes)
    if bad:
        out.append("a false alarm: " + notes[max(0, bad.start() - 80):bad.end() + 120])
    out += [f"doesn't say {x!r}" for x in w.get("quoted") or [] if x not in notes]
    claims = len(re.findall(r"(?:stands|says [^.]*) beside \d", notes))
    if w.get("claims") is not None and claims != w["claims"]:
        out.append(f"makes {claims} claims, not {w['claims']}: {notes[:400]}")
    about = re.search("stands above|stands beside|beside \\d|the file says", notes)
    if about and (w.get("clean") or w.get("loose") and about[0] != "the file says"):
        out.append("says what the file doesn't: " + notes[max(0, about.start() - 80):about.end() + 120])
    marks, sure = re.search(r"marks (\d+) return", notes), w.get("estimated") or 0
    want = max(w["marks"] or 0, sure) + (sure if w.get("renamed") else 0)
    if int(marks[1] if marks else 0) != want:
        out.append(f"says {marks[1] if marks else 0} marked returns, not {want}")
    return out


def test_random_files_are_read_right_or_asked_about_or_refused(tmp_path, monkeypatch, capsys):
    first, count = int(os.environ.get("FROM", 1)), int(os.environ.get("WORLD", 400))
    wrong, told = [], {"files": count, "asked": 0, "refused": 0, "right": 0}
    for w in worlds(first, count):
        path = tmp_path / w["name"]
        path.write_bytes(w["text"].encode("utf-8"))
        cli._said.clear()
        try:
            returns, periods, said, asked = run(w, path, monkeypatch)
            bad = faults(w, returns, periods, said, " ".join(cli._said))
            told["asked"] += bool(asked)
            told["refused"] += returns is None
        except Wrong as e:
            bad = [str(e)]
        told["right"] += not bad
        if bad:
            wrong.append(f"seed {w['seed']} ({w['kind']}): " + "; ".join(bad).replace("\n", " ")[:400])
        path.unlink()
    capsys.readouterr()
    with capsys.disabled():
        print("\n" + json.dumps(told))
    assert not wrong, "\n".join(wrong)
