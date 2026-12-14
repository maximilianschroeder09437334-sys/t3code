// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";

const script = NodePath.join(import.meta.dirname, "cleanup-statev2-db.ts");
const hop1 = "a".repeat(24);
const hop2 = "b".repeat(24);
const anchor = (hop: string, child: string) => `takeover:${hop}:${child}`;
const owner = "owner";

/** Only the tables and columns the script reads. */
const SCHEMA = `
  CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_runs (run_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, ordinal INTEGER NOT NULL, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_subagents (subagent_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, child_thread_id TEXT, completion_delivery_state TEXT, payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_projection_nodes (node_id TEXT PRIMARY KEY);
  CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, type TEXT NOT NULL, inline_work_output INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT '', payload_json TEXT NOT NULL);
  CREATE TABLE orchestration_v2_turn_item_positions (thread_id TEXT NOT NULL, turn_item_id TEXT NOT NULL, ordinal INTEGER NOT NULL, PRIMARY KEY (thread_id, turn_item_id));
  CREATE TABLE orchestration_events (sequence INTEGER PRIMARY KEY, event_type TEXT NOT NULL, occurred_at TEXT NOT NULL, payload_json TEXT NOT NULL);
`;

function seed(database: NodeSqlite.DatabaseSync) {
  database.exec(SCHEMA);
  const thread = database.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)");
  const run = database.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)");
  const task = database.prepare(
    "INSERT INTO orchestration_v2_projection_subagents VALUES (?, ?, ?, ?, ?)",
  );
  const node = database.prepare("INSERT INTO orchestration_v2_projection_nodes VALUES (?)");
  const item = database.prepare(
    "INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, type, payload_json) VALUES (?, ?, 'subagent', '{}')",
  );
  const position = database.prepare(
    "INSERT INTO orchestration_v2_turn_item_positions VALUES (?, ?, 1)",
  );
  // Each child has a current anchor on `owner` and an older anchor on `old`, which moved on.
  for (const [child, oldState, oldPayload, currentPayload] of [
    ["done", "delivered", {}, {}],
    ["owes", "delivered", { forwards: ["run-owes"] }, { result: null }],
    ["claimed", "claimed", {}, {}],
    ["pending", "pending", {}, {}],
  ] as const) {
    thread.run(
      child,
      JSON.stringify({ ownership: { ownerThreadId: owner, anchorTaskId: anchor(hop2, child) } }),
    );
    run.run(`run-${child}`, child, 1, "{}");
    const current = anchor(hop2, child);
    const old = anchor(hop1, child);
    task.run(current, owner, child, "disposed", JSON.stringify(currentPayload));
    task.run(
      old,
      "old",
      child,
      oldState,
      JSON.stringify({ transferredTo: { threadId: owner, taskId: current, ...oldPayload } }),
    );
    for (const id of [current, old]) {
      node.run(id);
      item.run(id, id === current ? owner : "old");
    }
    position.run(owner, current);
    position.run("old", old);
  }
  // The current anchor of `done` was moved from `mid`, which keeps a position row for it.
  position.run("mid", anchor(hop2, "done"));
  database
    .prepare("INSERT INTO orchestration_events VALUES (1, 'subagent.updated', '2026-01-01', '{}')")
    .run();
}

function run(input: string, output: string) {
  return NodeChildProcess.spawnSync(process.execPath, [script, input, output], {
    encoding: "utf8",
    windowsHide: true,
  });
}

function column(file: string, sql: string) {
  const database = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    return (database.prepare(sql).all() as Array<Record<string, string>>).map(
      (row) => Object.values(row)[0]!,
    );
  } finally {
    database.close();
  }
}

function tempDir() {
  const path = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-cleanup-statev2-"));
  return { path, [Symbol.dispose]: () => NodeFS.rmSync(path, { recursive: true, force: true }) };
}

describe("cleanup-statev2-db", () => {
  it("drops superseded anchors but keeps those that still owe a result or hold a claimed wake", () => {
    using stage = tempDir();
    const input = NodePath.join(stage.path, "in.sqlite");
    const output = NodePath.join(stage.path, "out.sqlite");
    const database = new NodeSqlite.DatabaseSync(input);
    seed(database);
    database.close();

    const result = run(input, output);
    expect(result.status, result.stderr).toBe(0);

    const kept = column(
      output,
      "SELECT subagent_id FROM orchestration_v2_projection_subagents WHERE thread_id = 'old' ORDER BY 1",
    );
    // `done` is gone; the open forward, the claimed wake and the pending one stay.
    expect(kept).toEqual([anchor(hop1, "claimed"), anchor(hop1, "owes"), anchor(hop1, "pending")]);
    // The children's current anchors are never touched.
    expect(
      column(
        output,
        "SELECT count(*) FROM orchestration_v2_projection_subagents WHERE thread_id = 'owner'",
      ),
    ).toEqual([4]);
    // The position row a move left on the old thread goes; the owner's stays.
    expect(
      column(
        output,
        `SELECT thread_id FROM orchestration_v2_turn_item_positions WHERE turn_item_id = '${anchor(hop2, "done")}'`,
      ),
    ).toEqual(["owner"]);
    // The input is untouched.
    expect(column(input, "SELECT count(*) FROM orchestration_v2_projection_subagents")).toEqual([
      8,
    ]);
  });

  it("refuses to run while another process has the database open", () => {
    using stage = tempDir();
    const input = NodePath.join(stage.path, "in.sqlite");
    const output = NodePath.join(stage.path, "out.sqlite");
    const live = new NodeSqlite.DatabaseSync(input);
    try {
      live.exec("PRAGMA journal_mode = WAL");
      seed(live);
      const result = run(input, output);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("is in use");
      expect(NodeFS.existsSync(output)).toBe(false);
    } finally {
      live.close();
    }
    expect(run(input, output).status).toBe(0);
  });
});
