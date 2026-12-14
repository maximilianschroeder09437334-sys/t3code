// oxlint-disable effecttsgo/global-console, effecttsgo/global-date, effecttsgo/node-builtin-import -- Plain Node script, no Effect runtime.
// Shrinks a stopped statev2.sqlite into a new file; the input is opened read-only and never written.
// It refuses to run while another process (T3) still has the input open.
// node scripts/cleanup-statev2-db.ts <in> <out> [--keep-days 7] [--max-kb 8] [--head-kb 3] [--tail-kb 1]
// Works on a backup copy: drops superseded takeover anchors, trims old tool output, VACUUM INTO <out>.
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";

import { TAKEOVER_OBLIGATIONS_SQL } from "../apps/server/src/orchestration-v2/takeoverRollbackPreflight.ts";

type Row = Record<string, NodeSqlite.SQLOutputValue>;

const args = process.argv.slice(2);
const flag = (name: string, fallback: number) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : Number(args[index + 1]);
};
const [input, output] = args.filter(
  (arg, index) => !arg.startsWith("--") && !args[index - 1]?.startsWith("--"),
);
const keepDays = flag("keep-days", 7);
const maxChars = flag("max-kb", 8) * 1024;
const headChars = flag("head-kb", 3) * 1024;
const tailChars = flag("tail-kb", 1) * 1024;
if (input === undefined || output === undefined || input === output)
  throw new Error("usage: cleanup-statev2-db.ts <input.sqlite> <output.sqlite> [--keep-days N]");
if (NodeFS.existsSync(output) || NodeFS.existsSync(`${output}.work`))
  throw new Error(`refusing to overwrite ${output} or ${output}.work`);

const work = `${output}.work`;
const log = (step: string, detail: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ step, at: new Date().toISOString(), ...detail }));
const size = (file: string) => NodeFS.statSync(file).size;

const tableCounts = (db: NodeSqlite.DatabaseSync) => {
  const counts: Record<string, number> = {};
  for (const { name } of db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>)
    counts[name] = Number((db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as Row).n);
  return counts;
};

/** Keeps the start and end of `text`, and says how much went; never splits a surrogate pair. */
const excerpt = (text: string) => {
  let head = headChars;
  let tail = tailChars;
  const low = (index: number) => text.charCodeAt(index);
  if (low(head - 1) >= 0xd800 && low(head - 1) < 0xdc00) head -= 1;
  if (low(text.length - tail) >= 0xdc00 && low(text.length - tail) < 0xe000) tail -= 1;
  const trimmedKb = Math.round((text.length - head - tail) / 1024);
  return `${text.slice(0, head)}\n[trimmed ${trimmedKb} KB]\n${text.slice(text.length - tail)}`;
};

/** Output of finished tool items is only history; the shortened text keeps the item readable. */
const trimItem = (payloadJson: string): string | undefined => {
  const item = JSON.parse(payloadJson) as { type?: string; output?: unknown };
  if (
    (item.type !== "command_execution" && item.type !== "dynamic_tool") ||
    typeof item.output !== "string" ||
    item.output.length <= maxChars
  )
    return undefined;
  item.output = excerpt(item.output);
  return JSON.stringify(item);
};

/**
 * A running T3 keeps `-wal`/`-shm` next to the file and holds locks on it, so taking the exclusive
 * lock fails. Without sidecar files nothing has it open and the probe is skipped, leaving the input untouched.
 */
const assertNotInUse = (file: string) => {
  if (!NodeFS.existsSync(`${file}-wal`) && !NodeFS.existsSync(`${file}-shm`)) return;
  let probe: NodeSqlite.DatabaseSync | undefined;
  try {
    probe = new NodeSqlite.DatabaseSync(file);
    probe.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; ROLLBACK");
  } catch (cause) {
    throw new Error(
      `${file} is in use (is T3 still running?). Quit T3 completely and run this again.`,
      { cause },
    );
  } finally {
    probe?.close();
  }
};
assertNotInUse(input);

const t0 = Date.now();
log("backup", { input, bytes: size(input) });
const source = new NodeSqlite.DatabaseSync(input, { readOnly: true });
await NodeSqlite.backup(source, work);
source.close();
log("backup-done", { seconds: (Date.now() - t0) / 1000, bytes: size(work) });

const db = new NodeSqlite.DatabaseSync(work);
db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = FILE;");
const before = tableCounts(db);
log("counts-before", { before });

// Superseded anchors: every `takeover:<transfer>:<child>` task except the child's current anchor,
// and except those that still owe a result to the current owner (open forward) or whose wake is
// claimed: deleting them would lose the result.
db.exec(`
  CREATE TEMP TABLE owed AS SELECT DISTINCT source_task_id AS id FROM (${TAKEOVER_OBLIGATIONS_SQL});
  CREATE UNIQUE INDEX temp.owed_id ON owed(id);
  CREATE TEMP TABLE keep_anchor AS
    SELECT thread_id AS child_id, json_extract(payload_json, '$.ownership.anchorTaskId') AS anchor_id
    FROM orchestration_v2_projection_threads
    WHERE json_extract(payload_json, '$.ownership.anchorTaskId') IS NOT NULL;
  CREATE INDEX temp.keep_anchor_child ON keep_anchor(child_id);
  CREATE TEMP TABLE stale AS
    SELECT s.subagent_id AS id, s.thread_id AS thread_id, k.anchor_id AS keep_id
    FROM orchestration_v2_projection_subagents AS s
    JOIN keep_anchor AS k ON k.child_id = substr(s.subagent_id, 35)
    WHERE s.subagent_id >= 'takeover:' AND s.subagent_id < 'takeover;'
      AND s.subagent_id <> k.anchor_id
      AND json_extract(s.payload_json, '$.transferredTo') IS NOT NULL
      AND COALESCE(s.completion_delivery_state, '') NOT IN ('pending', 'claimed')
      AND s.subagent_id NOT IN (SELECT id FROM owed)
      AND EXISTS (
        SELECT 1 FROM orchestration_v2_projection_subagents AS a WHERE a.subagent_id = k.anchor_id
      );
  CREATE UNIQUE INDEX temp.stale_id ON stale(id);
`);
const stale = Number((db.prepare("SELECT count(*) AS n FROM stale").get() as Row).n);
log("stale-anchors", {
  stale,
  keptOwed: Number((db.prepare("SELECT count(*) AS n FROM owed").get() as Row).n),
});

const run = (step: string, sql: string) => {
  const started = Date.now();
  const changes = Number(db.prepare(sql).run().changes);
  log(step, { changes, seconds: (Date.now() - started) / 1000 });
};

db.exec("BEGIN");
// Originals (and anything else) that named a deleted anchor now name the current one.
run(
  "repoint-transferred-to",
  `UPDATE orchestration_v2_projection_subagents AS o
   SET payload_json = json_set(
     o.payload_json,
     '$.transferredTo.threadId',
     (SELECT a.thread_id FROM orchestration_v2_projection_subagents AS a WHERE a.subagent_id = st.keep_id),
     '$.transferredTo.taskId', st.keep_id
   )
   FROM stale AS st
   WHERE json_extract(o.payload_json, '$.transferredTo.taskId') = st.id
     AND o.subagent_id NOT IN (SELECT id FROM stale)`,
);
run(
  "repoint-delegated-task-id",
  `UPDATE orchestration_v2_projection_runs AS r
   SET payload_json = json_set(r.payload_json, '$.delegatedTaskId', st.keep_id)
   FROM stale AS st
   WHERE json_extract(r.payload_json, '$.delegatedTaskId') = st.id`,
);
run(
  "delete-anchor-events",
  `DELETE FROM orchestration_events
   WHERE event_type IN ('subagent.updated', 'node.updated', 'turn-item.updated')
     AND substr(payload_json, 1, 16) = '{"id":"takeover:'
     AND json_extract(payload_json, '$.id') IN (SELECT id FROM stale)`,
);
run(
  "delete-positions",
  "DELETE FROM orchestration_v2_turn_item_positions WHERE turn_item_id IN (SELECT id FROM stale)",
);
// A moved anchor leaves its position row on the thread it came from.
run(
  "delete-orphan-positions",
  `DELETE FROM orchestration_v2_turn_item_positions AS p
   WHERE p.turn_item_id >= 'takeover:' AND p.turn_item_id < 'takeover;'
     AND NOT EXISTS (
       SELECT 1 FROM orchestration_v2_projection_turn_items AS i
       WHERE i.turn_item_id = p.turn_item_id AND i.thread_id = p.thread_id
     )`,
);
run(
  "delete-turn-items",
  "DELETE FROM orchestration_v2_projection_turn_items WHERE turn_item_id IN (SELECT id FROM stale)",
);
run(
  "delete-nodes",
  "DELETE FROM orchestration_v2_projection_nodes WHERE node_id IN (SELECT id FROM stale)",
);
run(
  "delete-subagents",
  "DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id IN (SELECT id FROM stale)",
);
db.exec("COMMIT");

// Long tool output of old turns, in the projection and in the event log (same item payload).
const cutoff = new Date(Date.now() - keepDays * 86_400_000).toISOString();
const trimRows = (
  step: string,
  table: string,
  key: string,
  where: string,
  params: Array<string | number>,
) => {
  const started = Date.now();
  const select = db.prepare(
    `SELECT ${key} AS k, payload_json AS p FROM ${table} WHERE ${where} AND ${key} > ? ORDER BY ${key} LIMIT 500`,
  );
  const update = db.prepare(`UPDATE ${table} SET payload_json = ? WHERE ${key} = ?`);
  let after: string | number = key === "sequence" ? 0 : "";
  let changed = 0;
  let savedBytes = 0;
  db.exec("BEGIN");
  for (;;) {
    const rows = select.all(...params, after) as Array<{ k: string | number; p: string }>;
    if (rows.length === 0) break;
    for (const row of rows) {
      const next = trimItem(row.p);
      if (next === undefined) continue;
      update.run(next, row.k);
      changed += 1;
      savedBytes += row.p.length - next.length;
    }
    after = rows[rows.length - 1]!.k;
  }
  db.exec("COMMIT");
  log(step, {
    changed,
    savedMb: Math.round(savedBytes / 1048576),
    seconds: (Date.now() - started) / 1000,
  });
};
// Inline work output (HTML renders, delegated tasks, images) is rendered from the payload; it stays.
trimRows(
  "trim-turn-items",
  "orchestration_v2_projection_turn_items",
  "turn_item_id",
  "type IN ('command_execution', 'dynamic_tool') AND inline_work_output = 0 AND updated_at < ? AND length(payload_json) > " +
    maxChars,
  [cutoff],
);
trimRows(
  "trim-events",
  "orchestration_events",
  "sequence",
  "event_type = 'turn-item.updated' AND occurred_at < ? AND length(payload_json) > " + maxChars,
  [cutoff],
);

const afterCounts = tableCounts(db);
db.exec(`VACUUM INTO '${output.replaceAll("'", "''")}'`);
db.close();
NodeFS.rmSync(work, { force: true });
log("done", {
  seconds: (Date.now() - t0) / 1000,
  bytesBefore: size(input),
  bytesAfter: size(output),
  rowsDeleted: Object.fromEntries(
    Object.entries(before)
      .map(([name, count]) => [name, count - (afterCounts[name] ?? 0)] as const)
      .filter(([, delta]) => delta !== 0),
  ),
});
