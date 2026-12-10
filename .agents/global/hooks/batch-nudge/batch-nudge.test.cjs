'use strict';
// node batch-nudge.test.cjs  - runs the real hook as Claude Code would (stdin JSON, exit code, stdout), hidden.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isReadOnlyCommand } = require('./batch-nudge.cjs');

const HOOK = path.join(__dirname, 'batch-nudge.cjs');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'batch-nudge.config.json'), 'utf8'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-nudge-'));

// ---- classification
const ro = [
  'git status --short',
  'git -C "C:/a b" log --oneline -3',
  'git diff --stat && git log -1',
  'ls -la | head -5',
  'cat a.txt 2>/dev/null',
  'grep -n foo x.ts 2>&1 | head',
  'f=$(ls -t *.jsonl | head -1); tail -n 3 "$f" | grep -o x',
  'cd C:/x && python C:/t/board.py read --ws "Weekly review"',
  'python tools/decisions.py list --ws X',
  'sed -n 1,30p file.ts',
  'find . -name "*.ts"',
  'git branch',
  'git remote -v',
  'rg -n -m 20 "a > b" src',
];
const rw = [
  'git commit -m x',
  'git branch -D old',
  'git push origin main',
  'echo a > f.txt',
  'sed -i s/a/b/ f',
  'find . -name x -delete',
  'rm -rf x',
  'echo $(rm -rf x)',
  'python fast.py npm run build',
  'python tools/board.py post --to all --text hi',
  'npm test',
  'cat <<EOF\nx\nEOF',
  'tee out.txt < a',
  '',
];
for (const c of ro) assert.strictEqual(isReadOnlyCommand(c, cfg), true, 'should be read-only: ' + c);
for (const c of rw) assert.strictEqual(isReadOnlyCommand(c, cfg), false, 'should not be read-only: ' + c);

// ---- fixture transcripts
let n = 0;
const t0 = Date.parse('2026-12-10T08:00:00Z');
function asst(msg, sec, block) {
  return { type: 'assistant', timestamp: new Date(t0 + sec * 1000).toISOString(), message: { id: msg, role: 'assistant', content: [block] } };
}
function bash(id, command) {
  return { type: 'tool_use', id, name: 'Bash', input: { command } };
}
function result(id) {
  return { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } };
}
function transcript(recs) {
  const f = path.join(dir, `t${n++}.jsonl`);
  fs.writeFileSync(f, recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return f;
}
function run(input) {
  const s = Date.now();
  const r = spawnSync(process.execPath, [HOOK], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', windowsHide: true });
  return { code: r.status, out: r.stdout, ms: Date.now() - s };
}
function hook(file, id, command, event = 'PostToolUse') {
  return { hook_event_name: event, tool_name: 'Bash', tool_input: { command }, tool_use_id: id, transcript_path: file, session_id: 's' };
}
const nudged = (r) => r.code === 0 && r.out.includes('batch-nudge R30');
const silent = (r) => r.code === 0 && r.out === '';

const pair = (cmd2, opts = {}) => {
  const recs = [
    { type: 'user', message: { role: 'user', content: 'check the repo' } },
    asst('m1', 0, { type: 'thinking', thinking: 'long reasoning '.repeat(100) }),
    ...(opts.prevParallel ? [asst('m1', 1, bash('t0', 'ls'))] : []),
    asst('m1', 1, bash('t1', opts.cmd1 || 'git status --short')),
    ...(opts.prevParallel ? [result('t0')] : []),
    result('t1'),
  ];
  // real transcripts reuse one message id across serial calls; opts.newId checks the other shape
  const m = opts.newId ? 'm2' : 'm1';
  if (opts.userBetween) recs.push({ type: 'user', message: { role: 'user', content: 'now this' } });
  if (opts.thinking) recs.push(asst(m, 3, { type: 'thinking', thinking: 'x'.repeat(opts.thinking) }));
  recs.push(asst(m, opts.gap ?? 4, bash('t2', cmd2)));
  if (opts.parallel) recs.push(asst(m, 4, bash('t3', 'ls')));
  return transcript(recs);
};

let r;
r = run(hook(pair('git log -1'), 't2', 'git log -1'));
assert.ok(nudged(r), 'read-only after read-only nudges: ' + JSON.stringify(r));
assert.strictEqual(JSON.parse(r.out).hookSpecificOutput.hookEventName, 'PostToolUse');
r = run(hook(pair('git log -1'), 't2', 'git log -1', 'PreToolUse'));
assert.ok(nudged(r) && JSON.parse(r.out).hookSpecificOutput.hookEventName === 'PreToolUse', 'PreToolUse variant');
assert.ok(silent(run(hook(pair('git commit -m x'), 't2', 'git commit -m x'))), 'write command is silent');
assert.ok(silent(run(hook(pair('git log -1', { cmd1: 'npm test' }), 't2', 'git log -1'))), 'previous write is silent');
assert.ok(nudged(run(hook(pair('git log -1', { newId: true }), 't2', 'git log -1'))), 'new message id still nudges');
assert.ok(silent(run(hook(pair('git log -1', { parallel: true }), 't2', 'git log -1'))), 'parallel batch is silent');
assert.ok(silent(run(hook(pair('git log -1', { prevParallel: true }), 't2', 'git log -1'))), 'previous parallel batch is silent');
assert.ok(silent(run(hook(pair('git log -1', { thinking: 2000 }), 't2', 'git log -1'))), 'real thinking between is silent');
assert.ok(nudged(run(hook(pair('git log -1', { thinking: 100 }), 't2', 'git log -1'))), 'short thinking still nudges');
assert.ok(silent(run(hook(pair('git log -1', { gap: 90 }), 't2', 'git log -1'))), 'long gap is silent');
assert.ok(silent(run(hook(pair('git log -1', { userBetween: true }), 't2', 'git log -1'))), 'user message between is silent');
const first = transcript([{ type: 'user', message: { role: 'user', content: 'hi' } }, asst('m1', 0, bash('t1', 'ls'))]);
assert.ok(silent(run(hook(first, 't1', 'ls'))), 'first call is silent');
assert.ok(silent(run('not json')), 'bad stdin is silent');
assert.ok(silent(run(hook(path.join(dir, 'missing.jsonl'), 't2', 'ls'))), 'missing transcript is silent');
assert.ok(silent(run({ tool_name: 'Read', tool_input: { file_path: 'x' } })), 'other tool is silent');

// ---- speed on a large transcript (12 MB, nudge case at the end)
const big = path.join(dir, 'big.jsonl');
const filler = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y'.repeat(4000) }] } });
fs.writeFileSync(big, (filler + '\n').repeat(3000) + fs.readFileSync(pair('git log -1'), 'utf8'));
const times = [];
for (let i = 0; i < 5; i++) {
  r = run(hook(big, 't2', 'git log -1'));
  assert.ok(nudged(r), 'big transcript nudges');
  times.push(r.ms);
}
times.sort((a, b) => a - b);
const base = [0, 1, 2, 3, 4].map(() => run('{}').ms).sort((a, b) => a - b);
console.log(`all checks passed; hook wall time on 12 MB transcript: median ${times[2]} ms, min ${times[0]} ms; bare node start median ${base[2]} ms`);
fs.rmSync(dir, { recursive: true, force: true });
