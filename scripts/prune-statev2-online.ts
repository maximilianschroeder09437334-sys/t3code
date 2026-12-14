// oxlint-disable effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-timers -- Plain Node script, no Effect runtime.
// Prunes a LIVE statev2.sqlite while T3 runs: short batched transactions, no VACUUM, no file swaps. Re-runnable.
// node scripts/prune-statev2-online.ts <statev2.sqlite> [--dry-run] [--events] (tuning flags: see parseArgs)
// Freed pages are reused, so the file stops growing; shrinking it stays offline (cleanup-statev2-db.ts).
import * as NodeSqlite from "node:sqlite";

import { TAKEOVER_OBLIGATIONS_SQL } from "../apps/server/src/orchestration-v2/takeoverRollbackPreflight.ts";

type Row = Record<string, NodeSqlite.SQLOutputValue>;

export interface PruneOptions {
  readonly dryRun: boolean;
  /** Largest rows per transaction; the batch shrinks when a transaction holds the lock longer than `targetMs`. */
  readonly batch: number;
  readonly fixedBatch: boolean;
  readonly pauseMs: number;
  readonly targetMs: number;
  readonly minAgeMin: number;
  readonly keepDays: number;
  readonly maxChars: number;
  readonly headChars: number;
  readonly tailChars: number;
  readonly batchBytes: number;
  readonly events: boolean;
  readonly busyTimeoutMs: number;
  readonly busyRetries: number;
  /** A passive WAL checkpoint after this many batches (0 is not allowed). */
  readonly checkpointEvery: number;
}

export const DEFAULT_OPTIONS: PruneOptions = {
  dryRun: false,
  batch: 500,
  fixedBatch: false,
  // Measured on a 3.3 GB synthetic copy with a simulated server writer: a 100 ms rest keeps the writer at baseline
  // throughput; 25 ms halved it. Adaptive batches settle near 50-100 rows for a 30 ms hold.
  pauseMs: 100,
  targetMs: 30,
  minAgeMin: 15,
  keepDays: 7,
  maxChars: 8 * 1024,
  headChars: 3 * 1024,
  tailChars: 1024,
  batchBytes: 8 * 1024 * 1024,
  events: false,
  busyTimeoutMs: 5000,
  busyRetries: 20,
  checkpointEvery: 4,
};

const MIN_BATCH = 5;
const LOG_EVERY_MS = 2000;
const EXPECTED_COLUMNS: Readonly<Record<string, ReadonlyArray<string>>> = {
  orchestration_v2_projection_threads: ["thread_id", "payload_json"],
  orchestration_v2_projection_runs: ["run_id", "thread_id", "payload_json"],
  orchestration_v2_projection_subagents: [
    "subagent_id",
    "thread_id",
    "child_thread_id",
    "updated_at",
    "completion_delivery_state",
    "payload_json",
  ],
  orchestration_v2_projection_nodes: ["node_id"],
  orchestration_v2_projection_turn_items: [
    "turn_item_id",
    "thread_id",
    "type",
    "status",
    "inline_work_output",
    "updated_at",
    "payload_json",
  ],
  orchestration_v2_turn_item_positions: ["thread_id", "turn_item_id", "ordinal"],
  orchestration_events: [
    "sequence",
    "aggregate_kind",
    "stream_id",
    "event_type",
    "occurred_at",
    "payload_json",
  ],
  orchestration_v2_projection_metadata: ["projection_name", "last_sequence"],
};
const TERMINAL_STATUSES = "'completed', 'failed', 'interrupted', 'cancelled'";
const EVENT_LOG_PRUNED_THROUGH = "event-log-pruned-through";

export interface StepSummary {
  readonly rows: number;
  readonly batches: number;
  readonly maxHoldMs: number;
  readonly p95HoldMs: number;
}
export interface PruneSummary {
  readonly dryRun: boolean;
  readonly seconds: number;
  readonly steps: Readonly<Record<string, StepSummary & Readonly<Record<string, number>>>>;
  readonly maxHoldMs: number;
  readonly p95HoldMs: number;
  readonly maxLockWaitMs: number;
  readonly checkpoints: number;
  readonly maxCheckpointMs: number;
  readonly busyRetries: number;
  readonly freelistPagesBefore: number;
  readonly freelistPagesAfter: number;
  readonly pageSize: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const num = (row: Row | undefined, key: string) => Number(row?.[key] ?? 0);
const percentile = (sorted: ReadonlyArray<number>, p: number) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!;
const round = (value: number) => Math.round(value * 10) / 10;

/** Refuses a database that is not the shape this script was written for. */
export function assertSchema(db: NodeSqlite.DatabaseSync) {
  const problems: Array<string> = [];
  for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
    const have = new Set(
      (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<Row>).map((c) => String(c.name)),
    );
    const missing = columns.filter((column) => !have.has(column));
    if (have.size === 0) problems.push(`missing table ${table}`);
    else if (missing.length > 0) problems.push(`${table} lacks ${missing.join(", ")}`);
  }
  const mode = String((db.prepare("PRAGMA journal_mode").get() as Row).journal_mode);
  if (mode !== "wal") problems.push(`journal_mode is ${mode}, expected wal`);
  if (problems.length > 0) throw new Error(`unexpected database schema: ${problems.join("; ")}`);
}

/** Keeps the start and end of `text`, and says how much went; never splits a surrogate pair. */
function excerpt(text: string, options: PruneOptions) {
  let head = options.headChars;
  let tail = options.tailChars;
  const unit = (index: number) => text.charCodeAt(index);
  if (unit(head - 1) >= 0xd800 && unit(head - 1) < 0xdc00) head -= 1;
  if (unit(text.length - tail) >= 0xdc00 && unit(text.length - tail) < 0xe000) tail -= 1;
  const trimmedKb = Math.round((text.length - head - tail) / 1024);
  return `${text.slice(0, head)}\n[trimmed ${trimmedKb} KB]\n${text.slice(text.length - tail)}`;
}

/** Output of finished tool items is only history; the shortened text keeps the item readable. */
function trimItem(payloadJson: string, options: PruneOptions): string | undefined {
  let item: { type?: string; output?: unknown };
  try {
    item = JSON.parse(payloadJson) as typeof item;
  } catch {
    return undefined;
  }
  if (
    (item.type !== "command_execution" && item.type !== "dynamic_tool") ||
    typeof item.output !== "string" ||
    item.output.length <= options.maxChars
  )
    return undefined;
  item.output = excerpt(item.output, options);
  return JSON.stringify(item);
}

export async function pruneStatev2Online(
  db: NodeSqlite.DatabaseSync,
  options: PruneOptions,
  log: (entry: Record<string, unknown>) => void = (entry) => console.log(JSON.stringify(entry)),
): Promise<PruneSummary> {
  const started = Date.now();
  // Same durability as the server (apps/server/src/persistence/Sqlite.ts): NORMAL syncs at checkpoints only.
  // The default FULL would fsync the WAL on every batch and stall the server's commits behind it.
  db.exec(
    `PRAGMA busy_timeout = ${options.busyTimeoutMs}; PRAGMA temp_store = MEMORY;
     PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 0;`,
  );
  assertSchema(db);
  const pageSize = num(db.prepare("PRAGMA page_size").get() as Row, "page_size");
  const freelist = () => num(db.prepare("PRAGMA freelist_count").get() as Row, "freelist_count");
  const freelistPagesBefore = freelist();
  const allHolds: Array<number> = [];
  let maxLockWaitMs = 0;
  let busyRetries = 0;
  const steps: Record<string, StepSummary & Record<string, number>> = {};
  const get = (sql: string, ...params: Array<string | number>) =>
    db.prepare(sql).get(...params) as Row | undefined;
  const all = (sql: string, ...params: Array<string | number>) =>
    db.prepare(sql).all(...params) as Array<Row>;

  // A PASSIVE checkpoint never blocks writers; our own connection does it so commits stay short.
  let checkpoints = 0;
  let maxCheckpointMs = 0;
  const checkpoint = () => {
    const at = performance.now();
    try {
      db.exec("PRAGMA wal_checkpoint(PASSIVE)");
    } catch {
      // Busy readers: the next call tries again.
    }
    checkpoints += 1;
    maxCheckpointMs = Math.max(maxCheckpointMs, performance.now() - at);
  };

  /** One short write transaction; retries when the server holds the write lock past the busy timeout. */
  const transaction = async <T>(work: () => T): Promise<{ result: T; holdMs: number }> => {
    for (let attempt = 0; ; attempt += 1) {
      const asked = performance.now();
      try {
        db.exec("BEGIN IMMEDIATE");
      } catch (cause) {
        if (attempt >= options.busyRetries) throw cause;
        busyRetries += 1;
        await sleep(200);
        continue;
      }
      const acquired = performance.now();
      maxLockWaitMs = Math.max(maxLockWaitMs, acquired - asked);
      try {
        const result = work();
        db.exec("COMMIT");
        return { result, holdMs: performance.now() - acquired };
      } catch (cause) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // The failure rolled the transaction back already.
        }
        throw cause;
      }
    }
  };

  /** Runs `batchWork` until it says it is done; adapts the batch to the lock-time target; rests between batches. */
  const runBatches = async <Read>(
    step: string,
    /** Reads the next rows outside the write lock (scans can be slow). */
    read: (size: number) => Read,
    /** Re-validates and writes them inside one short transaction. */
    apply: (data: Read) => { rows: number; done: boolean; extra?: Record<string, number> },
  ) => {
    const holds: Array<number> = [];
    const extra: Record<string, number> = {};
    let rows = 0;
    let size = options.batch;
    let lastLog = Date.now();
    for (;;) {
      const data = read(size);
      const { result, holdMs } = await transaction(() => apply(data));
      // The closing empty round only confirms there is nothing left; it is no lock sample.
      if (!result.done || result.rows > 0) {
        holds.push(holdMs);
        allHolds.push(holdMs);
      }
      rows += result.rows;
      for (const [key, value] of Object.entries(result.extra ?? {}))
        extra[key] = (extra[key] ?? 0) + value;
      // Checkpoint here, between transactions, so the server's own commits never face a large WAL.
      if (holds.length % options.checkpointEvery === 0) checkpoint();
      if (!options.fixedBatch) {
        if (holdMs > options.targetMs) size = Math.max(MIN_BATCH, Math.floor(size / 2));
        else if (holdMs < options.targetMs / 3)
          size = Math.min(options.batch, Math.ceil(size * 1.5));
      }
      if (Date.now() - lastLog >= LOG_EVERY_MS) {
        lastLog = Date.now();
        log({ step, rows, batches: holds.length, batchSize: size, lastHoldMs: round(holdMs) });
      }
      if (result.done) break;
      if (options.pauseMs > 0) await sleep(options.pauseMs);
    }
    const sorted = holds.toSorted((a, b) => a - b);
    steps[step] = {
      rows,
      batches: holds.length,
      maxHoldMs: round(sorted.at(-1) ?? 0),
      p95HoldMs: round(percentile(sorted, 0.95)),
      ...extra,
    };
    log({ step, done: true, ...steps[step] });
  };
  const idList = (ids: ReadonlyArray<string>) => JSON.stringify(ids);
  const IN_LIST = "IN (SELECT value FROM json_each(?))";
  // Same obligations query, limited to a batch of source task ids, so one that opens mid-run is kept.
  const OBLIGATION_SCOPE = "WHERE child_thread_id IS NOT NULL";
  if (!TAKEOVER_OBLIGATIONS_SQL.includes(OBLIGATION_SCOPE)) {
    throw new Error(
      "TAKEOVER_OBLIGATIONS_SQL changed shape; update the per-batch obligations check",
    );
  }
  const OWED_IN_BATCH_SQL = `SELECT DISTINCT source_task_id AS id FROM (${TAKEOVER_OBLIGATIONS_SQL.replace(
    OBLIGATION_SCOPE,
    `WHERE subagent_id ${IN_LIST} AND child_thread_id IS NOT NULL`,
  )})`;

  // Plan: read-only on the real tables; the temp tables live in memory.
  const ageCutoff = new Date(Date.now() - options.minAgeMin * 60_000).toISOString();
  db.exec(`
    DROP TABLE IF EXISTS temp.owed; DROP TABLE IF EXISTS temp.keep_anchor; DROP TABLE IF EXISTS temp.stale;
    DROP TABLE IF EXISTS temp.repoint_sub; DROP TABLE IF EXISTS temp.repoint_run; DROP TABLE IF EXISTS temp.orphan_pos;
    CREATE TEMP TABLE owed AS SELECT DISTINCT source_task_id AS id FROM (${TAKEOVER_OBLIGATIONS_SQL});
    CREATE UNIQUE INDEX temp.owed_id ON owed(id);
    CREATE TEMP TABLE keep_anchor AS
      SELECT thread_id AS child_id, json_extract(payload_json, '$.ownership.anchorTaskId') AS anchor_id
      FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.ownership.anchorTaskId') IS NOT NULL;
    CREATE INDEX temp.keep_anchor_child ON keep_anchor(child_id);
  `);
  db.prepare(
    `CREATE TEMP TABLE stale AS
       SELECT s.subagent_id AS id, s.thread_id AS thread_id, k.anchor_id AS keep_id,
              k.child_id AS child_id, s.updated_at AS updated_at
       FROM orchestration_v2_projection_subagents AS s
       JOIN keep_anchor AS k ON k.child_id = substr(s.subagent_id, 35)
       WHERE s.subagent_id >= 'takeover:' AND s.subagent_id < 'takeover;'
         AND s.subagent_id <> k.anchor_id
         AND s.updated_at < ?
         AND json_extract(s.payload_json, '$.transferredTo') IS NOT NULL
         AND COALESCE(s.completion_delivery_state, '') NOT IN ('pending', 'claimed')
         AND s.subagent_id NOT IN (SELECT id FROM owed)
         AND EXISTS (
           SELECT 1 FROM orchestration_v2_projection_subagents AS a WHERE a.subagent_id = k.anchor_id
         )`,
  ).run(ageCutoff);
  db.exec("CREATE UNIQUE INDEX temp.stale_id ON stale(id)");
  const staleCount = num(get("SELECT count(*) AS n FROM temp.stale"), "n");
  const planRepoint = () => {
    db.exec(`
      DROP TABLE IF EXISTS temp.repoint_sub; DROP TABLE IF EXISTS temp.repoint_run;
      CREATE TEMP TABLE repoint_sub AS
        SELECT o.subagent_id AS id, st.keep_id AS keep_id, st.id AS old_id
        FROM orchestration_v2_projection_subagents AS o
        JOIN temp.stale AS st ON json_extract(o.payload_json, '$.transferredTo.taskId') = st.id
        WHERE o.subagent_id NOT IN (SELECT id FROM temp.stale);
      CREATE TEMP TABLE repoint_run AS
        SELECT r.run_id AS id, st.keep_id AS keep_id, st.id AS old_id
        FROM orchestration_v2_projection_runs AS r
        JOIN temp.stale AS st ON json_extract(r.payload_json, '$.delegatedTaskId') = st.id;
    `);
  };
  planRepoint();
  // A moved anchor leaves its position row on the thread it came from; no item exists at that key.
  db.exec(`
    CREATE TEMP TABLE orphan_pos AS
      SELECT p.thread_id AS thread_id, p.turn_item_id AS turn_item_id
      FROM orchestration_v2_turn_item_positions AS p
      WHERE p.turn_item_id >= 'takeover:' AND p.turn_item_id < 'takeover;'
        AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_turn_items AS i
          WHERE i.turn_item_id = p.turn_item_id AND i.thread_id = p.thread_id
        )
  `);
  const orphanCount = num(get("SELECT count(*) AS n FROM temp.orphan_pos"), "n");
  const repointSubCount = num(get("SELECT count(*) AS n FROM temp.repoint_sub"), "n");
  const repointRunCount = num(get("SELECT count(*) AS n FROM temp.repoint_run"), "n");
  const cutoff = new Date(Date.now() - options.keepDays * 86_400_000).toISOString();
  const trimWhere = `type IN ('command_execution', 'dynamic_tool') AND inline_work_output = 0
    AND status IN (${TERMINAL_STATUSES}) AND updated_at < ? AND octet_length(payload_json) > ?`;
  const trimCandidates = num(
    get(
      `SELECT count(*) AS n FROM orchestration_v2_projection_turn_items WHERE ${trimWhere}`,
      cutoff,
      options.maxChars,
    ),
    "n",
  );
  log({
    step: "plan",
    staleAnchors: staleCount,
    keptOwed: num(get("SELECT count(*) AS n FROM temp.owed"), "n"),
    repointSubagents: repointSubCount,
    repointRuns: repointRunCount,
    orphanPositions: orphanCount,
    trimCandidates,
    freelistPages: freelistPagesBefore,
  });

  const finish = (): PruneSummary => {
    if (!options.dryRun) checkpoint();
    const sorted = allHolds.toSorted((a, b) => a - b);
    return {
      dryRun: options.dryRun,
      seconds: round((Date.now() - started) / 1000),
      steps,
      maxHoldMs: round(sorted.at(-1) ?? 0),
      p95HoldMs: round(percentile(sorted, 0.95)),
      maxLockWaitMs: round(maxLockWaitMs),
      checkpoints,
      maxCheckpointMs: round(maxCheckpointMs),
      busyRetries,
      freelistPagesBefore,
      freelistPagesAfter: freelist(),
      pageSize,
    };
  };
  if (options.dryRun) {
    steps.plan = {
      rows: staleCount,
      batches: 0,
      maxHoldMs: 0,
      p95HoldMs: 0,
      orphanPositions: orphanCount,
      repointSubagents: repointSubCount,
      repointRuns: repointRunCount,
      trimCandidates,
    };
    return finish();
  }

  // Step 1: repoint references to anchors that are about to go, before any anchor is deleted.
  const repointAll = async (suffix: string) => {
    for (const [name, table, sql] of [
      [
        "repoint-transferred-to",
        "repoint_sub",
        `UPDATE orchestration_v2_projection_subagents SET payload_json = json_set(
           payload_json,
           '$.transferredTo.threadId',
           (SELECT a.thread_id FROM orchestration_v2_projection_subagents AS a WHERE a.subagent_id = ?1),
           '$.transferredTo.taskId', ?1)
         WHERE subagent_id = ?2 AND json_extract(payload_json, '$.transferredTo.taskId') = ?3
           AND EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents AS a WHERE a.subagent_id = ?1)`,
      ],
      [
        "repoint-delegated-task-id",
        "repoint_run",
        `UPDATE orchestration_v2_projection_runs SET payload_json = json_set(payload_json, '$.delegatedTaskId', ?1)
         WHERE run_id = ?2 AND json_extract(payload_json, '$.delegatedTaskId') = ?3`,
      ],
    ] as const) {
      let after = 0;
      await runBatches(
        `${name}${suffix}`,
        (size) =>
          all(
            `SELECT rowid AS rid, id, keep_id, old_id FROM temp.${table} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
            after,
            size,
          ),
        (rows) => {
          let changed = 0;
          const update = db.prepare(sql);
          for (const row of rows) {
            changed += Number(
              update.run(String(row.keep_id), String(row.id), String(row.old_id)).changes,
            );
            after = num(row, "rid");
          }
          return { rows: changed, done: rows.length === 0 };
        },
      );
    }
  };
  await repointAll("");

  // Step 2: delete superseded anchors, re-validated against the live rows inside each transaction.
  {
    let after = 0;
    await runBatches(
      "delete-stale-anchors",
      (size) => {
        const planned = all(
          "SELECT rowid AS rid FROM temp.stale WHERE rowid > ? ORDER BY rowid LIMIT ?",
          after,
          size,
        );
        const range = {
          from: after,
          through: planned.length === 0 ? after : num(planned.at(-1), "rid"),
        };
        after = range.through;
        return { count: planned.length, ...range };
      },
      ({ count, from, through }) => {
        if (count === 0) return { rows: 0, done: true };
        let valid = all(
          `SELECT st.id AS id FROM temp.stale AS st
         JOIN orchestration_v2_projection_subagents AS s
           ON s.subagent_id = st.id AND s.updated_at = st.updated_at
           AND COALESCE(s.completion_delivery_state, '') NOT IN ('pending', 'claimed')
         JOIN orchestration_v2_projection_threads AS c
           ON c.thread_id = st.child_id
           AND json_extract(c.payload_json, '$.ownership.anchorTaskId') = st.keep_id
         WHERE st.rowid > ? AND st.rowid <= ?`,
          from,
          through,
        ).map((row) => String(row.id));
        if (valid.length > 0) {
          const owedNow = new Set(
            all(OWED_IN_BATCH_SQL, idList(valid)).map((row) => String(row.id)),
          );
          if (owedNow.size > 0) valid = valid.filter((id) => !owedNow.has(id));
        }
        let deleted = 0;
        if (valid.length > 0) {
          const ids = idList(valid);
          db.prepare(
            `DELETE FROM orchestration_v2_turn_item_positions WHERE (thread_id, turn_item_id) IN (
             SELECT thread_id, turn_item_id FROM orchestration_v2_projection_turn_items
             WHERE turn_item_id ${IN_LIST})`,
          ).run(ids);
          db.prepare(
            `DELETE FROM orchestration_v2_projection_turn_items WHERE turn_item_id ${IN_LIST}`,
          ).run(ids);
          db.prepare(`DELETE FROM orchestration_v2_projection_nodes WHERE node_id ${IN_LIST}`).run(
            ids,
          );
          deleted = Number(
            db
              .prepare(
                `DELETE FROM orchestration_v2_projection_subagents WHERE subagent_id ${IN_LIST}`,
              )
              .run(ids).changes,
          );
        }
        return {
          rows: deleted,
          done: false,
          extra: { skippedChanged: count - valid.length },
        };
      },
    );
  }

  // Step 3: position rows a moved anchor left behind.
  {
    let after = 0;
    await runBatches(
      "delete-orphan-positions",
      (size) =>
        all(
          "SELECT rowid AS rid, thread_id, turn_item_id FROM temp.orphan_pos WHERE rowid > ? ORDER BY rowid LIMIT ?",
          after,
          size,
        ),
      (rows) => {
        const remove = db.prepare(
          `DELETE FROM orchestration_v2_turn_item_positions
         WHERE thread_id = ? AND turn_item_id = ? AND NOT EXISTS (
           SELECT 1 FROM orchestration_v2_projection_turn_items AS i
           WHERE i.turn_item_id = ?2 AND i.thread_id = ?1)`,
        );
        let deleted = 0;
        for (const row of rows) {
          deleted += Number(remove.run(String(row.thread_id), String(row.turn_item_id)).changes);
          after = num(row, "rid");
        }
        return { rows: deleted, done: rows.length === 0 };
      },
    );
  }

  // A server write that restored an old reference after step 1 would dangle now: repair it from the plan.
  planRepoint();
  const repairs = num(
    get(
      "SELECT (SELECT count(*) FROM temp.repoint_sub) + (SELECT count(*) FROM temp.repoint_run) AS n",
    ),
    "n",
  );
  if (repairs > 0) await repointAll("-repair");

  // Step 4: trim long tool output of old, finished items.
  {
    let after = "";
    let savedBytes = 0;
    let skipped = 0;
    await runBatches(
      "trim-turn-items",
      (size) =>
        all(
          `SELECT turn_item_id AS k, updated_at AS u, payload_json AS p
           FROM orchestration_v2_projection_turn_items WHERE ${trimWhere} AND turn_item_id > ?
           ORDER BY turn_item_id LIMIT ?`,
          cutoff,
          options.maxChars,
          after,
          size,
        ),
      (rows) => {
        const update = db.prepare(
          `UPDATE orchestration_v2_projection_turn_items SET payload_json = ?
         WHERE turn_item_id = ? AND updated_at = ?`,
        );
        let changed = 0;
        let budget = 0;
        for (const row of rows) {
          const payload = String(row.p);
          after = String(row.k);
          const next = trimItem(payload, options);
          if (next === undefined) {
            skipped += 1;
          } else if (Number(update.run(next, String(row.k), String(row.u)).changes) > 0) {
            changed += 1;
            savedBytes += payload.length - next.length;
          }
          budget += payload.length;
          if (budget >= options.batchBytes) break;
        }
        return { rows: changed, done: rows.length === 0 };
      },
    );
    steps["trim-turn-items"] = {
      ...steps["trim-turn-items"]!,
      savedMb: Math.round(savedBytes / 1048576),
      skipped,
    };
  }

  // Step 5 (opt-in): events of anchors that no longer exist, below the published prune boundary.
  if (options.events) await pruneAnchorEvents();

  async function pruneAnchorEvents() {
    const boundary = num(
      get(
        "SELECT last_sequence FROM orchestration_v2_projection_metadata WHERE projection_name = ?",
        EVENT_LOG_PRUNED_THROUGH,
      ),
      "last_sequence",
    );
    const scanHigh = num(
      get("SELECT COALESCE(MAX(sequence), 0) AS n FROM orchestration_events"),
      "n",
    );
    // Anchors that other rows borrow their prompt from stay; the server's own prune keeps them the same way.
    const referenced = new Set<number>();
    for (let from = 0; from < scanHigh; from += 20_000) {
      for (const row of all(
        `SELECT json_extract(payload_json, '$.promptSequence') AS s FROM orchestration_events
         WHERE sequence > ? AND sequence <= ? AND event_type IN ('subagent.updated', 'turn-item.updated')
           AND payload_json LIKE '%"promptSequence"%' AND json_type(payload_json, '$.promptSequence') = 'integer'`,
        from,
        Math.min(from + 20_000, scanHigh),
      ))
        referenced.add(num(row, "s"));
    }
    let after = 0;
    let referencesThrough = scanHigh;
    await runBatches(
      "delete-anchor-events",
      (size) => {
        if (boundary === 0) return [];
        const rows = all(
          `SELECT e.sequence AS sequence FROM orchestration_events AS e
         WHERE e.sequence > ? AND e.sequence <= ?
           AND e.event_type IN ('subagent.updated', 'node.updated', 'turn-item.updated')
           AND substr(e.payload_json, 1, 16) = '{"id":"takeover:'
           AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents AS s
                           WHERE s.subagent_id = json_extract(e.payload_json, '$.id'))
           AND EXISTS (SELECT 1 FROM orchestration_events AS newer
                       WHERE newer.aggregate_kind = e.aggregate_kind AND newer.stream_id = e.stream_id
                         AND newer.sequence > e.sequence)
         ORDER BY e.sequence LIMIT ?`,
          after,
          boundary,
          size,
        );
        if (rows.length > 0) after = num(rows.at(-1), "sequence");
        return rows.map((row) => num(row, "sequence"));
      },
      (candidates) => {
        if (candidates.length === 0) return { rows: 0, done: true };
        // Rows appended since the reference scan may borrow a prompt from a candidate.
        for (const row of all(
          `SELECT sequence, json_extract(payload_json, '$.promptSequence') AS s FROM orchestration_events
         WHERE sequence > ? AND event_type IN ('subagent.updated', 'turn-item.updated')
           AND json_type(payload_json, '$.promptSequence') = 'integer'`,
          referencesThrough,
        ))
          referenced.add(num(row, "s"));
        referencesThrough = num(
          get("SELECT COALESCE(MAX(sequence), 0) AS n FROM orchestration_events"),
          "n",
        );
        const obsolete = candidates.filter((s) => !referenced.has(s));
        let deleted = 0;
        // Re-checks inside the transaction: the anchor must still be gone and the stream must have a newer row.
        if (obsolete.length > 0)
          deleted = Number(
            db
              .prepare(
                `DELETE FROM orchestration_events AS e WHERE e.sequence ${IN_LIST}
                 AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents AS s
                                 WHERE s.subagent_id = json_extract(e.payload_json, '$.id'))
                 AND EXISTS (SELECT 1 FROM orchestration_events AS newer
                             WHERE newer.aggregate_kind = e.aggregate_kind AND newer.stream_id = e.stream_id
                               AND newer.sequence > e.sequence)`,
              )
              .run(JSON.stringify(obsolete)).changes,
          );
        return { rows: deleted, done: false };
      },
    );
  }

  return finish();
}

function parseArgs(args: ReadonlyArray<string>) {
  const numeric = (name: string, fallback: number) => {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return fallback;
    const value = Number(args[index + 1]);
    if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} needs a number`);
    return value;
  };
  const withValue = new Set(
    [
      "batch",
      "pause-ms",
      "checkpoint-every",
      "target-ms",
      "min-age-min",
      "keep-days",
      "max-kb",
      "head-kb",
      "tail-kb",
      "batch-mb",
    ].map((name) => `--${name}`),
  );
  const file = args.find((arg, index) => !arg.startsWith("--") && !withValue.has(args[index - 1]!));
  if (file === undefined)
    throw new Error("usage: prune-statev2-online.ts <statev2.sqlite> [--dry-run]");
  const options: PruneOptions = {
    ...DEFAULT_OPTIONS,
    dryRun: args.includes("--dry-run"),
    events: args.includes("--events"),
    fixedBatch: args.includes("--fixed-batch"),
    batch: Math.max(MIN_BATCH, numeric("batch", DEFAULT_OPTIONS.batch)),
    pauseMs: numeric("pause-ms", DEFAULT_OPTIONS.pauseMs),
    checkpointEvery: Math.max(1, numeric("checkpoint-every", DEFAULT_OPTIONS.checkpointEvery)),
    targetMs: numeric("target-ms", DEFAULT_OPTIONS.targetMs),
    minAgeMin: numeric("min-age-min", DEFAULT_OPTIONS.minAgeMin),
    keepDays: numeric("keep-days", DEFAULT_OPTIONS.keepDays),
    maxChars: numeric("max-kb", 8) * 1024,
    headChars: numeric("head-kb", 3) * 1024,
    tailChars: numeric("tail-kb", 1) * 1024,
    batchBytes: numeric("batch-mb", 8) * 1024 * 1024,
  };
  return { file, options };
}

if (import.meta.main) {
  const { file, options } = parseArgs(process.argv.slice(2));
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: options.dryRun });
  try {
    const summary = await pruneStatev2Online(db, options);
    console.log(JSON.stringify({ summary }));
  } finally {
    db.close();
  }
}
