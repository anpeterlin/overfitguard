// Checks a sealed file without calling overfitguard.com. You need Node.js and our public key.
//   node check-seal.mjs <sealed file.html> <key.pem>
// The key is "k1" in https://github.com/anpeterlin/overfitguard/blob/main/.well-known/attest-keys.json (save it as key.pem).
import crypto from 'node:crypto'; import fs from 'node:fs';
const [,, file, pem] = process.argv, t = fs.readFileSync(file, 'utf8'), i = t.indexOf('\n<!-- overfitguard-seal -->\n');
const d = JSON.parse(/<script type="application\/json" id="seal">([^<]*)<\/script>/.exec(t.slice(i))[1].replace(/\\u003c/g, '<'));
const sorted = JSON.stringify(Object.fromEntries(Object.entries(d.seal).sort(([a], [b]) => (a < b ? -1 : 1))));
const hash = crypto.createHash('sha256').update(t.slice(0, i)).digest('hex');
console.log('file unchanged:', hash === d.seal.sha256);
console.log('signature ours:', crypto.verify(null, Buffer.from(sorted), fs.readFileSync(pem, 'utf8'), Buffer.from(d.signature, 'base64url')));
console.log('date:', d.seal.issued_at, '| outside timestamp:', d.timestamp_tsa || 'none');
if (d.timestamp) { fs.writeFileSync('token.tsr', Buffer.from(d.timestamp, 'base64')); console.log('digest for openssl ts:', crypto.createHash('sha256').update(sorted).digest('hex')); }
