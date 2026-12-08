# OverfitGuard signing keys — out-of-origin transparency

OverfitGuard signs every [Verified Report](https://www.overfitguard.com/) attestation with an
**Ed25519** private key held only on its server. Anyone can verify a report against the matching
**public** key. This file, and the machine-readable
[`.well-known/attest-keys.json`](.well-known/attest-keys.json) beside it, are the **out-of-origin copy**
of those public keys.

## Why this file exists

The live endpoint `https://www.overfitguard.com/api/attest-keys` serves the public keys from
OverfitGuard's own origin. If that server were compromised, an attacker could swap the signing key
**and** serve the matching "public key" from the same endpoint — and a verifier who only ever fetched
the key from us would not notice.

This file breaks that single point of trust. It lives in a **public git repository** whose commit
history is timestamped by GitHub and independently archived by third parties (e.g.
[Software Heritage](https://www.softwareheritage.org/) and the
[Internet Archive](https://web.archive.org/)). We cannot silently rewrite it without the change being
visible, or diverging from those archived copies. So a key substitution becomes **detectable by
anyone** who compares the two sources.

> Scope: this makes substitution **detectable** and the record **tamper-evident and widely witnessed**.
> It does not cryptographically prevent *equivocation* (serving different key lists to different
> people) — that would need a transparency log, which is out of proportion for a two-key service today.

## Current keys

| key_id | kind | SHA-256 (SPKI) fingerprint | listed since |
| --- | --- | --- | --- |
| `k1` | production | `ea252e7618f2c2d45ea9853c29c936b9e568686b40b7979d4c2e68e6e0471f2f` | 2026-12-08 |
| `demo1` | sample | `8b8387515a5ddf0dc2e52bd7d73ca7bf0733917a768db9ecbf991605697bd1e2` | 2026-12-08 |

Retired keys are **kept** here (never removed) so older reports still verify after a rotation.

## Cross-check a report's key (what an allocator / LP does)

1. **Verify the signature.** On the report's `/verify/<id>` page (or with the published public key and
   the canonical bytes), confirm the Ed25519 signature is valid for the report's `key_id`.
2. **Fetch the key two ways.** Get the `key_id`'s public key from **both**
   `https://www.overfitguard.com/api/attest-keys` **and** this repo's
   [`.well-known/attest-keys.json`](.well-known/attest-keys.json) — ideally the latter via an
   **archived** copy (Software Heritage / archive.org), not only our own link.
3. **Compare fingerprints.** Compute the SHA-256 of the key and confirm the origin, the repo, and the
   archive all agree:
   ```sh
   # from a PEM file saved as key.pem
   openssl pkey -pubin -in key.pem -pubout -outform DER | openssl dgst -sha256
   ```
   The value must match the fingerprint in the table above and the `spki_sha256` field in the JSON.
   **Any disagreement means the key was substituted — do not trust the report.**

The first fetch establishes your pin; every later verification is the cross-check.

## Rotation

To rotate: generate a new Ed25519 pair, publish the new public key (bump `ATTEST_KEY_ID`), **add** it
here (keep the old one), and keep the old public key served so existing reports still verify. A future
hardening step is to [OpenTimestamp](https://opentimestamps.org/) this file on each rotation, anchoring
its contents to the Bitcoin blockchain so the key list provably cannot be backdated.
