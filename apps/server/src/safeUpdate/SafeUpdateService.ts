// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";
import * as NodeCrypto from "node:crypto";

import { CommandId, MessageId, RunId, type ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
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
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Config from "effect/Config";

import * as ServerConfig from "../config.ts";
import packageJson from "../../package.json" with { type: "json" };
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Intent from "./SafeUpdateIntent.ts";

const QUIESCE_POLL = Duration.seconds(5);
const STATUS_POLL = Duration.seconds(2);
/** The watchdog's own health-check window; the booted server waits a little longer for its verdict. */
const ACK_TIMEOUT_SECONDS = 180;
const STATUS_WAIT = Duration.seconds(ACK_TIMEOUT_SECONDS + 60);
const isRunId = Schema.is(RunId);
const decodeRunId = Schema.decodeUnknownEffect(RunId);
const decodeFrozenCommand = Schema.decodeEffect(Intent.FrozenCommand, {
  onExcessProperty: "error",
});
const encodeStatus = Schema.encodeEffect(Schema.fromJsonString(Intent.WatchdogStatus));
const isSafeUpdateError = Schema.is(Intent.SafeUpdateError);

export interface SafeUpdateStartInput {
  readonly issuingThreadId?: ThreadId;
  readonly installerPath: string;
  readonly sha256: string;
  readonly targetVersion: string;
  readonly installDir?: string;
  readonly quiesceTimeoutSeconds?: number;
}

/** Windows-only effects, behind a seam so the flow is testable anywhere. */
export class SafeUpdateHost extends Context.Service<
  SafeUpdateHost,
  {
    readonly platform: NodeJS.Platform;
    readonly defaultInstallDir: Option.Option<string>;
    readonly fileVersion: (file: string) => Effect.Effect<Option.Option<string>>;
    readonly launchWatchdog: (input: {
      readonly taskName: string;
      readonly scriptFile: string;
      readonly planFile: string;
    }) => Effect.Effect<void, Intent.SafeUpdateError>;
  }
>()("t3/safeUpdate/SafeUpdateService/SafeUpdateHost") {}

export class SafeUpdateService extends Context.Service<
  SafeUpdateService,
  {
    readonly start: (input: SafeUpdateStartInput) => Effect.Effect<
      {
        readonly intentId: string;
        readonly pausedThreads: ReadonlyArray<Intent.PausedThread>;
        readonly message: string;
      },
      Intent.SafeUpdateError
    >;
    readonly prepareQuiescence: (
      intent: Intent.SafeUpdateIntent,
      timeout: Duration.Duration,
    ) => Effect.Effect<Intent.SafeUpdateIntent, Intent.SafeUpdateError>;
    readonly consumePending: Effect.Effect<
      Option.Option<Intent.SafeUpdateOutcome>,
      Intent.SafeUpdateError
    >;
  }
>()("t3/safeUpdate/SafeUpdateService") {}

const failWith = (reason: string, cause?: unknown) =>
  new Intent.SafeUpdateError(cause === undefined ? { reason } : { reason, cause });

export const make = Effect.fn("SafeUpdateService.make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const host = yield* SafeUpdateHost;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const runningVersion = packageJson.version;
  const journalLock = yield* Semaphore.make(1);
  const services = yield* Effect.context<
    ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
  >();
  const provide = <A, E>(
    effect: Effect.Effect<A, E, ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path>,
  ) => Effect.provide(effect, services);

  const sha256 = (file: string) =>
    fs.stream(file).pipe(
      Stream.runFold(
        () => NodeCrypto.createHash("sha256"),
        (hash, chunk) => hash.update(chunk),
      ),
      Effect.map((hash) => hash.digest("hex")),
    );

  const liveShells = Effect.gen(function* () {
    const index = yield* threads.listActiveShellIndex();
    const ids = index.map((entry) => entry.id);
    const snapshot = (yield* threads.getShellSnapshot({ threadIds: ids })).threads;
    const confirming = yield* threads.listActiveShellIndex();
    const keys = (entries: ReadonlyArray<{ readonly id: ThreadId; readonly projectId: unknown }>) =>
      entries
        .map((entry) => [entry.id, entry.projectId] as const)
        .sort((a, b) => a[0].localeCompare(b[0]));
    if (
      new Set(ids).size !== ids.length ||
      new Set(snapshot.map((s) => s.id)).size !== snapshot.length ||
      !NodeUtil.isDeepStrictEqual(keys(index), keys(snapshot)) ||
      !NodeUtil.isDeepStrictEqual(keys(index), keys(confirming)) ||
      snapshot.some(
        (s) =>
          typeof s.projectId !== "string" ||
          (s.activeRunId !== null && !isRunId(s.activeRunId)) ||
          s.pendingRuntimeRequest === undefined,
      )
    )
      return yield* failWith("Authoritative snapshot is unknown or changed.");
    return snapshot;
  });

  const prepareOwned = Effect.fn("SafeUpdateService.prepareQuiescence")(
    function* (
      initial: Intent.SafeUpdateIntent,
      timeout: Duration.Duration,
      lease: Intent.WriterLease,
    ) {
      let intent: Intent.SafeUpdateIntent = { ...initial, stage: "preparing" };
      yield* provide(Intent.record(intent, lease));
      const deadline = (yield* DateTime.now).pipe(DateTime.addDuration(timeout));
      while (true) {
        const observed = yield* liveShells;
        const issuer = observed.find((s) => s.id === intent.issuingThreadId);
        if (
          (intent.issuingThreadId !== undefined && issuer === undefined) ||
          (issuer && (issuer.activeRunId !== null || issuer.pendingRuntimeRequest !== null))
        )
          return yield* failWith("Active issuer cannot prepare quiescence.");
        if (
          intent.observations !== undefined &&
          observed.some((s) => {
            const original = intent.observations!.find((o) => o.threadId === s.id);
            return (
              original === undefined ||
              original.projectId !== s.projectId ||
              (s.activeRunId !== null && original.runId !== s.activeRunId)
            );
          })
        )
          return yield* failWith("Original observed run set changed.");
        const state = Intent.quiesceState(observed);
        if (intent.observations === undefined) {
          intent = Object.assign({}, intent, {
            observations: observed.map((s) => ({
              threadId: s.id,
              projectId: s.projectId,
              runId: s.activeRunId,
            })),
          });
          intent = yield* provide(Intent.save(intent, lease));
        }
        if (state.awaitingApproval.length === 0 && state.running.length === 0) {
          intent = Object.assign({}, intent, {
            stage: "quiescent" as const,
            quiescedAt: DateTime.formatIso(yield* DateTime.now),
          });
          intent = yield* provide(Intent.save(intent, lease));
          return intent;
        }
        if (DateTime.isGreaterThanOrEqualTo(yield* DateTime.now, deadline)) {
          if (state.awaitingApproval.length > 0)
            return yield* failWith("Not updating: waiting on approval.");
          // Record the entire interrupt set before the first external effect.
          intent = Object.assign({}, intent, {
            pausedThreads: state.running.map((shell) => ({
              threadId: shell.id,
              title: shell.title,
              phase: "interrupt_pending" as const,
            })),
          });
          intent = yield* provide(Intent.save(intent, lease));
          for (const shell of state.running) {
            const refreshed = yield* liveShells;
            if (
              refreshed.some((s) => {
                const original = intent.observations!.find((o) => o.threadId === s.id);
                return (
                  original === undefined ||
                  original.projectId !== s.projectId ||
                  (s.activeRunId !== null && original.runId !== s.activeRunId) ||
                  s.pendingRuntimeRequest !== null
                );
              })
            )
              return yield* failWith("Original run set changed before interrupt.");
            const current = refreshed.find((s) => s.id === shell.id);
            if (
              !current ||
              current.projectId !== shell.projectId ||
              current.pendingRuntimeRequest !== null ||
              (current.activeRunId !== null && current.activeRunId !== shell.activeRunId)
            )
              return yield* failWith("Original interrupt run changed; recovery retained.");
            if (current.activeRunId === null) continue;
            const interruption = yield* threads.interruptThread({
              runId: yield* decodeRunId(shell.activeRunId),
              projectId: shell.projectId,
              commandId: CommandId.make(`command:safe-update:${intent.id}:pause:${shell.id}`),
              threadId: shell.id,
              reason: "Paused for a T3 Code update; resumes after restart.",
            });
            intent = Object.assign({}, intent, {
              pausedThreads: intent.pausedThreads.map((entry) =>
                entry.threadId === shell.id
                  ? { ...entry, phase: "interrupted" as const, interruptResult: interruption.type }
                  : entry,
              ),
            });
            intent = yield* provide(Intent.save(intent, lease));
          }
          // An interrupt request is not proof that the provider stopped.
          const after = Intent.quiesceState(yield* liveShells);
          if (after.running.length > 0 || after.awaitingApproval.length > 0) {
            return yield* failWith("Interrupts requested; authoritative quiescence is not proven.");
          }
          intent = Object.assign({}, intent, {
            stage: "quiescent" as const,
            quiescedAt: DateTime.formatIso(yield* DateTime.now),
          });
          intent = yield* provide(Intent.save(intent, lease));
          return intent;
        }
        yield* Effect.sleep(QUIESCE_POLL);
      }
    },
    Effect.mapError((cause) =>
      isSafeUpdateError(cause)
        ? cause
        : failWith("Could not prepare quiescence; recovery intent retained.", cause),
    ),
  );

  const prepareQuiescence = (initial: Intent.SafeUpdateIntent, timeout: Duration.Duration) =>
    Intent.withWriter((lease) => prepareOwned(initial, timeout, lease)).pipe(
      Effect.provide(services),
      journalLock.withPermits(1),
    );

  const continueThread = Effect.fn("SafeUpdateService.continueThread")(function* (
    command: Intent.FrozenCommand,
  ) {
    const received = yield* threads.hasReceipt(command.commandId);
    const shell = yield* threads.getThreadShell(command.threadId);
    if (
      shell === null ||
      shell.deletedAt !== null ||
      shell.pendingRuntimeRequest !== null ||
      (shell.activeRunId !== null && !isRunId(shell.activeRunId)) ||
      (!received && shell.activeRunId !== null)
    )
      return yield* failWith("Continuation target is unavailable or active; recovery retained.");
    // Receipt presence is a replay hint only. Acknowledgement requires dispatch returning.
    yield* threads.dispatch(command);
  });

  const start: SafeUpdateService["Service"]["start"] = Effect.fn("SafeUpdateService.start")(
    function* (input) {
      if (host.platform !== "win32") {
        return yield* failWith("t3_safe_update installs desktop builds on Windows hosts only.");
      }
      const pendingIntent = yield* provide(Intent.readPending());
      if (Option.isSome(pendingIntent) && !Intent.isClientIntent(pendingIntent.value)) {
        return yield* failWith("Another T3 Code update is already pending.");
      }

      // Preflight
      const installDir = input.installDir ?? Option.getOrUndefined(host.defaultInstallDir);
      if (installDir === undefined) {
        return yield* failWith("Could not find the T3 Code install directory; pass installDir.");
      }
      const exeName = (yield* fs
        .readDirectory(installDir)
        .pipe(Effect.orElseSucceed(() => []))).find(
        (name) => /^T3 Code.*\.exe$/i.test(name) && !/^Uninstall/i.test(name),
      );
      if (exeName === undefined) {
        return yield* failWith(`No T3 Code executable in ${installDir}.`);
      }
      const actualSha = yield* sha256(input.installerPath).pipe(
        Effect.mapError((cause) => failWith(`Cannot read ${input.installerPath}.`, cause)),
      );
      if (actualSha !== input.sha256.trim().toLowerCase()) {
        return yield* failWith(
          `SHA-256 mismatch: expected ${input.sha256}, artifact is ${actualSha}. Nothing changed.`,
        );
      }
      const artifactVersion = yield* host.fileVersion(input.installerPath);
      const versionMatches = Option.contains(artifactVersion, input.targetVersion);
      if (!versionMatches) {
        return yield* failWith(
          `The artifact does not identify itself as ${input.targetVersion} (file version ${Option.getOrElse(artifactVersion, () => "none")}).`,
        );
      }
      return yield* Intent.requireRollbackSafety;
    },
    Effect.mapError((cause) =>
      isSafeUpdateError(cause) ? cause : failWith("Update preflight failed.", cause),
    ),
  );

  const awaitWatchdogVerdict = Effect.fn("SafeUpdateService.awaitWatchdogVerdict")(function* (
    intent: Intent.SafeUpdateIntent,
    lease: Intent.WriterLease,
  ) {
    let acked = false;
    const deadline = (yield* DateTime.now).pipe(DateTime.addDuration(STATUS_WAIT));
    while (true) {
      const status = yield* provide(Intent.readStatus(intent.id));
      if (Option.isSome(status) && status.value.outcome !== "pending") return status;
      if (!acked && Intent.acknowledgesHealth(intent, status, runningVersion)) {
        yield* provide(Intent.writeAck(intent.id, runningVersion, lease));
        acked = true;
      }
      if (DateTime.isGreaterThanOrEqualTo(yield* DateTime.now, deadline)) return status;
      yield* Effect.sleep(STATUS_POLL);
    }
  });

  const consumePending: SafeUpdateService["Service"]["consumePending"] = Intent.withWriter(
    (lease) =>
      Effect.gen(function* () {
        const pending = yield* provide(Intent.readPending());
        if (Option.isNone(pending)) return Option.none();
        const intent = pending.value;
        const observedNow = yield* liveShells;
        if (observedNow.some((s) => s.pendingRuntimeRequest !== null))
          return yield* failWith("Recovery is blocked by an approval.");
        if (
          intent.frozenRecovery === undefined &&
          (intent.recoveryOutcome !== undefined ||
            intent.issuerPhase !== undefined ||
            intent.issuerAcknowledged === true ||
            intent.pausedThreads.some(
              (s) => s.phase === "dispatch_pending" || s.phase === "acknowledged",
            ))
        )
          return yield* failWith("Legacy attempted recovery has no supported frozen envelope.");
        const recipients = [
          ...intent.pausedThreads.map((s) => s.threadId),
          ...(intent.issuingThreadId === undefined ? [] : [intent.issuingThreadId]),
        ];
        if (new Set(recipients).size !== recipients.length)
          return yield* failWith("Issuer/paused recipient collision; recovery retained.");
        let journal = intent;
        if (journal.frozenRecovery === undefined) {
          const observations = observedNow;
          const unarmed = intent.stage === "preparing" || intent.stage === "quiescent";
          const status =
            intent.method === "installer" && !unarmed
              ? yield* awaitWatchdogVerdict(intent, lease)
              : Option.none<Intent.WatchdogStatus>();
          const result = Intent.resolveOutcome(intent, status, runningVersion);
          const commands: Intent.FrozenCommand[] = [];
          for (const threadId of recipients) {
            const shell = yield* threads.getThreadShell(threadId);
            if (
              shell === null ||
              shell.deletedAt !== null ||
              shell.pendingRuntimeRequest !== null ||
              shell.activeRunId !== null
            )
              return yield* failWith("Recovery target unavailable or active before freezing.");
            const issuer = threadId === intent.issuingThreadId;
            const text = issuer
              ? Intent.issuerContinuationText(intent, result)
              : Intent.pausedContinuationText(intent, result);
            const command = yield* decodeFrozenCommand({
              type: "message.dispatch",
              commandId: CommandId.make(`command:safe-update:${intent.id}:${threadId}`),
              threadId,
              messageId: MessageId.make(`message:safe-update:${intent.id}:${threadId}`),
              text,
              notification: {
                source: { kind: "system" },
                outcome: "updated",
                summary: issuer
                  ? `Update to ${intent.targetVersion}: ${result.outcome}`
                  : "Update continuation requested",
                detail: text,
              },
              attachments: [],
              modelSelection: shell.modelSelection,
              dispatchMode: { type: "start_immediately" },
              createdBy: "agent",
              creationSource: "server",
            });
            commands.push(command);
          }
          journal = {
            ...intent,
            stage: "recovering",
            recoveryOutcome: result.outcome,
            observations:
              intent.observations ??
              observations.map((s) => ({
                threadId: s.id,
                projectId: s.projectId,
                runId: s.activeRunId,
              })),
            frozenRecovery: {
              version: 1,
              ...result,
              basis: {
                runningVersion,
                status: Option.isSome(status) ? yield* encodeStatus(status.value) : null,
                stage: intent.stage ?? null,
              },
              commands,
            },
          };
          journal = yield* provide(Intent.save(journal, lease));
        }
        const frozen = journal.frozenRecovery!;
        if (
          frozen.commands.length !== recipients.length ||
          new Set(frozen.commands.map((c) => c.threadId)).size !== recipients.length ||
          frozen.commands.some(
            (c) =>
              !recipients.includes(c.threadId) ||
              c.commandId !== `command:safe-update:${intent.id}:${c.threadId}` ||
              c.messageId !== `message:safe-update:${intent.id}:${c.threadId}`,
          )
        )
          return yield* failWith("Unsupported frozen recipient identity.");
        for (const paused of journal.pausedThreads) {
          if (paused.phase === "acknowledged") continue;
          // Wait for uncertain/partial interrupts to settle; never start over live work.
          const shell = yield* threads.getThreadShell(paused.threadId);
          const accepted = yield* threads.hasReceipt(
            CommandId.make(`command:safe-update:${intent.id}:${paused.threadId}`),
          );
          if (
            !accepted &&
            (shell === null || shell.activeRunId !== null || shell.pendingRuntimeRequest !== null)
          ) {
            return yield* failWith(
              "Interrupted thread is not quiescent; continuation remains recoverable.",
            );
          }
          journal = Object.assign({}, journal, {
            pausedThreads: journal.pausedThreads.map((entry) =>
              entry.threadId === paused.threadId
                ? { ...entry, phase: "dispatch_pending" as const }
                : entry,
            ),
          });
          journal = yield* provide(Intent.save(journal, lease));
          yield* continueThread(frozen.commands.find((c) => c.threadId === paused.threadId)!);
          journal = Object.assign({}, journal, {
            pausedThreads: journal.pausedThreads.map((entry) =>
              entry.threadId === paused.threadId
                ? { ...entry, phase: "acknowledged" as const }
                : entry,
            ),
          });
          journal = yield* provide(Intent.save(journal, lease));
        }
        const issuer = journal.issuingThreadId;
        if (issuer !== undefined && journal.issuerAcknowledged !== true) {
          journal = { ...journal, issuerPhase: "dispatch_pending" };
          journal = yield* provide(Intent.save(journal, lease));
          yield* continueThread(frozen.commands.find((c) => c.threadId === issuer)!);
          journal = { ...journal, issuerAcknowledged: true, issuerPhase: "acknowledged" };
          journal = yield* provide(Intent.save(journal, lease));
        }
        yield* provide(Intent.complete(journal, lease));
        return Option.some(frozen.outcome);
      }),
  ).pipe(
    Effect.provide(services),
    Effect.mapError((cause) =>
      isSafeUpdateError(cause)
        ? cause
        : failWith("Could not recover continuations; journal retained.", cause),
    ),
    journalLock.withPermits(1),
    Effect.withSpan("SafeUpdateService.consumePending"),
  );

  return SafeUpdateService.of({ start, prepareQuiescence, consumePending });
});

export const layer = Layer.effect(SafeUpdateService, make());

const powershell = (script: string, env: Record<string, string>) =>
  ChildProcess.make("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env,
    extendEnv: true,
    stdin: "ignore",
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
      // A Scheduled Task runs outside T3's process tree, so it survives T3 quitting.
      launchWatchdog: Effect.fn("SafeUpdateHost.launchWatchdog")(
        (input: {
          readonly taskName: string;
          readonly scriptFile: string;
          readonly planFile: string;
        }) =>
          spawner
            .string(
              powershell(
                [
                  "$ErrorActionPreference = 'Stop'",
                  "$arg = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $env:T3_WATCHDOG_SCRIPT + '\" -PlanFile \"' + $env:T3_WATCHDOG_PLAN + '\"'",
                  "$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg",
                  "$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)",
                  "Register-ScheduledTask -TaskName $env:T3_WATCHDOG_TASK -Action $action -Settings $settings -Force | Out-Null",
                  "Start-ScheduledTask -TaskName $env:T3_WATCHDOG_TASK",
                ].join("; "),
                {
                  T3_WATCHDOG_SCRIPT: input.scriptFile,
                  T3_WATCHDOG_PLAN: input.planFile,
                  T3_WATCHDOG_TASK: input.taskName,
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
