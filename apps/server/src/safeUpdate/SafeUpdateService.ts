// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ServerConfig from "../config.ts";
import packageJson from "../../package.json" with { type: "json" };
import * as DispatchHold from "../orchestration-v2/DispatchHold.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SafeUpdateConfig from "./SafeUpdateConfig.ts";
import * as Intent from "./SafeUpdateIntent.ts";
import * as ReadyBuild from "./SafeUpdateReadyBuild.ts";
import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { SafeUpdateFailure, SafeUpdateStatus } from "@t3tools/contracts/server";
import { SAFE_UPDATE_MESSAGE_ID_PREFIX } from "../orchestration-v2/SteerEnvelopes.ts";
import { safeUpdateStatusOf } from "./SafeUpdateStatus.ts";
import { UPDATE_WATCHDOG_PS1 } from "./watchdogScript.ts";

const isSafeUpdateError = Schema.is(Intent.SafeUpdateError);
const MINUTE = 60_000;

/** Steer failures that mean the message never landed, so a queued copy is the only copy. */
const STEER_REFUSALS: ReadonlySet<string> = new Set([
  // The turn ended (or another one started) between the snapshot and the steer.
  "ThreadManagementNoSteerableRunError",
  "ThreadManagementThreadNotInterruptibleError",
  "OrchestratorCommandRejectedError",
  "OrchestratorCommandPreviouslyRejectedError",
]);
const isSteerRefusal = (error: { readonly _tag: string }) => STEER_REFUSALS.has(error._tag);

export interface SafeUpdateStartInput {
  /** Absent when the user started the update from Settings. */
  readonly issuingThreadId?: ThreadId;
  readonly installerPath: string;
  readonly sha256: string;
  readonly targetVersion: string;
  readonly installDir?: string;
}

export interface SafeUpdateEtaInput {
  readonly threadId: ThreadId;
  readonly minutes: number;
  readonly savePoint: string;
  readonly ready?: boolean;
}

/** Windows-only effects, behind a seam so the flow is testable anywhere. */
export class SafeUpdateHost extends Context.Service<
  SafeUpdateHost,
  {
    readonly platform: NodeJS.Platform;
    readonly defaultInstallDir: Option.Option<string>;
    readonly fileVersion: (file: string) => Effect.Effect<Option.Option<string>>;
    /** Whether this server runs elevated; a Limited task cannot see or close an elevated T3. */
    readonly isElevated: Effect.Effect<boolean>;
    readonly launchWatchdog: (input: WatchdogLaunch) => Effect.Effect<void, Intent.SafeUpdateError>;
  }
>()("t3/safeUpdate/SafeUpdateService/SafeUpdateHost") {}

export interface WatchdogLaunch {
  readonly taskName: string;
  /** Highest when the server is elevated, so the watchdog can close it; Limited otherwise. */
  readonly runLevel: "Limited" | "Highest";
  /** The embedded launcher. */
  readonly scriptFile: string;
  readonly planFile: string;
  /** The install logic the launcher runs (outside the app install dir). */
  readonly watchdogScript: string;
  /** The task is stopped after this; it covers the wait for go plus the install. */
  readonly timeLimitMinutes: number;
}

export class SafeUpdateService extends Context.Service<
  SafeUpdateService,
  {
    /** Queues an update; one at a time. */
    readonly enqueue: (input: SafeUpdateStartInput) => Effect.Effect<
      {
        readonly intentId: string;
        readonly phase: Intent.UpdatePhase;
        readonly message: string;
      },
      Intent.SafeUpdateError
    >;
    /** The ready build the Install update button offers; none when nothing newer is waiting. */
    readonly readyBuild: Effect.Effect<Option.Option<ReadyBuild.ReadyBuild>>;
    /** Queues the ready build exactly as `enqueue` does, on the user's behalf. */
    readonly installReady: Effect.Effect<
      {
        readonly targetVersion: string;
        readonly intentId: string;
        readonly phase: Intent.UpdatePhase;
        readonly message: string;
      },
      Intent.SafeUpdateError
    >;
    readonly reportEta: (input: SafeUpdateEtaInput) => Effect.Effect<
      {
        readonly intentId: string;
        readonly phase: Intent.UpdatePhase;
        readonly savePointAt: string | null;
        readonly message: string;
      },
      Intent.SafeUpdateError
    >;
    /** Advances the active update by one tick; none when no update is active. */
    readonly step: Effect.Effect<Option.Option<Intent.UpdatePhase>, Intent.SafeUpdateError>;
    /** Resumes driving an update left by an earlier server, after startup. */
    readonly consumePending: Effect.Effect<void>;
    /**
     * Refuses every command until this update can no longer be rolled back; true when it does.
     * That is the watchdog's result, or this server's claim on the decision (`rollbackClaim`).
     * Called once at startup, before commands are admitted and work starts.
     */
    readonly holdForVerdict: Effect.Effect<boolean>;
    /** Waits until this update can no longer be rolled back; done at once without one. */
    readonly awaitVerdict: Effect.Effect<void>;
    /** Fails while `holdForVerdict` refuses commands. */
    readonly admitCommand: Effect.Effect<void, DispatchHold.UpdateUnconfirmedError>;
    /** What clients show of the running update: the current value first, then each change. */
    readonly statusChanges: Stream.Stream<SafeUpdateStatus | null>;
    /** Why the last update was cancelled, rolled back or failed; null once the next one starts. */
    readonly failureChanges: Stream.Stream<SafeUpdateFailure | null>;
  }
>()("t3/safeUpdate/SafeUpdateService") {}

const failWith = (reason: string, cause?: unknown) =>
  new Intent.SafeUpdateError(cause === undefined ? { reason } : { reason, cause });

type Shell = OrchestrationV2ThreadShell;
interface Observation {
  readonly shells: ReadonlyMap<ThreadId, Shell>;
  /** Every listed thread was read; quiescence is only judged on a complete read. */
  readonly complete: boolean;
}
type NoticeKind = "eta_request" | "save_point" | "reminder";
const NOTICE_ORDER: Record<NoticeKind, number> = { eta_request: 0, save_point: 1, reminder: 2 };

const sameStatus = (left: SafeUpdateStatus | null, right: SafeUpdateStatus | null) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.phase === right.phase &&
    left.targetVersion === right.targetVersion &&
    left.etaSeconds === right.etaSeconds &&
    left.backAt === right.backAt &&
    left.holdingSince === right.holdingSince &&
    JSON.stringify(left.waitingFor) === JSON.stringify(right.waitingFor) &&
    JSON.stringify(left.threads) === JSON.stringify(right.threads));

const toMillis = (value: DateTime.DateTime | string | null | undefined) =>
  value === null || value === undefined
    ? undefined
    : DateTime.toEpochMillis(typeof value === "string" ? DateTime.makeUnsafe(value) : value);
const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));
/** A time another process wrote; undefined when it is not one. */
const millisOf = (text: string) =>
  Option.getOrUndefined(Option.map(DateTime.make(text), DateTime.toEpochMillis));
// An estimate: past its wait for the ack (`ackWithinSeconds`, else `ackTimeoutSeconds`) the watchdog
// can need about 150 s to prove that T3 stays up and 75 s to close it for a rollback. A sleeping PC
// makes it later, so this only says when the server starts to claim the decision, never that it may
// accept. Earlier would take a rollback away from a watchdog that still needs it.
const ROLLBACK_AFTER_ACK_TIMEOUT_SECONDS = 240;
/** The watchdog's `-AckLimitSeconds`: assumed until its status says how long it really waits. */
const LONGEST_ACK_TIMEOUT_SECONDS = 1200;
/** Age only bounds the legacy wait. A sleeping live watchdog can hold a much older lock. */
const STALE_LOCK_MINUTES = 60;
/** Without a current lock these only bridge a short failure. */
const CLAIM_TRIES_WITHOUT_CURRENT_LOCK = 30;
/** A continuation is among a thread's newest runs; long threads hold thousands. */
const RECENT_RUNS = 50;
/** How far a continuation got; the furthest of several counts. */
const PROGRESS = ["started", "due", "waiting", "ended", "removed"] as const;
const progressOf = (runs: ReadonlyArray<OrchestrationV2Run>) => {
  if (runs.length === 0) return "none";
  if (runs.some((run) => run.startedAt !== null)) return "started";
  if (runs.some((run) => run.completedAt === null)) return "waiting";
  // Cancelled before it started: someone took it out of the queue. Otherwise it could not start.
  return runs.every((run) => run.status === "cancelled") ? "removed" : "ended";
};
/** Also names the save point directory; the watchdog checks the same pattern. */
const PLAIN_VERSION = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/;

export const make = Effect.fn("SafeUpdateService.make")(function* (options?: {
  readonly runningVersion?: string;
  /** Tests step the machine themselves. */
  readonly drive?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const host = yield* SafeUpdateHost;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const hold = yield* DispatchHold.DispatchHold;
  const outbox = yield* EffectOutbox.EffectOutboxV2;
  const limits = yield* SafeUpdateConfig.SafeUpdateConfig;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const scope = yield* Scope.Scope;
  const runningVersion = options?.runningVersion ?? packageJson.version;
  const boot = NodeCrypto.randomUUID();
  const startedAt = DateTime.toEpochMillis(yield* DateTime.now);
  const longestWindow =
    Math.max(limits.ackTimeoutSeconds, LONGEST_ACK_TIMEOUT_SECONDS) +
    ROLLBACK_AFTER_ACK_TIMEOUT_SECONDS;
  /**
   * From the watchdog's status, undefined until it could be read once. After that it only grows: a
   * status that cannot be read for a moment must not end the watchdog's turn.
   */
  const reportedWindow = yield* Ref.make<number | undefined>(undefined);
  /** How often `whyRefusing` looked and how often it failed to claim. */
  const looks = yield* Ref.make(0);
  const failedClaims = yield* Ref.make(0);
  /** The update this server refuses commands for, if anything named it. */
  const refusingFor = yield* Ref.make<string | undefined>(undefined);
  // Only after readiness. The journal may name a later update than the one being judged.
  const recoveryAck = yield* Ref.make<
    | {
        readonly record: Intent.SafeUpdateIntent | undefined;
        readonly retryFor?: string;
      }
    | "done"
    | undefined
  >(undefined);
  const journalLock = yield* Semaphore.make(1);
  const driving = yield* Ref.make(false);
  const statusRef = yield* SubscriptionRef.make<SafeUpdateStatus | null>(null);
  const failureRef = yield* SubscriptionRef.make<SafeUpdateFailure | null>(null);
  /** Null while the update is undecided or its version runs without a complaint. */
  const failureOf = (intent: Intent.SafeUpdateIntent): SafeUpdateFailure | null => {
    const { outcome, targetVersion } = intent;
    if (intent.phase === "cancelled")
      return { targetVersion, detail: intent.endReason ?? "", cancelled: true };
    if (outcome === undefined || outcome.result === "installed") return null;
    if (outcome.result === "unknown" && runningVersion === targetVersion) return null;
    // Without a restart after the watchdog's release, T3 was never closed for an install.
    const cancelled = outcome.result === "failed" && intent.watchdog?.verdictWaitFrom === undefined;
    return { targetVersion, detail: outcome.detail, ...(cancelled ? { cancelled } : {}) };
  };
  const publishStatus = Effect.fn("SafeUpdateService.publishStatus")(function* (
    intent: Intent.SafeUpdateIntent | null,
    now: number,
  ) {
    // Before the status, so that clients have the reason when they see the update end. It outlives
    // the update: the notice's Details button opens it after T3 is back.
    if (intent !== null) {
      const failure = failureOf(intent);
      const previous = yield* SubscriptionRef.get(failureRef);
      if (
        previous?.targetVersion !== failure?.targetVersion ||
        previous?.detail !== failure?.detail ||
        previous?.cancelled !== failure?.cancelled
      )
        yield* SubscriptionRef.set(failureRef, failure);
    }
    const next =
      intent === null || Intent.isTerminal(intent.phase)
        ? null
        : safeUpdateStatusOf({
            intent,
            watchdog: yield* provide(Intent.readStatus(intent.id)).pipe(
              Effect.orElseSucceed(() => Option.none<Intent.WatchdogStatus>()),
            ),
            nowMs: now,
            limits,
          });
    const current = yield* SubscriptionRef.get(statusRef);
    if (!sameStatus(current, next)) yield* SubscriptionRef.set(statusRef, next);
  });
  const services = yield* Effect.context<
    ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
  >();
  const provide = <A, E>(
    effect: Effect.Effect<A, E, ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path>,
  ) => Effect.provide(effect, services);
  const files = (id?: string) => provide(Intent.paths(id));
  const persist = (intent: Intent.SafeUpdateIntent, now: number) =>
    provide(Intent.withWriter((lease) => Intent.save({ ...intent, updatedAt: iso(now) }, lease)));

  /** Only a definite NotFound means no lock. A sharing error can hide its identity across sleep. */
  const readLock = Effect.fn("SafeUpdateService.readLock")(function* (now: number) {
    const { lock } = yield* files();
    const info = yield* fs.stat(lock).pipe(Effect.result);
    const locked = info._tag === "Success" || info.failure.reason._tag !== "NotFound";
    const lockedAt =
      info._tag === "Success" ? Option.getOrUndefined(info.success.mtime)?.getTime() : undefined;
    const fresh =
      locked && (lockedAt === undefined || now < lockedAt + STALE_LOCK_MINUTES * MINUTE);
    return { locked, fresh };
  });

  /**
   * Why the watchdog may still replace this server and its database with the older ones, else null.
   * Only its result or this server's claim say so; the bound and the lock only say when to claim.
   * No `intent`: it cannot be read or no longer shows that the update is being judged.
   */
  const whyRefusing = Effect.fn("SafeUpdateService.whyRefusing")(function* (
    intent: Intent.SafeUpdateIntent | undefined,
    id: string | undefined,
    recordMissing: boolean,
  ) {
    if (
      intent !== undefined &&
      (intent.targetVersion !== runningVersion || intent.phase !== "handed_to_watchdog")
    )
      return null;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const look = yield* Ref.updateAndGet(looks, (count) => count + 1);
    let windowFrom = startedAt;
    let checkingHealth = false;
    if (id !== undefined) {
      const status = yield* provide(Intent.readStatus(id));
      if (Option.isSome(status) && status.value.id === id) {
        if (status.value.outcome !== "pending") return null;
        if (intent === undefined && status.value.targetVersion !== runningVersion) return null;
        // Written right before the new version is started, so it is the earlier, exact start.
        if (status.value.phase === "health_check") {
          checkingHealth = status.value.targetVersion === runningVersion;
          windowFrom = Math.min(windowFrom, millisOf(status.value.updatedAt) ?? windowFrom);
          // Without a usable wait the longest one stays assumed.
          const ackWithin = status.value.ackWithinSeconds ?? 0;
          if (Number.isSafeInteger(ackWithin) && ackWithin > 0)
            yield* Ref.update(reportedWindow, (seconds) =>
              Math.max(
                seconds ?? 0,
                Math.max(limits.ackTimeoutSeconds, ackWithin) + ROLLBACK_AFTER_ACK_TIMEOUT_SECONDS,
              ),
            );
        }
      }
    }
    const rollbackWindowSeconds = (yield* Ref.get(reportedWindow)) ?? longestWindow;
    const { locked, fresh } = yield* readLock(now);
    const state = id === undefined ? "unknown" : yield* provide(Intent.watchdogState(id));
    // Sleeping and clock changes age the lock but do not release a live watchdog's handle.
    // Bound a hung watchdog by active polls. Even then only an exclusive claim can overrule it.
    const watchdogCanLive =
      (state === "live" || (state !== "released" && fresh)) && look <= STALE_LOCK_MINUTES * 60;
    const watchdogsTurn =
      watchdogCanLive &&
      (state === "live" ||
        (now < windowFrom + rollbackWindowSeconds * 1000 && look <= rollbackWindowSeconds));
    if (id === undefined) return watchdogsTurn ? "watchdog's turn" : null;
    const claim = yield* provide(
      Intent.rollbackClaim(id, watchdogsTurn ? undefined : iso(now)),
    ).pipe(Effect.result);
    if (claim._tag === "Success" && claim.success === "decided") return null;
    if (claim._tag === "Success" && claim.success === "held") return "claim held";
    // The per-update handle cannot be reopened by another watchdog for this plan.
    if (state === "released") return null;
    // Unlike a held one, a claim that may never be opened must not keep T3 closed for good.
    if (claim._tag === "Success" && claim.success === "denied" && watchdogCanLive)
      return "claim held";
    // The old server may have timed out during sleep and even archived the journal. In that
    // case watch() never runs. The named, pending health check above still needs our ack.
    // This only starts the watchdog's proof. It must not release commands or claim the decision.
    if (checkingHealth && watchdogsTurn && claim._tag === "Success" && claim.success === "free") {
      const ack = yield* Ref.get(recoveryAck);
      if (
        ack !== undefined &&
        ack !== "done" &&
        (ack.retryFor === undefined || ack.retryFor === id) &&
        (ack.record?.id !== id ||
          (ack.record.targetVersion === runningVersion &&
            (ack.record.phase === "resuming" || ack.record.phase === "failed"))) &&
        Option.getOrUndefined(yield* provide(Intent.readLockedId())) === id
      ) {
        // A retry must wait for the next poll to check identity, health and claim again.
        yield* Ref.set(recoveryAck, "done");
        yield* provide(
          Intent.withWriter((lease) => Intent.writeAck(id, runningVersion, lease)),
        ).pipe(
          Effect.catch((cause) =>
            Effect.gen(function* () {
              if (ack.retryFor === undefined) yield* Ref.set(recoveryAck, { ...ack, retryFor: id });
              yield* Effect.logWarning("safe update: could not acknowledge the late install", {
                id,
                cause,
              });
            }),
          ),
        );
      }
    }
    if (watchdogsTurn || state === "live") return "watchdog's turn";
    // Neither made nor held: a full disk, no permission. Then the watchdog can hardly create the
    // same file either, which it must before a rollback. T3 still opens after the planned window once
    // more, counted in tries, because those stop while the PC sleeps, as the watchdog does.
    const failed = yield* Ref.updateAndGet(failedClaims, (count) => count + 1);
    if (failed === 1)
      yield* Effect.logWarning("safe update: cannot claim the decision over a rollback, retrying", {
        intentId: id,
        cause: claim._tag === "Failure" ? claim.failure : claim.success,
      });
    // Legacy watchdogs have no handle. Only shorten retries for an expired health
    // check with a positively absent record, never a damaged or still pending one.
    const leftover =
      state === "missing" &&
      !fresh &&
      recordMissing &&
      checkingHealth &&
      now >= windowFrom + rollbackWindowSeconds * 1000;
    const tries =
      !locked || leftover
        ? CLAIM_TRIES_WITHOUT_CURRENT_LOCK
        : limits.ackTimeoutSeconds + ROLLBACK_AFTER_ACK_TIMEOUT_SECONDS;
    return failed >= tries ? null : "claim failing";
  });
  const accepting = Effect.isSuccess(hold.admit);

  const sha256 = (file: string) =>
    fs.stream(file).pipe(
      Stream.runFold(
        () => NodeCrypto.createHash("sha256"),
        (hash, chunk) => hash.update(chunk),
      ),
      Effect.map((hash) => hash.digest("hex")),
    );

  const observe = Effect.gen(function* () {
    const index = yield* threads.listActiveShellIndex();
    const snapshot = yield* threads.getShellSnapshot({ threadIds: index.map((entry) => entry.id) });
    const shells = new Map(snapshot.threads.map((shell) => [shell.id, shell] as const));
    return {
      shells,
      complete: index.every((entry) => shells.has(entry.id)),
    } satisfies Observation;
  });
  /**
   * A run that started after the thread answered the ETA means it ended that turn at its save
   * point; unless a person wrote to it since, that run is a wake (a child result, an update
   * notice) and is cut by the restart rather than waited for. The run that the postponement notice
   * starts is waited for: nothing tells it apart from a scheduled job in that thread.
   */
  const wokenAtSavePoint = (intent: Intent.SafeUpdateIntent, shell: Shell) => {
    const reportedAt = toMillis(
      intent.threads.find((thread) => thread.threadId === shell.id)?.eta?.reportedAt,
    );
    const startedAt = toMillis(shell.activityRunStartedAt);
    const userWroteAt = toMillis(shell.latestUserAuthoredMessageAt);
    return (
      reportedAt !== undefined &&
      startedAt !== undefined &&
      startedAt >= reportedAt &&
      (userWroteAt === undefined || userWroteAt < reportedAt)
    );
  };
  const busy = (intent: Intent.SafeUpdateIntent, shell: Shell) =>
    Intent.busyReason({
      ...shell,
      activeRunId: wokenAtSavePoint(intent, shell) ? null : shell.activeRunId,
      pendingBackgroundTasks: shell.pendingBackgroundTasks ?? [],
    });
  const quiescent = (intent: Intent.SafeUpdateIntent, observation: Observation) =>
    observation.complete &&
    Array.from(observation.shells.values()).every((shell) => busy(intent, shell) === undefined);
  const busyThreads = (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
  ): ReadonlyArray<Intent.WaitingThread> =>
    Array.from(observation.shells.values()).flatMap((shell) => {
      const reason = busy(intent, shell);
      return reason === undefined ? [] : [{ threadId: shell.id, title: shell.title, reason }];
    });
  const listOf = (waiting: ReadonlyArray<Intent.WaitingThread>) =>
    waiting.map((thread) => `${thread.title} (${thread.reason})`).join(", ");
  const busyList = (intent: Intent.SafeUpdateIntent, observation: Observation) =>
    listOf(busyThreads(intent, observation));

  /**
   * A thread the update can reach: one mid-turn, or one whose only activity is live subagents or
   * background jobs. A thread waiting on an approval answers nothing until a person acts, and a
   * steer sent then is queued behind the whole turn, so its notice waits until the answer.
   */
  const reachable = (shell: Shell) =>
    shell.pendingRuntimeRequest === null &&
    (shell.activeRunId !== null || (shell.pendingBackgroundTasks ?? []).length > 0);

  /** Names one message. A fresh ETA round after a postponement is a new set of them, not a repeat. */
  const sendKey = (intent: Intent.SafeUpdateIntent, kind: string, threadId: ThreadId) =>
    `${intent.id}:${kind}${(intent.round ?? 0) === 0 ? "" : `-r${intent.round}`}:${threadId}`;

  const send = Effect.fn("SafeUpdateService.send")(function* (
    intent: Intent.SafeUpdateIntent,
    threadId: ThreadId,
    kind: string,
    text: string,
    outcome: "updated" | "completed" | "failed" = "updated",
    /** The thread's shell when it may be mid-turn: the message then steers into that turn. */
    live?: Shell,
  ) {
    const key = sendKey(intent, kind, threadId);
    // Queued behind the turn, a notice is only read once that turn ends, which can be hours; a
    // thread in the middle of a long turn never answered the ETA request. Notifications may only
    // be queued (the orchestrator rejects a steered one), so a mid-turn thread gets a plain
    // steered message instead, and the queued notification stays the fallback.
    const queue = (attempt = "") =>
      threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:safe-update:${key}${attempt}`),
        threadId,
        messageId: MessageId.make(`${SAFE_UPDATE_MESSAGE_ID_PREFIX}${key}`),
        text,
        notification: {
          source: { kind: "system" },
          outcome,
          summary: `T3 Code update to ${intent.targetVersion}`,
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    // A repeat is answered from its receipt, so a message that landed never lands twice. After a
    // refusal that receipt says refused for good, and proves that the message never landed.
    // Steered or queued, it keeps one identity, so a retry that takes the other way is a repeat too.
    const queued = queue().pipe(
      Effect.catchTags({
        OrchestratorCommandPreviouslyRejectedError: () => queue(":again"),
      }),
    );
    const activeRunId = live?.activeRunId ?? null;
    const delivery =
      live === undefined || activeRunId === null
        ? queued
        : threads
            .sendToThread({
              projectId: live.projectId,
              threadId,
              commandId: CommandId.make(`command:safe-update:${key}`),
              messageId: MessageId.make(`${SAFE_UPDATE_MESSAGE_ID_PREFIX}${key}`),
              expectedRunId: activeRunId,
              text,
              attachments: [],
              mode: "steer",
              createdBy: "agent",
              creationSource: "server",
            })
            .pipe(
              // Only a clear refusal means the steer never landed. Anything else (a timeout, a
              // projection read after the accept) may have delivered it, so a queued copy would
              // be a second one; it is reported as undelivered and the retry reuses this command
              // id, which the orchestrator answers from its receipt.
              Effect.catchIf(isSteerRefusal, (error) =>
                Effect.logWarning("safe update: steering refused, queueing instead", {
                  threadId,
                  kind,
                  reason: error._tag,
                }).pipe(Effect.andThen(queued)),
              ),
            );
    return yield* delivery.pipe(
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning("safe update: message not delivered", { threadId, kind, cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
  });

  /** Ends the hold. The update's restart held what people sent since it began; that goes too. */
  const releaseHold = (intent: Intent.SafeUpdateIntent) =>
    hold.release.pipe(
      Effect.andThen(
        Effect.suspend(() =>
          orchestrator.resumeQueuedRunsAfterUpdateHold(DateTime.makeUnsafe(intent.createdAt)),
        ),
      ),
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning("safe update: resuming held queues failed", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    );

  const involve = (shell: Shell): Intent.InvolvedThread => ({
    threadId: shell.id,
    title: shell.title,
    lastRunId: shell.latestRunId ?? shell.activeRunId,
    lastActivityAt: Option.fromNullishOr(
      toMillis(shell.latestRunCompletedAt ?? shell.latestRunStartedAt),
    ).pipe(Option.map(iso), Option.getOrNull),
    phase: "involved",
  });

  /** Brings every running thread into the update and gives it the notice it has not had yet. */
  const notifyRunning = Effect.fn("SafeUpdateService.notifyRunning")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    kind: NoticeKind,
    text: string,
  ) {
    const known = new Set(intent.threads.map((thread) => thread.threadId));
    const joined = Array.from(observation.shells.values())
      .filter((shell) => reachable(shell) && !known.has(shell.id))
      .map(involve);
    const next: Array<Intent.InvolvedThread> = [];
    for (const thread of [...intent.threads, ...joined]) {
      const shell = observation.shells.get(thread.threadId);
      const due =
        shell !== undefined &&
        reachable(shell) &&
        (thread.notice === undefined || NOTICE_ORDER[thread.notice] < NOTICE_ORDER[kind]);
      const delivered = due && (yield* send(intent, thread.threadId, kind, text, "updated", shell));
      next.push(delivered ? { ...thread, notice: kind } : thread);
    }
    return { ...intent, threads: next };
  });

  const enterQuiescing = Effect.fn("SafeUpdateService.enterQuiescing")(function* (
    intent: Intent.SafeUpdateIntent,
    now: number,
  ) {
    yield* hold.hold;
    const targetAt = Math.min(toMillis(intent.targetAt) ?? now, now);
    return yield* persist(
      {
        ...intent,
        phase: "quiescing",
        targetAt: iso(targetAt),
        holdUntil: iso(now + limits.holdCapMinutes * MINUTE),
      },
      now,
    );
  });

  /**
   * New runs are held only once the watchdog proved the rollback (the preflight passed), so
   * threads keep working while it arms. Without that proof by the arm timeout, nothing was held
   * and the update is cancelled.
   */
  const enterQuiescingWhenArmed = Effect.fn("SafeUpdateService.enterQuiescingWhenArmed")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    const status = yield* provide(Intent.readStatus(intent.id));
    if (Intent.rollbackProven(intent, status)) return yield* enterQuiescing(intent, now);
    const armDeadline =
      Math.max(toMillis(intent.watchdog?.launchedAt) ?? now, toMillis(intent.targetAt) ?? 0) +
      limits.armTimeoutMinutes * MINUTE;
    if (now < armDeadline) return yield* persist(intent, now);
    return yield* cancel(
      intent,
      `T3 could not confirm within ${limits.armTimeoutMinutes} min that it can go back to the old version, so it did not start the update. No threads were paused.`,
      now,
    );
  });

  /** Stopped (a task_cancel'ed delegate too), settled or archived: a message would reopen it. */
  const stoppedOrSettled = (observation: Observation, threadId: ThreadId) => {
    const shell = observation.shells.get(threadId);
    if (shell === undefined) return observation.complete;
    return (
      shell.latestRunStopRequested === true ||
      // A started run without a stop request was cancelled by the restart itself.
      (shell.status === "cancelled" && shell.latestRunStartedAt === null) ||
      shell.settledOverride === "settled" ||
      shell.archivedAt !== null
    );
  };

  /**
   * Tells the thread that queued the update who it waits for, as only that thread can clear one
   * that hangs. Once per update, since the wait can last hours; tried again until it landed. A
   * finished or stopped thread is not reopened for it, and one that waits on an approval hears it
   * afterwards.
   */
  const tellPostponed = Effect.fn("SafeUpdateService.tellPostponed")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    if (intent.issuingThreadId === undefined || intent.postponedNoticeAt !== undefined)
      return intent;
    // Read again: messages went to other threads since, and this one can be settled meanwhile.
    const current = yield* observe;
    const issuer = current.shells.get(intent.issuingThreadId);
    if (
      issuer === undefined ||
      stoppedOrSettled(current, issuer.id) ||
      issuer.pendingRuntimeRequest !== null
    )
      return intent;
    const delivered = yield* send(
      // Every round names it alike, so a copy whose delivery stayed unclear is not sent again.
      { ...intent, round: 0 },
      issuer.id,
      "postponed",
      Intent.postponedText(intent, busyList(intent, observation), limits.postponeWindowMinutes),
      "updated",
      issuer,
    );
    return delivered ? { ...intent, postponedNoticeAt: iso(now) } : intent;
  });

  /**
   * The save point passed with threads still busy. Nothing is held while they finish: the hold
   * covers only the restart window, so people keep sending. The wait ends in go or a cancel.
   */
  const postpone = Effect.fn("SafeUpdateService.postpone")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    if (yield* hold.isHeld) yield* releaseHold(intent);
    const { holdUntil: _holdEnded, ...rest } = yield* tellPostponed(intent, observation, now);
    return yield* persist(
      {
        ...rest,
        phase: "postponed",
        postponedUntil: intent.postponedUntil ?? iso(now + limits.postponeWindowMinutes * MINUTE),
        waiting: busyThreads(intent, observation),
      },
      now,
    );
  });

  const postponedWait = Effect.fn("SafeUpdateService.postponedWait")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    if (quiescent(intent, observation))
      return yield* enterQuiescingWhenArmed(intent, observation, now);
    if (now >= (toMillis(intent.postponedUntil) ?? now))
      return yield* cancel(
        intent,
        `These threads were still working ${limits.postponeWindowMinutes} min after T3 asked them to pause: ${busyList(intent, observation) || "thread state unreadable"}. Nothing was installed.`,
        now,
      );
    const blocking = new Set((intent.waiting ?? []).map((thread) => thread.threadId));
    const waiting = busyThreads(intent, observation).filter((thread) =>
      blocking.has(thread.threadId),
    );
    if (observation.complete && waiting.length === 0) {
      // The threads the update waited for are ready; the rest started working again meanwhile.
      // Ask them for a fresh ETA round before the next save point.
      const { targetAt: _past, waiting: _done, ...rest } = intent;
      return yield* persist(
        {
          ...rest,
          phase: "collecting_eta",
          round: (intent.round ?? 0) + 1,
          etaDeadline: iso(now + limits.etaReplyMinutes * MINUTE),
          threads: intent.threads.map(({ eta: _eta, notice, ...thread }) =>
            notice === undefined ? thread : { ...thread, notifiedBefore: true },
          ),
        },
        now,
      );
    }
    return yield* persist({ ...(yield* tellPostponed(intent, observation, now)), waiting }, now);
  });

  /** Before anything was paused: tell everyone involved, release held runs. */
  const cancel = Effect.fn("SafeUpdateService.cancel")(function* (
    intent: Intent.SafeUpdateIntent,
    reason: string,
    now: number,
  ) {
    // Keep the journal nonterminal until cleanup finishes. After a crash step resumes here.
    // Queue release only touches still-held sends and dispatch replays existing command receipts.
    const pending =
      intent.endReason === undefined
        ? yield* persist({ ...intent, endReason: reason }, now)
        : intent;
    const failures: string[] = [];
    if (!(yield* releaseHold(pending))) failures.push("Could not resume all held queues.");
    const current = yield* observe;
    for (const thread of pending.threads) {
      const issuer = thread.threadId === pending.issuingThreadId;
      if (!issuer && thread.notice === undefined && !thread.notifiedBefore) continue;
      if (stoppedOrSettled(current, thread.threadId)) continue;
      const delivered = yield* send(
        pending,
        thread.threadId,
        issuer ? "alert-cancelled" : "cancelled",
        issuer
          ? `The T3 Code update to ${pending.targetVersion} was cancelled: ${reason} Nothing was installed. Tell the user with t3_user_ping.`
          : `The T3 Code update to ${pending.targetVersion} was cancelled. Continue your work.`,
        issuer ? "failed" : "updated",
      );
      if (!delivered) failures.push(`Cancellation notice not confirmed for ${thread.threadId}.`);
    }
    return yield* persist(
      { ...pending, phase: "cancelled", endReason: [reason, ...failures].join(" ") },
      now,
    );
  });

  /**
   * After the pause list exists: every paused thread is continued with this outcome. Only once
   * commands are accepted, because a rollback would erase the continuations.
   */
  const startResuming = Effect.fn("SafeUpdateService.startResuming")(function* (
    intent: Intent.SafeUpdateIntent,
    outcome: { readonly result: Intent.UpdateOutcome; readonly detail: string },
    now: number,
  ) {
    yield* releaseHold(intent);
    return yield* persist(
      {
        ...intent,
        phase: "resuming",
        ownerBoot: boot,
        outcome: { ...outcome, logPath: (yield* files(intent.id)).log },
      },
      now,
    );
  });

  /** Launched at queue time: it arms (rollback, disk, preflight) while threads still work. */
  const launchWatchdog = Effect.fn("SafeUpdateService.launchWatchdog")(function* (
    intent: Intent.SafeUpdateIntent,
    watchdogScript: string,
  ) {
    const paths = yield* files(intent.id);
    const goTimeoutMinutes =
      limits.etaReplyMinutes +
      limits.alignedCapMinutes +
      limits.postponeWindowMinutes +
      limits.armTimeoutMinutes +
      limits.holdCapMinutes +
      limits.goTimeoutMinutes;
    yield* provide(
      Intent.withWriter((lease) =>
        Intent.writePlan(
          {
            id: intent.id,
            installerPath: intent.installerPath,
            sha256: intent.sha256,
            targetVersion: intent.targetVersion,
            fromVersion: intent.fromVersion,
            installDir: intent.installDir,
            statusFile: paths.status,
            goFile: paths.go,
            ackFile: paths.ack,
            logFile: paths.log,
            rollbackDir: paths.rollback,
            databaseFile: serverConfig.dbPath,
            installerStoreDir: Option.getOrElse(limits.installerStoreDir, () =>
              path.join(serverConfig.baseDir, "safe-update", "installers"),
            ),
            savePointDir: path.join(
              serverConfig.baseDir,
              "backups",
              `before-${intent.targetVersion}-${intent.id}`,
            ),
            preflightScript: Option.getOrElse(limits.preflightScript, () => ""),
            goTimeoutSeconds: goTimeoutMinutes * 60,
            ackTimeoutSeconds: limits.ackTimeoutSeconds,
          },
          lease,
        ),
      ),
    );
    yield* fs.writeFileString(paths.script, UPDATE_WATCHDOG_PS1);
    // An elevated T3 can only be seen and closed by an elevated watchdog. This server is already
    // elevated then, so registering the task as Highest needs no UAC prompt; if Windows still
    // refuses, the failure surfaces here, before any thread is paused or asked for an ETA.
    const elevated = yield* host.isElevated;
    yield* host
      .launchWatchdog({
        taskName: `T3CodeSafeUpdate-${intent.id}`,
        runLevel: elevated ? "Highest" : "Limited",
        scriptFile: paths.script,
        planFile: paths.plan,
        watchdogScript,
        timeLimitMinutes: goTimeoutMinutes + 60,
      })
      .pipe(
        Effect.mapError((error) =>
          elevated
            ? failWith(
                `T3 is running as administrator and the elevated update watchdog could not be registered (${error.message}). Restart T3 without administrator rights, or run the update from an elevated prompt.`,
                error,
              )
            : error,
        ),
      );
  });

  /**
   * Before held runs resume over an update that was not released: a go file the server wrote but
   * could not record would still let the watchdog close T3. The server claims the close first;
   * only when the watchdog already owns it is the update released after all. Otherwise the go
   * file is removed.
   */
  const calledOffOrReleased = Effect.fn("SafeUpdateService.calledOffOrReleased")(function* (
    intent: Intent.SafeUpdateIntent,
  ) {
    const paths = yield* files(intent.id);
    if (!(yield* fs.exists(paths.go))) return "called_off" as const;
    const claim = yield* provide(Intent.withWriter((lease) => Intent.claimClose(intent.id, lease)));
    if (claim === "watchdog") return "released" as const;
    yield* fs.remove(paths.go, { force: true });
    return "called_off" as const;
  });

  /** The server that finds an update left by another process. */
  const adopt = Effect.fn("SafeUpdateService.adopt")(function* (
    intent: Intent.SafeUpdateIntent,
    now: number,
  ) {
    if (Intent.isPreHandoff(intent.phase))
      return yield* cancel(
        { ...intent, ownerBoot: boot },
        "T3 Code restarted before the update was handed to the watchdog.",
        now,
      );
    if (intent.phase === "handed_to_watchdog" && intent.watchdog?.goAt === undefined) {
      // A release that was written but not recorded: T3 closing now is the watchdog's doing. While
      // commands are refused the new version already runs, so only the verdict counts.
      if (!(yield* accepting) || (yield* calledOffOrReleased(intent)) === "released")
        return yield* persist(
          {
            ...intent,
            ownerBoot: boot,
            watchdog: {
              ...(intent.watchdog ?? { launchedAt: iso(now) }),
              goAt: iso(now),
              verdictWaitFrom: iso(now),
            },
          },
          now,
        );
      return yield* startResuming(
        intent,
        {
          result: "failed",
          detail: "T3 Code restarted before the watchdog was released; nothing was installed.",
        },
        now,
      );
    }
    if (intent.phase === "handed_to_watchdog" && intent.watchdog !== undefined)
      return yield* persist(
        { ...intent, ownerBoot: boot, watchdog: { ...intent.watchdog, verdictWaitFrom: iso(now) } },
        now,
      );
    if (
      intent.phase === "resuming" &&
      intent.outcome?.result === "failed" &&
      intent.watchdog?.goAt
    ) {
      // Keep any pickup progress, but report the watchdog's actual result after a late install.
      const status = yield* provide(Intent.readStatus(intent.id));
      const outcome = Intent.resolveOutcome(intent, status, runningVersion);
      if (outcome.result === "installed" || outcome.result === "rolled_back")
        return yield* persist(
          { ...intent, ownerBoot: boot, outcome: { ...intent.outcome, ...outcome } },
          now,
        );
    }
    return yield* persist({ ...intent, ownerBoot: boot }, now);
  });

  const collect = Effect.fn("SafeUpdateService.collect")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    let next = yield* notifyRunning(
      intent,
      observation,
      "eta_request",
      Intent.etaRequestText(intent),
    );
    if (quiescent(next, observation)) return yield* enterQuiescingWhenArmed(next, observation, now);
    const waitingOn = next.threads.filter((thread) => {
      const shell = observation.shells.get(thread.threadId);
      return thread.eta === undefined && shell !== undefined && reachable(shell);
    });
    if (waitingOn.length > 0 && now < (toMillis(next.etaDeadline) ?? now))
      return yield* persist(next, now);
    const latest = Math.max(
      now,
      ...next.threads.flatMap((thread) =>
        thread.eta === undefined
          ? []
          : [(toMillis(thread.eta.reportedAt) ?? now) + thread.eta.minutes * MINUTE],
      ),
    );
    const targetAt = Math.min(latest, now + limits.alignedCapMinutes * MINUTE);
    next = { ...next, phase: "aligned_wait", targetAt: iso(targetAt) };
    next = yield* notifyRunning(
      next,
      observation,
      "save_point",
      Intent.savePointText(next, targetAt, now),
    );
    return yield* persist(next, now);
  });

  const alignedWait = Effect.fn("SafeUpdateService.alignedWait")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    const targetAt = toMillis(intent.targetAt) ?? now;
    let next = yield* notifyRunning(
      intent,
      observation,
      "save_point",
      Intent.savePointText(intent, targetAt, now),
    );
    if (quiescent(next, observation)) return yield* enterQuiescingWhenArmed(next, observation, now);
    if (now < targetAt) return yield* persist(next, now);
    const reminded: Array<Intent.InvolvedThread> = [];
    for (const thread of next.threads) {
      const shell = observation.shells.get(thread.threadId);
      const active = shell !== undefined && reachable(shell);
      const due = thread.eta === undefined && active && thread.notice !== "reminder";
      const delivered =
        due &&
        (yield* send(
          next,
          thread.threadId,
          "reminder",
          Intent.reminderText(next),
          "updated",
          shell,
        ));
      reminded.push(delivered ? { ...thread, notice: "reminder" } : thread);
    }
    next = { ...next, threads: reminded };
    return yield* postpone(next, observation, now);
  });

  const quiesce = Effect.fn("SafeUpdateService.quiesce")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    const targetAt = toMillis(intent.targetAt) ?? now;
    const next = yield* notifyRunning(
      intent,
      observation,
      "save_point",
      Intent.savePointText(intent, targetAt, now),
    );
    // A run started between the idle read and the hold: release at once instead of holding people out.
    if (!quiescent(next, observation)) return yield* postpone(next, observation, now);
    // The watchdog was launched at queue time; it is released once it reports a verified rollback.
    return yield* persist(
      {
        ...next,
        phase: "handed_to_watchdog",
        // Older targets decode the handoff strictly. Drop pre-handoff bookkeeping.
        threads: next.threads.map(({ notifiedBefore: _earlier, ...thread }) => {
          const shell = observation.shells.get(thread.threadId);
          const seen = shell === undefined ? thread : involve(shell);
          return {
            ...thread,
            lastRunId: seen.lastRunId,
            lastActivityAt: seen.lastActivityAt,
            phase: "paused" as const,
          };
        }),
        watchdog: { ...(next.watchdog ?? { launchedAt: iso(now) }), handedAt: iso(now) },
      },
      now,
    );
  });

  const watch = Effect.fn("SafeUpdateService.watch")(function* (
    intent: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    const watchdog = intent.watchdog ?? { launchedAt: iso(now) };
    const status = yield* provide(Intent.readStatus(intent.id));
    const final =
      Option.isSome(status) && status.value.id === intent.id && status.value.outcome !== "pending";
    if (watchdog.verdictWaitFrom !== undefined) {
      let next = intent;
      if (
        watchdog.acknowledgedAt === undefined &&
        Intent.acknowledgesHealth(intent, status, runningVersion)
      ) {
        yield* provide(
          Intent.withWriter((lease) => Intent.writeAck(intent.id, runningVersion, lease)),
        );
        next = yield* persist(
          { ...next, watchdog: { ...watchdog, acknowledgedAt: iso(now) } },
          now,
        );
      }
      if (final) yield* hold.accept;
      if (
        final ||
        (now >= (toMillis(watchdog.verdictWaitFrom) ?? now) + limits.verdictWaitMinutes * MINUTE &&
          (yield* accepting))
      )
        return yield* startResuming(next, Intent.resolveOutcome(next, status, runningVersion), now);
      return next;
    }
    if (watchdog.goAt !== undefined) {
      // Released: the watchdog closes T3 next. Held runs stay held until it gives up or goes silent.
      if (final)
        return yield* startResuming(
          intent,
          Intent.resolveOutcome(intent, status, runningVersion),
          now,
        );
      const statusAt =
        Option.isSome(status) && status.value.id === intent.id
          ? toMillis(status.value.updatedAt)
          : undefined;
      const progressAt = Math.max(toMillis(watchdog.goAt) ?? now, statusAt ?? 0);
      if (now < progressAt + limits.closeStallMinutes * MINUTE) return intent;
      // This server still runs, so T3 was not closed. The claim stops a late watchdog from
      // closing T3 once the held runs restart.
      const claim = yield* provide(
        Intent.withWriter((lease) => Intent.claimClose(intent.id, lease)),
      );
      yield* Effect.logWarning("safe update: the released watchdog did not close T3 Code", {
        intentId: intent.id,
        claim,
      });
      return yield* startResuming(
        intent,
        {
          result: "failed",
          detail:
            claim === "server"
              ? `The watchdog did not close T3 Code within ${limits.closeStallMinutes} min of its release; nothing was installed and held runs are released.`
              : `The watchdog claimed the close but did not close T3 Code or report progress for ${limits.closeStallMinutes} min; nothing was installed and held runs are released. Check that no watchdog is still running.`,
        },
        now,
      );
    }
    if (final)
      return yield* startResuming(
        intent,
        {
          result: "failed",
          detail: `The watchdog stopped before installing: ${status.value.message}`,
        },
        now,
      );
    if (Intent.rollbackProven(intent, status) && quiescent(intent, observation)) {
      const released = yield* provide(Intent.requireRollbackSafety(intent)).pipe(
        Effect.andThen(
          provide(
            Intent.withWriter((lease) =>
              Intent.writeGo(
                intent.id,
                iso(now),
                lease,
                // The same whole minute the status shows while the update saves.
                iso(Math.ceil((now + limits.installEstimateMinutes * MINUTE) / MINUTE) * MINUTE),
              ),
            ),
          ),
        ),
        Effect.result,
      );
      if (released._tag === "Success")
        return yield* persist({ ...intent, watchdog: { ...watchdog, goAt: iso(now) } }, now);
    }
    const handedAt = toMillis(watchdog.handedAt ?? watchdog.launchedAt) ?? now;
    // An intent saved before the hold cap existed counts it from the handoff.
    const holdEnded =
      now >= (toMillis(intent.holdUntil) ?? handedAt + limits.holdCapMinutes * MINUTE);
    if (holdEnded || now >= handedAt + limits.armTimeoutMinutes * MINUTE) {
      if ((yield* calledOffOrReleased(intent)) === "released")
        return yield* persist({ ...intent, watchdog: { ...watchdog, goAt: iso(now) } }, now);
      return yield* startResuming(
        intent,
        {
          result: "failed",
          detail: `${
            holdEnded
              ? `The update did not proceed within ${limits.holdCapMinutes} min of holding new runs; they are released and nothing was installed. `
              : ""
          }${
            Intent.rollbackProven(intent, status)
              ? `Threads did not stay at a safe point: ${busyList(intent, observation) || "thread state unreadable"}.`
              : `T3 could not confirm within ${limits.armTimeoutMinutes} min that it can go back to the old version.`
          }`,
        },
        now,
      );
    }
    return intent;
  });

  /**
   * How far a thread's continuation got: the run of the update's own message, or the turn restart
   * recovery continues. Recovery keeps a delegated task and stopped background work attached, so
   * it goes first (`due`: it still decides). Only its own message brings the issuer the result.
   */
  const continuationState = Effect.fn("SafeUpdateService.continuationState")(function* (
    intent: Intent.SafeUpdateIntent,
    threadId: ThreadId,
  ) {
    // Asked before the runs are read: once it is settled, the run it made is there.
    const due = yield* outbox.hasUnsettledRestartContinuation(threadId);
    const pausedAt = toMillis(intent.watchdog?.handedAt ?? intent.watchdog?.launchedAt) ?? 0;
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], {
      latestRunLimit: RECENT_RUNS,
    });
    const messageId = `${SAFE_UPDATE_MESSAGE_ID_PREFIX}${sendKey(intent, "continue", threadId)}`;
    const own = progressOf(runs.filter((run) => run.userMessageId === messageId));
    const recovery = due
      ? ("due" as const)
      : progressOf(
          runs.filter(
            (run) =>
              run.restartContinuationOfRunId !== undefined &&
              DateTime.toEpochMillis(run.requestedAt) >= pausedAt,
          ),
        );
    const states =
      threadId === intent.issuingThreadId && (recovery !== "due" || own !== "none")
        ? [own]
        : [own, recovery];
    return {
      state: PROGRESS.find((state) => states.includes(state)) ?? ("none" as const),
      recovered: recovery !== "none",
    };
  });

  const resume = Effect.fn("SafeUpdateService.resume")(function* (
    paused: Intent.SafeUpdateIntent,
    observation: Observation,
    now: number,
  ) {
    // Only threads that were working get a continuation; the issuer always hears the outcome.
    const intent: Intent.SafeUpdateIntent = {
      ...paused,
      threads: paused.threads.filter(
        (thread) =>
          thread.phase !== "paused" ||
          thread.threadId === paused.issuingThreadId ||
          !stoppedOrSettled(observation, thread.threadId),
      ),
    };
    const outcome = intent.outcome?.result ?? "unknown";
    const next: Array<Intent.InvolvedThread> = [];
    // Every wait below ends after `pickupMinutes`: the next update cannot start before this one ends.
    let open = false;
    for (const thread of intent.threads) {
      if (thread.phase !== "paused" && thread.phase !== "continued") {
        next.push(thread);
        continue;
      }
      const isIssuer = thread.threadId === intent.issuingThreadId;
      const attempts = thread.phase === "paused" ? 0 : (thread.continuationAttempts ?? 1);
      const waitingSince = toMillis(thread.continuationSentAt);
      const waited =
        waitingSince !== undefined && now >= waitingSince + limits.pickupMinutes * MINUTE;
      const { state, recovered } = yield* continuationState(intent, thread.threadId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("safe update: cannot read a paused thread's runs", {
            threadId: thread.threadId,
            cause,
          }).pipe(Effect.as({ state: "unreadable" as const, recovered: true })),
        ),
      );
      if (state === "started") {
        next.push({ ...thread, phase: "picked_up" });
        continue;
      }
      // Someone put the thread away, or took the continuation out of its queue, during the wait.
      if (state === "removed" || (attempts > 0 && stoppedOrSettled(observation, thread.threadId)))
        continue;
      if (state === "ended") {
        next.push({ ...thread, phase: "not_picked_up" });
        continue;
      }
      if (!waited && (state !== "none" || attempts > 0)) {
        open = true;
        next.push({ ...thread, continuationSentAt: iso(waitingSince ?? now) });
        continue;
      }
      // Nothing is sent while a continuation may exist, or it would run twice. Only the issuer
      // still gets its result, which does not ask it to continue then.
      const owesResult = isIssuer && attempts === 0 && state !== "waiting";
      if (state !== "none" && !owesResult) {
        next.push(state === "unreadable" ? { ...thread, phase: "not_picked_up" } : thread);
        continue;
      }
      if (attempts >= 2) {
        next.push({ ...thread, phase: "not_picked_up" });
        continue;
      }
      yield* send(
        intent,
        thread.threadId,
        "continue",
        Intent.continuationText(intent, thread.threadId, recovered),
        !isIssuer ? "updated" : outcome === "installed" ? "completed" : "failed",
      );
      open = true;
      next.push({
        ...thread,
        phase: "continued",
        continuationSentAt: iso(now),
        continuationAttempts: attempts + 1,
      });
    }
    let resumed: Intent.SafeUpdateIntent = { ...intent, threads: next };
    if (open) return yield* persist(resumed, now);
    const missing = next.filter((thread) => thread.phase === "not_picked_up");
    const waiting = next.filter(
      (thread) => thread.phase === "paused" || thread.phase === "continued",
    );
    const list = (some: ReadonlyArray<Intent.InvolvedThread>) =>
      some.map((thread) => `${thread.title} (${thread.threadId})`).join(", ");
    const queued = waiting.filter((thread) => thread.threadId !== intent.issuingThreadId);
    if (missing.length + queued.length > 0 && intent.issuingThreadId !== undefined)
      yield* send(
        resumed,
        intent.issuingThreadId,
        "alert-pickup",
        [
          `After the T3 Code update to ${intent.targetVersion} (${outcome.replace("_", " ")}):`,
          ...(missing.length === 0
            ? []
            : [
                `These threads did not start a run within ${limits.pickupMinutes} min of their continuation: ${list(missing)}. Check them and tell the user with t3_user_ping.`,
              ]),
          ...(queued.length === 0
            ? []
            : [
                `These threads still have their continuation queued behind other work; it starts by itself, so do not send another: ${list(queued)}.`,
              ]),
        ].join(" "),
        missing.length === 0 ? "updated" : "failed",
      );
    resumed = {
      ...resumed,
      phase:
        outcome === "installed" ? "done" : outcome === "rolled_back" ? "rolled_back" : "failed",
      pickup: {
        checkedAt: iso(now),
        pickedUp: next
          .filter((thread) => thread.phase === "picked_up")
          .map((thread) => thread.threadId),
        missing: missing.map((thread) => thread.threadId),
        ...(waiting.length === 0 ? {} : { waiting: waiting.map((thread) => thread.threadId) }),
      },
    };
    return yield* persist(resumed, now);
  });

  const step: SafeUpdateService["Service"]["step"] = journalLock
    .withPermits(1)(
      Effect.gen(function* () {
        const pending = yield* provide(Intent.readPending());
        if (Option.isNone(pending)) {
          yield* publishStatus(null, 0);
          return Option.none<Intent.UpdatePhase>();
        }
        let intent = pending.value;
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        // Until commands are accepted only the judged update's own wait goes on. Messages would be
        // refused, and this record, which a rollback keeps, would still say that they were sent.
        if (!(yield* accepting)) {
          const judged = yield* Ref.get(refusingFor);
          if (intent.phase !== "handed_to_watchdog" || judged !== intent.id) {
            yield* publishStatus(intent, now);
            return Option.some(intent.phase);
          }
        }
        // A postponement can release the hold and then fail to save, leaving quiescing on disk.
        // In that case even the first observation must come after reacquiring the hold.
        if (
          intent.phase === "quiescing" &&
          intent.ownerBoot === boot &&
          intent.endReason === undefined
        )
          yield* hold.hold;
        const observation = yield* observe;
        if (Intent.isPreHandoff(intent.phase) && intent.endReason !== undefined)
          intent = yield* cancel(intent, intent.endReason, now);
        else if (!Intent.isTerminal(intent.phase) && intent.ownerBoot !== boot)
          intent = yield* adopt(intent, now);
        // The watchdog arms while threads work; when it refuses, nobody waits for the save point.
        if (Intent.isPreHandoff(intent.phase)) {
          const status = yield* provide(Intent.readStatus(intent.id));
          if (
            Option.isSome(status) &&
            status.value.id === intent.id &&
            status.value.outcome !== "pending"
          )
            intent = yield* cancel(
              intent,
              `The update watchdog stopped: ${status.value.message}`,
              now,
            );
        }
        const before = intent.phase;
        switch (intent.phase) {
          case "queued":
            intent = yield* persist(
              {
                ...(yield* notifyRunning(
                  intent,
                  observation,
                  "eta_request",
                  Intent.etaRequestText(intent),
                )),
                phase: "collecting_eta",
                etaDeadline: iso(now + limits.etaReplyMinutes * MINUTE),
              },
              now,
            );
            break;
          case "collecting_eta":
            intent = yield* collect(intent, observation, now);
            break;
          case "aligned_wait":
            intent = yield* alignedWait(intent, observation, now);
            break;
          case "postponed":
            intent = yield* postponedWait(intent, observation, now);
            break;
          case "quiescing":
            intent = yield* quiesce(intent, observation, now);
            break;
          case "handed_to_watchdog":
            intent = yield* watch(intent, observation, now);
            break;
          case "resuming":
            intent = yield* resume(intent, observation, now);
            break;
        }
        // Entering quiescence holds new runs; judge it on a read taken after the hold.
        if (before !== "quiescing" && intent.phase === "quiescing")
          intent = yield* quiesce(intent, yield* observe, now);
        if (before !== "resuming" && intent.phase === "resuming")
          intent = yield* resume(intent, observation, now);
        if (Intent.isTerminal(intent.phase)) {
          const final = intent;
          yield* provide(Intent.withWriter((lease) => Intent.archive(final, lease)));
        }
        yield* publishStatus(intent, now);
        return Option.some(intent.phase);
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        isSafeUpdateError(cause) ? cause : failWith("Safe update step failed.", cause),
      ),
      Effect.withSpan("SafeUpdateService.step"),
    );

  const drive = Effect.gen(function* () {
    while (true) {
      const phase = yield* step.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("safe update: step failed; retrying", { cause }).pipe(
            Effect.as(Option.some<Intent.UpdatePhase>("queued")),
          ),
        ),
      );
      if (Option.isNone(phase) || Intent.isTerminal(phase.value)) return;
      yield* Effect.sleep(Duration.seconds(limits.pollSeconds));
    }
  }).pipe(Effect.ensuring(Ref.set(driving, false)));

  const ensureDriving =
    options?.drive === false
      ? Effect.void
      : Ref.getAndSet(driving, true).pipe(
          Effect.flatMap((already) =>
            already ? Effect.void : Effect.asVoid(Effect.forkIn(drive, scope)),
          ),
        );

  const enqueue: SafeUpdateService["Service"]["enqueue"] = Effect.fn("SafeUpdateService.enqueue")(
    function* (input) {
      if (host.platform !== "win32")
        return yield* failWith("t3_safe_update installs desktop builds on Windows hosts only.");
      // Checked once up front (cheap fail before hashing) and again under journalLock right before
      // the intent is recorded, so two concurrent enqueues cannot both pass.
      const ensureNoneInFlight = Effect.gen(function* () {
        const pending = yield* provide(Intent.readPending()).pipe(
          Effect.mapError((cause) =>
            failWith("An unreadable update record is pending; nothing was queued.", cause),
          ),
        );
        if (Option.isSome(pending) && !Intent.isTerminal(pending.value.phase))
          return yield* failWith(
            `Another T3 Code update (to ${pending.value.targetVersion}) is already ${pending.value.phase.replace("_", " ")}.`,
          );
      });
      yield* ensureNoneInFlight;
      if (!PLAIN_VERSION.test(input.targetVersion))
        return yield* failWith(`targetVersion "${input.targetVersion}" is not a plain version.`);
      const watchdogScript = Option.getOrUndefined(limits.watchdogScript);
      if (watchdogScript === undefined)
        return yield* failWith(
          "No update watchdog is configured (T3CODE_SAFE_UPDATE_WATCHDOG_SCRIPT, see the t3-safe-update skill); nothing was queued.",
        );
      if (!(yield* fs.exists(watchdogScript).pipe(Effect.orElseSucceed(() => false))))
        return yield* failWith(
          `The update watchdog ${watchdogScript} is missing; nothing was queued.`,
        );
      const installDir = input.installDir ?? Option.getOrUndefined(host.defaultInstallDir);
      if (installDir === undefined)
        return yield* failWith("Could not find the T3 Code install directory; pass installDir.");
      const exeName = (yield* fs
        .readDirectory(installDir)
        .pipe(Effect.orElseSucceed(() => []))).find(
        (name) => /^T3 Code.*\.exe$/i.test(name) && !/^Uninstall/i.test(name),
      );
      if (exeName === undefined) return yield* failWith(`No T3 Code executable in ${installDir}.`);
      const expected = input.sha256.trim().toLowerCase();
      const actual = yield* sha256(input.installerPath).pipe(
        Effect.mapError((cause) => failWith(`Cannot read ${input.installerPath}.`, cause)),
      );
      if (actual !== expected)
        return yield* failWith(
          `SHA-256 mismatch: expected ${input.sha256}, artifact is ${actual}. Nothing changed.`,
        );
      const artifactVersion = yield* host.fileVersion(input.installerPath);
      if (!Option.contains(artifactVersion, input.targetVersion))
        return yield* failWith(
          `The artifact does not identify itself as ${input.targetVersion} (file version ${Option.getOrElse(artifactVersion, () => "none")}).`,
        );
      const issuer =
        input.issuingThreadId === undefined
          ? null
          : yield* threads.getThreadShell(input.issuingThreadId);
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const intent: Intent.SafeUpdateIntent = {
        version: 2,
        id: `update-${now}-${NodeCrypto.randomBytes(3).toString("hex")}`,
        revision: 0,
        ownerBoot: boot,
        createdAt: iso(now),
        updatedAt: iso(now),
        ...(input.issuingThreadId === undefined ? {} : { issuingThreadId: input.issuingThreadId }),
        issuerTitle: issuer?.title ?? input.issuingThreadId ?? "T3 Code Settings",
        installerPath: input.installerPath,
        sha256: expected,
        targetVersion: input.targetVersion,
        fromVersion: runningVersion,
        installDir,
        phase: "queued",
        threads: issuer === null ? [] : [{ ...involve(issuer), notice: "eta_request" as const }],
      };
      yield* journalLock.withPermits(1)(
        Effect.gen(function* () {
          yield* ensureNoneInFlight;
          yield* provide(Intent.withWriter((lease) => Intent.record(intent, lease)));
          const launched = yield* launchWatchdog(intent, watchdogScript).pipe(Effect.result);
          if (launched._tag === "Failure") {
            const reason = `The update watchdog could not start: ${launched.failure.message}`;
            const final = yield* persist({ ...intent, phase: "cancelled", endReason: reason }, now);
            yield* provide(Intent.withWriter((lease) => Intent.archive(final, lease)));
            return yield* failWith(`${reason} Nothing was queued.`);
          }
          yield* persist({ ...intent, watchdog: { launchedAt: iso(now) } }, now);
        }),
      );
      yield* ensureDriving;
      return {
        intentId: intent.id,
        phase: intent.phase,
        message: `Update to ${input.targetVersion} queued. Every running thread, including ones with only live subagents or background jobs, is sent the ETA request as a visible message. Answer for this thread too with t3_update_eta { minutes, savePoint }, work to that save point (commit/push, stop background jobs and subagents) and end your turn. Nothing is interrupted; after the restart this thread is continued with the result.`,
      };
    },
    Effect.mapError((cause) =>
      isSafeUpdateError(cause) ? cause : failWith("Update preflight failed.", cause),
    ),
  );

  const reportEta: SafeUpdateService["Service"]["reportEta"] = Effect.fn(
    "SafeUpdateService.reportEta",
  )(
    function* (input) {
      if (!Number.isFinite(input.minutes) || input.minutes < 0)
        return yield* failWith("minutes must be zero or more.");
      return yield* journalLock.withPermits(1)(
        Effect.gen(function* () {
          const pending = yield* provide(Intent.readPending());
          if (Option.isNone(pending) || Intent.isTerminal(pending.value.phase))
            return yield* failWith("No T3 Code update is queued.");
          const intent = pending.value;
          if (!Intent.isPreHandoff(intent.phase))
            return yield* failWith(
              `The update to ${intent.targetVersion} is past its save point (${intent.phase.replace(/_/g, " ")}).`,
            );
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          const eta: Intent.EtaReport = {
            minutes: input.minutes,
            savePoint: input.savePoint,
            ready: input.ready ?? false,
            reportedAt: iso(now),
          };
          const known = intent.threads.some((thread) => thread.threadId === input.threadId);
          const joined = known ? undefined : yield* threads.getThreadShell(input.threadId);
          const saved = yield* persist(
            {
              ...intent,
              threads: [
                ...intent.threads.map((thread) =>
                  thread.threadId === input.threadId ? { ...thread, eta } : thread,
                ),
                ...(joined === undefined || joined === null ? [] : [{ ...involve(joined), eta }]),
              ],
            },
            now,
          );
          const targetAt = toMillis(saved.targetAt);
          return {
            intentId: saved.id,
            phase: saved.phase,
            savePointAt: saved.targetAt ?? null,
            message:
              targetAt === undefined
                ? `Recorded. The save-point time for all threads follows once every running thread has answered, by ${Intent.clock(toMillis(saved.etaDeadline) ?? now)} at the latest.`
                : `Recorded. The save point stays at ${Intent.clock(targetAt)}: reach it by then (commit/push, stop background jobs and subagents, end your turn).`,
          };
        }),
      );
    },
    Effect.mapError((cause) =>
      isSafeUpdateError(cause) ? cause : failWith("Could not record the ETA.", cause),
    ),
  );

  const consumePending: SafeUpdateService["Service"]["consumePending"] = provide(
    Intent.readPending(),
  ).pipe(
    Effect.flatMap((pending) =>
      Effect.gen(function* () {
        const record = Option.getOrUndefined(pending);
        if (!(yield* accepting)) yield* Ref.update(recoveryAck, (current) => current ?? { record });
        if (record !== undefined && !Intent.isTerminal(record.phase)) yield* ensureDriving;
      }),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("safe update: cannot read the pending update", { cause }),
    ),
  );

  // Looks at the files itself instead of waiting for `step`, so an update that cannot be driven
  // (an unreadable intent, a locked journal) still opens T3. It ends with the watchdog's result, the
  // claim or enough failed tries; while a live watchdog holds the claim it ends with that watchdog.
  // It does not read the intent again: an open file makes a save of it fail on Windows.
  const acceptAfterVerdict = Effect.fn("SafeUpdateService.acceptAfterVerdict")(function* (
    intent: Intent.SafeUpdateIntent | undefined,
    namedId: string | undefined,
    recordMissing: boolean,
    journalId: string | undefined,
  ) {
    let id = namedId;
    // Neither elapsed wall time nor another journal entry identifies an unreadable lock.
    // Give identity recovery its own active polling budget, independent of the named verdict.
    for (let attempt = 0; id === undefined && attempt < longestWindow; attempt++) {
      yield* Effect.sleep(Duration.seconds(1));
      id = Option.getOrUndefined(yield* provide(Intent.readLockedId()));
    }
    // At the bound still respect a known journal's rollback claim, even with no readable lock.
    if (id === undefined && journalId !== undefined) id = journalId;
    if (id === undefined) {
      yield* Effect.logWarning(
        "safe update: lock remained unidentified; admitting after the recovery limit",
      );
      return yield* hold.accept;
    }
    yield* Ref.set(refusingFor, id);
    for (let look = 1; ; look++) {
      const reason = yield* whyRefusing(intent, id, recordMissing);
      if (reason === null) return yield* hold.accept;
      // About once a minute, so that the log shows what a T3 that stays closed is waiting for.
      if (look % 60 === 0)
        yield* Effect.logInfo("safe update: still refusing commands", { intentId: id, reason });
      yield* Effect.sleep(Duration.seconds(1));
    }
  });
  /**
   * The watchdog decides, not the record: the old server may have given up on it too early.
   * Undefined when its status cannot be read, which says nothing. It also says `installing` while it
   * rolls back: a new version that somebody opens then runs on a database that is being replaced.
   */
  const judgesThisVersion = (id: string) =>
    provide(Intent.readStatus(id)).pipe(
      Effect.map((status) =>
        Option.isNone(status) || status.value.id !== id
          ? undefined
          : status.value.outcome === "pending" &&
            (status.value.phase === "health_check" || status.value.phase === "installing") &&
            status.value.targetVersion === runningVersion,
      ),
    );
  const holdForVerdict: SafeUpdateService["Service"]["holdForVerdict"] = Effect.gen(function* () {
    const pending = yield* provide(Intent.readPending()).pipe(Effect.option);
    const record = Option.getOrUndefined(Option.flatten(pending));
    const lockedId = Option.getOrUndefined(yield* provide(Intent.readLockedId()));
    const unidentified =
      lockedId === undefined &&
      (yield* readLock(DateTime.toEpochMillis(yield* DateTime.now))).locked;
    const namedId = unidentified ? undefined : (lockedId ?? record?.id);
    const judges = namedId === undefined ? undefined : yield* judgesThisVersion(namedId);
    // A live watchdog whose update cannot be seen may be judging this version, unless its record
    // names another one. Opening without a claim would let its rollback erase what T3 accepts now.
    const unseen =
      judges === undefined &&
      !(record !== undefined && record.id === namedId && record.targetVersion !== runningVersion) &&
      ((yield* readLock(DateTime.toEpochMillis(yield* DateTime.now))).fresh ||
        (namedId !== undefined && (yield* provide(Intent.watchdogState(namedId))) === "live"));
    const judged = unidentified || judges === true || unseen;
    const recordMissing = Option.isSome(pending) && Option.isNone(pending.value);
    if (!judged && recordMissing) return false;
    const intent = judged ? undefined : record;
    const id = intent?.id ?? namedId;
    const reason = unidentified
      ? "unreadable update lock"
      : yield* whyRefusing(intent, id, recordMissing);
    if (reason === null) return false;
    yield* Ref.set(refusingFor, id);
    yield* Effect.logInfo("safe update: refusing commands until the watchdog confirms the update", {
      intentId: id,
      reason,
    });
    yield* hold.refuse;
    yield* Effect.forkIn(acceptAfterVerdict(intent, id, recordMissing, record?.id), scope);
    return true;
  });

  const readyBuild = Option.match(limits.readyUpdateDir, {
    onNone: () => Effect.succeed(Option.none<ReadyBuild.ReadyBuild>()),
    onSome: (dir) =>
      ReadyBuild.readReadyBuild({ dir, runningVersion }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      ),
  });
  const installReady: SafeUpdateService["Service"]["installReady"] = readyBuild.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            failWith("No ready build is waiting; build one and write its ready-update.json first."),
          ),
        onSome: (ready) =>
          enqueue({
            installerPath: ready.installerPath,
            sha256: ready.sha256,
            targetVersion: ready.version,
          }).pipe(Effect.map((queued) => ({ ...queued, targetVersion: ready.version }))),
      }),
    ),
  );

  return SafeUpdateService.of({
    enqueue,
    readyBuild,
    installReady,
    reportEta,
    step,
    consumePending,
    holdForVerdict,
    awaitVerdict: hold.awaitAccepting,
    admitCommand: hold.admit,
    statusChanges: SubscriptionRef.changes(statusRef),
    failureChanges: SubscriptionRef.changes(failureRef),
  });
});

export const layer = Layer.effect(SafeUpdateService, make());

const powershell = (script: string, env: Record<string, string>) =>
  ChildProcess.make("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env,
    extendEnv: true,
    stdin: "ignore",
    windowsHide: true,
  });

export const hostLayer = Layer.effect(
  SafeUpdateHost,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const platform = yield* HostProcess.Platform;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const fromExec = /^T3 Code/i.test(path.basename(process.execPath))
      ? Option.some(path.dirname(process.execPath))
      : Option.none<string>();
    const programs = Option.map(
      yield* Config.String("LOCALAPPDATA").pipe(Config.option),
      (localAppData) => path.join(localAppData, "Programs", "t3code"),
    );
    const defaultInstallDir = Option.isSome(fromExec)
      ? fromExec
      : Option.isSome(programs) &&
          (yield* fs.exists(programs.value).pipe(Effect.orElseSucceed(() => false)))
        ? programs
        : Option.none<string>();
    return SafeUpdateHost.of({
      platform,
      defaultInstallDir,
      fileVersion: Effect.fn("SafeUpdateHost.fileVersion")((file: string) =>
        spawner
          .string(
            powershell("(Get-Item -LiteralPath $env:T3_SAFE_UPDATE_FILE).VersionInfo.FileVersion", {
              T3_SAFE_UPDATE_FILE: file,
            }),
          )
          .pipe(
            Effect.map((output) => Option.some(output.trim()).pipe(Option.filter((v) => v !== ""))),
            Effect.orElseSucceed(() => Option.none<string>()),
          ),
      ),
      isElevated: spawner
        .string(
          powershell(
            "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
            {},
          ),
        )
        .pipe(
          Effect.map((output) => output.trim().toLowerCase() === "true"),
          // Unknown reads as not elevated: the old Limited task, as before.
          Effect.orElseSucceed(() => false),
        ),
      // A Scheduled Task runs outside T3's process tree, so it survives T3 quitting. It runs in the
      // user's session (the watchdog relaunches T3 there) under a headless conhost: no window.
      launchWatchdog: Effect.fn("SafeUpdateHost.launchWatchdog")((input: WatchdogLaunch) =>
        spawner
          .string(
            powershell(
              [
                "$ErrorActionPreference = 'Stop'",
                "$arg = '--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $env:T3_WATCHDOG_SCRIPT + '\" -PlanFile \"' + $env:T3_WATCHDOG_PLAN + '\" -WatchdogScript \"' + $env:T3_WATCHDOG_TARGET + '\"'",
                "$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arg",
                "$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes ([int]$env:T3_WATCHDOG_LIMIT_MINUTES))",
                // Limited cannot see or close an elevated T3, so an elevated server asks for Highest.
                // A normal server keeps the default (Limited) registration it always used.
                "if ($env:T3_WATCHDOG_RUN_LEVEL -eq 'Highest') { $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Highest; Register-ScheduledTask -TaskName $env:T3_WATCHDOG_TASK -Action $action -Settings $settings -Principal $principal -Force | Out-Null } else { Register-ScheduledTask -TaskName $env:T3_WATCHDOG_TASK -Action $action -Settings $settings -Force | Out-Null }",
                "Start-ScheduledTask -TaskName $env:T3_WATCHDOG_TASK",
              ].join("; "),
              {
                T3_WATCHDOG_SCRIPT: input.scriptFile,
                T3_WATCHDOG_PLAN: input.planFile,
                T3_WATCHDOG_TARGET: input.watchdogScript,
                T3_WATCHDOG_TASK: input.taskName,
                T3_WATCHDOG_RUN_LEVEL: input.runLevel,
                T3_WATCHDOG_LIMIT_MINUTES: String(input.timeLimitMinutes),
              },
            ),
          )
          .pipe(
            Effect.asVoid,
            Effect.mapError((cause) =>
              failWith("Could not register the update watchdog task.", cause),
            ),
          ),
      ),
    });
  }),
);
