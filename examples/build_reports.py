"""Regenerate the two sample reports the website links to, with the engine's own output unedited.

Run:  python examples/build_reports.py      (same as `overfitguard validate ... --kfold 5 --html ...`)

The only additions are the page's description for search engines and the links under the report.
"""
from __future__ import annotations

import contextlib
import io
import tempfile
from pathlib import Path

from overfitguard.cli import main

HERE = Path(__file__).parent
SAMPLES = {
    "mirage": (500, "a backtest with an in-sample Sharpe of 2.29 that fails its sealed out-of-sample holdout (-0.68)."),
    "sample": (300, "a strategy that survives the Deflated Sharpe Ratio for the trials tried and holds up on its "
                    "sealed out-of-sample holdout."),
}
NAV = """<nav id='sampleNav' aria-label='OverfitGuard' style='margin:18px 2px 40px;font-size:14px;line-height:1.9'>\
<style>#sampleNav{color:#57606a}#sampleNav a{color:#0b5cad}@media(prefers-color-scheme:dark){#sampleNav{color:#9198a1}\
#sampleNav a{color:#58a6ff}}@media print{#sampleNav{display:none}}</style>\
This is the report the open-source engine generates, unedited.<br><a href='/'>&larr; OverfitGuard home</a> &middot; \
<a id='sampleAudit' href='/web/' style='font-weight:600'>Audit your own strategy, free &rarr;</a> &middot; \
<a id='sampleMgr' href='/for-managers'>Raising capital? See a signed Verified Report &rarr;</a></nav>"""


def engine_report(name: str) -> str:
    with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
        out = Path(tmp) / "report.html"
        main(["validate", str(HERE / f"{name}_returns.csv"), "--trials", str(SAMPLES[name][0]), "--kfold", "5",
              "--html", str(out)])
        return out.read_text(encoding="utf-8")


def page(name: str) -> str:
    head = (f"<meta name='description' content='Sample OverfitGuard report: {SAMPLES[name][1]} Generated unedited by "
            "the open-source engine.'><meta name='robots' content='noindex'>")
    return engine_report(name).replace("<meta name='viewport'", head + "<meta name='viewport'", 1).replace(
        "</main>", NAV + "</main>", 1)


if __name__ == "__main__":
    for sample in SAMPLES:
        (HERE / f"{sample}_report.html").write_text(page(sample), encoding="utf-8")
        print(f"wrote {sample}_report.html")
