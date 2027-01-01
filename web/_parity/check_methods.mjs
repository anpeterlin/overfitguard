// Guards the on-site methodology page (/methods) and its wiring. The page surfaces docs/METHODS.md as
// first-class, indexable content — the product's main authority/credibility asset — so this trips if the
// page, its clean URL, its sitemap entry, or the homepage links to it regress.
// Run: node --test web/_parity/check_methods.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(repo, p), "utf8");

test("methods.html exists with SEO head (title, canonical, OG)", () => {
  assert.ok(existsSync(join(repo, "web/methods.html")), "web/methods.html missing");
  const h = read("web/methods.html");
  assert.match(h, /<title>[^<]*Methods[^<]*<\/title>/);
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/methods"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  // all links absolute (works under the /methods rewrite) — no bare relative page/style links
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under /methods");
});

test("methods page states the full verdict ladder and the calibration number", () => {
  const h = read("web/methods.html");
  for (const v of ["FAILS_OUT_OF_SAMPLE", "LIKELY_REAL", "SURVIVES_DEFLATION_BUT_DECAYS_OOS", "LIKELY_OVERFIT", "INCONCLUSIVE", "INSUFFICIENT_DATA"]) {
    assert.ok(h.includes(v), `verdict ${v} missing from methods page`);
  }
  assert.ok(h.includes("4.8%") || h.includes("~5%"), "the ~5% false-positive calibration number must be shown");
  assert.ok(/20,000/.test(h), "the 20,000-path Monte-Carlo evidence must be shown");
});

test("methods page cites the load-bearing literature (incl. the ones the audit flagged missing)", () => {
  const h = read("web/methods.html");
  assert.ok(/Bailey/.test(h) && /L[oó]pez de Prado/.test(h), "DSR citation");
  assert.ok(/Harvey/.test(h), "Harvey-Liu multiple-testing citation (the t>3 hurdle)");
  assert.ok(/Probability of Backtest Overfitting/i.test(h), "PBO citation");
  assert.ok(/White/.test(h), "White's Reality Check citation");
});

test("the clean /methods URL is wired and discoverable", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/methods" && /methods\.html$/.test(r.destination)), "vercel /methods rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/methods<\/loc>/, "sitemap must list /methods");
  const home = read("web/backtest.html");
  assert.ok((home.match(/href="\/methods"/g) || []).length >= 2, "homepage should link to /methods (nav + footer/body)");
});

test("for-allocators.html exists, addresses the recipient, and is honest about limits", () => {
  assert.ok(existsSync(join(repo, "web/for-allocators.html")), "web/for-allocators.html missing");
  const h = read("web/for-allocators.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/for-allocators"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  assert.ok(/Not proven|does.?n.?t prove|What it proves/i.test(h), "must state what a report does NOT prove");
  assert.ok(/real trading/i.test(h) && /returns file/i.test(h) && /manager pays us/.test(h) && /picked the dates/.test(h), "names the returns-provenance gap + the mitigation");
  assert.ok(/60 seconds|verify it yourself|openssl/i.test(h), "gives a self-verification path");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("the /for-allocators URL is wired and discoverable", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/for-allocators" && /for-allocators\.html$/.test(r.destination)), "vercel /for-allocators rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/for-allocators<\/loc>/, "sitemap must list /for-allocators");
  assert.ok((read("web/backtest.html").match(/href="\/for-allocators"/g) || []).length >= 2, "homepage should link to /for-allocators");
  assert.ok(read("web/verify.html").includes('href="/for-allocators"'), "the verify page (where allocators land) should link to /for-allocators");
});

test("learn.html surfaces the course on-site with the load-bearing numbers", () => {
  assert.ok(existsSync(join(repo, "web/learn.html")), "web/learn.html missing");
  const h = read("web/learn.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/learn"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  assert.ok(/9,308/.test(h), "the 9,308-signal search must be surfaced");
  assert.ok(/13 of 14|thirteen of those fourteen/i.test(h), "the 13-of-14 holdout result must be surfaced");
  assert.ok(/four defenses/i.test(h) && /graveyard/i.test(h), "the four defenses + the graveyard must be present");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("the /learn URL is wired and the course links point on-site (not only GitHub)", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/learn" && /learn\.html$/.test(r.destination)), "vercel /learn rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/learn<\/loc>/, "sitemap must list /learn");
  assert.ok((read("web/backtest.html").match(/href="\/learn"/g) || []).length >= 2, "homepage should link to /learn (course CTA + footer)");
});

test("faq.html answers the hard objections and binds the signature scope honestly", () => {
  assert.ok(existsSync(join(repo, "web/faq.html")), "web/faq.html missing");
  const h = read("web/faq.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/faq"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  // the load-bearing hard questions must be present, not a soft marketing FAQ
  assert.ok(/n_trials|trial count/i.test(h), "must address gaming the trial count");
  assert.ok(/does not verify that the returns are genuine/.test(h), "must quote the signature scope verbatim (what it does NOT prove)");
  assert.ok(/INCONCLUSIVE/.test(h) && /autocorrelat/i.test(h) && /fat[- ]tail/i.test(h), "must cover inconclusive / autocorrelation / fat tails");
  assert.ok(/proof of alpha|as proof of alpha|not a performance guarantee/i.test(h), "must refuse the 'proof of alpha' framing");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("glossary.html defines the core terms and every jump-link resolves", () => {
  assert.ok(existsSync(join(repo, "web/glossary.html")), "web/glossary.html missing");
  const h = read("web/glossary.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/glossary"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  for (const t of ["Deflated Sharpe", "Probabilistic Sharpe", "Reality Check", "Verified Report", "Ed25519", "Multiple testing"]) {
    assert.ok(h.includes(t), `glossary must define: ${t}`);
  }
  // every in-page jump anchor must resolve to a term id on the page
  const ids = new Set([...h.matchAll(/id="([a-z0-9-]+)"/g)].map((m) => m[1]));
  const anchors = [...h.matchAll(/href="#([a-z0-9-]+)"/g)].map((m) => m[1]);
  const dead = anchors.filter((a) => !ids.has(a));
  assert.deepStrictEqual(dead, [], `glossary has dead in-page anchors: ${dead.join(", ")}`);
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("the /glossary URL is wired and discoverable on-site", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/glossary" && /glossary\.html$/.test(r.destination)), "vercel /glossary rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/glossary<\/loc>/, "sitemap must list /glossary");
  assert.ok(read("web/backtest.html").includes('href="/glossary"'), "homepage should link to /glossary");
});

test("trust.html makes the trust-by-verification case without authority claims", () => {
  assert.ok(existsSync(join(repo, "web/trust.html")), "web/trust.html missing");
  const h = read("web/trust.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/trust"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  // the load-bearing arguments the research identified as decisive
  assert.ok(/survive|still verify|shut down tomorrow/i.test(h), "must make the survives-the-vendor argument");
  assert.ok(/issuer-pays|horse in the race|don't run a fund|do not run a fund/i.test(h), "must confront the independence / issuer-pays conflict");
  assert.ok(/open source/i.test(h) && /peer-reviewed/i.test(h), "must ground trust in open source + peer-reviewed methods");
  assert.ok(/can't do|cannot do|limitations|tell you what it/i.test(h), "must state limitations as a trust signal");
  assert.ok(/Overfitguard, LLC/.test(h), "must name the accountable legal entity");
  // guardrail: must NOT invent a public report ledger / bounty / SOC2 we don't have
  assert.doesNotMatch(h, /Rekor|Merkle|transparency log of every|bug bounty|SOC 2|SOC2/i, "must not claim trust infrastructure we don't operate");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("the /about URL is wired and discoverable on-site", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/about" && /about\.html$/.test(r.destination)), "vercel /about rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/about<\/loc>/, "sitemap must list /about");
  assert.ok(read("web/backtest.html").includes('href="/about"'), "homepage should link to /about");
});

test("transparency.html publishes a recomputable, honestly-scoped hash-chain log", () => {
  assert.ok(existsSync(join(repo, "web/transparency.html")), "web/transparency.html missing");
  const h = read("web/transparency.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/transparency"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  assert.ok(h.includes("/api/transparency"), "page must fetch the transparency API");
  assert.ok(/hash chain|hash-chain/i.test(h), "must describe the hash chain");
  assert.ok(/recompute/i.test(h), "must invite the reader to recompute the head");
  // guardrail: a hash chain, not a Merkle tree / Rekor log — don't overclaim
  assert.doesNotMatch(h, /Merkle|Rekor/i, "must not claim to be a Merkle/Rekor log");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("the /transparency URL is wired and discoverable on-site", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/transparency" && /transparency\.html$/.test(r.destination)), "vercel /transparency rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/transparency<\/loc>/, "sitemap must list /transparency");
  assert.ok(read("web/backtest.html").includes('href="/transparency"'), "homepage should link to /transparency");
  // the API handler and its lib must exist
  assert.ok(existsSync(join(repo, "api/transparency.mjs")), "api/transparency.mjs missing");
  assert.ok(existsSync(join(repo, "api/_lib/transparency.mjs")), "api/_lib/transparency.mjs missing");
});

test("security.txt (RFC 9116) and the disclosure policy are present and consistent", () => {
  assert.ok(existsSync(join(repo, ".well-known/security.txt")), ".well-known/security.txt missing");
  const txt = read(".well-known/security.txt");
  assert.match(txt, /^Contact:\s*\S+/m, "security.txt needs a Contact field");
  assert.match(txt, /^Expires:\s*\d{4}-\d{2}-\d{2}T/m, "security.txt needs an Expires field (RFC 9116)");
  assert.match(txt, /^Canonical:\s*https:\/\/www\.overfitguard\.com\/\.well-known\/security\.txt/m);
  assert.match(txt, /overfitguard\.com\/security/, "should point at the human policy page");

  assert.ok(existsSync(join(repo, "web/security.html")), "web/security.html missing");
  const h = read("web/security.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/security"/);
  assert.ok(/safe harbor/i.test(h) && /scope/i.test(h) && /disclos/i.test(h), "policy must cover safe harbor, scope, disclosure");
  assert.ok(/do\s+not\s+currently\s+run\s+a\s+paid\s+bug-bounty|no monetary/i.test(h), "must be honest that there's no paid bounty");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
});

test("the /security URL is wired and discoverable on-site", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/security" && /security\.html$/.test(r.destination)), "vercel /security rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/security<\/loc>/, "sitemap must list /security");
  assert.ok(read("web/backtest.html").includes('href="/security"'), "homepage footer should link to /security");
});

test("the Pro funnel is instrumented end-to-end for analytics", () => {
  const h = read("web/index.html");
  assert.ok(/function track\(name, props\)/.test(h), "the track() analytics helper is missing");
  // each step of the funnel must fire its event, so conversion AND activation are measurable
  for (const ev of ["audit_run", "pro_upsell_shown", "fail_upsell_shown", "pro_upsell_click", "get_pro_click", "checkout_started", "checkout_success", "report_issued", "onboard_run_sample"]) {
    assert.ok(h.includes(`'${ev}'`), `funnel event not wired: ${ev}`);
  }
});

test("new Pro users get onboarding to issue their first Verified Report", () => {
  const h = read("web/index.html");
  // the empty Verified Reports state must guide, not just say "none"
  assert.ok(/haven\\u2019t issued a Verified Report yet|haven’t issued a Verified Report yet/.test(h), "onboarding empty-state copy missing");
  assert.ok(h.includes('id="onbTry"'), "the 'show me' onboarding demo button is missing");
  assert.ok(/onbTry'\)[\s\S]{0,120}loadPassingSample\(\); run\(\)/.test(h), "the onboarding button must demo the issue flow (load+run the passing sample)");
});

test("the homepage has a working mobile menu to its key destinations", () => {
  const h = read("web/backtest.html");
  assert.ok(/id="menuBtn"/.test(h) && /class="menu-btn"/.test(h), "hamburger button missing");
  assert.ok(/id="mobileMenu"/.test(h) && /class="mobile-menu"/.test(h), "mobile menu panel missing");
  // the panel must actually route to the content pages (the dead-end this fixed)
  for (const href of ['/methods', '/learn', '/faq', '/for-allocators']) {
    assert.ok(new RegExp(`id="mobileMenu"[\\s\\S]*href="${href}"`).test(h), `mobile menu must link ${href}`);
  }
  assert.ok(/getElementById\('menuBtn'\)/.test(h) && /classList\.toggle\('open'/.test(h), "mobile menu toggle JS missing");
});

test("the /faq URL is wired and discoverable on-site", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/faq" && /faq\.html$/.test(r.destination)), "vercel /faq rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/faq<\/loc>/, "sitemap must list /faq");
  assert.ok(read("web/backtest.html").includes('href="/faq"'), "homepage footer should link to /faq");
});

test("for-managers.html targets the ICP, wires the lead form, and is discoverable", () => {
  assert.ok(existsSync(join(repo, "web/for-managers.html")), "web/for-managers.html missing");
  const h = read("web/for-managers.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/for-managers"/);
  assert.ok(h.includes('property="og:title"') && h.includes('name="twitter:card"'), "social card present");
  // the lead-capture form must post to the API, with an email field and a honeypot
  assert.ok(/id="leadForm"/.test(h), "lead form missing");
  assert.ok(h.includes("/api/lead"), "lead form must POST to /api/lead");
  assert.ok(/name="email"/.test(h) && /name="company_website"/.test(h), "email field + honeypot required");
  assert.ok(/id="request"/.test(h), "question form anchor missing");
  // honest launch pricing present
  assert.ok(/\$1,500/.test(h) && /\$750/.test(h), "launch pricing must be shown");
  // careful compliance framing (no overclaim)
  assert.ok(/not an investment adviser/i.test(h), "must state it is not an investment adviser");
  assert.doesNotMatch(h, /href="(terms|privacy|refund|index|legal)\.(html|css)"/, "relative links would break under the rewrite");
  // wiring + discoverability
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/for-managers" && /for-managers\.html$/.test(r.destination)), "vercel /for-managers rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/for-managers<\/loc>/, "sitemap must list /for-managers");
  assert.ok((read("web/backtest.html").match(/href="\/for-managers"/g) || []).length >= 2, "homepage should link to /for-managers (nav + footer)");
});

test("the lead-capture API and lib exist with the hardened contract", () => {
  assert.ok(existsSync(join(repo, "api/lead.mjs")), "api/lead.mjs missing");
  assert.ok(existsSync(join(repo, "api/_lib/lead.mjs")), "api/_lib/lead.mjs missing");
  const lib = read("api/_lib/lead.mjs");
  assert.ok(/sanitizeLeadPayload/.test(lib) && /insertLead/.test(lib), "lib must export sanitize + insert");
  assert.ok(/company_website|hp/.test(lib), "honeypot handling required");
  assert.ok(/enable row level security|service-role|service key|serviceKey/i.test(lib), "must use the service-role/PostgREST pattern");
});

test("the business mailing address is published consistently (legal contact, about, schema, every footer)", () => {
  // One canonical string: a USPS-registered CMRA mailbox for Overfitguard, LLC (keeps the owner's home private).
  const ADDR = "1710 Keller Parkway #2501";
  for (const f of ["web/terms.html", "web/privacy.html"]) {
    const h = read(f);
    const contact = h.slice(h.indexOf('id="contact"'));
    assert.ok(contact.includes(ADDR) && contact.includes("Keller, TX 76248"), `${f}: Contact section must give the postal address`);
  }
  assert.ok(read("web/about.html").includes(ADDR), "about page must state the mailing address");
  // homepage Organization schema carries the legal name + PostalAddress
  const home = read("web/backtest.html");
  const ld = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const org = ld.flatMap((d) => d["@graph"] || [d]).find((n) => n["@type"] === "Organization");
  assert.ok(org, "homepage Organization schema missing");
  assert.equal(org.legalName, "Overfitguard, LLC");
  assert.equal(org.address && org.address["@type"], "PostalAddress");
  assert.equal(org.address.streetAddress, ADDR);
  assert.ok(home.includes(ADDR), "homepage footer must carry the address");
  // every site page footer carries the entity + address line
  for (const f of readdirSync(join(repo, "web")).filter((n) => n.endsWith(".html"))) {
    const h = read(`web/${f}`);
    if (!h.includes('<div class="links">')) continue;
    assert.ok(h.includes(`Overfitguard, LLC &middot; ${ADDR}`), `web/${f}: footer entity/address line missing`);
  }
});

test("the business phone number is published consistently and clickable", () => {
  // One canonical business line (not the owner's personal number). Display + tel: forms must stay in sync.
  const DISPLAY = "(682) 447-1212", TEL = 'href="tel:+16824471212"';
  for (const f of ["web/terms.html", "web/privacy.html"]) {
    const contact = read(f).slice(read(f).indexOf('id="contact"'));
    assert.ok(contact.includes(DISPLAY) && contact.includes(TEL), `${f}: Contact section must give the business phone`);
  }
  assert.ok(read("web/about.html").includes(TEL), "about page must give the business phone");
  const home = read("web/backtest.html");
  const ld = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const org = ld.flatMap((d) => d["@graph"] || [d]).find((n) => n["@type"] === "Organization");
  assert.equal(org.telephone, "+1-682-447-1212");
  assert.ok(home.includes(TEL), "homepage footer must carry the phone");
  for (const f of readdirSync(join(repo, "web")).filter((n) => n.endsWith(".html"))) {
    const h = read(`web/${f}`);
    if (!h.includes('<div class="links">')) continue;
    assert.ok(h.includes(`Keller, TX 76248 &middot; <a ${TEL}>${DISPLAY}</a>`), `web/${f}: footer phone missing`);
  }
  // Only the business phone, mailing address and company mailboxes may be published. This is an allowlist on
  // purpose: a list of forbidden private details would itself publish them, since this repository is public.
  const pages = ["404.html", ...readdirSync(join(repo, "web")).filter((n) => n.endsWith(".html")).map((n) => `web/${n}`),
    ...readdirSync(join(repo, "examples")).filter((n) => n.endsWith(".html")).map((n) => `examples/${n}`)];
  for (const f of pages) {
    const h = read(f);
    for (const m of h.matchAll(/(?:\+1[-. ]?)?\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b|tel:\+?\d+/g)) assert.equal(m[0].replace(/\D/g, "").slice(-10), "6824471212", `${f}: unapproved phone number`);
    for (const m of h.matchAll(/\bTX,? (\d{5})/g)) assert.equal(m[1], "76248", `${f}: unapproved address`);
    for (const m of h.matchAll(/\b\d{2,6} [A-Z][a-z]+(?: [A-Z][a-z]+)? (?:Dr|Drive|St|Street|Ave|Avenue|Rd|Road|Ln|Lane|Blvd|Ct|Court|Pkwy|Parkway)\b/g)) assert.equal(m[0], "1710 Keller Parkway", `${f}: unapproved address`);
    for (const m of h.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) assert.match(m[1], /^(overfitguard\.com|yourfund\.com|example\.com|fund\.com|[\d.]+)$/, `${f}: unapproved email address ${m[1]}`);
  }
});

test("manager samples: the real signed Verified Report and the allocator packet are linked and honest", () => {
  const data = JSON.parse(read("examples/data/sample_attestation.json"));
  const id = data.attestation.id;
  const vr = read("examples/sample_verified_report.html");
  const pk = read("examples/sample_allocator_packet.html");
  // the sample Verified Report is the app's own renderer over the real signed record
  assert.ok(vr.includes(data.signature) && vr.includes(id), "sample Verified Report must carry the real signature + id");
  assert.ok(vr.includes(`/verify/${id}`), "sample Verified Report must link to its live verify page");
  // the packet's numbers come from the signed record; illustrative parts are labelled
  assert.ok(pk.includes(id) && pk.includes(data.attestation.commitment), "packet must cite the signed id + holdout commitment");
  assert.ok(pk.includes(`>${data.attestation.metrics.n_trials}</td>`), "packet grid total must equal the signed n_trials");
  assert.ok(/illustrative/i.test(pk) && /<strong>Sample\.<\/strong>/.test(pk), "packet must label itself a sample with illustrative fund/grid");
  assert.ok(/not an investment adviser/.test(pk) && /not GIPS compliance/.test(pk), "packet must carry the adviser + GIPS disclaimers");
  for (const h of [vr, pk]) assert.ok(h.includes('name="robots" content="noindex"'), "sample documents must be noindex");
  // /for-managers points its sample buttons at the real artifact, not the CLI audit printout
  const fm = read("web/for-managers.html");
  assert.ok(fm.includes('id="mgrSample" href="/examples/sample_verified_report.html"'), "hero sample must open the signed Verified Report");
  assert.ok(fm.includes('id="mgrPacket" href="/examples/sample_allocator_packet.html"'), "what-you-hand section must link the packet");
  assert.ok(fm.includes('id="mgrPacket2" href="/examples/sample_allocator_packet.html"'), "pricing tier must link the packet sample");
  assert.ok(fm.includes(`/verify/${id}`), "live verify link must be the same attestation the samples use");
  assert.ok(/mgrPacket:'manager_view_packet'/.test(fm), "packet views must be tracked");
});

test("terms route service of process to the registered agent, not the mailbox", () => {
  const contact = read("web/terms.html").slice(read("web/terms.html").indexOf('id="contact"'));
  assert.ok(/registered agent/i.test(contact) && /Texas Secretary of State/.test(contact), "Terms must direct service of process to the registered agent of record");
  assert.ok(/not an address for service of process/.test(contact), "Terms must say the mailbox is not for service of process");
});

test("homepage hero offers managers a direct path to /for-managers", () => {
  const home = read("web/backtest.html");
  const hero = home.slice(0, home.indexOf('id="proof"'));
  assert.ok(/id="homeMgr" href="\/for-managers"/.test(hero), "hero must link raising-capital visitors to /for-managers");
  assert.ok(/name:"home_to_managers"/.test(home), "the hero manager link must be tracked");
});

test("homepage desktop nav is lean and names both audiences", () => {
  const home = read("web/backtest.html");
  const nav = home.slice(home.indexOf("<nav>"), home.indexOf("</nav>"));
  const desktop = [...nav.matchAll(/class="nav-hide" href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(desktop.includes("/for-managers") && desktop.includes("/for-allocators"), "desktop nav must link both audiences");
  assert.ok(desktop.length <= 7 && desktop.includes("/#who"), `desktop nav should stay lean enough not to wrap (has ${desktop.length})`);
});

test("nothing on the site, in the emails or in the policies offers or requires a call", () => {
  const files = [...readdirSync(join(repo, "web")).filter((n) => n.endsWith(".html")).map((n) => "web/" + n), "api/_lib/sale.mjs", "api/_lib/lead.mjs"];
  for (const f of files) assert.doesNotMatch(read(f), /calendar\.app\.google|book a (founding-cohort )?call|request a call|review call|30-minute|schedule calls|Book 20 minutes/i, f);
  const fm = read("web/for-managers.html"), sale = read("api/_lib/sale.mjs");
  assert.ok(fm.includes('id="leadForm"') && fm.includes("within 5 business days") && /REVIEW_DAYS = 5/.test(sale), "the page and the email must promise the same turnaround");
});

test("shared content-page nav wraps on phones instead of overflowing the screen", () => {
  const css = read("web/legal.css");
  const m = css.match(/@media \(max-width:640px\)\{([\s\S]*?)\n\}/);
  assert.ok(m, "legal.css needs a phone breakpoint for the header");
  assert.ok(/nav\{[^}]*flex-wrap:wrap/.test(m[1]) && /\.bar\{[^}]*flex-wrap:wrap/.test(m[1]), "nav and bar must wrap on phones");
});

test("for-managers pricing: each tier has its own action", () => {
  const fm = read("web/for-managers.html");
  assert.ok(fm.includes('id="mgrGetPro" href="/web/?signin=1#pro"'), "Pro tier needs a direct Get Pro button");
  assert.ok(/mgrGetPro:'manager_get_pro'/.test(fm), "Get Pro clicks must be tracked");
});

test("Manager Verification: refund terms published, referenced by Terms, surfaced on the offer", () => {
  const rf = read("web/refund.html");
  const sec = rf.slice(rf.indexOf('id="manager-verification"'));
  assert.ok(rf.includes('id="manager-verification"'), "refund policy needs the engagement section");
  assert.ok(/Before we send your written review/.test(sec) && /does not pass the audit/.test(sec) && /14 days of the day we send your written review/.test(sec), "all three refund cases must be stated");
  assert.ok(/Verified Report has been issued[\s\S]*non-refundable/.test(sec), "post-issuance non-refundability must be stated");
  assert.ok(read("web/terms.html").includes('href="/refund#manager-verification"'), "Terms must route one-time services to the refund section");
  const fm = read("web/for-managers.html");
  assert.ok(fm.includes('id="mgrRefundTerms" href="/web/refund.html#manager-verification"'), "offer must link the refund terms");
  assert.ok(fm.includes('id="mgrReserve" href="https://buy.stripe.com/'), "offer must have the direct founding-seat checkout");
  assert.ok(/mgrReserve:'manager_reserve_seat'/.test(fm), "seat reservations must be tracked");
});

test("pricing copy only sells what exists; homepage pricing names the manager offer", () => {
  const home = read("web/backtest.html"), app = read("web/index.html");
  // SSO, shared workspace and API/CI are not built: they may appear only as roadmap items
  for (const [f, h] of [["web/backtest.html", home], ["web/index.html", app]]) {
    for (const m of h.matchAll(/[^.<>]*\bSSO\b[^.<>]*/g)) {
      assert.ok(/roadmap/i.test(m[0]), `${f}: SSO mentioned as a current feature: "${m[0].trim()}"`);
    }
  }
  const pricing = home.slice(home.indexOf('id="pricing"'), home.indexOf("</section>", home.indexOf('id="pricing"')));
  assert.ok(/id="homeMgrPricing" href="\/for-managers"/.test(pricing) && /\$750/.test(pricing), "homepage pricing must surface Manager Verification");
});

test("graveyard results carry the 'not a verdict on your implementation' framing + manager path", () => {
  for (const f of ["web/backtest.html", "web/learn.html"]) {
    const h = read(f);
    const m = h.match(/<p id="graveNote"[\s\S]*?<\/p>/);
    assert.ok(m, `${f}: graveyard framing note missing`);
    assert.ok(/textbook/.test(m[0]) && /implementation/.test(m[0]) && /href="\/for-managers"/.test(m[0]), `${f}: note must frame textbook versions and link managers`);
  }
});

test("for-managers FAQ answers fail / data / timing; for-allocators invites feedback by email", () => {
  const fm = read("web/for-managers.html");
  for (const q of ["What if my strategy doesn't pass?", "What do I need to provide?", "How long does it take?"]) {
    assert.ok(fm.includes(`<summary>${q}</summary>`), `visible FAQ missing: ${q}`);
  }
  const ld = [...fm.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const faq = ld.flatMap((d) => d["@graph"] || [d]).find((n) => n["@type"] === "FAQPage");
  assert.equal(faq.mainEntity.length, 8, "FAQPage schema must mirror the 8 visible questions");
  const fa = read("web/for-allocators.html");
  assert.ok(fa.includes('id="allocFeedback" href="mailto:support@overfitguard.com'), "allocator feedback link missing");
  assert.ok(fa.includes("/_vercel/insights/script.js") && /allocator_feedback/.test(fa), "allocator page must be measured");
});

test("every site page footer links to /for-managers", () => {
  for (const f of readdirSync(join(repo, "web")).filter((n) => n.endsWith(".html"))) {
    const m = read(`web/${f}`).match(/<div class="links">([\s\S]*?)<\/div>/);
    if (!m) continue;
    assert.ok(/href="\/for-managers"/.test(m[1]), `web/${f}: footer must link For managers`);
  }
});

test("calculators route raising-capital visitors to /for-managers", () => {
  for (const f of ["web/dsr-calculator.html", "web/mintrl-calculator.html"]) {
    assert.ok(/<aside id="calcMgr"[\s\S]*?href="\/for-managers"/.test(read(f)), `${f}: manager CTA missing`);
  }
});

// WCAG 2 AA contrast guard (axe-core found these failing on production; fixed Dec 2026).
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("light-theme text tokens meet 4.5:1 on every light surface (WCAG AA)", () => {
  const surfaces = ["#ffffff", "#eef1f4", "#f6f8fa", "#f7f3ee", "#ede4d8"];
  for (const f of ["web/legal.css", "web/index.html", "web/backtest.html"]) {
    const light = read(f).split(/prefers-color-scheme:\s*dark/)[0];
    for (const tok of ["faint", "muted", "accent", "accent-bright", "real", "mirage"]) {
      const m = light.match(new RegExp(`--${tok}:\\s*(#[0-9a-fA-F]{6})`));
      assert.ok(m, `${f}: --${tok} missing`);
      for (const s of surfaces) assert.ok(ratio(m[1], s) >= 4.5, `${f}: --${tok} ${m[1]} on ${s} = ${ratio(m[1], s).toFixed(2)} < 4.5`);
    }
  }
});

test("status badges use --on-status (dark text in dark mode), in-text links are underlined, code block is focusable", () => {
  for (const f of ["web/legal.css", "web/index.html", "web/backtest.html"]) {
    const s = read(f);
    assert.ok(/--on-status:\s*#0d1014/.test(s), `${f}: dark --on-status missing`);
    assert.ok(/p a:not\(\[class\*="btn"\]\)[^{]*\{text-decoration:underline/.test(s), `${f}: in-text link underline rule missing`);
  }
  const home = read("web/backtest.html");
  assert.ok(!/\.vd\{[^}]*color:#fff/.test(home) && !/\.verdict-chip\{[^}]*color:#fff/.test(home), "homepage badges must not hard-code white text");
  assert.ok(/<pre tabindex="0"/.test(home), "scrollable <pre> must be keyboard-focusable");
  assert.ok(/\.pill\{[^}]*color:var\(--on-status/.test(read("web/dsr-calculator.html")), "DSR verdict pill must use --on-status");
});

test("branded 404 page routes lost visitors to the adviser home, their account, the audit and allocators", () => {
  const h = read("404.html");
  assert.match(h, /<meta name="robots" content="noindex">/);
  for (const id of ['id="nf-home" href="/"', 'id="nf-account" href="/account"', 'id="nf-app" href="/web/"', 'id="nf-help" href="/help"', 'id="nf-verify" href="/for-allocators"']) assert.ok(h.includes(id), `404 missing ${id}`);
  assert.ok(h.includes('href="/web/legal.css"'), "404 must use absolute asset paths");
});

test("sample reports are not dead ends", () => {
  for (const f of ["examples/mirage_report.html", "examples/sample_report.html"]) {
    const h = read(f);
    assert.ok(h.includes("<html lang='en'>") && h.includes("name='description'"), `${f}: lang/description`);
    assert.ok(h.includes("id='sampleAudit' href='/web/'") && h.includes("id='sampleMgr' href='/for-managers'"), `${f}: exit links`);
    assert.ok(h.includes("@media print{#sampleNav{display:none}}"), `${f}: site links must not print on the report`);
  }
});

test("transparency log: the Report link is visible without side-scrolling on a phone", () => {
  const h = read("web/transparency.html");
  assert.match(h, /<thead><tr><th>#<\/th><th>Report<\/th>/, "Report must be the second column");
  assert.match(h, /class="tscroll" tabindex="0" role="region" aria-label="[^"]+"/, "scroll region must be keyboard-reachable and labelled");
  const row = h.slice(h.indexOf("'<td class=\"mono\">'+e.seq"), h.indexOf("shortHex(e.leaf)"));
  assert.ok(row.indexOf('href="/verify/') < row.indexOf("fmtDate(e.issued_at)"), "row cells must follow the header order");
});

test("vercel.json: security headers and trailing-slash redirects for every clean URL", () => {
  const v = JSON.parse(read("vercel.json"));
  const hdr = Object.fromEntries(v.headers.find((h) => h.source === "/(.*)").headers.map((h) => [h.key, h.value]));
  assert.equal(hdr["X-Content-Type-Options"], "nosniff");
  assert.match(hdr["Content-Security-Policy"], /frame-ancestors 'self'/);
  assert.ok(hdr["Referrer-Policy"] && hdr["Permissions-Policy"] && hdr["X-Frame-Options"]);
  const redir = new Set(v.redirects.map((r) => r.source));
  for (const r of v.rewrites.filter((r) => /^\/[a-z]/.test(r.source) && !/[:.]/.test(r.source))) assert.ok(redir.has(r.source + "/"), `missing ${r.source}/ redirect`);
});

test("app and legal pages declare canonical URLs", () => {
  for (const [f, u] of [["web/index.html", "/web/"], ["web/terms.html", "/terms"], ["web/privacy.html", "/privacy"], ["web/refund.html", "/refund"]]) {
    assert.ok(read(f).includes(`<link rel="canonical" href="https://www.overfitguard.com${u}">`), `${f}: canonical`);
  }
});

test("app: quick-start actions sit right under the headline (mobile visitors reach the tool on screen one)", () => {
  const h = read("web/index.html");
  const h1 = h.indexOf("<h1>Is your trading strategy real, or just lucky?</h1>");
  const q = h.indexOf('<div class="quick" id="quickStart">');
  assert.ok(h1 > 0 && q > h1 && q - h1 < 200, "quick-start row must directly follow the h1");
  assert.ok(h.includes('id="quickSample"') && h.includes('id="quickPaste" href="#data"'), "quick-start buttons");
  assert.ok(/track\('quick_sample'\)/.test(h) && /track\('quick_paste'\)/.test(h), "quick-start buttons are measured");
  assert.ok(h.includes('<details class="need" id="needBox">'), "'What you'll need' box is collapsible");
  assert.ok(/nav a\{white-space:nowrap\}/.test(h) && /nav a\{white-space:nowrap\}/.test(read("web/legal.css")), "nav labels never break mid-phrase");
});

test("pricing: the annual-plan badge states the real saving; anchors styled as buttons are block-level", () => {
  const h = read("web/index.html");
  const annual = 149, monthly = 19, pct = Math.round((1 - annual / (monthly * 12)) * 100);
  assert.ok(h.includes(`<span class="save">save ${pct}%</span>`), `annual badge must say save ${pct}%`);
  assert.ok(!/months free/i.test(h), "no 'months free' claim");
  assert.ok(/\.btn\{[^}]*display:inline-block/.test(h) && /\.btn\{display:inline-block/.test(read("web/legal.css")), ".btn must be inline-block");
});

test("for-managers: the main CTA row sits directly under the h1 (above the fold on phones)", () => {
  const h = read("web/for-managers.html");
  const h1 = h.indexOf("<h1>"), cta = h.indexOf('<div class="cta">'), book = h.indexOf('id="mgrAudit"'), aside = h.indexOf('<aside class="plain"');
  assert.ok(h1 > 0 && cta > h1 && book > cta && cta < aside, "CTA row must precede the plain-English box");
});

test("verify page: a failed lookup tells the allocator what to do next", () => {
  const h = read("web/verify.html");
  assert.ok(h.includes("This link looks incomplete") && h.includes("ask the sender for the original"), "not-found guidance");
  assert.ok(/Signature invalid[^)]*support@overfitguard\.com/.test(h), "invalid-signature escalation path");
});

test("for-allocators: a paste-a-link verify box sits under the h1 and routes to /verify/<id>", () => {
  const h = read("web/for-allocators.html");
  const h1 = h.indexOf("<h1>"), box = h.indexOf('<form id="allocVerify"'), aside = h.indexOf('<aside class="plain"');
  assert.ok(h1 > 0 && box > h1 && box < aside, "verify box must directly follow the h1");
  assert.ok(h.includes('<label for="allocId">') && /og_\[0-9a-f\]\{32\}/.test(h) && h.includes('location.href="/verify/"'), "lookup parses the id and navigates");
  assert.ok(h.includes("allocator_verify_lookup"), "lookup is measured");
});

test("privacy policy and app say what the site really does with people's data", () => {
  const p = read("web/privacy.html"), app = read("web/index.html");
  for (const part of ["public and permanent", "Saved audit history", "<strong>Google</strong>", "timestamping service", "after 90 days", "which verdict an audit returned"]) assert.ok(p.includes(part), `privacy policy omits: ${part}`);
  assert.match(read("web/terms.html").replace(/<[^>]+>/g, ""), /Issued Verified Reports are public, are listed in our public transparency log, and cannot be removed\./);
  assert.doesNotMatch(app, /only ever keep your email/);
  assert.match(app, /Reports are public and permanent/, "say so where the fund name is typed");
  const at = app.indexOf("function doSignOut()"), out = app.slice(at, app.indexOf("$('signOutFree').addEventListener", at));
  assert.ok(out.includes("OGAuth.signOut()") && /clearSession: function \(\) \{[^\n]*"og-history"/.test(readFileSync(new URL("../auth.js", import.meta.url), "utf8")), "signing out must clear the previous account's audits");
});

test("the Sharpe calculator does not claim more than one statistic can show", () => {
  const h = read("web/dsr-calculator.html");
  assert.doesNotMatch(h, /'LIKELY REAL'|likely a real edge/);
  assert.match(h, /CLEARS THE BAR/);
});

test("no page claims the manager never saw the holdout; short records get a way forward", () => {
  const files = ["web/home.html", "web/backtest.html", "web/for-managers.html", "web/for-allocators.html", "web/verify.html", "web/index.html", "web/how-to-use.html", "web/faq.html", "web/methods.html", "docs/METHODS.md", "examples/sample_allocator_packet.html"];
  for (const f of files) assert.doesNotMatch(read(f), /can(?:'t|not) be the product of fitting|on data it (?:never saw|had never seen)|surveys consistently find|never touched until judgment|which the search never touched|sealed before the result was seen|half of such mirages/, f);
  for (const f of ["web/backtest.html", "web/verify.html", "web/for-allocators.html", "web/for-managers.html", "examples/sample_allocator_packet.html"]) assert.match(read(f), /hadn't already seen or tuned on/, `${f} must state the limit`);
  const app = read("web/index.html"), src = app.slice(app.indexOf("function tooShort("), app.indexOf("// Interest earned on cash looks"));
  const tooShort = new Function(src + "\nreturn tooShort;")();
  assert.match(tooShort(36, 12), /36 monthly returns.*weekly or daily returns for the same period/); assert.match(tooShort(40, 252), /40 daily returns/);
});

test("the website doesn't serve internal project files", () => {
  const ig = read(".vercelignore").split("\n");
  for (const p of ["/docs", "/tests", "/src", "/course", "/.github", "/web/_parity", "/*.md"]) assert.ok(ig.includes(p), `.vercelignore must list ${p}`);
  for (const p of ["/api", "/examples", "/.well-known", "/web"]) assert.ok(!ig.includes(p), `${p} must be served`);
  // nothing on the site may link to a file it no longer serves
  const pages = ["404.html", ...readdirSync(join(repo, "web")).filter((n) => n.endsWith(".html")).map((n) => `web/${n}`)];
  for (const f of pages) assert.doesNotMatch(read(f), /(href|src)="(\.\.)?\/?(docs|tests|src|course|web\/_parity)\/|(href|src)="\/?[A-Z]+\.md"/, f);
});

const HTML_PAGES = ["404.html", ...["web", "examples"].flatMap(d =>
  readdirSync(new URL(`../../${d}/`, import.meta.url)).filter(f => f.endsWith(".html")).map(f => `${d}/${f}`))];
const page = f => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const plainText = h => h.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&mdash;/g, "—").replace(/&ndash;/g, "–")
  .replace(/&ldquo;/g, "“").replace(/&rdquo;/g, "”").replace(/&lsquo;/g, "‘").replace(/&rsquo;/g, "’").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&times;/g, "×").replace(/&rarr;/g, "→").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

test("no link sits inside another link (browsers tear the outer one apart)", () => {
  for (const f of HTML_PAGES) {
    const s = page(f).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--[\s\S]*?-->/g, "");
    let open = 0;
    for (const m of s.matchAll(/<(\/?)a\b[^>]*>/g)) {
      if (m[1]) open = Math.max(0, open - 1);
      else { assert.equal(open, 0, `${f}: nested link ${m[0]}`); open++; }
    }
  }
});

test("FAQ answers given to search engines are the ones visitors see", () => {
  let n = 0;
  for (const f of HTML_PAGES) {
    const s = page(f), seen = new Map();
    for (const m of s.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)) seen.set(plainText(m[1]), plainText(m[2]));
    for (const m of s.matchAll(/<h3 class="q"[^>]*>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h[23]\b|<\/main>)/g)) seen.set(plainText(m[1]), plainText(m[2]));
    for (const m of s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      const j = JSON.parse(m[1]);
      for (const g of j["@graph"] || [j]) if (g["@type"] === "FAQPage") for (const q of g.mainEntity) {
        assert.ok(seen.has(q.name), `${f}: "${q.name}" is not on the page`);
        assert.equal(plainText(q.acceptedAnswer.text), seen.get(q.name), `${f}: "${q.name}"`); n++;
      }
    }
  }
  assert.ok(n >= 30, `only ${n} questions compared`);
});

test("the homepage's reproduce-it commands match the sample reports", () => {
  const h = page("web/backtest.html");
  for (const [name, file] of [["mirage", "mirage_report"], ["sample", "sample_report"]]) {
    const trials = plainText(page(`examples/${file}.html`)).match(/Trials you tried\s*([\d,]+)/)[1];
    assert.match(h, new RegExp(`/examples/${name}_returns\\.csv"[^>]*>[^<]*</a> \\(<code>--trials ${trials}</code>`), name);
  }
});

test("every page's tags are properly closed (an unclosed box swallows the rest of the page)", () => {
  const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
  for (const f of HTML_PAGES) {
    const s = page(f).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1>/g, "");
    const open = [];
    for (const m of s.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
      const t = m[2].toLowerCase();
      if (VOID.has(t) || m[3].endsWith("/")) continue;
      if (!m[1]) open.push(t); else assert.equal(open.pop(), t, `${f}: </${t}> near "${s.slice(Math.max(0, m.index - 60), m.index)}"`);
    }
    assert.deepEqual(open, [], `${f}: never closed`);
  }
});

test("the audit never assumes a trial count, and a pass says how many trials it survives", async () => {
  const h = read("web/index.html"), OG = (await import("../overfitguard.js")).default;
  assert.match(h, /if\(!\(trials>=1 && trials%1===0\)\)/);
  const src = h.slice(h.indexOf("function addTrialsNote("), h.indexOf("// Interest earned on cash looks"));
  const note = new Function("OverfitGuard", src + "\nreturn addTrialsNote;")(OG);
  const csv = read("examples/sample_returns.csv").trim().split("\n").slice(1).map((l) => Number(l.split(",").pop()));
  // short slice, so the pass has a finite limit
  let checked = 0;
  for (const len of [400, 700, 1000]) {
    const r = csv.slice(0, len), res = OG.validate(r, { nTrials: 1, periodsPerYear: 252 });
    if (res.verdict !== "LIKELY_REAL") continue;
    const before = res.notes.length; note(res, r, 1, 252);
    assert.equal(res.notes.length, before + 1);
    const m = res.notes.at(-1).match(/holds up to (?:about )?([\d,]+);/);
    if (!m) continue;
    const n = Number(m[1].replace(/,/g, "")); checked++;
    assert.equal(OG.validate(r, { nTrials: Math.floor(n * 0.93) || 1, periodsPerYear: 252 }).verdict, "LIKELY_REAL");
    assert.notEqual(OG.validate(r, { nTrials: Math.ceil(n * 1.1) + 1, periodsPerYear: 252 }).verdict, "LIKELY_REAL");
  }
  assert.ok(checked >= 1, "no finite limit exercised");
});

test("reports and pages print in color on white, even from dark mode with background graphics off", () => {
  for (const f of ["web/report.js", "examples/sample_verified_report.html", "examples/sample_allocator_packet.html"]) assert.match(read(f), /\*\{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact\}/, f);
  for (const f of ["web/legal.css", "web/index.html"]) {
    const css = read(f).match(/@media print\{\s*:root:root:root\{([\s\S]*?)\}/);
    assert.ok(css, `${f}: print must reset the dark theme`);
    const dark = read(f).match(/:root\[data-theme="dark"\]\{([\s\S]*?)\}/)[1];
    for (const [, v] of dark.matchAll(/(--[\w-]+):/g)) assert.ok(css[1].includes(v + ":"), `${f}: ${v} stays dark on paper`);
  }
});

test("the downloaded audit report carries the same warnings as the screen, escaped", () => {
  const h = read("web/index.html"), src = h.slice(h.indexOf("function reportHtml("), h.indexOf("function download("));
  const make = new Function("VERDICTS", "pctOf", "keptOf", "fmt", "esc", "lastPpy", src + "\nreturn reportHtml;")({}, String, String, String, (s) => String(s).replace(/</g, "&lt;"), 12);
  const out = make({ verdict: "LIKELY_REAL", nTrials: 1, nPeriods: 84, holdoutFrac: 0.35, notes: ["Holds up to 17; <b>x"] }, { k: 5, foldSharpes: [1.2, -1.6], meanSharpe: 1, minSharpe: -1.6, fracFoldsPositive: 0.5, consistent: false });
  assert.match(out, /5 folds\)<\/h2><p[^>]*>For information\. This does not change the verdict\.<\/p>.*NOT consistent/);
  assert.match(out, /Holds up to 17; &lt;b>x/); assert.match(out, /84 monthly returns/); assert.match(out, /generated by OverfitGuard on \w+ \d+, \d{4}/);
});

test("app messages stay in view, and the promised sign-in link is sent after payment", () => {
  const h = read("web/index.html");
  assert.match(h, /\.topbanner\{[^}]*position:sticky;top:58px/);
  for (const [, k] of h.matchAll(/showBanner\([\s\S]{0,400}?, '(\w+)'\)/g)) assert.match(h, new RegExp(`\\.topbanner\\.${k}[,{]`), `no style for "${k}" messages`);
  assert.match(h, /setItem\('og-pay-email', email\)/);
  assert.match(h, /if\(paid\)\{ \$\('email'\)\.value = paid; \$\('sendLink'\)\.click\(\); \}/);
});

test("what the held-out part stops is told as the simulation shows it: a fifth to a quarter of strategies picked by luck on the whole record", async () => {
  const OG = (await import("../overfitguard.js")).default; let s = 20261228; const u = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, g = () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u());
  let beat = 0, passed = 0; for (let t = 0; t < 700; t++) { let best = null, top = -Infinity; for (let j = 0; j < 60; j++) { const r = Array.from({ length: 84 }, () => 0.01 * g()), x = OG.annualizedSharpe(r, 12); if (x > top) { top = x; best = r; } } const v = OG.validate(best, { nTrials: 1, periodsPerYear: 12 }); if (v.deflatedSharpe >= 0.95) { beat++; if (v.verdict === "LIKELY_REAL") passed++; } }
  const stopped = 1 - passed / beat; assert.ok(beat > 500 && stopped > 0.16 && stopped < 0.31, `${beat} ${stopped}`);
  for (const f of ["README.md", "docs/METHODS.md", "web/index.html", "web/methods.html", "web/faq.html", "web/for-allocators.html"]) { const t = read(f).replace(/\s+/g, " "); assert.doesNotMatch(t, /stop(s|ped)? only about a third|only about a third|catches decay even if|catch the decay anyway/, f); if (f !== "web/index.html") assert.match(t, /about a fifth to a quarter/, f); assert.match(t, /[Mm]ost( of (them|those))?[^.]{0,60} still pass/, f); }
});
