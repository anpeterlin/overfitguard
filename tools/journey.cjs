// A whole visit in a real browser, on the mock site (tools/mock-site.mjs): every page of both sites at two widths, then, where the fee tools are, sign in, buy the toolkit,
// bill from two files, seal, check the seal, and a changed file. Needs Playwright.   node tools/journey.cjs 8000
// Once the fee tools are on Obeloro only, start the mock site with OBELORO_OPEN=true.
const { chromium } = require('playwright'), fs = require('fs'), os = require('os'), path = require('path');
const OG = `http://localhost:${process.argv[2] || 8000}`, OB = OG.replace('localhost', 'obeloro.localhost'), RULES = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8')).rewrites, U = RULES.some((r) => !r.has && r.source === '/fee-billing') ? OG : OB, D = fs.mkdtempSync(path.join(os.tmpdir(), 'og-')), W = (n, t) => (fs.writeFileSync(path.join(D, n), t), path.join(D, n));
(async () => {
  const b = await chromium.launch(), bad = [], say = (...a) => console.log(...a);
  const watch = (p, n) => { p.setDefaultTimeout(12000); p.on('pageerror', (e) => bad.push(`${n} ${e.message}`)); p.on('console', (m) => m.type() === 'error' && !/404|402|_vercel/.test(m.text() + (m.location().url || '')) && bad.push(`${n} ${m.text().slice(0, 200)}`)); };
  const on = (site, has) => ['/', '/nope', ...RULES.filter((r) => !!r.has === has).map((r) => r.source).filter((s) => !/[:.]/.test(s) && s !== '/')].map((s) => site + s), urls = [OG + '/web/', ...on(OG, false), ...on(OB, true)];
  for (let i = 0; i < urls.length; i += 6) await Promise.all(urls.slice(i, i + 6).map(async (u) => { for (const w of [375, 1280]) { const p = await b.newPage({ viewport: { width: w, height: 900 } }); watch(p, u); await p.goto(u); const x = await p.evaluate(() => document.documentElement.scrollWidth); if (x > w) bad.push(`${u} is ${x} wide at ${w}`); await p.close(); } }));
  say('pages', urls.length, 'problems', bad.length);

  const c = await b.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true }), p = await c.newPage(), got = []; watch(p, 'visit'); p.on('dialog', (d) => d.accept());
  p.on('download', async (d) => { const f = path.join(D, d.suggestedFilename()); await d.saveAs(f); got.push(f); });
  await p.goto(U + '/account'); await p.fill('#email', 'pat@firm.com'); await p.click('#sendBtn'); await p.fill('#code', '12345678'); await p.click('#codeBtn'); await p.waitForSelector('#inn:not([hidden])');
  await p.click('#buyBtn'); await p.waitForTimeout(1500); await p.goto(U + '/account'); await p.waitForSelector('#inn:not([hidden])'); say('toolkit on', U + ':', (await p.innerText('#kit')).replace(/\s+/g, ' ').slice(0, 160));
  await p.goto(U + '/fee-billing'); await p.fill('#firm', 'Lee Advisers'); await p.fill('#from', '2026-07-01'); await p.fill('#to', '2026-09-30');
  await p.setInputFiles('#bill', W('values.csv', 'Account,Value,Custodian\n1001,1200000,Schwab\n1002,500000,Schwab\n1003,800000,Fidelity\n')); await p.setInputFiles('#terms', W('agreements.csv', 'Account,Household,Agreed rate,How the client pays\n1001,Lee,,Deduct\n1002,Lee,,Deduct\n1003,Ng,0.75%,Check\n')); await p.waitForTimeout(900);
  await p.locator('[data-r]').first().fill('1');
  const go = async () => { await p.click('#f button[type=submit]'); await p.waitForTimeout(900); };
  await go(); say('fees shown before the columns are confirmed:', await p.locator('#getFile').isVisible());
  for (let k = 0; k < 6; k++) { const q = p.getByRole('button', { name: 'This is right' }); if (!await q.count() || !await q.first().isVisible()) break; await q.first().click(); await p.waitForTimeout(350); }
  await go(); const out = (await p.innerText('#out')).replace(/\s+/g, ' '); say('result:', out.slice(0, 260)); if (!/\$5,750\.00 to bill/.test(out)) bad.push('the total should be $5,750.00');
  await p.locator('#getFile').click(); await p.waitForSelector('#sealStep:not([hidden])'); await p.click('#sealBtn'); await p.waitForSelector('#doneStep:not([hidden])'); await p.waitForTimeout(500);
  const saves = p.locator('#saves button'); for (let i = 0; i < await saves.count(); i++) { await saves.nth(i).click(); await p.waitForTimeout(500); } say('files:', got.map((f) => path.basename(f)).join(', '));
  const sealed = got.find((f) => /sealed\.html$/.test(f)); if (!sealed) bad.push('no sealed record');
  else {
    const changed = W('changed-sealed.html', fs.readFileSync(sealed, 'utf8').replace('Lee Advisers', 'Kee Advisers')); await p.goto(U + '/check-seal'); await p.waitForTimeout(400); await p.setInputFiles('input[type=file]', [sealed, changed, ...got.filter((f) => f !== sealed)]); await p.waitForTimeout(1500);
    const t = (await p.innerText('main')).split('\n').filter((l) => /^[✓✗]/.test(l.trim()) || /\. (It|This|The) /.test(l)); say(t.join('\n').slice(0, 1800)); const all = t.join('\n'); if (!/has not changed since it was sealed/.test(all)) bad.push('the seal did not check'); if (!/not the file that was sealed/.test(all)) bad.push('a changed record was not noticed');
  }
  say('PROBLEMS', JSON.stringify(bad, null, 1)); await b.close(); fs.rmSync(D, { recursive: true, force: true }); process.exitCode = bad.length ? 1 : 0;
})().catch((e) => { console.error("STOPPED", e.message.slice(0, 600)); setTimeout(() => process.exit(1), 50); });
