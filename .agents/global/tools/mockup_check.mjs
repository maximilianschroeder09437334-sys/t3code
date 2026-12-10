// Phone/tablet/desktop check for any HTML page before it is linked to Maxi.
// Usage: node C:/Users/maximilian/.codex/guidance/global/tools/mockup_check.mjs <file.html> [more.html ...]
// Prints PASS/FAIL per page and size; exit 0 only if every page passes. Headless, no window, no sound.
// Checks: 1) real finger swipes (touch events) scroll the page all the way down at 390 px and 820 px,
//         swiping at many spots (a swipe that does not move the page = FAIL, with the element under the finger);
//         2) mouse wheel scrolls it at 1280 px; 3) nothing wider than the phone screen (no sideways scroll);
//         4) no script errors; 5) self-contained (no http(s) or relative src/href files).
// Config: mockup_check.json next to this file ({"playwright_dirs": [...]}) or env MOCKUP_PLAYWRIGHT_DIR.
// Writes the result into <page>.receipt.json ("mockupCheck"); the mockup link hook reads it. Then run
// ui_compare.mjs for every platform column (see skill rework-real-ui).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser, pageMtime, updateReceipt } from './_ui.mjs';

const files = process.argv.slice(2);
if (!files.length) { console.log('usage: node mockup_check.mjs <file.html> ...'); process.exit(2); }
const browser = await launchBrowser();
let failed = 0;

async function underFinger(page, x, y) {
  return page.evaluate(([x, y]) => {
    const out = []; let e = document.elementFromPoint(x, y);
    while (e && out.length < 5) { const s = getComputedStyle(e); out.push(`${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : ''}(overflow:${s.overflowY}, overscroll:${s.overscrollBehaviorY}, touch:${s.touchAction})`); e = e.parentElement; }
    return out.join(' < ');
  }, [x, y]);
}

for (const f of files) {
  const file = resolve(f);
  const name = file.split(/[\\/]/).pop();
  const html = readFileSync(file, 'utf8');
  const failedBefore = failed;
  const ext = [...html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => (/\ssrc\s*=/.test(m.slice(0, m.indexOf('>'))) ? m.slice(0, m.indexOf('>') + 1) : '')).matchAll(/\s(?:src|href)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]).filter((u) => !/^(data:|#|about:|javascript:|mailto:|tel:)/i.test(u));
  if (ext.length) { failed++; console.log(`FAIL ${name}: needs other files/links (${ext.slice(0, 3).join(', ')})`); }
  for (const vp of [{ width: 390, height: 844, touch: true }, { width: 820, height: 1180, touch: true }, { width: 1280, height: 800, touch: false }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.touch, hasTouch: vp.touch, deviceScaleFactor: vp.touch ? 2 : 1 });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 120)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
    await page.goto(pathToFileURL(file).href);
    await page.waitForTimeout(500);
    const max = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
    const wide = await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
    const problems = [];
    if (wide > 2) problems.push(`page is ${wide}px wider than the screen (sideways scroll)`);
    const cdp = vp.touch ? await ctx.newCDPSession(page) : null;
    const spots = [[0.5, 0.75], [0.15, 0.6], [0.85, 0.5], [0.5, 0.35], [0.3, 0.85], [0.7, 0.65]];
    for (let i = 0; i < 80; i++) {
      const before = await page.evaluate(() => scrollY);
      if (before >= max - 2) break;
      const [fx, fy] = spots[i % spots.length];
      const x = Math.round(vp.width * fx), y = Math.round(vp.height * fy);
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let k = 1; k <= 10; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - k * 30 }] }); await page.waitForTimeout(12); }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.mouse.move(x, y); await page.mouse.wheel(0, 400);
      }
      await page.waitForTimeout(120);
      const after = await page.evaluate(() => scrollY);
      if (after <= before) { problems.push(`${cdp ? 'swipe' : 'wheel'} at ${x},${y} (scrolled ${before}/${max}px) does not move the page; under it: ${await underFinger(page, x, y)}`); break; }
    }
    const reached = await page.evaluate(() => scrollY);
    if (max > 2 && reached < max - 2 && !problems.length) problems.push(`stopped at ${reached}/${max}px`);
    if (errs.length) problems.push(`script errors: ${errs.slice(0, 2).join(' | ')}`);
    const label = `${name} ${vp.width}px ${vp.touch ? 'touch' : 'wheel'}`;
    if (problems.length) { failed++; console.log(`FAIL ${label}: ${problems.join('; ')}`); } else console.log(`PASS ${label}: scrolls ${reached}/${max}px`);
    await ctx.close();
  }
  updateReceipt(file, (r) => { r.mockupCheck = { pass: failed === failedBefore, pageMtimeMs: pageMtime(file), at: new Date().toISOString() }; });
}
await browser.close();
console.log(failed ? `FAIL: ${failed} problem(s); do not link this page yet` : 'PASS: all pages scroll by finger and wheel, fit the phone, no errors');
process.exit(failed ? 1 : 0);
