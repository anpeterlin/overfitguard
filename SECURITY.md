# Security Policy

## Supported versions

OverfitGuard is pre-1.0; only the latest released version on PyPI receives fixes.

| Version | Supported |
|---|---|
| latest `0.5.x` | ✅ |
| older | ❌ |

## Reporting a vulnerability

Please **do not open a public issue** for security-sensitive reports. Instead, use GitHub's private
vulnerability reporting: on the repository's **Security** tab, click **"Report a vulnerability."** You can
also write to support@overfitguard.com. We aim to acknowledge within 1 business day. The full policy is at
https://www.overfitguard.com/security.

## Scope and threat model

OverfitGuard is mostly local software, which shapes what "security" means here:

- **The Python library and CLI run entirely on your machine.** They read a returns file and compute a
  verdict — no network calls, no telemetry, no data leaves your environment.
- **The website's checks run in the browser.** Your files are not uploaded. The site makes requests to sign you
  in, seal a file (its fingerprint only), take payment through Stripe, count visits and report errors. Issuing a
  Verified Report is the one feature that sends returns to our server; they are not stored.
- OverfitGuard is **research/due-diligence tooling, not financial advice**, and a `LIKELY_REAL`
  verdict is not a recommendation to trade.

Reports we especially want: input handling that could crash or mislead (e.g. a crafted CSV that
produces a wrong verdict), any path by which strategy data could leak, or dependency vulnerabilities.
