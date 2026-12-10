// Side-by-side picture check: one element of a mockup next to its reference, as one PNG you must open
// (Read) and look at before the mockup goes to Maxi or code merges. Records the check in <page>.receipt.json.
// Usage:
//   node ui_compare.mjs --page <mockup.html> --selector "<css>" --ref <real-app.png> --ref-source web|device
//     --ref-url <http(s) page URL | emulator id> --label "Android card vs real iOS"
//   node ui_compare.mjs --page <mockup.html> --selector "#android .card" --ref-selector "#ios .card" --label "Android = iOS"
//     [--ref-page <other.html>] [--mobile] [--width 390] [--height 844] [--scale 2] [--out <dir>]
// Reference = a screenshot of the real running app (web over http(s) via preview tools / ui_capture --url, or
// the emulator via device_screenshot), recorded as refSource/refUrl in the receipt (Maxi D7, 6 Dec 2026).
// A column of the same page (--ref-selector) is an extra check and never counts as the real-app check.
// Prints the PNG path and a rough pixel difference (only meaningful when both sides have the same size).
// A mismatch you can see is "not done", never a nit.
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser, pageMtime, parseArgs, updateReceipt, viewport } from './_ui.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.page || !args.selector || !(args.ref || args['ref-selector']) || !args.label) {
  console.log('usage: node ui_compare.mjs --page <mockup.html> --selector "<css>" (--ref <png> | --ref-selector "<css>" [--ref-page <html>]) --label "<what vs what>" [--mobile] [--out dir]');
  process.exit(2);
}
const REAL_SOURCES = { web: /^https?:\/\/\S+$/i, device: /^\S+$/ };
if (args.ref && !(REAL_SOURCES[args['ref-source']] && REAL_SOURCES[args['ref-source']].test(args['ref-url'] || ''))) {
  console.log('FAIL --ref needs --ref-source web --ref-url <http(s) URL of the real running page> or --ref-source device --ref-url <emulator id>.');
  console.log('Harness pages, file:// renders, hand-written CSS and a lone component capture are not the real app (rework-real-ui step 1).');
  process.exit(2);
}
const pagePath = resolve(args.page);
const out = resolve(args.out || join(dirname(pagePath), 'checks'));
mkdirSync(out, { recursive: true });
const slug = args.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
const png = join(out, `${slug}-${stamp}.png`);

const browser = await launchBrowser();
async function shoot(file, selector) {
  const ctx = await browser.newContext(viewport(args));
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(file).href);
  await page.waitForTimeout(500);
  const el = page.locator(selector).first();
  if (!(await el.count())) { console.log(`FAIL no element matches ${selector} in ${basename(file)}`); await browser.close(); process.exit(1); }
  const buf = await el.screenshot();
  await ctx.close();
  return 'data:image/png;base64,' + buf.toString('base64');
}
const mock = await shoot(pagePath, args.selector);
let ref; let refName;
if (args.ref) {
  if (!existsSync(args.ref)) { console.log(`FAIL reference ${args.ref} not found`); await browser.close(); process.exit(1); }
  ref = 'data:image/png;base64,' + readFileSync(args.ref).toString('base64'); refName = basename(args.ref);
} else {
  const refPage = resolve(args['ref-page'] || pagePath);
  ref = await shoot(refPage, args['ref-selector']); refName = `${basename(refPage)} ${args['ref-selector']}`;
}

const ctx = await browser.newContext({ viewport: { width: 1200, height: 400 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
await page.setContent(`<!doctype html><body style="margin:0;background:#888;font:14px system-ui;color:#fff">
<div id="sheet" style="display:inline-flex;gap:24px;padding:16px;align-items:flex-start">
 <figure style="margin:0"><figcaption style="padding-bottom:6px"><b>REFERENCE</b> ${esc(refName)}</figcaption><img id="a" src="${ref}"></figure>
 <figure style="margin:0"><figcaption style="padding-bottom:6px"><b>MOCKUP</b> ${esc(basename(pagePath))} ${esc(args.selector)}</figcaption><img id="b" src="${mock}"></figure>
</div></body>`);
await page.waitForFunction(() => [...document.images].every((i) => i.complete));
const diff = await page.evaluate(() => {
  const [a, b] = [document.getElementById('a'), document.getElementById('b')];
  const w = Math.min(a.naturalWidth, b.naturalWidth), h = Math.min(a.naturalHeight, b.naturalHeight);
  const px = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, w, h).data; };
  const [da, db] = [px(a), px(b)]; let bad = 0;
  for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 30) bad++;
  return { pct: Math.round((bad / (w * h)) * 1000) / 10, sameSize: a.naturalWidth === b.naturalWidth && a.naturalHeight === b.naturalHeight,
    a: `${a.naturalWidth}x${a.naturalHeight}`, b: `${b.naturalWidth}x${b.naturalHeight}` };
});
await page.locator('#sheet').screenshot({ path: png });
await browser.close();

updateReceipt(pagePath, (r) => {
  r.compare = (r.compare || []).filter((c) => c.label !== args.label);
  r.compare.push({ label: args.label, selector: args.selector, ref: args.ref || `${args['ref-page'] || '(same page)'} ${args['ref-selector']}`,
    refSource: args.ref ? args['ref-source'] : 'column', refUrl: args.ref ? args['ref-url'] : null,
    png, pageMtimeMs: pageMtime(pagePath), diffPct: diff.pct, sameSize: diff.sameSize, at: new Date().toISOString() });
});
console.log(`DONE ${args.label}: ${png}`);
console.log(`sizes ref ${diff.a} / mockup ${diff.b}; rough pixel difference ${diff.pct}%${diff.sameSize ? '' : ' (sizes differ, number is only a hint)'}`);
console.log('NEXT: open this PNG with Read and compare it with the reference and decisions.py list; a visible mismatch = not done.');
