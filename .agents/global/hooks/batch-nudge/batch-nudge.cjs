'use strict';
// Claude Code hook (PostToolUse or PreToolUse, matcher Bash). Ledger R30 (weekly review 10 Dec 2026, a.md #1):
// 8.8% of requests were a read-only shell call straight after another one, with no reasoning between them.
// When this call and the previous tool call are both single read-only Bash calls from separate messages,
// under maxGapSeconds apart and with almost no thinking/text between them, it adds a short nudge as
// additionalContext. It never blocks: every error or unknown case exits 0 silently.
// Config: batch-nudge.config.json next to this file, or BATCH_NUDGE_CONFIG.
const fs = require('node:fs');
const path = require('node:path');

function loadConfig() {
  const p = process.env.BATCH_NUDGE_CONFIG || path.join(__dirname, 'batch-nudge.config.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// ---- read-only classification -------------------------------------------------------------
function stripQuotes(s) {
  return s.replace(/'[^']*'/g, 'Q').replace(/"(?:\\.|[^"\\])*"/g, 'Q');
}

function dropHarmlessRedirects(s) {
  return s
    .replace(/\d?>&\d/g, ' ')
    .replace(/&>\s*\/dev\/null/g, ' ')
    .replace(/\d?>>?\s*\/dev\/null/g, ' ')
    .replace(/\d?>>?\s*\$null/gi, ' ');
}

function tokens(seg) {
  return seg.trim().split(/\s+/).filter(Boolean);
}

function baseName(t) {
  return t.replace(/\\/g, '/').split('/').pop().replace(/\.exe$/i, '').toLowerCase();
}

function gitReadOnly(toks, cfg) {
  let i = 1;
  while (i < toks.length && toks[i].startsWith('-')) {
    i += toks[i] === '-C' || toks[i] === '-c' ? 2 : 1;
  }
  const rest = toks.slice(i);
  if (!rest.length) return false;
  const sub = rest[0];
  const line = rest.join(' ');
  const entries = cfg.gitReadOnly;
  const multi = entries.filter((e) => e.includes(' ') && e.startsWith(sub + ' '));
  if (multi.length) return line === sub ? entries.includes(sub) : multi.some((e) => line === e || line.startsWith(e + ' '));
  return entries.includes(sub);
}

function pythonReadOnly(toks, cfg) {
  const i = toks.findIndex((t, k) => k > 0 && !t.startsWith('-'));
  if (i < 0) return false;
  const script = baseName(toks[i]);
  const key = [script, toks[i + 1] || ''].join(' ').trim();
  return cfg.pythonReadOnly.some((e) => (e.includes(' ') ? key === e || key.startsWith(e + ' ') : script === e));
}

function segmentReadOnly(seg, cfg) {
  let s = seg.trim();
  while (/^[A-Za-z_][A-Za-z0-9_]*=\S*(\s+|$)/.test(s)) s = s.replace(/^[A-Za-z_][A-Za-z0-9_]*=\S*\s*/, '');
  const toks = tokens(s);
  if (!toks.length) return true;
  const cmd = baseName(toks[0]);
  if (cmd === 'git') return gitReadOnly(toks, cfg);
  if (cmd === 'python' || cmd === 'python3' || cmd === 'py') return pythonReadOnly(toks, cfg);
  if (!cfg.plainCommands.includes(cmd)) return false;
  if (cmd === 'sed' && toks.some((t) => t.startsWith('-i') || t === '--in-place')) return false;
  if (cmd === 'find' && toks.some((t) => ['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint'].includes(t))) return false;
  return true;
}

function isReadOnlyCommand(command, cfg) {
  if (typeof command !== 'string' || !command.trim()) return false;
  const s = dropHarmlessRedirects(stripQuotes(command));
  if (/<<|>/.test(s)) return false; // heredoc or write redirect
  const flat = s.replace(/\$\(|`/g, ';').replace(/\)/g, ' ');
  const segs = flat.split(/\|\||&&|[;|\n&]/);
  return segs.every((seg) => segmentReadOnly(seg, cfg));
}

// ---- transcript tail --------------------------------------------------------------------------
function readTail(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    const out = [];
    for (const l of lines) {
      if (!l.trim()) continue;
      try { out.push(JSON.parse(l)); } catch { /* partial or odd line */ }
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

function blocksOf(rec) {
  const c = rec && rec.message && rec.message.content;
  return Array.isArray(c) ? c : [];
}

function decide(input, cfg) {
  if (!input || input.tool_name !== 'Bash' || cfg.enabled === false) return null;
  const command = input.tool_input && input.tool_input.command;
  if (!isReadOnlyCommand(command, cfg)) return null;
  const file = input.agent_transcript_path || input.transcript_path;
  if (!file || !fs.existsSync(file)) return null;
  const recs = readTail(file, cfg.tailBytes).filter((r) => r.type === 'assistant' || r.type === 'user');

  let cur = -1;
  for (let i = recs.length - 1; i >= 0 && cur < 0; i--) {
    if (recs[i].type !== 'assistant') continue;
    for (const b of blocksOf(recs[i])) {
      if (b.type !== 'tool_use') continue;
      if (input.tool_use_id ? b.id === input.tool_use_id : b.name === 'Bash' && b.input && b.input.command === command) cur = i;
    }
  }
  if (cur < 0) return null;
  // Serial calls can share one message id in real transcripts, so structure decides: parallel tool calls are
  // adjacent tool_use records; a serial call follows the previous call's tool_result.
  const isToolUse = (r) => r && r.type === 'assistant' && blocksOf(r).some((b) => b.type === 'tool_use');
  const isResult = (r) => r && r.type === 'user' && blocksOf(r).length > 0 && blocksOf(r).every((b) => b.type === 'tool_result');
  if (isToolUse(recs[cur + 1]) || blocksOf(recs[cur]).filter((b) => b.type === 'tool_use').length !== 1) return null;

  let thinking = 0;
  let text = 0;
  let i = cur - 1;
  for (; i >= 0 && recs[i].type === 'assistant'; i--) {
    if (isToolUse(recs[i])) return null; // batched with parallel calls already
    for (const b of blocksOf(recs[i])) {
      if (b.type === 'thinking') thinking += (b.thinking || '').length;
      else if (b.type === 'text') text += (b.text || '').length;
    }
  }
  let results = 0;
  for (; i >= 0 && recs[i].type === 'user'; i--) {
    if (isResult(recs[i])) results++;
    else if (!recs[i].isMeta) return null; // a real user message: new turn
  }
  if (results !== 1 || i < 0 || !isToolUse(recs[i]) || isToolUse(recs[i - 1])) return null; // no single previous call
  const prevBlocks = blocksOf(recs[i]).filter((b) => b.type === 'tool_use');
  if (prevBlocks.length !== 1) return null;
  const prev = { rec: recs[i], block: prevBlocks[0] };
  if (prev.block.name !== 'Bash') return null;
  if (!isReadOnlyCommand(prev.block.input && prev.block.input.command, cfg)) return null;
  const gap = (Date.parse(recs[cur].timestamp) - Date.parse(prev.rec.timestamp)) / 1000;
  if (!(gap >= 0 && gap <= cfg.maxGapSeconds)) return null;
  if (thinking > cfg.maxThinkingChars || text > cfg.maxTextChars) return null;
  return cfg.message;
}

function main(raw) {
  try {
    const input = JSON.parse(raw);
    const msg = decide(input, loadConfig());
    if (msg) {
      const ev = input.hook_event_name === 'PreToolUse' ? 'PreToolUse' : 'PostToolUse';
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: ev, additionalContext: msg } }));
    }
  } catch {
    /* never block or fail a tool call */
  }
  process.exit(0);
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', () => main(raw));
  process.stdin.on('error', () => process.exit(0));
}

module.exports = { isReadOnlyCommand, decide };
