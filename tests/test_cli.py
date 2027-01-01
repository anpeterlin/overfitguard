"""Tests for the command-line CSV handling.

These lock down a real, environment-dependent bug: under pandas >= 2 a date column
reports its dtype as ``str`` (not ``object``), so the old date-detection let the date
column survive ``to_numeric`` as an all-NaN column and be picked as the "returns"
series — silently yielding a zero-length result. See ``cli._read_csv``.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from overfitguard.cli import _one_series, _read_csv, main
from overfitguard.ingest import starts_again


def _returns(n: int = 2600, seed: int = 0) -> np.ndarray:
    return np.random.default_rng(seed).normal(0.001, 0.008, n)


def _write_with_date_index(path, returns) -> None:
    """Write a CSV exactly like the bundled sample: an *unnamed* leading date column."""
    dates = pd.bdate_range("2014-01-02", periods=len(returns))
    pd.DataFrame({"returns": returns}, index=dates).to_csv(path)  # -> header ",returns"


def test_unnamed_date_index_is_not_read_as_returns(tmp_path):
    # The regression: an unnamed date column must NOT become an all-NaN "returns" series.
    csv = tmp_path / "s.csv"
    r = _returns()
    _write_with_date_index(csv, r)

    series = _one_series(_read_csv(str(csv)), None)
    assert len(series) == len(r)                 # was 0 before the fix
    assert not series.isna().any()
    np.testing.assert_allclose(series.to_numpy(), r, rtol=1e-6)


def test_named_date_column_moved_to_index(tmp_path):
    csv = tmp_path / "s.csv"
    r = _returns()
    dates = pd.bdate_range("2014-01-02", periods=len(r))
    pd.DataFrame({"date": dates, "returns": r}).to_csv(csv, index=False)

    df = _read_csv(str(csv))
    assert list(df.columns) == ["returns"]       # date column consumed as the index
    assert len(_one_series(df, None)) == len(r)


def test_plain_returns_column_no_date(tmp_path):
    csv = tmp_path / "s.csv"
    r = _returns()
    pd.DataFrame({"returns": r}).to_csv(csv, index=False)
    assert len(_one_series(_read_csv(str(csv)), None)) == len(r)


def test_named_column_selection_and_missing_column(tmp_path):
    csv = tmp_path / "s.csv"
    r = _returns()
    pd.DataFrame({"date": pd.bdate_range("2014-01-02", periods=len(r)),
                  "alpha": r, "beta": r * 2}).to_csv(csv, index=False)
    df = _read_csv(str(csv))
    assert len(_one_series(df, "beta")) == len(r)
    with pytest.raises(SystemExit):
        _one_series(df, "does_not_exist")


def test_csv_with_no_numeric_column_errors(tmp_path):
    csv = tmp_path / "s.csv"
    pd.DataFrame({"date": pd.bdate_range("2014-01-02", periods=5),
                  "label": list("abcde")}).to_csv(csv, index=False)
    with pytest.raises(SystemExit):
        _read_csv(str(csv))


def test_main_validate_end_to_end(tmp_path, capsys):
    csv = tmp_path / "s.csv"
    _write_with_date_index(csv, _returns())
    rc = main(["validate", str(csv), "--trials", "50"])
    out = capsys.readouterr().out
    assert rc == 0
    assert "2600 periods" in out                 # reads the whole series, not zero
    assert "INSUFFICIENT_DATA" not in out


def test_a_pass_that_hangs_on_one_return_says_so_and_a_huge_one_is_asked_about(tmp_path, capsys):
    i = np.arange(60)
    r = np.round(0.25 + 2.2 * np.sin(i * 1.7) + 0.6 * np.cos(i * 0.61), 2)
    r[26] = 62
    csv = tmp_path / "one.csv"
    days = pd.date_range("2019-01-31", periods=60, freq="ME")
    csv.write_text("Date,Net Return\n" + "".join(f"{d:%Y-%m-%d},{x}%\n" for d, x in zip(days, r)))
    with pytest.raises(SystemExit, match=r"One return is far larger.*March 2021: \+62\.0%.*--confirm-large"):
        main(["validate", str(csv), "--trials", "1"])
    capsys.readouterr()
    assert main(["validate", str(csv), "--trials", "1", "--confirm-large"]) == 0
    got = capsys.readouterr()
    assert "LIKELY_REAL" in got.out
    assert "note: without its best month (March 2021, +62.0%), this record would not pass." in got.err


def test_main_demo_runs_without_files(capsys):
    rc = main(["demo", "--trials", "50"])
    out = capsys.readouterr().out
    assert rc == 0
    assert "VERDICT" in out                       # produced a real verdict
    assert "overfitguard.com" in out              # CLI -> hosted-product bridge is present


def test_main_screen_end_to_end_with_date_index(tmp_path, capsys):
    csv = tmp_path / "c.csv"
    rng = np.random.default_rng(1)
    frame = pd.DataFrame({f"cfg_{i}": rng.normal(0, 0.01, 2600) for i in range(20)})
    frame.insert(0, "date", pd.bdate_range("2014-01-02", periods=2600))
    frame.to_csv(csv, index=False)
    rc = main(["screen", str(csv), "--bootstrap", "200"])
    out = capsys.readouterr().out
    assert rc == 0
    assert "Searched 20 candidates over 2600 periods" in out


def test_newest_first_csv_is_read_oldest_first(tmp_path, capsys):
    from overfitguard.cli import _read_csv

    p = tmp_path / "desc.csv"
    p.write_text("Date,Return\n2024-01-04,0.03\n2024-01-03,0.02\n2024-01-02,0.01\n")
    assert _read_csv(str(p))["Return"].tolist() == [0.01, 0.02, 0.03]
    assert "newest date first" in capsys.readouterr().err

    p.write_text("Date,Return\n20240102,0.01\n20240103,0.02\n")
    assert _read_csv(str(p))["Return"].tolist() == [0.01, 0.02]


def test_demo_shows_what_it_says(capsys):
    # It announced "looks great in-sample" and then printed an in-sample Sharpe of 0.06.
    import re

    main(["demo"])
    out = capsys.readouterr().out
    inside, outside = (float(re.search(rf"{part}-of-sample (-?[\d.]+)|{part}-sample (-?[\d.]+)", out)[i])
                       for part, i in (("in", 2), ("out", 1)))
    assert inside > 1 > 0 > outside and "FAILS_OUT_OF_SAMPLE" in out


def test_the_sample_reports_are_what_the_engine_writes_today():
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parents[1] / "examples" / "build_reports.py"
    spec = importlib.util.spec_from_file_location("build_reports", path)
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    for name in build.SAMPLES:
        assert (path.parent / f"{name}_report.html").read_text(encoding="utf-8") == build.page(name), name


def test_the_course_capstone_and_chapter_two_do_what_they_say(tmp_path, capsys, monkeypatch):
    import importlib.util
    import re
    import shutil
    from pathlib import Path

    course = Path(__file__).resolve().parents[1] / "course"
    (tmp_path / "data").mkdir()
    for f in ("capstone.py", "data/prices.csv", "data/your_strategy.csv"):
        shutil.copy(course / "labs" / f, tmp_path / f)
    spec = importlib.util.spec_from_file_location("capstone", tmp_path / "capstone.py")
    lab = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(lab)
    monkeypatch.setattr("sys.argv", ["capstone.py"])
    lab.main()
    out = capsys.readouterr().out
    assert "Benchmark Sharpe 0.84" in out and "Benchmark ignored" not in out
    mine = tmp_path / "mine.csv"
    pd.DataFrame({"returns": _returns()}).to_csv(mine, index=False)
    monkeypatch.setattr("sys.argv", ["capstone.py", str(mine), "1"])
    with pytest.raises(ValueError, match="no dates.*periods_per_year"):
        lab.main()
    monkeypatch.setattr("sys.argv", ["capstone.py", str(mine), "1", "252"])
    lab.main()
    out = capsys.readouterr().out
    assert "LIKELY_REAL" in out and "Benchmark Sharpe" not in out and "It has not beaten a benchmark yet" in out

    text = (course / "02-the-four-defenses.md").read_text(encoding="utf-8")
    code = re.search(r"```python\n(import numpy.*?)```", text, re.DOTALL)[1]
    exec(code, {})
    printed = capsys.readouterr().out
    for line in re.search(r"```\n(VERDICT.*?)```", text, re.DOTALL)[1].strip().splitlines():
        assert line in printed


def test_the_last_part_is_given_in_numbers():
    import numpy as np

    from overfitguard import html_report, validate

    x = np.random.default_rng(4).normal(0.01, 0.01, 100)
    for n, last in ((60, 30), (83, 30), (90, 32), (100, 35)):
        result = validate(x[:n], periods_per_year=12)
        assert result.n_holdout == last
        assert f"Track record: {n} periods (monthly), the last {last} of them scored separately" in result.report()
        assert "measured against zero" in result.report()
        page = html_report(result)
        assert f"the last {last} scored separately" in page and "measured against zero" in page
    assert "scored separately" not in validate(x[:40], periods_per_year=12).report()


def test_the_readme_examples_run_as_written(capsys):
    import re
    from pathlib import Path

    text = (Path(__file__).resolve().parents[1] / "README.md").read_text(encoding="utf-8")
    for code in re.findall(r"```python\n(.*?)```", text, re.DOTALL):
        exec(code, {})
    out = capsys.readouterr().out
    assert "1000 periods (daily)" in out and "Track record: 84 periods (monthly), the last 30 of them" in out


def _months(n=84):
    return pd.date_range("2020-01-01", periods=n, freq="MS") + pd.offsets.MonthEnd(0)


def _validate(tmp_path, frame, *more):
    path = tmp_path / "r.csv"
    frame.to_csv(path, index=False)
    main(["validate", str(path), "--trials", "1", *more])


def test_two_columns_of_dates_the_one_that_ends_the_period_or_a_question(tmp_path, capsys):
    days, r = _months(), np.random.default_rng(1).normal(0.011, 0.015, 84)
    prior = days - pd.offsets.MonthEnd(1)
    _validate(tmp_path, pd.DataFrame({"Prior Date": prior, "Date": days, "Net Return": r}))
    out = capsys.readouterr()
    assert "2020-01-31 to 2026-12-31" in out.out
    assert "The dates come from “Date”" in out.err + out.out and "Not used: “Prior Date”" in out.err + out.out
    two = pd.DataFrame({"Report Date": days + pd.offsets.MonthEnd(1), "Period": days, "Net Return": r})
    with pytest.raises(SystemExit, match="--date-column"):
        _validate(tmp_path, two)
    _validate(tmp_path, two, "--date-column", "Period")
    assert "2020-01-31 to 2026-12-31" in capsys.readouterr().out


@pytest.mark.parametrize("head", ["Calendar Year So Far", "XQ", "Return"])
def test_a_total_that_starts_again_each_january_is_refused_under_any_heading(tmp_path, capsys, head):
    days, r = _months(), np.random.default_rng(2).normal(0.009, 0.015, 84)
    so_far = (pd.Series(1 + r).groupby(days.year).cumprod() - 1).round(6)
    frame = pd.DataFrame({"Date": days, head: [f"{x:.2%}" for x in so_far]})
    with pytest.raises(SystemExit, match="starts again each January"):
        _validate(tmp_path, frame)
    _validate(tmp_path, frame, "--period-returns")
    assert "Read 84 monthly returns" in capsys.readouterr().out


def test_ordinary_returns_are_not_taken_for_a_running_total():
    rng, wrong = np.random.default_rng(3), 0
    for n in (24, 36, 60, 84, 120):
        days = pd.date_range("2019-04-01", periods=n, freq="MS") + pd.offsets.MonthEnd(0)
        for _ in range(400):
            wrong += bool(starts_again(rng.normal(0.9, 1.5, n), days, 12))
            wrong += bool(starts_again(rng.standard_t(5, n), days, 12))
    assert wrong < 4


def test_a_count_is_no_name(tmp_path, capsys):
    days, r = _months(), np.random.default_rng(4).normal(0.011, 0.015, 84)
    frame = pd.DataFrame({"Date": days, "Net Return": r, "Class": 5 + np.arange(84) // 17})
    _validate(tmp_path, frame)
    assert "a count, not returns" in "".join(capsys.readouterr())
    frame["Class"] = np.where(np.arange(84) < 40, 81234567, 91230000)
    with pytest.raises(SystemExit, match="change over time"):
        _validate(tmp_path, frame.rename(columns={"Class": "Account"}))
