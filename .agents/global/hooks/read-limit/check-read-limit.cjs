#!/usr/bin/env node
'use strict';
/*
 * Claude Code PreToolUse hook on Read (Maxi D257, 9 Dec 2026: "if a thread needs all they may also use a
 * command to read all, that first warns them about how big the file is and whether they rlly wanna read it").
 *
 * Refuses a Read without `limit` on a text file over maxBytes bytes, or over maxLines lines and minBytes bytes. The refusal is the
 * warning: it gives the size and says how to read it all anyway (Read again with an explicit limit = the
 * line count, which this hook always allows). Every tool result stays in context and is re-read from cache
 * on every later turn, so whole big files are the most expensive tool output.
 * Exit 2 + stderr = refuse (Claude Code shows stderr to the agent). Any internal problem fails OPEN (exit 0).
 * Config: check-read-limit.config.json next to this file (env READ_LIMIT_CONFIG overrides the path).
 */
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  enabled: true,
  maxLines: 400,
  maxBytes: 40000,
  minBytes: 16000, // below this (~4k tokens) a long file is still cheap: never refused
  countBytesCap: 64 * 1024 * 1024,
  skipExtensions: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.pdf', '.ipynb', '.svg'],
};

function loadConfig() {
  const p = process.env.READ_LIMIT_CONFIG || path.join(__dirname, 'check-read-limit.config.json');
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(p, 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}

function countLines(file, size, cap) {
  if (size > cap) return null;
  const buf = fs.readFileSync(file);
  let n = 0;
  for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++;
  if (buf.length && buf[buf.length - 1] !== 10) n++;
  return n;
}

function decide(input, cfg) {
  if (!cfg.enabled || !input || input.tool_name !== 'Read') return null;
  const ti = input.tool_input || {};
  const file = ti.file_path;
  if (!file || ti.pages) return null;
  if (Number.isFinite(Number(ti.limit)) && Number(ti.limit) > 0) return null; // explicit limit = confirmed
  if (cfg.skipExtensions.includes(path.extname(file).toLowerCase())) return null;
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return null; // missing file: let Read report it
  }
  if (!st.isFile()) return null;
  if (st.size <= cfg.minBytes) return null; // cheap whatever its line count
  const lines = countLines(file, st.size, cfg.countBytesCap);
  if (lines !== null && lines <= cfg.maxLines && st.size <= cfg.maxBytes) return null;
  const kb = Math.round(st.size / 1024);
  const tokens = st.size >= 4000 ? `${Math.round(st.size / 4000)}k` : String(Math.round(st.size / 4));
  const lineText = lines === null ? 'too many lines to count' : `${lines.toLocaleString('en-US')} lines`;
  const all = lines === null ? 'the number of lines you need' : String(lines);
  const ext = path.extname(file).toLowerCase();
  const note = ext === '.jsonl' || ext === '.log'
    ? 'For logs and .jsonl, Grep or a tail are almost always enough. '
    : '';
  return (
    `Read refused (read-limit hook, D257): ${file} has ${lineText}, ${kb} KB (~${tokens} tokens). ` +
    `A whole-file Read stays in context and is re-read from cache on every later turn. ${note}` +
    `Read only what you need: Grep for the spot, then Read with offset + limit (about 150 lines). ` +
    `Do you really need all of it? If yes, Read it again with limit: ${all} (an explicit limit is your ` +
    `confirmation and is always allowed; add allow_large: true if Read then says the file is over its own size limit).`
  );
}

function main() {
  let raw = '';
  const done = () => {
    try {
      const msg = decide(JSON.parse(raw || '{}'), loadConfig());
      if (msg) {
        process.stderr.write(msg + '\n');
        process.exit(2);
      }
    } catch (e) {
      process.stderr.write(`read-limit hook: fail open (${e && e.message})\n`);
    }
    process.exit(0);
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', done);
  setTimeout(done, 3000).unref();
}

if (require.main === module) main();
module.exports = { decide, DEFAULTS };
