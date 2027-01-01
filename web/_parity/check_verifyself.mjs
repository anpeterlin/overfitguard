// What the verify page tells a reader to run must work when it is followed to the letter: the Python script, the openssl commands, and the steps printed in the saved report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open } from "./page.mjs";
import { attestationRecord, canonicalJson, signRecord, generateSigningKeyPair, publicKeyFingerprint } from "../../api/_lib/attest.mjs";

const need = createRequire(import.meta.url), OGV = need("../report.js"), SAMPLE = JSON.parse(readFileSync(new URL("../../examples/data/sample_attestation.json", import.meta.url), "utf8"));
const run = (cmd, args, dir, input) => { const r = spawnSync(cmd, args, { cwd: dir, input, encoding: "utf8" }); return { ok: r.status === 0, out: r.stdout || "", err: (r.stderr || "") + (r.error || "") }; }, folder = () => mkdtempSync(join(tmpdir(), "og-verify-"));
const noPython = run("python3", ["-c", "import cryptography"]).ok ? false : "python3 with the package cryptography is not here", noSsl = run("openssl", ["version"]).ok ? false : "openssl is not here";
/** A report signed now, with the curly quotes, line breaks and backslashes that a file's own words can bring. */
function fresh() {
  const k = generateSigningKeyPair(), record = attestationRecord({ id: "og_" + "a1".repeat(16), verdict: "LIKELY_REAL", metrics: { dsr: 0.99, in_sharpe: 1.2, oos_sharpe: 1.1, n_periods: 96, n_trials: 3, n_last: 34, periods_per_year: 12 }, commitment: "ab".repeat(32), issued_at: "2027-01-01T20:30:41.905Z", key_id: "k1",
    asserted: { subject: "“Lakeside” \\ \"Core\" é\nFund", period_start: "2019-01-31", period_end: "2026-12-31", submitted: { from: "returns", text: ["“Audited by KPMG” stands beside 2019 to 2023 in the table.", "The issuer’s own words: \"\"\"quoted\"\"\" and 'single' \\"] } } });
  const pem = k.publicKeyPem || k.publicKey, signature = signRecord(record, k.privateKey || k.privateKeyPem || k.privateKeyB64); return { valid: true, attestation: record, signature, key_id: "k1", public_key: pem, fingerprint_alg: "sha256-spki", fingerprint: publicKeyFingerprint(pem), canonical: canonicalJson(record), timestamp: null };
}
async function page(data) { const w = open("/verify/:id", { api: () => [200, data] }); await w.settle(); assert.deepEqual(w.errors, []); return w; }
const bytes = async (w, id) => Buffer.from(await w.blobs[w.$(id).getAttribute("href") || w.$(id).href].arrayBuffer());

test("the script on the verify page, with the files it offers, says VALID, and fails when one letter was changed", { skip: noPython }, async () => {
  for (const data of [fresh(), SAMPLE]) {
    const w = await page(data), dir = folder(), put = (n, b) => writeFileSync(join(dir, n), b), text = await bytes(w, "getText"); assert.equal(w.$("getText").getAttribute("download"), "signed-text.json"); assert.ok(text.equals(Buffer.from(data.canonical, "utf8")), "byte for byte");
    put("signed-text.json", text); put("check.py", w.$("pyFile").textContent); assert.equal((await bytes(w, "getScript")).toString("utf8"), w.$("pyFile").textContent); let r = run("python3", ["check.py"], dir); assert.match(r.out, /^VALID/, r.err);
    put("signed-text.json", data.canonical + "\n"); assert.match(run("python3", ["check.py"], dir).out, /^VALID/, "an editor adds a line end"); put("signed-text.json", data.canonical.replace("LIKELY", "LIKELX")); r = run("python3", ["check.py"], dir); assert.ok(!r.ok && !r.out && /InvalidSignature/.test(r.err), r.err);
    // In one piece: as a file, and typed into Python line by line.
    const one = w.$("pyPaste").textContent; put("one.py", one); assert.match(run("python3", ["one.py"], dir).out, /^VALID/); assert.match(run("python3", ["-i", "-q"], dir, one).out, /VALID/); put("one.py", one.replace("LIKELY", "LIKELX")); r = run("python3", ["one.py"], dir); assert.ok(!r.ok && !r.out && /InvalidSignature/.test(r.err), r.err);
  }
});

test("the saved report carries the same steps, and they work", { skip: noPython }, () => {
  const un = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), data = fresh(), html = OGV.verifiedReportHtml({ ...data, verify_url: "https://x.test/verify/1" }), pre = (name) => un(new RegExp(`<div class="rk">${name}</div><pre>([\\s\\S]*?)</pre>`).exec(html)[1]), dir = folder();
  writeFileSync(join(dir, "signed-text.json"), pre("Signed text") + "\n"); writeFileSync(join(dir, "check.py"), pre("Script \\(Python\\), check\\.py")); const r = run("python3", ["check.py"], dir); assert.match(r.out, /^VALID/, r.err);
});

test("the openssl commands on the verify page work on the sample: its key and its outside timestamp", { skip: noSsl }, async () => {
  const w = await page(SAMPLE), dir = folder(), says = w.$("tsBlock").textContent; writeFileSync(join(dir, "key.pem"), await bytes(w, "getKey")); writeFileSync(join(dir, "signed-text.json"), await bytes(w, "getText")); writeFileSync(join(dir, "token.tsr"), await bytes(w, "getToken"));
  const der = spawnSync("openssl", ["pkey", "-pubin", "-in", "key.pem", "-pubout", "-outform", "DER"], { cwd: dir }).stdout; assert.ok(spawnSync("openssl", ["dgst", "-sha256"], { input: der }).stdout.toString().trim().endsWith(SAMPLE.fingerprint)); assert.match(w.$("fp").textContent, new RegExp(SAMPLE.fingerprint + "$"));
  // DigiCert's root certificate stands at the end of the token itself; taken out, it is the roots.pem of the command.
  const p7 = spawnSync("openssl", ["ts", "-reply", "-in", "token.tsr", "-token_out"], { cwd: dir }).stdout, certs = spawnSync("openssl", ["pkcs7", "-inform", "DER", "-print_certs"], { input: p7 }).stdout.toString(), root = certs.split(/(?=subject=)/).filter((c) => /subject=[^\n]*DigiCert Trusted Root G4/.test(c)).pop(); writeFileSync(join(dir, "roots.pem"), root);
  const cmd = /openssl ts -verify -data signed-text\.json -in token\.tsr -CAfile roots\.pem/.exec(says); assert.ok(cmd, says); const go = (c) => run("openssl", [...c.split(" ").slice(1), "-partial_chain"], dir); assert.match(go(cmd[0]).out + go(cmd[0]).err, /Verification: OK/);
  // The saved report gives the token as text: the two commands printed there.
  const html = OGV.verifiedReportHtml({ ...SAMPLE, verify_url: "https://x.test/verify/1" }); writeFileSync(join(dir, "token.txt"), SAMPLE.timestamp + "\n"); const dec = /openssl base64 -d -A -in token\.txt -out (token\.tsr)/.exec(html); assert.ok(dec); writeFileSync(join(dir, "token.tsr"), ""); assert.ok(run("openssl", dec[0].split(" ").slice(1), dir).ok);
  const two = /openssl ts -verify -digest [0-9a-f]{64} -in token\.tsr -CAfile roots\.pem/.exec(html); assert.match(go(two[0]).out + go(two[0]).err, /Verification: OK/); writeFileSync(join(dir, "signed-text.json"), SAMPLE.canonical.replace("LIKELY", "LIKELX")); assert.match(go(cmd[0]).err + go(cmd[0]).out, /FAILED/);
});
