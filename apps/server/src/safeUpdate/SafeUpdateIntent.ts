// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { holdServerOwnershipLock } from "../serverOwnership.ts";

export const UpdatePhase = Schema.Literals([
  "queued",
  "collecting_eta",
  "aligned_wait",
  "postponed",
  "quiescing",
  "handed_to_watchdog",
  "resuming",
  "done",
  "rolled_back",
  "failed",
  "cancelled",
]);
export type UpdatePhase = typeof UpdatePhase.Type;
export const isTerminal = (phase: UpdatePhase) =>
  phase === "done" || phase === "rolled_back" || phase === "failed" || phase === "cancelled";
/** Phases in which the issuing process still owns the update and nothing was installed. */
export const isPreHandoff = (phase: UpdatePhase) =>
  phase === "queued" ||
  phase === "collecting_eta" ||
  phase === "aligned_wait" ||
  phase === "postponed" ||
  phase === "quiescing";

export const EtaReport = Schema.Struct({
  minutes: Schema.Number,
  savePoint: Schema.String,
  ready: Schema.Boolean,
  reportedAt: Schema.String,
});
export type EtaReport = typeof EtaReport.Type;

export const InvolvedThread = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  /** Latest run seen; recorded again when the thread is paused. */
  lastRunId: Schema.NullOr(Schema.String),
  /** When that run last started or ended. */
  lastActivityAt: Schema.NullOr(Schema.String),
  phase: Schema.Literals(["involved", "paused", "continued", "picked_up", "not_picked_up"]),
  /** The last notice this thread received. */
  notice: Schema.optionalKey(Schema.Literals(["eta_request", "save_point", "reminder"])),
  /** An earlier ETA round reached this thread. Only needed until handoff. */
  notifiedBefore: Schema.optionalKey(Schema.Boolean),
  eta: Schema.optionalKey(EtaReport),
  /** The last send; with nothing sent yet, since when it waits for restart recovery. */
  continuationSentAt: Schema.optionalKey(Schema.String),
  continuationAttempts: Schema.optionalKey(Schema.Number),
});
export type InvolvedThread = typeof InvolvedThread.Type;

export const UpdateOutcome = Schema.Literals(["installed", "rolled_back", "failed", "unknown"]);
export type UpdateOutcome = typeof UpdateOutcome.Type;

export const WaitingThread = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  reason: Schema.String,
});
export type WaitingThread = typeof WaitingThread.Type;

export const SafeUpdateIntent = Schema.Struct({
  version: Schema.Literal(2),
  id: Schema.String,
  revision: Schema.Number,
  /** The server process that drives the update; another one means T3 restarted. */
  ownerBoot: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  /** Absent when the user started the update from Settings. */
  issuingThreadId: Schema.optionalKey(ThreadId),
  issuerTitle: Schema.String,
  installerPath: Schema.String,
  sha256: Schema.String,
  targetVersion: Schema.String,
  fromVersion: Schema.String,
  installDir: Schema.String,
  phase: UpdatePhase,
  etaDeadline: Schema.optionalKey(Schema.String),
  targetAt: Schema.optionalKey(Schema.String),
  /** Saved by 0.1.34 only; read so its intents still load, no longer used. */
  graceUntil: Schema.optionalKey(Schema.String),
  /** New runs are held from quiescing; past this without release to the watchdog, the hold ends. */
  holdUntil: Schema.optionalKey(Schema.String),
  /** Fresh ETA rounds started after a postponement; keeps their messages distinct. */
  round: Schema.optionalKey(Schema.Number),
  /** Postponed: the save point passed with threads still busy. Past this the update is cancelled. */
  postponedUntil: Schema.optionalKey(Schema.String),
  /** Postponed: when the thread that queued the update got word of it. Unset until it landed. */
  postponedNoticeAt: Schema.optionalKey(Schema.String),
  /** Postponed: the threads the update waits for. Nothing is held meanwhile. */
  waiting: Schema.optionalKey(Schema.Array(WaitingThread)),
  threads: Schema.Array(InvolvedThread),
  watchdog: Schema.optionalKey(
    Schema.Struct({
      /** Launched at queue time; it arms while threads still work. */
      launchedAt: Schema.String,
      /** Every thread paused; the arm timeout counts from here. */
      handedAt: Schema.optionalKey(Schema.String),
      goAt: Schema.optionalKey(Schema.String),
      /** First look at the verdict after a restart. */
      verdictWaitFrom: Schema.optionalKey(Schema.String),
      acknowledgedAt: Schema.optionalKey(Schema.String),
    }),
  ),
  outcome: Schema.optionalKey(
    Schema.Struct({ result: UpdateOutcome, detail: Schema.String, logPath: Schema.String }),
  ),
  pickup: Schema.optionalKey(
    Schema.Struct({
      checkedAt: Schema.String,
      pickedUp: Schema.Array(ThreadId),
      missing: Schema.Array(ThreadId),
      /** Their continuation is still queued. Written last: older versions reject an unknown field. */
      waiting: Schema.optionalKey(Schema.Array(ThreadId)),
    }),
  ),
  /** On a pre-handoff record this commits cancellation while release and notices are pending. */
  endReason: Schema.optionalKey(Schema.String),
});
export type SafeUpdateIntent = typeof SafeUpdateIntent.Type;

/** Written by the watchdog. `armed` means it holds a verified rollback and waits for `go.json`. */
export const WatchdogStatus = Schema.Struct({
  id: Schema.String,
  phase: Schema.Literals([
    "armed",
    "waiting_for_exit",
    "installing",
    "health_check",
    "launched",
    "done",
  ]),
  outcome: Schema.Literals(["pending", "installed", "rolled_back", "failed"]),
  targetVersion: Schema.String,
  message: Schema.String,
  updatedAt: Schema.String,
  /** With `health_check`: how long the watchdog waits for the ack, more than planned for a big database. */
  ackWithinSeconds: Schema.optionalKey(Schema.Number),
  rollback: Schema.optionalKey(
    Schema.Struct({
      installerPath: Schema.String,
      sha256: Schema.String,
      verified: Schema.Boolean,
    }),
  ),
});
export type WatchdogStatus = typeof WatchdogStatus.Type;

/** What the server hands the watchdog in `plan.json`. */
export const WatchdogPlan = Schema.Struct({
  id: Schema.String,
  installerPath: Schema.String,
  sha256: Schema.String,
  targetVersion: Schema.String,
  fromVersion: Schema.String,
  installDir: Schema.String,
  statusFile: Schema.String,
  goFile: Schema.String,
  ackFile: Schema.String,
  logFile: Schema.String,
  rollbackDir: Schema.String,
  /** The live database; the watchdog saves it after T3 exits and restores it on rollback. */
  databaseFile: Schema.String,
  /** Rollback installers by version (`<version>.exe` + `.sha256`); a verified install joins it. */
  installerStoreDir: Schema.String,
  /** Where the database save point for this update goes. */
  savePointDir: Schema.String,
  /** Preflight on a database copy during the wait; `none` skips it, empty refuses. */
  preflightScript: Schema.String,
  goTimeoutSeconds: Schema.Number,
  ackTimeoutSeconds: Schema.Number,
});
export type WatchdogPlan = typeof WatchdogPlan.Type;

const IntentJson = Schema.fromJsonString(SafeUpdateIntent);
const encodeIntent = Schema.encodeEffect(IntentJson, { onExcessProperty: "error" });
const decodeIntent = Schema.decodeUnknownEffect(IntentJson, { onExcessProperty: "error" });
const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(WatchdogStatus), {
  onExcessProperty: "error",
});
export const encodeStatus = Schema.encodeEffect(Schema.fromJsonString(WatchdogStatus));
const encodePlan = Schema.encodeEffect(Schema.fromJsonString(WatchdogPlan));
/** `go.json`: when the watchdog was released and, optionally, when T3 is expected back (ISO). */
const encodeStamp = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      at: Schema.String,
      backAt: Schema.optionalKey(Schema.String),
    }),
  ),
);
const encodeAck = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ id: Schema.String, serverVersion: Schema.String })),
);

const ID = /^[a-zA-Z0-9_-]+$/;

export const paths = Effect.fn("SafeUpdateIntent.paths")(function* (intentId?: string) {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const root = path.join(config.baseDir, "runtime", "safe-update");
  const dir = path.join(root, intentId ?? "_");
  return {
    root,
    intent: path.join(root, "intent.json"),
    /** The keepalive watchdog leaves T3 down while this exists. */
    lock: path.join(root, "updating.lock"),
    dir,
    plan: path.join(dir, "plan.json"),
    status: path.join(dir, "status.json"),
    go: path.join(dir, "go.json"),
    /** Created once, exclusively: by the watchdog before it closes T3, or by the server to call it off. */
    closeClaim: path.join(dir, "close.claim"),
    /** Who decides after the update, see `rollbackClaim`. Nobody replaces or deletes it. */
    rollbackClaim: path.join(dir, "rollback.claim"),
    watchdogLive: path.join(dir, "watchdog.live"),
    ack: path.join(dir, "ack.json"),
    log: path.join(dir, "watchdog.log"),
    script: path.join(dir, "watchdog.ps1"),
    rollback: path.join(dir, "rollback"),
    archived: path.join(dir, "intent.final.json"),
  };
});

export class SafeUpdateError extends Schema.TaggedError<SafeUpdateError>()("SafeUpdateError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message() {
    return this.reason;
  }
}

/** The active update, if any. Archived updates are not pending. */
export const readPending = Effect.fn("SafeUpdateIntent.readPending")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths();
  if (!(yield* fs.exists(files.intent))) return Option.none<SafeUpdateIntent>();
  const intent = yield* fs.readFileString(files.intent).pipe(Effect.flatMap(decodeIntent));
  if (!ID.test(intent.id) || !Number.isSafeInteger(intent.revision) || intent.revision < 0)
    return yield* new SafeUpdateError({ reason: "Unsupported intent ID." });
  return Option.some(intent);
});

const decodeLock = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ id: Schema.String })),
);
/** The update its watchdog is busy with, for when the intent cannot be read. */
export const readLockedId = Effect.fn("SafeUpdateIntent.readLockedId")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths();
  return yield* fs.readFileString(files.lock).pipe(
    Effect.flatMap(decodeLock),
    Effect.map((lock) => lock.id),
    Effect.option,
    Effect.map(Option.filter((id) => ID.test(id))),
  );
});

/** A lease is scoped to one transition and one canonical trusted local root. */
export interface WriterLease {
  readonly root: string;
  readonly active: () => boolean;
}
const leases = new WeakSet<WriterLease>();
export const withWriter = <A, E, R>(use: (lease: WriterLease) => Effect.Effect<A, E, R>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const files = yield* paths();
      const root = yield* Effect.try({
        try: () => {
          if (!NodePath.isAbsolute(files.root)) throw new Error("Relative root");
          const resolved = NodePath.resolve(files.root);
          // Trusted local filesystem only. Reject UNC/device paths and reparse/symlink ancestors.
          if (resolved.startsWith("\\\\") || resolved.startsWith("//"))
            throw new Error("Nonlocal root");
          let ancestor = resolved;
          while (true) {
            if (NodeFS.existsSync(ancestor) && NodeFS.lstatSync(ancestor).isSymbolicLink())
              throw new Error("Aliased root");
            const parent = NodePath.dirname(ancestor);
            if (parent === ancestor) break;
            ancestor = parent;
          }
          NodeFS.mkdirSync(resolved, { recursive: true });
          const canonical = NodeFS.realpathSync.native(resolved);
          if (
            NodePath.sep === "\\"
              ? canonical.toLowerCase() !== resolved.toLowerCase()
              : canonical !== resolved
          )
            throw new Error("Uncertain root");
          return canonical;
        },
        catch: (cause) =>
          new SafeUpdateError({ reason: "Unsupported safe-update writer root.", cause }),
      });
      yield* holdServerOwnershipLock(NodePath.join(root, "writer-state.sqlite")).pipe(
        Effect.mapError(
          (cause) => new SafeUpdateError({ reason: "Safe-update writer is unavailable.", cause }),
        ),
      );
      let active = true;
      const lease: WriterLease = Object.freeze({ root, active: () => active });
      leases.add(lease);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          active = false;
          leases.delete(lease);
        }),
      );
      return yield* use(lease);
    }),
  );

const checkLease = Effect.fn("SafeUpdateIntent.checkLease")(function* (lease: WriterLease) {
  const files = yield* paths();
  if (
    !leases.has(lease) ||
    !lease.active() ||
    (NodePath.sep === "\\"
      ? NodePath.resolve(files.root).toLowerCase() !== lease.root.toLowerCase()
      : NodePath.resolve(files.root) !== lease.root)
  )
    return yield* new SafeUpdateError({ reason: "Expired or wrong-root journal writer lease." });
});

/** Publish a new update without replacing a pending or archived one. */
export const record = Effect.fn("SafeUpdateIntent.record")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intent.id);
  const pending = yield* readPending();
  if (Option.isSome(pending)) yield* archive(pending.value, lease);
  if (!ID.test(intent.id) || (yield* fs.exists(files.archived)))
    return yield* new SafeUpdateError({ reason: "Invalid or previously archived intent ID." });
  yield* fs.makeDirectory(files.dir, { recursive: true });
  const temporary = `${files.intent}.${intent.id}.tmp`;
  yield* fs.writeFileString(temporary, yield* encodeIntent(intent), { flag: "wx" });
  yield* fs.link(temporary, files.intent);
  yield* fs.remove(temporary);
});

/** Replace the pending intent; refuses when another writer changed it meanwhile. */
export const save = Effect.fn("SafeUpdateIntent.save")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const pending = yield* readPending();
  if (
    Option.isNone(pending) ||
    pending.value.id !== intent.id ||
    pending.value.revision !== intent.revision
  )
    return yield* new SafeUpdateError({ reason: "Update journal ID/revision changed." });
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intent.id);
  const next = { ...intent, revision: intent.revision + 1 };
  const temporary = `${files.dir}/intent.next.json`;
  yield* fs.writeFileString(temporary, yield* encodeIntent(next));
  yield* fs.rename(temporary, files.intent);
  return next;
});

/** Move a finished update out of the way; its record stays in its directory. */
export const archive = Effect.fn("SafeUpdateIntent.archive")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  if (!isTerminal(intent.phase))
    return yield* new SafeUpdateError({ reason: "Only a finished update can be archived." });
  const pending = yield* readPending();
  if (
    Option.isNone(pending) ||
    pending.value.id !== intent.id ||
    pending.value.revision !== intent.revision ||
    pending.value.phase !== intent.phase
  )
    return yield* new SafeUpdateError({ reason: "Update journal ID/revision changed." });
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intent.id);
  yield* fs.makeDirectory(files.dir, { recursive: true });
  // A manual cancellation can leave a different final record under the same ID.
  yield* fs.link(files.intent, files.archived).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "AlreadyExists",
      () =>
        fs.link(
          files.intent,
          NodePath.join(files.dir, `intent.final.${NodeCrypto.randomUUID()}.json`),
        ),
    ),
  );
  yield* fs.remove(files.intent);
});

export const readStatus = Effect.fn("SafeUpdateIntent.readStatus")(function* (intentId: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  return yield* fs.readFileString(files.status).pipe(Effect.flatMap(decodeStatus), Effect.option);
});

export const writePlan = Effect.fn("SafeUpdateIntent.writePlan")(function* (
  plan: WatchdogPlan,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(plan.id);
  yield* fs.makeDirectory(files.dir, { recursive: true });
  yield* fs.writeFileString(files.plan, yield* encodePlan(plan));
});

/** Releases an armed watchdog to close T3 and install. */
export const writeGo = Effect.fn("SafeUpdateIntent.writeGo")(function* (
  intentId: string,
  at: string,
  lease: WriterLease,
  backAt?: string,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  yield* fs.writeFileString(
    files.go,
    yield* encodeStamp({ id: intentId, at, ...(backAt === undefined ? {} : { backAt }) }),
    { flag: "wx" },
  );
});

const CloseClaim = Schema.fromJsonString(
  Schema.Struct({ id: Schema.String, by: Schema.Literals(["server", "watchdog"]) }),
);
const encodeClaim = Schema.encodeEffect(CloseClaim);
const decodeClaim = Schema.decodeUnknownEffect(CloseClaim);

/**
 * Calls off a released watchdog that has not closed T3: whoever creates the claim first owns the
 * close. Returns who holds it; an unreadable claim counts as the watchdog's.
 */
export const claimClose = Effect.fn("SafeUpdateIntent.claimClose")(function* (
  intentId: string,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  yield* fs
    .writeFileString(files.closeClaim, yield* encodeClaim({ id: intentId, by: "server" }), {
      flag: "wx",
    })
    .pipe(Effect.ignore);
  return yield* fs.readFileString(files.closeClaim).pipe(
    Effect.flatMap(decodeClaim),
    Effect.map((claim) => (claim.id === intentId ? claim.by : "watchdog")),
    Effect.orElseSucceed(() => "watchdog" as const),
  );
});

/** New watchdogs deny writes from before publishing the lock through the rollback decision.
 * A missing marker (older script) or an ambiguous open error leaves the timed fallback in force. */
export const watchdogState = Effect.fn("SafeUpdateIntent.watchdogState")(function* (id: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(id);
  return yield* Effect.scoped(fs.open(files.watchdogLive, { flag: "r+" })).pipe(
    Effect.as("released" as const),
    Effect.catch((error) => {
      if (error.reason._tag === "Busy") return Effect.succeed("live" as const);
      if (error.reason._tag === "NotFound") return Effect.succeed("missing" as const);
      return Effect.succeed("unknown" as const);
    }),
  );
});

const encodeRollbackClaim = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ id: Schema.String, by: Schema.Literal("server"), at: Schema.String }),
  ),
);

/**
 * Whoever creates this file first decides: a watchdog that finds it never rolls back. One that made
 * it keeps it open and shares it for reading only, so it is `held` (EBUSY) while that watchdog
 * lives, else `decided`: no rollback any more; `denied` (EPERM, EACCES) can be either. `claimAt`
 * claims a free one. No writer lease, because it must also work while the journal is locked.
 */
export const rollbackClaim = Effect.fn("SafeUpdateIntent.rollbackClaim")(function* (
  intentId: string,
  claimAt?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  const found = yield* Effect.scoped(fs.open(files.rollbackClaim, { flag: "r+" })).pipe(
    Effect.as("decided" as const),
    Effect.catch((error) =>
      error.reason._tag === "Busy"
        ? Effect.succeed("held" as const)
        : error.reason._tag === "PermissionDenied"
          ? Effect.succeed("denied" as const)
          : error.reason._tag === "NotFound"
            ? Effect.succeed("free" as const)
            : Effect.fail(error),
    ),
  );
  if (found !== "free" || claimAt === undefined) return found;
  const claim = yield* encodeRollbackClaim({ id: intentId, by: "server", at: claimAt });
  // Only the creation counts. If the text cannot be written, the next look finds the file.
  return yield* fs.writeFileString(files.rollbackClaim, claim, { flag: "wx" }).pipe(
    Effect.as("decided" as const),
    Effect.catchIf(
      (error) => error.reason._tag === "AlreadyExists",
      () => Effect.succeed("held" as const),
    ),
  );
});

export const writeAck = Effect.fn("SafeUpdateIntent.writeAck")(function* (
  intentId: string,
  serverVersion: string,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  yield* fs.writeFileString(files.ack, yield* encodeAck({ id: intentId, serverVersion }));
});

const SHA256 = /^[0-9a-f]{64}$/i;

/** Rollback safety is proven only by the watchdog's own report for this update. */
export const rollbackProven = (intent: SafeUpdateIntent, status: Option.Option<WatchdogStatus>) =>
  Option.isSome(status) &&
  status.value.id === intent.id &&
  status.value.targetVersion === intent.targetVersion &&
  status.value.outcome === "pending" &&
  (status.value.phase === "armed" || status.value.phase === "waiting_for_exit") &&
  status.value.rollback?.verified === true &&
  status.value.rollback.installerPath.trim() !== "" &&
  SHA256.test(status.value.rollback.sha256);

export const requireRollbackSafety = Effect.fn("SafeUpdateIntent.requireRollbackSafety")(function* (
  intent: SafeUpdateIntent,
) {
  if (!rollbackProven(intent, yield* readStatus(intent.id)))
    return yield* new SafeUpdateError({
      reason: "Update denied: the watchdog has not reported a verified rollback installer.",
    });
});

/**
 * The gate for every restart path outside the watchdog: only an update the server quiesced,
 * paused and armed with a verified rollback may restart T3.
 */
export const requireResumeIntent = Effect.fn("SafeUpdateIntent.requireResumeIntent")(
  function* () {
    const pending = yield* readPending();
    if (
      Option.isNone(pending) ||
      pending.value.phase !== "handed_to_watchdog" ||
      pending.value.threads.some((thread) => thread.phase !== "paused")
    )
      return yield* new SafeUpdateError({
        reason: "Refusing update restart without authoritative quiescence.",
      });
    yield* requireRollbackSafety(pending.value);
    return pending.value;
  },
  Effect.mapError(
    (cause) =>
      new SafeUpdateError({
        reason: "Update restart denied: authoritative safety is not proven.",
        cause,
      }),
  ),
);

/** What the booted server concludes from the watchdog's report. */
export function resolveOutcome(
  intent: SafeUpdateIntent,
  status: Option.Option<WatchdogStatus>,
  runningVersion: string,
): { readonly result: UpdateOutcome; readonly detail: string } {
  if (
    Option.isSome(status) &&
    status.value.id === intent.id &&
    status.value.targetVersion === intent.targetVersion &&
    status.value.outcome !== "pending"
  )
    return { result: status.value.outcome, detail: status.value.message };
  return {
    result: "unknown",
    detail: `The update watchdog did not report a result. T3 Code is running ${runningVersion}.`,
  };
}

/** The health check: only the build that was asked for may vouch for itself. */
export const acknowledgesHealth = (
  intent: SafeUpdateIntent,
  status: Option.Option<WatchdogStatus>,
  runningVersion: string,
) =>
  runningVersion === intent.targetVersion &&
  Option.isSome(status) &&
  status.value.id === intent.id &&
  status.value.targetVersion === intent.targetVersion &&
  status.value.phase === "health_check" &&
  status.value.outcome === "pending";

export interface ObservedShell {
  readonly id: ThreadId;
  readonly title: string;
  readonly activeRunId: string | null;
  readonly pendingRuntimeRequest: unknown;
  readonly pendingBackgroundTasks: ReadonlyArray<unknown>;
}

/** Why a thread is not at a safe point; undefined when it is. */
export const busyReason = (shell: ObservedShell) =>
  shell.activeRunId !== null
    ? "running"
    : shell.pendingRuntimeRequest !== null
      ? "waiting on an approval or answer"
      : shell.pendingBackgroundTasks.length > 0
        ? "background jobs"
        : undefined;

/** HH:MM in the server's local time zone. */
export const clock = (millis: number) => {
  const parts = DateTime.toParts(
    DateTime.makeZonedUnsafe(millis, { timeZone: DateTime.zoneMakeLocal() }),
  );
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
};

export const etaRequestText = (intent: SafeUpdateIntent) =>
  `T3 Code update to ${intent.targetVersion} queued by "${intent.issuerTitle}". Reply now with t3_update_eta { minutes, savePoint }: minutes until you can reach a safe save point with your own subagents and background jobs stopped, and what that save point is. Keep working; a save-point time for all threads follows.`;

export const savePointText = (intent: SafeUpdateIntent, targetMillis: number, nowMillis: number) =>
  `T3 Code update to ${intent.targetVersion}: Save point at ${clock(targetMillis)} (in ${Math.max(0, Math.ceil((targetMillis - nowMillis) / 60_000))} min): reach a save point then (commit/push, stop background jobs and subagents, end your turn); don't start new long work. Report changes with t3_update_eta.`;

export const reminderText = (intent: SafeUpdateIntent) =>
  `T3 Code update to ${intent.targetVersion}: the save point is now. Reach a save point (commit/push, stop background jobs and subagents, end your turn). Nothing is held or interrupted while you finish; the update goes ahead once every thread is at a save point.`;

export const postponedText = (
  intent: SafeUpdateIntent,
  waitingFor: string,
  windowMinutes: number,
) =>
  `The T3 Code update to ${intent.targetVersion} you queued is postponed. It waits for: ${waitingFor || "threads whose state is unreadable"}. It goes ahead by itself once they are at a save point, and is cancelled if that takes more than ${windowMinutes} min. Check whether one of them hangs (a finished subagent or background job that still counts as running) and clear it. Then end your turn; background work of yours would hold the update up too.`;

const resultLine = (intent: SafeUpdateIntent) => {
  const outcome = intent.outcome;
  switch (outcome?.result) {
    case "installed":
      return `T3 Code was updated to ${intent.targetVersion}.`;
    case "rolled_back":
      return `The T3 Code update to ${intent.targetVersion} was rolled back to ${intent.fromVersion}.`;
    default:
      return `The T3 Code update to ${intent.targetVersion} did not install (${outcome?.result ?? "unknown"}): ${outcome?.detail ?? ""}`.trim();
  }
};

export const continuationText = (
  intent: SafeUpdateIntent,
  threadId: ThreadId,
  /** Restart recovery already asked the thread to continue; this message only brings the result. */
  recovered = false,
) => {
  const base = `${resultLine(intent)}${recovered ? "" : " Continue from your save point; re-check anything that was in flight."}`;
  if (threadId !== intent.issuingThreadId) return base;
  const others = intent.threads.filter((thread) => thread.threadId !== threadId);
  const resumed =
    others.length === 0
      ? "No other threads were paused."
      : `Continuations went to ${others.length} paused thread(s): ${others.map((thread) => thread.title).join(", ")}.`;
  const failure =
    intent.outcome?.result === "installed"
      ? ""
      : ` Reason: ${intent.outcome?.detail ?? "unknown"}. Watchdog log: ${intent.outcome?.logPath ?? "none"}. Tell the user with t3_user_ping.`;
  return `${base} ${resumed}${failure}`;
};
