// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, describe, expect, it } from "vite-plus/test";

const script = NodePath.join(import.meta.dirname, "prune-statev2-online.ts");
const hop = (n: number) => String(n).padStart(24, "a");
const anchor = (n: number, child: string) => `takeover:${hop(n)}:${child}`;
const owner = "owner";
const OLD = "2026-01-01T00:00:00.000Z";
const NOW = "2999-01-01T00:00:00.000Z";

/** Only the tables and columns the script reads or writes (same names as the real schema). */
const SCHEMA = `
  CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_runs (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, ordinal INTEGER NOT NULL, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_subagents (subagent_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, child_thread_id TEXT, updated_at TEXT NOT NULL, completion_delivery_state TEXT, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_nodes (node_id TEXT PRIMARY KEY);
  CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'completed', inline_work_output INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_turn_item_positions (thread_id TEXT NOT NULL, turn_item_id TEXT NOT NULL, ordinal INTEGER NOT NULL, PRIMARY KEY (thread_id, turn_item_id));
  CREATE TABLE orchestration_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, aggregate_kind TEXT NOT NULL DEFAULT 'thread', stream_id TEXT NOT NULL DEFAULT 'old', event_type TEXT NOT NULL, occurred_at TEXT NOT NULL DEFAULT '', payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_metadata (projection_name TEXT PRIMARY KEY, last_sequence INTEGER NOT NULL);
`;

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    NodeFS.rmSync(directory, { recursive: true, force: true });
});

function database(schema = SCHEMA, mode = "WAL") {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "prune-statev2-"));
  directories.push(directory);
  const file = NodePath.join(directory, "statev2.sqlite");
  const db = new NodeSqlite.DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = ${mode};`);
  db.exec(schema);
  return { db, file };
}

function seed(
  db: NodeSqlite.DatabaseSync,
  children: ReadonlyArray<[string, string, string, number]>,
) {
  const thread = db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)");
  const run = db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, 1, ?)");
  const task = db.prepare(
    "INSERT INTO orchestration_v2_projection_subagents VALUES (?, ?, ?, ?, ?, ?)",
  );
  const node = db.prepare("INSERT INTO orchestration_v2_projection_nodes VALUES (?)");
  const item = db.prepare(
    "INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, type, updated_at, payload_json) VALUES (?, ?, 'subagent', ?, '{}')",
  );
  const position = db.prepare("INSERT INTO orchestration_v2_turn_item_positions VALUES (?, ?, ?)");
  let ordinal = 0;
  // Each child has a current anchor (hop 2) on `owner` and an older anchor (hop 1) on `old` that moved on.
  for (const [child, oldState, oldExtra, oldUpdated] of children) {
    const current = anchor(2, child);
    const old = anchor(1, child);
    thread.run(
      child,
      JSON.stringify({ ownership: { ownerThreadId: owner, anchorTaskId: current } }),
    );
    run.run(`run-${child}`, child, JSON.stringify({ delegatedTaskId: old }));
    task.run(current, owner, child, OLD, "disposed", JSON.stringify({}));
    task.run(
      `orig-${child}`,
      owner,
      child,
      OLD,
      "delivered",
      JSON.stringify({ transferredTo: { threadId: "old", taskId: old } }),
    );
    task.run(
      old,
      "old",
      child,
      oldUpdated === 0 ? NOW : OLD,
      oldState,
      JSON.stringify({
        transferredTo: { threadId: owner, taskId: current, ...JSON.parse(oldExtra) },
      }),
    );
    for (const id of [current, old]) {
      node.run(id);
      item.run(id, id === current ? owner : "old", OLD);
      ordinal += 1;
      position.run(id === current ? owner : "old", id, ordinal);
    }
  }
  // The current anchor of "done" was moved from `mid`, which keeps a position row for it.
  position.run("mid", anchor(2, "done"), 1);
}

const CHILDREN: Array<[string, string, string, number]> = [
  ["done", "delivered", "{}", 1],
  ["owes", "delivered", JSON.stringify({ forwards: ["run-owes"] }), 1],
  ["claimed", "claimed", "{}", 1],
  ["pending", "pending", "{}", 1],
  ["fresh", "delivered", "{}", 0],
];

function run(file: string, ...extra: Array<string>) {
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [script, file, "--pause-ms", "0", "--min-age-min", "5", ...extra],
    { encoding: "utf8", windowsHide: true },
  );
  const summary = result.stdout
    .split("\n")
    .filter((line) => line.startsWith('{"summary"'))
    .map((line) => JSON.parse(line).summary)[0];
  return { ...result, summary };
}

const ids = (db: NodeSqlite.DatabaseSync, table: string, column: string) =>
  (
    db.prepare(`SELECT ${column} AS id FROM ${table} ORDER BY ${column}`).all() as Array<{
      id: string;
    }>
  ).map((row) => row.id);

describe("prune-statev2-online", () => {
  it("refuses a database that is not in WAL mode or lacks a table", () => {
    const rollbackJournal = database(SCHEMA, "DELETE");
    rollbackJournal.db.close();
    const notWal = run(rollbackJournal.file);
    expect(notWal.status).not.toBe(0);
    expect(notWal.stderr).toContain("journal_mode is delete");
    const missing = database("CREATE TABLE unrelated (a TEXT);");
    missing.db.close();
    const wrongShape = run(missing.file);
    expect(wrongShape.status).not.toBe(0);
    expect(wrongShape.stderr).toContain("missing table orchestration_events");
  });

  it("changes nothing in a dry run and counts what it would do", () => {
    const { db, file } = database();
    seed(db, CHILDREN);
    const before = ids(db, "orchestration_v2_projection_subagents", "subagent_id");
    db.close();
    const result = run(file, "--dry-run");
    expect(result.status).toBe(0);
    expect(result.summary.steps.plan).toMatchObject({
      rows: 1,
      repointSubagents: 1,
      orphanPositions: 1,
    });
    const after = new NodeSqlite.DatabaseSync(file, { readOnly: true });
    expect(ids(after, "orchestration_v2_projection_subagents", "subagent_id")).toEqual(before);
    after.close();
  });

  it("removes only superseded, settled, aged anchors in small batches, and repoints references", () => {
    const { db, file } = database();
    seed(db, CHILDREN);
    db.close();
    const result = run(file, "--batch", "5", "--fixed-batch");
    expect(result.status).toBe(0);
    const after = new NodeSqlite.DatabaseSync(file);
    // Only `done` qualifies: owes (open forward), claimed/pending (delivery), fresh (too recent) keep their old anchor.
    expect(ids(after, "orchestration_v2_projection_subagents", "subagent_id")).not.toContain(
      anchor(1, "done"),
    );
    for (const child of ["owes", "claimed", "pending", "fresh"])
      expect(ids(after, "orchestration_v2_projection_subagents", "subagent_id")).toContain(
        anchor(1, child),
      );
    expect(ids(after, "orchestration_v2_projection_nodes", "node_id")).not.toContain(
      anchor(1, "done"),
    );
    expect(ids(after, "orchestration_v2_projection_turn_items", "turn_item_id")).not.toContain(
      anchor(1, "done"),
    );
    // The original and the run now name the current anchor; the moved anchor's stray position is gone.
    expect(
      after
        .prepare(
          "SELECT json_extract(payload_json, '$.transferredTo.taskId') AS t FROM orchestration_v2_projection_subagents WHERE subagent_id = 'orig-done'",
        )
        .get(),
    ).toMatchObject({ t: anchor(2, "done") });
    expect(
      after
        .prepare(
          "SELECT json_extract(payload_json, '$.delegatedTaskId') AS t FROM orchestration_v2_projection_runs WHERE run_id = 'run-done'",
        )
        .get(),
    ).toMatchObject({ t: anchor(2, "done") });
    expect(
      after
        .prepare(
          "SELECT count(*) AS n FROM orchestration_v2_turn_item_positions WHERE thread_id = 'mid'",
        )
        .get(),
    ).toMatchObject({ n: 0 });
    after.close();
    expect(result.summary.steps["delete-stale-anchors"].rows).toBe(1);
    expect(result.summary.steps["repoint-transferred-to"].rows).toBe(1);
  });

  it("splits large work into several short transactions and is idempotent", () => {
    const { db, file } = database();
    const children: Array<[string, string, string, number]> = Array.from({ length: 23 }, (_, n) => [
      `kid${n}`,
      "delivered",
      "{}",
      1,
    ]);
    seed(db, children);
    db.close();
    const first = run(file, "--batch", "5", "--fixed-batch");
    expect(first.summary.steps["delete-stale-anchors"]).toMatchObject({ rows: 23, batches: 5 });
    const second = run(file, "--batch", "5", "--fixed-batch");
    expect(second.status).toBe(0);
    for (const step of Object.values(second.summary.steps) as Array<{ rows: number }>)
      expect(step.rows).toBe(0);
  });

  it("trims only old, finished tool output and keeps the item readable", () => {
    const { db, file } = database();
    const insert = db.prepare(
      "INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, type, status, inline_work_output, updated_at, payload_json) VALUES (?, 't', ?, ?, ?, ?, ?)",
    );
    const big = (output: string) => JSON.stringify({ type: "command_execution", output });
    const long = "a".repeat(20_000);
    insert.run("old-done", "command_execution", "completed", 0, OLD, big(long));
    insert.run("old-running", "command_execution", "running", 0, OLD, big(long));
    insert.run("recent", "command_execution", "completed", 0, NOW, big(long));
    insert.run(
      "inline",
      "dynamic_tool",
      "completed",
      1,
      OLD,
      JSON.stringify({ type: "dynamic_tool", output: long }),
    );
    insert.run("small", "command_execution", "completed", 0, OLD, big("short"));
    db.close();
    const result = run(file);
    expect(result.status).toBe(0);
    expect(result.summary.steps["trim-turn-items"].rows).toBe(1);
    const after = new NodeSqlite.DatabaseSync(file);
    const payload = (id: string) =>
      String(
        (
          after
            .prepare(
              "SELECT payload_json AS p FROM orchestration_v2_projection_turn_items WHERE turn_item_id = ?",
            )
            .get(id) as { p: string }
        ).p,
      );
    const trimmed = JSON.parse(payload("old-done")) as { output: string };
    expect(trimmed.output.length).toBeLessThan(5000);
    expect(trimmed.output).toContain("[trimmed ");
    for (const id of ["old-running", "recent", "inline"]) expect(payload(id)).toContain(long);
    expect(payload("small")).toContain("short");
    after.close();
  });

  it("deletes anchor events only below the boundary, never a stream head or a borrowed prompt", () => {
    const { db, file } = database();
    seed(db, [["done", "delivered", "{}", 1]]);
    const event = db.prepare(
      "INSERT INTO orchestration_events (stream_id, event_type, payload_json) VALUES (?, 'subagent.updated', ?)",
    );
    const gone = anchor(1, "done");
    event.run("s1", JSON.stringify({ id: gone, n: 1 })); // 1: deletable
    event.run("s2", JSON.stringify({ id: gone, n: 2 })); // 2: stream head of s2, kept
    event.run("s3", JSON.stringify({ id: gone, prompt: "full" })); // 3: borrowed by 5, kept
    event.run("s1", JSON.stringify({ id: "plain" })); // 4
    event.run("s3", JSON.stringify({ id: "other", promptSequence: 3 })); // 5: keeps 3
    event.run("s1", JSON.stringify({ id: gone, n: 6 })); // 6: above the boundary, kept
    event.run("s1", JSON.stringify({ id: "tail" })); // 7
    db.prepare(
      "INSERT INTO orchestration_v2_projection_metadata VALUES ('event-log-pruned-through', 5)",
    ).run();
    db.close();
    expect(run(file).summary.steps["delete-anchor-events"]).toBeUndefined();
    const result = run(file, "--events");
    expect(result.status).toBe(0);
    const after = new NodeSqlite.DatabaseSync(file);
    expect(ids(after, "orchestration_events", "sequence")).toEqual([2, 3, 4, 5, 6, 7]);
    after.close();
  });
});
