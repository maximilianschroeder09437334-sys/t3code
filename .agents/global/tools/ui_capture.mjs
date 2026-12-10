// Capture a REAL app element as the starting point for a mockup: its screenshot (the reference picture),
// its live markup and every CSS rule the page loads, as one self-contained HTML file.
// Usage: node ui_capture.mjs --url <http://... | page.html> --selector "<css>" --out <dir> [--name card]
//          [--mobile] [--width 390] [--height 844] [--scale 2] [--wait 800] [--dark]
// Writes <out>/<name>.png (reference) and <out>/<name>.html (real markup + real CSS + fonts/images as data URIs).
// Copy markup from <name>.html into the mockup and change only what the feature needs (skill rework-real-ui).
// Headless and hidden; point it at isolated dev state (test-t3-app), never live ~/.t3/userdata.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser, parseArgs, viewport } from './_ui.mjs';

const args = parseArgs(process.argv.slice(2));
if (!args.url || !args.selector || !args.out) {
  console.log('usage: node ui_capture.mjs --url <url|file.html> --selector "<css>" --out <dir> [--name n] [--mobile] [--width w] [--dark]');
  process.exit(2);
}
const url = /^https?:|^file:/i.test(args.url) ? args.url : pathToFileURL(resolve(args.url)).href;
const name = args.name || 'capture';
const out = resolve(args.out);
mkdirSync(out, { recursive: true });

const browser = await launchBrowser();
const ctx = await browser.newContext({ ...viewport(args), colorScheme: args.dark ? 'dark' : 'light' });
const page = await ctx.newPage();
await page.goto(url, { waitUntil: 'networkidle' }).catch(() => page.goto(url));
await page.waitForTimeout(Number(args.wait || 800));
const el = page.locator(args.selector).first();
if (!(await el.count())) { console.log(`FAIL no element matches ${args.selector} on ${url}`); await browser.close(); process.exit(1); }
await el.screenshot({ path: join(out, name + '.png') });

const result = await page.evaluate(async (sel) => {
  const el = document.querySelector(sel);
  const toData = async (u) => {
    try { const b = await (await fetch(u)).blob(); return await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }
    catch { return null; }
  };
  const css = []; const skipped = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { skipped.push(sheet.href); continue; }
    for (const rule of rules) {
      let text = rule.cssText;
      for (const m of [...text.matchAll(/url\((["']?)([^"')]+)\1\)/g)]) {
        if (m[2].startsWith('data:')) continue;
        const abs = new URL(m[2], sheet.href || location.href).href;
        const data = await toData(abs);
        if (data) text = text.replace(m[0], `url("${data}")`); else skipped.push(abs);
      }
      css.push(text);
    }
  }
  const clone = el.cloneNode(true);
  for (const img of clone.querySelectorAll('img[src]')) {
    const data = await toData(img.src);
    if (data) img.setAttribute('src', data); else skipped.push(img.src);
    img.removeAttribute('srcset');
  }
  const r = el.getBoundingClientRect();
  const root = document.documentElement;
  return { css: css.join('\n'), html: clone.outerHTML, width: Math.ceil(r.width), rootClass: root.className, rootStyle: root.getAttribute('style') || '',
    bodyClass: document.body.className, bodyStyle: document.body.getAttribute('style') || '', skipped: skipped.filter(Boolean) };
}, args.selector);
await browser.close();

const esc = (s) => String(s).replace(/"/g, '&quot;');
const doc = `<!doctype html>
<!-- Real markup + CSS captured by ui_capture.mjs from ${esc(url)} selector ${esc(args.selector)} at ${new Date().toISOString()} -->
<html class="${esc(result.rootClass)}" style="${esc(result.rootStyle)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
${result.css.replace(/<\/style/gi, '<\\/style')}
</style></head>
<body class="${esc(result.bodyClass)}" style="${esc(result.bodyStyle)}"><div data-captured style="width:${result.width}px;max-width:100%">
${result.html}
</div></body></html>
`;
writeFileSync(join(out, name + '.html'), doc);
console.log(`PASS captured ${args.selector}: ${join(out, name + '.png')} (reference) + ${join(out, name + '.html')} (${Math.round(doc.length / 1024)} KB real markup+CSS)`);
if (result.skipped.length) console.log(`WARN not inlined (cross-origin or failed): ${result.skipped.slice(0, 5).join(', ')}${result.skipped.length > 5 ? ' ...' : ''}`);
if (!existsSync(join(out, name + '.png'))) process.exit(1);
