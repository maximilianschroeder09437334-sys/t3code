'use strict';
// node check-read-limit.test.cjs  - runs the real hook as Claude Code would (stdin JSON, exit code, stderr).
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOOK = path.join(__dirname, 'check-read-limit.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'read-limit-'));
const cfg = path.join(dir, 'cfg.json');
fs.writeFileSync(cfg, JSON.stringify({ maxLines: 400, maxBytes: 40000, minBytes: 16000 }));
const small = path.join(dir, 'small.ts');
const big = path.join(dir, 'big.ts');
const wide = path.join(dir, 'wide.json');
const png = path.join(dir, 'pic.png');
fs.writeFileSync(small, 'x\n'.repeat(400));
fs.writeFileSync(big, 'some code line\n'.repeat(1200));
const longCheap = path.join(dir, 'cheap.txt');
fs.writeFileSync(longCheap, 'a\n'.repeat(1200));
fs.writeFileSync(wide, '{"a":"' + 'z'.repeat(50000) + '"}');
fs.writeFileSync(png, Buffer.alloc(100000));

function run(input, extraEnv = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: { ...process.env, READ_LIMIT_CONFIG: cfg, ...extraEnv },
    encoding: 'utf8',
    windowsHide: true,
  });
  return { code: r.status, err: r.stderr };
}
const read = (ti) => ({ tool_name: 'Read', tool_input: ti });

const cases = [
  ['small file allowed', read({ file_path: small }), 0],
  ['big file without limit refused', read({ file_path: big }), 2, /1,200 lines.*limit: 1200/],
  ['big file with offset only refused', read({ file_path: big, offset: 10 }), 2],
  ['big file with limit allowed', read({ file_path: big, offset: 100, limit: 150 }), 0],
  ['confirmed whole read allowed', read({ file_path: big, limit: 1200 }), 0],
  ['few long lines refused', read({ file_path: wide }), 2, /1 lines, 49 KB/],
  ['many short lines under minBytes allowed', read({ file_path: longCheap }), 0],
  ['image skipped', read({ file_path: png }), 0],
  ['pdf pages allowed', read({ file_path: big, pages: '1-2' }), 0],
  ['missing file allowed', read({ file_path: path.join(dir, 'nope.ts') }), 0],
  ['directory allowed', read({ file_path: dir }), 0],
  ['other tool ignored', { tool_name: 'Bash', tool_input: { command: 'cat x' } }, 0],
  ['bad json fails open', 'not json', 0],
];
let failed = 0;
for (const [name, input, code, re] of cases) {
  const r = run(input);
  try {
    assert.strictEqual(r.code, code, r.err);
    if (re) assert.match(r.err, re);
    console.log('ok  ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + ': ' + e.message);
  }
}
fs.writeFileSync(cfg, JSON.stringify({ enabled: false }));
const off = run(read({ file_path: big }));
if (off.code === 0) console.log('ok  disabled config allows');
else (failed++, console.log('FAIL disabled config'));
fs.rmSync(dir, { recursive: true, force: true });
console.log(`${cases.length + 1 - failed}/${cases.length + 1} passed`);
process.exit(failed ? 1 : 0);
