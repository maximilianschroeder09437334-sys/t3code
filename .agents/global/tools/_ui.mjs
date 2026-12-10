// Shared helpers for the headless UI tools (mockup_check, ui_capture, ui_compare): find Playwright, launch
// hidden headless Chromium, and keep the per-page receipt (<page>.receipt.json) the mockup hook reads.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export async function launchBrowser() {
  const cfg = JSON.parse(readFileSync(join(here, 'mockup_check.json'), 'utf8'));
  const dirs = [process.env.MOCKUP_PLAYWRIGHT_DIR, ...cfg.playwright_dirs].filter(Boolean);
  const pwDir = dirs.find((d) => existsSync(join(d, 'node_modules', 'playwright-core')));
  if (!pwDir) { console.log('FAIL setup: playwright-core not found in', dirs.join(' | ')); process.exit(2); }
  const { chromium } = createRequire(join(pwDir, 'package.json'))('playwright-core');
  const base = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const found = existsSync(base) ? readdirSync(base).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse() : [];
  const exe = found.map((d) => join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe')).find(existsSync);
  return chromium.launch({ executablePath: exe, headless: true });
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true;
    else { out[a.slice(2)] = next; i++; }
  }
  return out;
}

// Receipt next to the page: {"mockupCheck": {...}, "compare": [...]}; every entry carries the page's mtime so
// an edit after the check makes the receipt stale.
export function receiptPath(page) { return page + '.receipt.json'; }
export function pageMtime(page) { return Math.round(statSync(page).mtimeMs); }
export function updateReceipt(page, fn) {
  const p = receiptPath(page);
  let r = {};
  try { r = JSON.parse(readFileSync(p, 'utf8')); } catch { /* new receipt */ }
  fn(r);
  writeFileSync(p, JSON.stringify(r, null, 1));
}

export function viewport(args) {
  const mobile = Boolean(args.mobile);
  return { viewport: { width: Number(args.width || (mobile ? 390 : 1280)), height: Number(args.height || (mobile ? 844 : 800)) },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: Number(args.scale || 2) };
}
