// Guards the social/link-preview cards on the pages people share. A /verify/<id> link is the Verified
// Report growth loop — shared with allocators and LPs — so it must preview as a trust object, not a bare
// URL. This test trips if any shareable page loses its Open Graph / Twitter card, or references an OG
// image that isn't in the repo.
// Run: node --test web/_parity/check_social.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(repo, p), "utf8");

// page -> the OG image path it must reference (repo-relative, from the production URL).
const PAGES = {
  "web/home.html": "og-strategy.png",
  "web/backtest.html": "og-strategy.png",
  "web/fee-check.html": "og-adviser.png",
  "web/pricing.html": "og-strategy.png",
  "web/index.html": "web/og.png",
  "web/verify.html": "og-report.png",
  "web/proof.html": "og-returns.png",
  "web/help.html": "og-returns.png",
  // /for-managers is pasted into LinkedIn outreach: it needs its own card, not the per-report verify card.
  "web/for-managers.html": "web/managers-og.png",
};

for (const [page, imgPath] of Object.entries(PAGES)) {
  test(`${page}: has a complete Open Graph + Twitter card`, () => {
    const html = read(page);
    for (const needle of [
      'property="og:title"',
      'property="og:description"',
      'property="og:image"',
      'name="twitter:card"',
      'content="summary_large_image"',
      'name="twitter:image"',
    ]) {
      assert.ok(html.includes(needle), `${page} is missing ${needle}`);
    }
  });

  test(`${page}: its OG image (${imgPath}) exists in the repo`, () => {
    // The tag must point at the production URL for that asset, and the asset must actually be committed.
    const html = read(page);
    assert.match(html, new RegExp(`og:image"\\s+content="https://www\\.overfitguard\\.com/${imgPath.replace(/[.]/g, "\\.")}"`));
    assert.ok(existsSync(join(repo, imgPath)), `${imgPath} is referenced but not committed`);
  });
}

test("verify.html: stays noindex (per-id pages out of search) while still carrying a preview card", () => {
  const html = read("web/verify.html");
  assert.match(html, /name="robots"\s+content="noindex"/);
  assert.ok(html.includes('property="og:image"'), "noindex must not drop the social card");
});
