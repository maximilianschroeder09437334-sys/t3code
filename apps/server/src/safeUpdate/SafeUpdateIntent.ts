// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  CommandId,
  MessageId,
  ProviderInstanceId,
  RunId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

import { holdServerOwnershipLock } from "../serverOwnership.ts";

import * as ServerConfig from "../config.ts";

// Deliberately narrower than message.dispatch. No compatibility decoding here.
export const FrozenCommand = Schema.Struct({
  type: Schema.Literal("message.dispatch"),
  commandId: CommandId,
  threadId: ThreadId,
  messageId: MessageId,
  text: Schema.String,
  notification: Schema.Struct({
    source: Schema.Struct({ kind: Schema.Literal("system") }),
    outcome: Schema.Literal("updated"),
    summary: Schema.String,
    detail: Schema.String,
  }),
  attachments: Schema.Array(Schema.Never),
  modelSelection: Schema.Struct({
    instanceId: ProviderInstanceId,
    model: Schema.String,
    options: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          value: Schema.Union([Schema.String, Schema.Boolean]),
        }),
      ),
    ),
  }),
  dispatchMode: Schema.Struct({ type: Schema.Literal("start_immediately") }),
  createdBy: Schema.Literal("agent"),
  creationSource: Schema.Literal("server"),
});
export type FrozenCommand = typeof FrozenCommand.Type;
const Observation = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  runId: Schema.NullOr(RunId),
});
const FrozenRecovery = Schema.Struct({
  version: Schema.Literal(1),
  outcome: Schema.Literals(["installed", "rolled_back", "failed", "unknown"]),
  detail: Schema.String,
  basis: Schema.Struct({
    runningVersion: Schema.String,
    status: Schema.NullOr(Schema.String),
    stage: Schema.NullOr(Schema.String),
  }),
  commands: Schema.Array(FrozenCommand),
});

export const PausedThread = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  interruptResult: Schema.optionalKey(
    Schema.Literals(["interrupt_requested", "no_active_run", "already_terminal"]),
  ),
  phase: Schema.optionalKey(
    Schema.Literals(["interrupt_pending", "interrupted", "dispatch_pending", "acknowledged"]),
  ),
});
export type PausedThread = typeof PausedThread.Type;

export const SafeUpdateIntent = Schema.Struct({
  revision: Schema.optionalKey(Schema.Number),
  observations: Schema.optionalKey(Schema.Array(Observation)),
  frozenRecovery: Schema.optionalKey(FrozenRecovery),
  id: Schema.String,
  createdAt: Schema.String,
  /** `installer` runs the detached watchdog; the others restart through the existing updaters. */
  method: Schema.Literals(["installer", "desktop-app", "service"]),
  fromVersion: Schema.String,
  targetVersion: Schema.String,
  issuingThreadId: Schema.optionalKey(ThreadId),
  pausedThreads: Schema.Array(PausedThread),
  quiescedAt: Schema.optionalKey(Schema.String),
  stage: Schema.optionalKey(Schema.Literals(["preparing", "quiescent", "armed", "recovering"])),
  issuerAcknowledged: Schema.optionalKey(Schema.Boolean),
  issuerPhase: Schema.optionalKey(Schema.Literals(["dispatch_pending", "acknowledged"])),
  recoveryOutcome: Schema.optionalKey(
    Schema.Literals(["installed", "rolled_back", "failed", "unknown"]),
  ),
});
export type SafeUpdateIntent = typeof SafeUpdateIntent.Type;

export const WatchdogStatus = Schema.Struct({
  id: Schema.String,
  phase: Schema.Literals(["waiting_for_exit", "installing", "health_check", "launched", "done"]),
  outcome: Schema.Literals(["pending", "installed", "rolled_back", "failed"]),
  targetVersion: Schema.String,
  message: Schema.String,
  updatedAt: Schema.String,
});
export type WatchdogStatus = typeof WatchdogStatus.Type;

const IntentJson = Schema.fromJsonString(SafeUpdateIntent);
const StatusJson = Schema.fromJsonString(WatchdogStatus);
const AckJson = Schema.fromJsonString(Schema.Struct({ serverVersion: Schema.String }));
const encodeIntent = Schema.encodeEffect(IntentJson, { onExcessProperty: "error" });
const encodeAck = Schema.encodeEffect(AckJson);
const decodeIntent = Schema.decodeUnknownEffect(IntentJson, { onExcessProperty: "error" });
const decodeStatus = Schema.decodeUnknownEffect(StatusJson, { onExcessProperty: "error" });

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
    ack: path.join(dir, "ack.json"),
    script: path.join(dir, "watchdog.ps1"),
    rollback: path.join(dir, "rollback"),
    consumed: path.join(dir, "intent.consumed.json"),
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

/** Client receipts never establish interruption or restart authority. */
export const isClientIntent = (intent: SafeUpdateIntent) =>
  intent.method !== "installer" &&
  intent.issuingThreadId === undefined &&
  intent.pausedThreads.length === 0;

export const readPending = Effect.fn("SafeUpdateIntent.readPending")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths();
  if (!(yield* fs.exists(files.intent))) return Option.none<SafeUpdateIntent>();
  const intent = yield* fs.readFileString(files.intent).pipe(Effect.flatMap(decodeIntent));
  if (
    !/^[a-zA-Z0-9_-]+$/.test(intent.id) ||
    (intent.revision !== undefined &&
      (!Number.isSafeInteger(intent.revision) || intent.revision < 0))
  )
    return yield* new SafeUpdateError({ reason: "Unsupported intent ID." });
  return Option.some(intent);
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
const checkCurrent = Effect.fn("SafeUpdateIntent.checkCurrent")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const pending = yield* readPending();
  if (
    Option.isNone(pending) ||
    pending.value.id !== intent.id ||
    (pending.value.revision ?? 0) !== (intent.revision ?? 0)
  )
    return yield* new SafeUpdateError({ reason: "Recovery journal ID/revision changed." });
  if (
    pending.value.frozenRecovery !== undefined &&
    !NodeUtil.isDeepStrictEqual(pending.value.frozenRecovery, intent.frozenRecovery)
  )
    return yield* new SafeUpdateError({ reason: "Frozen recovery cannot change." });
  if (
    pending.value.observations !== undefined &&
    !NodeUtil.isDeepStrictEqual(pending.value.observations, intent.observations)
  )
    return yield* new SafeUpdateError({ reason: "Original observations cannot change." });
  return pending.value;
});

/** Publish without replacing pending or archived evidence. */
export const record = Effect.fn("SafeUpdateIntent.record")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intent.id);
  if (!/^[a-zA-Z0-9_-]+$/.test(intent.id) || (yield* fs.exists(files.consumed)))
    return yield* new SafeUpdateError({ reason: "Invalid or previously archived intent ID." });
  yield* fs.makeDirectory(files.dir, { recursive: true });
  const temporary = `${files.intent}.${intent.id}.tmp`;
  yield* fs.writeFileString(temporary, yield* encodeIntent(intent), { flag: "wx" });
  yield* fs.link(temporary, files.intent);
});

export const save = Effect.fn("SafeUpdateIntent.save")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  yield* checkCurrent(intent, lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intent.id);
  const next = { ...intent, revision: (intent.revision ?? 0) + 1 };
  const temporary = `${files.dir}/intent.next.json`;
  yield* fs.writeFileString(temporary, yield* encodeIntent(next));
  yield* fs.rename(temporary, files.intent);
  return next;
});

export const complete = Effect.fn("SafeUpdateIntent.complete")(function* (
  intent: SafeUpdateIntent,
  lease: WriterLease,
) {
  const current = yield* checkCurrent(intent, lease);
  if (
    current.pausedThreads.some((thread) => thread.phase !== "acknowledged") ||
    (current.issuingThreadId !== undefined && current.issuerAcknowledged !== true) ||
    current.frozenRecovery === undefined
  )
    return yield* new SafeUpdateError({ reason: "Continuations have not all been acknowledged." });
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(current.id);
  // Exclusive publication: existing archives always win. Remove pending only after publication.
  yield* fs.link(files.intent, files.consumed);
  yield* fs.remove(files.intent);
});

export const recordClient = Effect.fn("SafeUpdateIntent.recordClient")(function* (input: {
  readonly method: "desktop-app" | "service";
  readonly fromVersion: string;
  /** Empty when the client commits a prepared desktop update without naming its version. */
  readonly targetVersion: string;
}) {
  const now = yield* DateTime.now;
  yield* withWriter((lease) =>
    record(
      {
        id: `client-${DateTime.toEpochMillis(now)}`,
        createdAt: DateTime.formatIso(now),
        pausedThreads: [],
        ...input,
      },
      lease,
    ),
  );
});

export const requireRollbackSafety = Effect.fail(
  new SafeUpdateError({
    reason: "Update denied: watchdog rollback and recovery safety remain unproven.",
  }),
);

/** Only server-observed quiescence can qualify; client receipts cannot authorize restart. */
export const requireResumeIntent = Effect.fn("SafeUpdateIntent.requireResumeIntent")(
  function* () {
    const pending = yield* readPending();
    if (
      Option.isNone(pending) ||
      !pending.value.quiescedAt?.trim() ||
      (pending.value.issuingThreadId === undefined && pending.value.pausedThreads.length === 0) ||
      pending.value.recoveryOutcome !== undefined ||
      isClientIntent(pending.value)
    ) {
      return yield* new SafeUpdateError({
        reason: "Refusing update restart without authoritative quiescence.",
      });
    }
    const intent = pending.value;
    const available = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
    if (Option.isNone(available))
      return yield* new SafeUpdateError({ reason: "Authoritative thread state is unavailable." });
    const threads = available.value;
    const index = yield* threads.listActiveShellIndex();
    // Include the issuer: an active issuing turn is not a safe restart point.
    const snapshot = yield* threads.getShellSnapshot({ threadIds: index.map((entry) => entry.id) });
    const observed = new Set(snapshot.threads.map((shell) => shell.id));
    if (index.some((entry) => !observed.has(entry.id))) {
      return yield* new SafeUpdateError({ reason: "Authoritative thread snapshot is incomplete." });
    }
    const state = quiesceState(snapshot.threads);
    if (
      state.running.length > 0 ||
      state.awaitingApproval.length > 0 ||
      intent.pausedThreads.some((thread) => thread.phase !== "interrupted")
    ) {
      return yield* new SafeUpdateError({
        reason: "Refusing update restart while threads are not quiescent.",
      });
    }
    return yield* requireRollbackSafety.pipe(Effect.as(intent));
  },
  Effect.mapError(
    (cause) =>
      new SafeUpdateError({
        reason: "Update restart denied: authoritative safety is not proven.",
        cause,
      }),
  ),
);

export const readStatus = Effect.fn("SafeUpdateIntent.readStatus")(function* (intentId: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  return yield* fs.readFileString(files.status).pipe(Effect.flatMap(decodeStatus), Effect.option);
});

export const writeAck = Effect.fn("SafeUpdateIntent.writeAck")(function* (
  intentId: string,
  serverVersion: string,
  lease: WriterLease,
) {
  yield* checkLease(lease);
  const fs = yield* FileSystem.FileSystem;
  const files = yield* paths(intentId);
  yield* fs.writeFileString(files.ack, yield* encodeAck({ serverVersion }));
});

export type SafeUpdateOutcome = "installed" | "rolled_back" | "failed" | "unknown";

/** What the booted server concludes. A non-watchdog restart has no status file to read. */
export function resolveOutcome(
  intent: SafeUpdateIntent,
  status: Option.Option<WatchdogStatus>,
  runningVersion: string,
): { readonly outcome: SafeUpdateOutcome; readonly detail: string } {
  if (intent.stage === "preparing" || intent.stage === "quiescent")
    return { outcome: "failed", detail: "Preparation only; no installation was attempted." };
  if (
    Option.isSome(status) &&
    status.value.id === intent.id &&
    status.value.targetVersion === intent.targetVersion &&
    status.value.outcome !== "pending"
  ) {
    return { outcome: status.value.outcome, detail: status.value.message };
  }
  if (intent.method === "installer") {
    return {
      outcome: "unknown",
      detail: `The update watchdog did not report a result. T3 Code is running ${runningVersion}.`,
    };
  }
  const landed =
    intent.targetVersion === ""
      ? runningVersion !== intent.fromVersion
      : runningVersion === intent.targetVersion;
  return landed
    ? { outcome: "installed", detail: `T3 Code is running ${runningVersion}.` }
    : {
        outcome: "failed",
        detail: `T3 Code restarted on ${runningVersion}, not ${intent.targetVersion}.`,
      };
}

/** The health check: only the build that was asked for may vouch for itself. */
export function acknowledgesHealth(
  intent: SafeUpdateIntent,
  status: Option.Option<WatchdogStatus>,
  runningVersion: string,
) {
  return (
    intent.method === "installer" &&
    runningVersion === intent.targetVersion &&
    Option.isSome(status) &&
    status.value.id === intent.id &&
    status.value.targetVersion === intent.targetVersion &&
    status.value.phase === "health_check" &&
    status.value.outcome === "pending"
  );
}

export function issuerContinuationText(
  intent: SafeUpdateIntent,
  result: { readonly outcome: SafeUpdateOutcome; readonly detail: string },
) {
  const resumed =
    intent.pausedThreads.length === 0
      ? "No other threads were paused."
      : `Continuation commands accepted for ${intent.pausedThreads.length} paused thread(s): ${intent.pausedThreads.map((thread) => thread.title).join(", ")}.`;
  const next =
    result.outcome === "installed"
      ? "Check the result as described in the t3-safe-update skill, then continue your task."
      : "The update did not land. Report this to the user before retrying.";
  return `Update to ${intent.targetVersion} finished: ${result.outcome.replace("_", " ")}. ${result.detail}\n${resumed}\n${next}`;
}

export function pausedContinuationText(
  intent: SafeUpdateIntent,
  result: { readonly outcome: SafeUpdateOutcome },
) {
  return `T3 Code paused this thread to restart for an update to ${intent.targetVersion} (${result.outcome.replace("_", " ")}). Continue where you stopped; re-check any command that was cut off.`;
}

export interface QuiesceShell {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly activeRunId: unknown;
  readonly pendingRuntimeRequest: unknown;
}

/** Threads blocking a safe point. Approvals cannot be paused safely, so they block the update. */
export function quiesceState(shells: ReadonlyArray<QuiesceShell>, issuingThreadId?: ThreadId) {
  const others = shells.filter((shell) => shell.id !== issuingThreadId);
  return {
    awaitingApproval: others.filter((shell) => shell.pendingRuntimeRequest !== null),
    running: others.filter(
      (shell) => shell.activeRunId !== null && shell.pendingRuntimeRequest === null,
    ),
  };
}
