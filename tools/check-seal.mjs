// Checks a sealed file without calling overfitguard.com. You need Node.js and our public key.
//   node check-seal.mjs <sealed file.html> <key.pem>
// The key is "k1" in https://github.com/anpeterlin/overfitguard/blob/main/.well-known/attest-keys.json (save it as key.pem).
import crypto from 'node:crypto'; import fs from 'node:fs';
const MARK = '\n<!-- overfitguard-seal -->\n', [,, file, pem] = process.argv;
if (!file || !pem) { console.error('Usage: node check-seal.mjs <sealed file.html> <key.pem>'); process.exit(2); }
const raw = fs.readFileSync(file), at = raw.indexOf(MARK), body = raw.subarray(0, Math.max(at, 0)), tail = at < 0 ? '' : raw.subarray(at).toString('utf8');
let d = null; try { d = JSON.parse(/<script type="application\/json" id="seal">([^<]*)<\/script>/.exec(tail)[1].replace(/\\u003c/g, '<')); } catch { /* said below */ }
if (!d?.seal?.sha256) { console.log('This file has no seal.'); process.exit(1); }

// What the site writes after the mark, built again from the seal's own data (the same as block() in web/proof-seal.js). Anything
// else there, such as another date or a sentence somebody added, is not ours.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = (tsa) => { let h = String(tsa || '').toLowerCase(); if (!h) return 'none (no timestamping service answered, so the date rests on our record alone)'; if (/digicert/.test(h)) return 'DigiCert'; if (/sectigo/.test(h)) return 'Sectigo'; h = h.replace(/^https?:\/\//, '').split('/')[0]; return /^[a-z0-9.:-]+$/.test(h) ? h : 'a service we can\u2019t name'; };
const s = d.seal, data = { seal: s, signature: d.signature, timestamp: d.timestamp || null, timestamp_tsa: d.timestamp_tsa || null }, day = esc(String(s.issued_at).slice(0, 10));
const block = (date, stamp, how) => `${MARK}<div class="pf" style="margin-top:28px;border:1px solid #c2ccd5;border-radius:10px;padding:14px 16px;break-inside:avoid"><p style="margin:0"><b>Sealed ${date}</b></p><p class="m">${esc(s.scope)}</p><p class="m">Seal ${esc(s.id)}<br>Fingerprint <code>${esc(s.sha256)}</code></p>${stamp}<p class="m">${how}</p></div>\n<script type="application/json" id="seal">${JSON.stringify(data).replace(/</g, '\\u003c')}</script></body></html>\n`;
const ours = [
  block(`${day} (UTC)`, `<p class="m">Outside timestamp: ${esc(clock(d.timestamp ? d.timestamp_tsa : ''))}</p>`, 'To check it, open overfitguard.com/check-seal. The file stays on your computer. That page also explains how to check it without our website.'),
  block(day, '', 'To check it, open overfitguard.com/proof and choose \u201cCheck a sealed file\u201d. The file stays on your computer.')];

const before = crypto.createHash('sha256').update(body).digest('hex') === s.sha256, after = ours.some((b) => raw.subarray(at).equals(Buffer.from(b)));
const sorted = JSON.stringify(Object.fromEntries(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1)))), digest = crypto.createHash('sha256').update(sorted).digest('hex');
let signed = false; try { signed = crypto.verify(null, Buffer.from(sorted), fs.readFileSync(pem, 'utf8'), Buffer.from(String(d.signature), 'base64url')); } catch (e) { console.error('The signature could not be read:', e.message); }
console.log('file unchanged:', before && after);
if (before && !after) console.log('  The part after the seal mark is not what our site wrote. Text was changed or added there. Do not rely on it.');
console.log('signature ours:', signed);
if (signed && before && after) console.log('date:', s.issued_at);
const text = body.toString('utf8').replace(/<script type="application\/json"(?: id="[a-z0-9-]+")?>[^<]*<\/script>/g, '');
if (/<(?:script|iframe|frame|object|embed|link|base|img|image|svg|video|audio|source|form|input)\b|<[^>]*\son[a-z]+\s*=|http-equiv|url\s*\(|@import/i.test(text)) console.log('warning: this file holds code, pictures or outside addresses, which our tools never write. What it shows can change after the seal.');
// The seal does not sign the outside timestamp: a token proves itself. So don't take the name from the file, check the token.
const token = d.timestamp ? Buffer.from(String(d.timestamp), 'base64') : null;
if (!token) console.log('outside timestamp: none');
else if (!token.includes(Buffer.from(`0420${digest}`, 'hex'))) console.log('outside timestamp: the file holds one, but it is not about this seal. Do not rely on it.');
else { fs.writeFileSync('token.tsr', token); console.log(`outside timestamp: saved as token.tsr. The file says it is from ${clock(d.timestamp_tsa)}. To check that:\n  openssl ts -verify -digest ${digest} -in token.tsr -CAfile <that company's certificate>`); }
process.exitCode = before && after && signed ? 0 : 1;
