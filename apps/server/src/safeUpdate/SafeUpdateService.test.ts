// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerConfig from "../config.ts";
import * as DispatchHold from "../orchestration-v2/DispatchHold.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as SafeUpdateConfig from "./SafeUpdateConfig.ts";
import * as Intent from "./SafeUpdateIntent.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";
import { describe, expect, it } from "@effect/vitest";
import type {
  OrchestrationV2Run,
  OrchestrationV2ServerCommand,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { CommandId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

const ISSUER = ThreadId.make("issuer");
const A = ThreadId.make("thread-a");
const B = ThreadId.make("thread-b");
const C = ThreadId.make("thread-c");
const PROJECT = ProjectId.make("project");
const TARGET = "9.9.9";
const FROM = "9.9.8";
const MINUTE = 60_000;
const limits = SafeUpdateConfig.defaults;
/** From the launch of the new T3 until its watchdog can no longer start a rollback. */
const ROLLBACK_WINDOW_SECONDS = limits.ackTimeoutSeconds + 240;
/** While the watchdog's status could never be read: the longest it may wait, plus the same. */
const UNKNOWN_WINDOW_SECONDS = 1200 + 240;

/** Windows PowerShell and its file sharing exist only there. */
const WINDOWS = HostProcess.Platform.defaultValue() === "win32";

/** Claims a rollback the way t3-update-watchdog.ps1 does: whoever creates the file wins. */
const CLAIM_PS1 = `
$held = @()
while ($file = [Console]::In.ReadLine()) {
  try {
    $stream = [IO.File]::Open($file, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
    $bytes = [Text.Encoding]::UTF8.GetBytes('{"by":"watchdog"}')
    $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true); $held += $stream
    [Console]::Out.WriteLine('won')
  } catch { [Console]::Out.WriteLine('lost') }
}
`;
/** A paused watchdog: a real process that keeps every claim it won open until it dies. */
const pausedWatchdog = Effect.acquireRelease(
  Effect.sync(() => {
    const child = NodeChildProcess.spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", CLAIM_PS1],
      { stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
    );
    return {
      claim: (file: string) =>
        Effect.callback<boolean>((resume) => {
          child.stdout.once("data", (answer) =>
            resume(Effect.succeed(String(answer).startsWith("won"))),
          );
          child.stdin.write(`${file}\n`);
        }),
      die: Effect.callback<void>((resume) => {
        if (child.exitCode !== null || child.signalCode !== null) return resume(Effect.void);
        child.once("exit", () => resume(Effect.void));
        child.kill();
      }),
    };
  }),
  ({ die }) => die,
);

/** The test clock runs on by itself, for a loop that also waits for real files at every look. */
const whileClockRuns = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    effect,
    Effect.forever(TestClock.adjust(Duration.seconds(1)).pipe(Effect.andThen(Effect.yieldNow))),
  );

function shell(
  id: ThreadId,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id,
    projectId: PROJECT,
    title: `Title ${id}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestVisibleMessage: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    lastVisitedAt: null,
    deletedAt: null,
    branch: null,
    linkedPullRequest: null,
    status: "idle",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunId: null,
    latestRunHumanAuthored: true,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    latestUserMessageAt: null,
    createdAt: DateTime.makeUnsafe(0),
    updatedAt: DateTime.makeUnsafe(0),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    ...overrides,
  };
}
const running = (id: ThreadId) => shell(id, { activeRunId: RunId.make(`run-${id}`) });
const idle = (id: ThreadId) => shell(id);

type Message = Extract<OrchestrationV2ServerCommand, { readonly type: "message.dispatch" }>;
const kindOf = (message: Message) => message.commandId.split(":")[3];

const harness = Effect.fn("test.safeUpdateHarness")(function* (
  initial: ReadonlyArray<OrchestrationV2ThreadShell>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-safe-update-" });
  const installDir = path.join(baseDir, "install");
  yield* fs.makeDirectory(installDir, { recursive: true });
  yield* fs.writeFileString(path.join(installDir, "T3 Code.exe"), "app");
  const installerPath = path.join(baseDir, "T3-Code-9.9.9-x64.exe");
  yield* fs.writeFileString(installerPath, "installer");
  const sha256 = NodeCrypto.createHash("sha256").update("installer").digest("hex");
  const watchdogScript = path.join(baseDir, "t3-update-watchdog.ps1");
  yield* fs.writeFileString(watchdogScript, "# the skill's watchdog");

  const shells = new Map(initial.map((entry) => [entry.id, entry] as const));
  const sent: Array<Message> = [];
  const launched: Array<SafeUpdateService.WatchdogLaunch> = [];
  /** What became of the run that a thread's message made; without an entry the message is lost. */
  const runs = new Map<
    ThreadId,
    Pick<OrchestrationV2Run, "status" | "startedAt" | "completedAt">
  >();
  let launchFails = false;
  // "refused": the turn ended before the steer. "unclear": it failed after it may have landed.
  let steerFails: false | "refused" | "unclear" = false;
  /** Queued messages fail before they reach the orchestrator, as with a disabled provider. */
  let queueFails = false;
  /** Runs after a steered message landed: something that happens between two sends. */
  let onSteer = (_message: Message) => {};
  let elevated = false;
  let resumedQueues = 0;
  let releaseFails = false;
  const threads = Layer.mock(ThreadManagementService.ThreadManagementService)({
    // A steer into a running turn; recorded next to the queued messages, as a steer_active one.
    sendToThread: (input) =>
      steerFails === "refused"
        ? Effect.fail(
            new ThreadManagementService.ThreadManagementNoSteerableRunError({
              threadId: input.threadId,
            }),
          )
        : steerFails === "unclear"
          ? Effect.fail(
              new ThreadManagementService.ThreadManagementDurableRunProjectionError({
                threadId: input.threadId,
                messageId: input.messageId,
              }),
            )
          : Effect.sync(() => {
              const message = {
                type: "message.dispatch",
                commandId: input.commandId,
                threadId: input.threadId,
                messageId: input.messageId,
                text: input.text,
                attachments: [],
                dispatchMode: { type: "steer_active", targetRunId: input.expectedRunId! },
                createdBy: input.createdBy,
                creationSource: input.creationSource,
              } as Message;
              sent.push(message);
              onSteer(message);
              return {} as never;
            }),
    listActiveShellIndex: () =>
      Effect.sync(() =>
        Array.from(shells.values(), (entry) => ({
          ...entry,
          mayBeLive: true,
          hasRemoteTasks: false,
          openRunSenderThreadId: null,
        })),
      ),
    getShellSnapshot: () =>
      Effect.sync(() => ({
        schemaVersion: 1 as const,
        snapshotSequence: 0,
        threads: Array.from(shells.values()),
        archivedThreads: [],
      })),
    getThreadRecords: (threadId) =>
      Effect.sync(() => {
        const run = runs.get(threadId);
        const messages = sent.filter((message) => message.threadId === threadId);
        return {
          runs:
            run === undefined ? [] : messages.map((m) => ({ ...run, userMessageId: m.messageId })),
        } as never;
      }),
    getThreadShell: (threadId) => Effect.sync(() => shells.get(threadId) ?? null),
    dispatch: (command) =>
      queueFails
        ? Effect.fail(
            new Orchestrator.OrchestratorDispatchError({
              commandId: command.commandId,
              commandType: command.type,
              cause: "The provider is disabled.",
            }),
          )
        : Effect.sync(() => {
            if (command.type === "message.dispatch") sent.push(command);
            return { sequence: 1, storedEvents: [] };
          }),
  });
  const resumedSince: Array<string> = [];
  const orchestrator = Layer.mock(Orchestrator.OrchestratorV2)({
    resumeQueuedRunsAfterUpdateHold: (heldSince) =>
      releaseFails
        ? Effect.fail(
            new Orchestrator.OrchestratorDispatchError({
              commandId: CommandId.make("command:system:release-update-held-sends"),
              commandType: "message.dispatch",
              cause: "Could not read the parked runs.",
            }),
          )
        : Effect.sync(() => {
            resumedQueues++;
            resumedSince.push(DateTime.formatIso(heldSince));
            return 0;
          }),
  });
  const host = Layer.succeed(
    SafeUpdateService.SafeUpdateHost,
    SafeUpdateService.SafeUpdateHost.of({
      platform: "win32",
      defaultInstallDir: Option.some(installDir),
      fileVersion: () => Effect.succeedSome(TARGET),
      isElevated: Effect.sync(() => elevated),
      launchWatchdog: (input) =>
        launchFails
          ? Effect.fail(new Intent.SafeUpdateError({ reason: "Task Scheduler refused." }))
          : Effect.sync(() => void launched.push(input)),
    }),
  );
  const config = ServerConfig.layerTest(process.cwd(), baseDir);
  // Built here so its database stays open for as long as the test runs.
  const outbox = Layer.succeedContext(
    yield* Layer.build(EffectOutbox.layer.pipe(Layer.provide(SqlitePersistence.layerMemory))),
  );
  const inServer = <A, E>(
    effect: Effect.Effect<A, E, ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path>,
  ) => effect.pipe(Effect.provide(config));

  /** One server process; a second call is T3 after a restart. */
  const boot = Effect.fn("test.bootSafeUpdate")(function* (
    runningVersion: string,
    settings?: Partial<SafeUpdateConfig.SafeUpdateLimits>,
  ) {
    const hold = yield* DispatchHold.DispatchHold.pipe(Effect.provide(DispatchHold.layer));
    const service = yield* SafeUpdateService.make({ runningVersion, drive: false }).pipe(
      Effect.provide(
        Layer.mergeAll(
          threads,
          orchestrator,
          host,
          config,
          Layer.succeed(DispatchHold.DispatchHold, hold),
          outbox,
          Layer.succeed(SafeUpdateConfig.SafeUpdateConfig, {
            ...limits,
            watchdogScript: Option.some(watchdogScript),
            ...settings,
          }),
        ),
      ),
    );
    return { service, hold };
  });

  const writeStatus = (id: string, overrides: Partial<Intent.WatchdogStatus>) =>
    inServer(
      Effect.gen(function* () {
        const files = yield* Intent.paths(id);
        yield* fs.writeFileString(
          files.status,
          yield* Intent.encodeStatus({
            id,
            phase: "armed",
            outcome: "pending",
            targetVersion: TARGET,
            message: "Armed with the previous build.",
            updatedAt: "1970-01-01T00:00:00.000Z",
            rollback: {
              installerPath: path.join(baseDir, "T3-Code-9.9.8-x64.exe"),
              sha256: "b".repeat(64),
              verified: true,
            },
            ...overrides,
          }),
        );
      }),
    );
  /** The watchdog writes the lock before it closes T3 and deletes it when it ends. */
  const lock = (id: string) =>
    inServer(Intent.paths()).pipe(
      Effect.flatMap((files) => fs.writeFileString(files.lock, JSON.stringify({ id, at: "x" }))),
    );
  const unlock = inServer(Intent.paths()).pipe(Effect.flatMap((files) => fs.remove(files.lock)));
  const breakLock = inServer(Intent.paths()).pipe(
    Effect.flatMap((files) => fs.writeFileString(files.lock, "{ not json")),
  );
  const dropRelease = (id: string) =>
    inServer(Intent.paths(id)).pipe(Effect.flatMap((files) => fs.remove(files.go)));
  /** A lock from the test clock's start, left by a watchdog that died. */
  const ageLock = inServer(Intent.paths()).pipe(
    Effect.flatMap((files) => fs.utimes(files.lock, 0, 0)),
  );
  const breakIntent = inServer(Intent.paths()).pipe(
    Effect.flatMap((files) => fs.writeFileString(files.intent, "{ not json")),
  );
  /** The update is over for T3: its record is archived, while its watchdog may still be busy. */
  const dropIntent = inServer(Intent.paths()).pipe(
    Effect.flatMap((files) => fs.remove(files.intent)),
  );
  const breakStatus = (id: string) =>
    inServer(Intent.paths(id)).pipe(
      Effect.flatMap((files) => fs.writeFileString(files.status, "{ not json")),
    );
  /** The claim file, deleted afterwards so that the next case starts without one. */
  const takeClaim = (id: string) =>
    inServer(Intent.paths(id)).pipe(
      Effect.flatMap((files) =>
        fs.readFileString(files.rollbackClaim).pipe(Effect.tap(fs.remove(files.rollbackClaim))),
      ),
      Effect.map((text) => JSON.parse(text) as { id: string; by: string; at: string }),
    );
  const claimFile = (id: string) =>
    inServer(Intent.paths(id)).pipe(Effect.map((files) => files.rollbackClaim));
  /** A claim that exists but that T3 may not open for writing. */
  const denyClaim = (id: string) =>
    claimFile(id).pipe(
      Effect.flatMap((file) =>
        fs
          .writeFileString(file, "{}")
          .pipe(
            Effect.andThen(fs.chmod(file, 0o444)),
            Effect.andThen(Effect.addFinalizer(() => Effect.ignore(fs.chmod(file, 0o666)))),
          ),
      ),
    );
  const lookAtClaim = (id: string) => inServer(Intent.rollbackClaim(id));
  /** Both sides try to claim one new update at once; the watchdog starts `late` file reads later. */
  const race = (
    id: string,
    late: number,
    watchdogClaims: (file: string) => Effect.Effect<boolean>,
  ) =>
    inServer(
      Effect.gen(function* () {
        const files = yield* Intent.paths(id);
        yield* fs.makeDirectory(files.dir, { recursive: true });
        const [server, watchdogWon] = yield* Effect.all(
          [
            Intent.rollbackClaim(id, "now"),
            Effect.forEach(Array.from({ length: late }), () => fs.exists(files.dir)).pipe(
              Effect.andThen(watchdogClaims(files.rollbackClaim)),
            ),
          ],
          { concurrency: "unbounded" },
        );
        return { server, watchdogWon };
      }),
    );
  /** Nothing can be read or created in the update's folder any more. */
  const dropFolder = (id: string) =>
    inServer(Intent.paths(id)).pipe(
      Effect.flatMap((files) => fs.remove(files.dir, { recursive: true })),
    );
  const copyFolder = (from: string, to: string) =>
    inServer(Effect.all([Intent.paths(from), Intent.paths(to)])).pipe(
      Effect.flatMap(([source, target]) => fs.copy(source.dir, target.dir)),
    );
  const pending = inServer(Intent.readPending()).pipe(Effect.map(Option.getOrThrow));
  /** The record as it is now; run the result to put it back, as if later saves had failed. */
  const keepIntent = inServer(
    Intent.paths().pipe(
      Effect.flatMap((files) => fs.readFileString(files.intent)),
      Effect.map((text) =>
        inServer(
          Intent.paths().pipe(Effect.flatMap((files) => fs.writeFileString(files.intent, text))),
        ),
      ),
    ),
  );
  const archived = (id: string) =>
    inServer(
      Effect.gen(function* () {
        const files = yield* Intent.paths(id);
        return parseIntent(yield* fs.readFileString(files.archived));
      }),
    );
  const readPlan = (id: string) =>
    inServer(Intent.paths(id)).pipe(
      Effect.flatMap((files) => fs.readFileString(files.plan)),
      Effect.map((text) => JSON.parse(text) as Intent.WatchdogPlan),
    );
  const exists = (file: "go" | "ack", id: string) =>
    inServer(Intent.paths(id)).pipe(Effect.flatMap((files) => fs.exists(files[file])));
  const read = (file: "closeClaim" | "go" | "ack", id: string) =>
    inServer(Intent.paths(id)).pipe(Effect.flatMap((files) => fs.readFileString(files[file])));
  const write = (file: "closeClaim" | "go", id: string, text: string) =>
    inServer(Intent.paths(id)).pipe(
      Effect.flatMap((files) => fs.writeFileString(files[file], text)),
    );
  /** Rewrites the pending intent as another version of T3 left it. */
  const editIntent = (edit: (intent: Record<string, unknown>) => void) =>
    inServer(
      Effect.gen(function* () {
        const files = yield* Intent.paths();
        const json = JSON.parse(yield* fs.readFileString(files.intent)) as Record<string, unknown>;
        edit(json);
        yield* fs.writeFileString(files.intent, JSON.stringify(json));
      }),
    );

  const at = DateTime.makeUnsafe(0);
  return {
    shells,
    pickUp: (threadId: ThreadId) =>
      runs.set(threadId, { status: "running", startedAt: at, completedAt: null }),
    /** The run ended without reaching the provider. */
    endUnstarted: (threadId: ThreadId, status: "failed" | "cancelled") =>
      runs.set(threadId, { status, startedAt: null, completedAt: at }),
    sent,
    launched,
    failLaunch: () => {
      launchFails = true;
    },
    failSteer: (how: "refused" | "unclear" = "refused") => {
      steerFails = how;
    },
    onSteer: (run: (message: Message) => void) => {
      onSteer = run;
    },
    failQueue: (fails: boolean) => {
      queueFails = fails;
    },
    setElevated: (value: boolean) => {
      elevated = value;
    },
    baseDir,
    watchdogScript,
    readPlan,
    resumedQueues: () => resumedQueues,
    failRelease: () => {
      releaseFails = true;
    },
    resumedSince: () => resumedSince,
    boot,
    installerPath,
    sha256,
    writeStatus,
    lock,
    unlock,
    breakLock,
    dropRelease,
    ageLock,
    breakIntent,
    keepIntent,
    dropIntent,
    breakStatus,
    takeClaim,
    claimFile,
    denyClaim,
    lookAtClaim,
    race,
    dropFolder,
    copyFolder,
    inServer,
    pending,
    archived,
    exists,
    read,
    write,
    editIntent,
  };
});

type Harness = Effect.Success<ReturnType<typeof harness>>;

const enqueue = (h: Harness, service: SafeUpdateService.SafeUpdateService["Service"]) =>
  service.enqueue({
    issuingThreadId: ISSUER,
    installerPath: h.installerPath,
    sha256: h.sha256,
    targetVersion: TARGET,
  });

/** Queued and paused with every thread idle, ready for the watchdog to arm. */
const handOver = Effect.fn("test.handOver")(function* (
  h: Harness,
  server: Effect.Success<ReturnType<Harness["boot"]>>,
) {
  const { intentId } = yield* enqueue(h, server.service);
  yield* h.writeStatus(intentId, {}); // the watchdog armed while threads worked
  yield* server.service.step; // queued -> collecting_eta; running threads join
  for (const id of h.shells.keys()) h.shells.set(id, idle(id));
  expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
  return intentId;
});

/** Through release and a restart onto the target build, up to the continuations. */
const restartWith = Effect.fn("test.restartWith")(function* (
  h: Harness,
  verdict: Partial<Intent.WatchdogStatus>,
) {
  const first = yield* h.boot(FROM);
  const intentId = yield* handOver(h, first);
  yield* h.writeStatus(intentId, {});
  expect(yield* first.service.step).toEqual(Option.some("handed_to_watchdog"));
  expect(yield* h.exists("go", intentId)).toBe(true);
  const second = yield* h.boot(verdict.outcome === "installed" ? TARGET : FROM);
  yield* h.writeStatus(intentId, verdict);
  expect(yield* second.service.step).toEqual(Option.some("resuming"));
  return { intentId, second };
});

/** The new version runs, and the watchdog has not reported whether it stays. */
const restartUnconfirmed = Effect.fn("test.restartUnconfirmed")(function* (h: Harness) {
  const first = yield* h.boot(FROM);
  const intentId = yield* handOver(h, first);
  yield* h.writeStatus(intentId, {});
  expect(yield* first.service.step).toEqual(Option.some("handed_to_watchdog"));
  yield* h.lock(intentId);
  const launched = {
    phase: "health_check",
    updatedAt: DateTime.formatIso(yield* DateTime.now),
    ackWithinSeconds: limits.ackTimeoutSeconds as number,
  } as const;
  yield* h.writeStatus(intentId, launched);
  return { intentId, launched, second: yield* h.boot(TARGET) };
});

/** How the old server leaves the record once it stopped waiting for its watchdog. */
const gaveUp = (intent: Record<string, unknown>) => {
  intent.phase = "resuming";
  intent.outcome = { result: "failed", detail: "It did not close T3 Code.", logPath: "" };
};

/** Whether T3, started again in this version, refuses commands. */
const refuses = (h: Harness, version: string) =>
  h.boot(version).pipe(Effect.flatMap(({ service }) => service.holdForVerdict));

/** Why T3 says in its log that it is still refusing, one entry per line. */
const loggedReasons = Effect.gen(function* () {
  const reasons = yield* Queue.unbounded<unknown>();
  const logger = Logger.make(({ message }) => {
    const [text, details] = Array.isArray(message) ? message : [message];
    if (text === "safe update: still refusing commands")
      Queue.offerUnsafe(reasons, (details as { readonly reason: string }).reason);
  });
  return { reasons, layer: Logger.layer([logger], { mergeWithExisting: false }) };
});

const parseIntent = (text: string) => JSON.parse(text) as Intent.SafeUpdateIntent;

it.layer(NodeServices.layer)("SafeUpdateService", (it) => {
  describe("status for clients", () => {
    const current = (service: SafeUpdateService.SafeUpdateService["Service"]) =>
      service.statusChanges.pipe(Stream.take(1), Stream.runHead, Effect.map(Option.getOrThrow));

    it.effect("follows the update from preparing through holding and saving to done", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const first = yield* h.boot(FROM);
        expect(yield* current(first.service)).toBeNull();
        const { intentId } = yield* enqueue(h, first.service);
        yield* first.service.step;
        // Nobody answered yet: not before the reply deadline, plus the install.
        expect(yield* current(first.service)).toMatchObject({
          phase: "preparing",
          targetVersion: TARGET,
          etaSeconds: (limits.etaReplyMinutes + limits.installEstimateMinutes) * 60,
        });
        yield* h.writeStatus(intentId, {});
        for (const id of h.shells.keys()) h.shells.set(id, idle(id));
        yield* first.service.step;
        expect(yield* current(first.service)).toMatchObject({ phase: "holding" });
        yield* first.service.step;
        expect(yield* current(first.service)).toMatchObject({ phase: "saving" });
        const second = yield* h.boot(TARGET);
        yield* h.writeStatus(intentId, {
          phase: "done",
          outcome: "installed",
          message: "Installed.",
        });
        yield* second.service.step;
        expect(yield* current(second.service)).toBeNull();
      }),
    );

    it.effect("is gone once the update was cancelled", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { service } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        expect((yield* current(service))?.phase).toBe("preparing");
        yield* h.writeStatus(intentId, { phase: "done", outcome: "failed", message: "Stopped." });
        yield* service.step;
        expect(yield* current(service)).toBeNull();
      }),
    );
  });

  describe("ready build", () => {
    const setup = Effect.fn("test.readyBuildSetup")(function* (
      initial: ReadonlyArray<OrchestrationV2ThreadShell>,
      manifest: Record<string, unknown> | null = {},
    ) {
      const h = yield* harness(initial);
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = path.join(h.baseDir, "ready");
      yield* fs.makeDirectory(dir, { recursive: true });
      const placed = path.join(dir, "T3-Code-9.9.9-x64.exe");
      yield* fs.copyFile(h.installerPath, placed);
      yield* fs.writeFileString(path.join(dir, "notes.txt"), "not an installer");
      if (manifest !== null)
        yield* fs.writeFileString(
          path.join(dir, "ready-update.json"),
          JSON.stringify({
            installerPath: "T3-Code-9.9.9-x64.exe",
            sha256: h.sha256,
            version: TARGET,
            sourceHead: "abc123",
            builtAt: "2026-12-05T10:00:00.000Z",
            ...manifest,
          }),
        );
      const server = yield* h.boot(FROM, { readyUpdateDir: Option.some(dir) });
      return { h, server, dir, placed };
    });

    it.effect(
      "offers the build the manifest describes, resolving its installer in the folder",
      () =>
        Effect.gen(function* () {
          const { h, server, placed } = yield* setup([]);
          const ready = Option.getOrThrow(yield* server.service.readyBuild);
          expect(ready).toMatchObject({
            installerPath: placed,
            sha256: h.sha256,
            version: TARGET,
            sourceHead: "abc123",
            builtAt: "2026-12-05T10:00:00.000Z",
          });
        }),
    );

    it.effect("offers nothing without a manifest or a configured folder", () =>
      Effect.gen(function* () {
        const missing = yield* setup([], null);
        expect(Option.isNone(yield* missing.server.service.readyBuild)).toBe(true);
        const refused = yield* missing.server.service.installReady.pipe(Effect.flip);
        expect(refused.reason).toContain("No ready build");
        const unconfigured = yield* harness([]);
        const { service } = yield* unconfigured.boot(FROM);
        expect(Option.isNone(yield* service.readyBuild)).toBe(true);
      }),
    );

    it.effect(
      "ignores a malformed manifest, a version not newer, an installer outside the folder",
      () =>
        Effect.gen(function* () {
          const outside = (yield* harness([])).installerPath;
          for (const manifest of [
            { sha256: "not-a-hash" },
            { version: FROM },
            { version: "9.9.7" },
            { version: "../evil" },
            { installerPath: "gone.exe" },
            { installerPath: "../T3-Code-9.9.9-x64.exe" },
            { installerPath: outside },
            { installerPath: "notes.txt" },
          ]) {
            const { server } = yield* setup([], manifest);
            expect(Option.isNone(yield* server.service.readyBuild)).toBe(true);
          }
        }),
    );

    it.effect("queues the ready build for the user with no issuing thread", () =>
      Effect.gen(function* () {
        const { h, server } = yield* setup([running(A)]);
        const queued = yield* server.service.installReady;
        expect(queued).toMatchObject({ targetVersion: TARGET, phase: "queued" });
        const intent = yield* h.pending;
        expect(intent.issuingThreadId).toBeUndefined();
        expect(intent.issuerTitle).toBe("T3 Code Settings");
        expect(h.launched).toHaveLength(1);
        yield* server.service.step;
        expect(h.sent.filter((m) => m.threadId === A).map(kindOf)).toEqual(["eta_request"]);
      }),
    );

    it.effect("refuses while an update is already running", () =>
      Effect.gen(function* () {
        const { h, server } = yield* setup([running(ISSUER)]);
        yield* server.service.installReady;
        const refused = yield* server.service.installReady.pipe(Effect.flip);
        expect(refused.reason).toContain("already queued");
        expect(h.launched).toHaveLength(1);
      }),
    );

    it.effect("records only one of two installs started at the same time", () =>
      Effect.gen(function* () {
        const { h, server } = yield* setup([running(ISSUER)]);
        const results = yield* Effect.forEach(
          [server.service.installReady, server.service.installReady],
          Effect.result,
          { concurrency: "unbounded" },
        );
        expect(results.filter((r) => r._tag === "Success")).toHaveLength(1);
        const refused = results.find((r) => r._tag === "Failure");
        expect(refused?._tag === "Failure" && refused.failure.reason).toContain("already queued");
        expect(h.launched).toHaveLength(1);
      }),
    );

    it.effect("checks the installer's hash again when the install starts", () =>
      Effect.gen(function* () {
        const { h, server } = yield* setup([], { sha256: "0".repeat(64) });
        expect(Option.isSome(yield* server.service.readyBuild)).toBe(true);
        const refused = yield* server.service.installReady.pipe(Effect.flip);
        expect(refused.reason).toContain("SHA-256 mismatch");
        expect(h.launched).toHaveLength(0);
      }),
    );
  });

  describe("finished journal records", () => {
    it.effect("queues after a manual cancellation and keeps both finished records", () =>
      Effect.gen(function* () {
        const h = yield* harness([idle(ISSUER)]);
        const { service } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const files = yield* h.inServer(Intent.paths(intentId));
        const previous = { ...(yield* h.pending), phase: "failed" };
        yield* fs.writeFileString(files.archived, JSON.stringify(previous));
        yield* h.editIntent((intent) => {
          intent.phase = "cancelled";
        });
        const cancelled = yield* h.pending;
        const next = yield* enqueue(h, service);
        expect((yield* h.pending).id).toBe(next.intentId);
        expect(yield* h.archived(intentId)).toEqual(previous);
        const extra = (yield* fs.readDirectory(files.dir))
          .filter((name) => name.startsWith("intent.final."))
          .filter((name) => name !== "intent.final.json");
        expect(extra).toHaveLength(1);
        expect(JSON.parse(yield* fs.readFileString(path.join(files.dir, extra[0]!)))).toEqual(
          cancelled,
        );
      }),
    );

    it.effect("refuses to archive an unfinished record even with a terminal caller", () =>
      Effect.gen(function* () {
        const h = yield* harness([idle(ISSUER)]);
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        const active = yield* h.pending;
        yield* h
          .inServer(
            Intent.withWriter((lease) => Intent.archive({ ...active, phase: "cancelled" }, lease)),
          )
          .pipe(Effect.flip);
        expect(yield* h.pending).toEqual(active);
      }),
    );
  });

  describe("ETA round", () => {
    it.effect("aims at the largest ETA, capped, and broadcasts the save point once", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A), running(B)]);
        const { service, hold } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        expect(yield* service.step).toEqual(Option.some("collecting_eta"));
        expect(h.sent.map((m) => [m.threadId, kindOf(m), m.dispatchMode.type])).toEqual([
          [A, "eta_request", "steer_active"],
          [B, "eta_request", "steer_active"],
        ]);
        expect(h.sent[0]!.text).toContain(`queued by "Title ${ISSUER}"`);
        yield* service.reportEta({ threadId: A, minutes: 10, savePoint: "after tests" });
        yield* service.reportEta({ threadId: B, minutes: 500, savePoint: "after the build" });
        yield* service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
        expect(yield* service.step).toEqual(Option.some("aligned_wait"));
        const intent = yield* h.pending;
        expect(DateTime.toEpochMillis(DateTime.makeUnsafe(intent.targetAt!))).toBe(
          limits.alignedCapMinutes * MINUTE,
        );
        const broadcasts = h.sent.filter((m) => kindOf(m) === "save_point");
        expect(broadcasts.map((m) => m.threadId).sort()).toEqual([A, B, ISSUER].sort());
        expect(broadcasts[0]!.text).toContain(`(in ${limits.alignedCapMinutes} min)`);
        yield* service.step;
        expect(h.sent.filter((m) => kindOf(m) === "save_point")).toHaveLength(3);
        expect(yield* hold.isHeld).toBe(false);
      }),
    );

    it.effect("ignores a silent thread for the target and reminds it at the target", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A), running(B)]);
        const { service, hold } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* h.writeStatus(intentId, {});
        yield* service.step;
        yield* service.reportEta({ threadId: A, minutes: 20, savePoint: "commit" });
        yield* service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
        expect(yield* service.step).toEqual(Option.some("collecting_eta"));
        yield* TestClock.adjust(Duration.minutes(limits.etaReplyMinutes));
        expect(yield* service.step).toEqual(Option.some("aligned_wait"));
        expect((yield* h.pending).targetAt).toBe(
          DateTime.formatIso(DateTime.makeUnsafe(20 * MINUTE)),
        );
        yield* TestClock.adjust(Duration.minutes(15));
        expect(yield* service.step).toEqual(Option.some("postponed"));
        expect(h.sent.filter((m) => kindOf(m) === "reminder").map((m) => m.threadId)).toEqual([B]);
        expect(h.sent.every((m) => m.dispatchMode.type === "steer_active")).toBe(true);
        expect(yield* hold.isHeld).toBe(false);
      }),
    );

    it.effect(
      "steers the request into a running turn and queues it for subagent-only threads",
      () =>
        Effect.gen(function* () {
          const subagentsOnly = shell(B, { pendingBackgroundTasks: [{}] as never });
          const asking = shell(C, {
            activeRunId: RunId.make(`run-${C}`),
            pendingRuntimeRequest: {} as never,
          });
          const h = yield* harness([running(ISSUER), running(A), subagentsOnly, asking]);
          const { service } = yield* h.boot(FROM);
          yield* enqueue(h, service);
          expect(yield* service.step).toEqual(Option.some("collecting_eta"));
          // Both threads got the request as a visible message: A steered mid-turn, B (no active
          // run, only live subagents) queued so it wakes B instead of being skipped. C waits on a
          // person, where a steer would sit behind the whole turn, so it gets nothing yet.
          expect(h.sent.map((m) => [m.threadId, kindOf(m), m.dispatchMode.type])).toEqual([
            [A, "eta_request", "steer_active"],
            [B, "eta_request", "queue_after_active"],
          ]);
          h.shells.set(C, running(C));
          yield* service.step;
          expect(h.sent.filter((m) => m.threadId === C).map((m) => m.dispatchMode.type)).toEqual([
            "steer_active",
          ]);
          yield* service.reportEta({ threadId: C, minutes: 5, savePoint: "after the answer" });
          // The round waits for B's reply too; the first ETA alone does not end it.
          yield* service.reportEta({ threadId: A, minutes: 5, savePoint: "after tests" });
          yield* service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
          expect(yield* service.step).toEqual(Option.some("collecting_eta"));
          yield* service.reportEta({ threadId: B, minutes: 5, savePoint: "subagents stopped" });
          expect(yield* service.step).toEqual(Option.some("aligned_wait"));
        }),
    );

    it.effect("does not queue a second copy when the steer failed after it may have landed", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        h.failSteer("unclear");
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        yield* service.step;
        expect(h.sent.filter((m) => m.threadId === A)).toEqual([]);
      }),
    );

    it.effect("falls back to a queued message when steering into the turn is refused", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        h.failSteer();
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        yield* service.step;
        expect(h.sent.map((m) => [m.threadId, m.dispatchMode.type])).toEqual([
          [A, "queue_after_active"],
        ]);
        expect(h.sent[0]!.commandId).toContain("eta_request");
      }),
    );
  });

  describe("elevated T3", () => {
    it.effect("registers the watchdog as Highest when the server is elevated", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        h.setElevated(true);
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        expect(h.launched.map((launch) => launch.runLevel)).toEqual(["Highest"]);
      }),
    );

    it.effect("registers the watchdog as Limited when the server is not elevated", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        expect(h.launched.map((launch) => launch.runLevel)).toEqual(["Limited"]);
      }),
    );

    it.effect("refuses with the elevation named before any thread is asked", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        h.setElevated(true);
        h.failLaunch();
        const { service, hold } = yield* h.boot(FROM);
        const refused = yield* enqueue(h, service).pipe(Effect.flip);
        expect(refused.reason).toContain("running as administrator");
        expect(refused.reason).toContain("Nothing was queued");
        expect(h.sent).toHaveLength(0);
        expect(yield* hold.isHeld).toBe(false);
      }),
    );
  });

  describe("ETA round (continued)", () => {
    it.effect("hands over at once when every thread is quiescent before the target", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { service, hold } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* h.writeStatus(intentId, {});
        yield* service.step;
        yield* service.reportEta({ threadId: A, minutes: 60, savePoint: "later" });
        yield* service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
        yield* service.step;
        h.shells.set(A, idle(A));
        h.shells.set(ISSUER, idle(ISSUER));
        expect(yield* service.step).toEqual(Option.some("handed_to_watchdog"));
        const intent = yield* h.pending;
        expect(intent.threads.map((t) => [t.threadId, t.phase])).toEqual([
          [ISSUER, "paused"],
          [A, "paused"],
        ]);
        expect(h.launched).toHaveLength(1);
        expect(yield* hold.isHeld).toBe(true);
      }),
    );

    it.effect("gives a thread that starts during the wait the current notice once", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), idle(A)]);
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        yield* service.step;
        yield* service.reportEta({ threadId: ISSUER, minutes: 30, savePoint: "commit" });
        yield* service.step;
        h.shells.set(A, running(A));
        yield* service.step;
        yield* service.step;
        expect(h.sent.filter((m) => m.threadId === A).map(kindOf)).toEqual(["save_point"]);
        expect((yield* h.pending).threads.map((t) => t.threadId)).toContain(A);
      }),
    );

    it.effect("refuses a second update while one is active", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { service } = yield* h.boot(FROM);
        yield* enqueue(h, service);
        const refused = yield* enqueue(h, service).pipe(Effect.flip);
        expect(refused.reason).toContain("already queued");
      }),
    );

    it.effect("launches the watchdog at queue time, waiting for go through the whole wait", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { service } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        expect(h.launched).toMatchObject([
          { taskName: `T3CodeSafeUpdate-${intentId}`, watchdogScript: h.watchdogScript },
        ]);
        const wait =
          limits.etaReplyMinutes +
          limits.alignedCapMinutes +
          limits.postponeWindowMinutes +
          limits.holdCapMinutes +
          limits.armTimeoutMinutes +
          limits.goTimeoutMinutes;
        expect(h.launched[0]!.timeLimitMinutes).toBe(wait + 60);
        const plan = yield* h.readPlan(intentId);
        expect(plan).toMatchObject({
          id: intentId,
          fromVersion: FROM,
          targetVersion: TARGET,
          goTimeoutSeconds: wait * 60,
          installerStoreDir: NodePath.join(h.baseDir, "safe-update", "installers"),
          savePointDir: NodePath.join(h.baseDir, "backups", `before-${TARGET}-${intentId}`),
          preflightScript: "",
        });
        expect(plan.databaseFile).toMatch(/statev2\.sqlite$/);
        expect((yield* h.pending).watchdog?.launchedAt).toBeDefined();
      }),
    );

    it.effect("queues nothing without a configured watchdog or when it cannot start", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const unset = yield* h.boot(FROM, { watchdogScript: Option.none() });
        expect((yield* enqueue(h, unset.service).pipe(Effect.flip)).reason).toContain(
          "T3CODE_SAFE_UPDATE_WATCHDOG_SCRIPT",
        );
        const missing = yield* h.boot(FROM, {
          watchdogScript: Option.some(`${h.watchdogScript}.gone`),
        });
        expect((yield* enqueue(h, missing.service).pipe(Effect.flip)).reason).toContain(
          "is missing",
        );
        expect(Option.isNone(yield* unset.service.step)).toBe(true);
        h.failLaunch();
        const { service } = yield* h.boot(FROM);
        expect((yield* enqueue(h, service).pipe(Effect.flip)).reason).toContain(
          "could not start: Task Scheduler refused.",
        );
        expect(Option.isNone(yield* service.step)).toBe(true);
        expect(h.sent).toHaveLength(0);
      }),
    );

    it.effect("keeps the hold and sends nothing when automatic cancellation cannot be saved", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, server.service);
        yield* server.hold.hold;
        yield* h.editIntent((intent) => {
          intent.phase = "quiescing";
        });
        yield* h.writeStatus(intentId, { phase: "done", outcome: "failed" });
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dir } = yield* h.inServer(Intent.paths(intentId));
        yield* fs.makeDirectory(path.join(dir, "intent.next.json"));
        yield* Effect.flip(server.service.step);
        expect(yield* server.hold.isHeld).toBe(true);
        expect(h.resumedQueues()).toBe(0);
        expect(h.sent).toEqual([]);
      }),
    );

    it.effect("reacquires a lost hold before handing off a saved quiescing record", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, server.service);
        yield* h.writeStatus(intentId, {});
        yield* h.editIntent((intent) => {
          intent.phase = "quiescing";
        });
        h.shells.set(ISSUER, idle(ISSUER));
        expect(yield* server.hold.isHeld).toBe(false);
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* server.hold.isHeld).toBe(true);
      }),
    );

    it.effect("finishes an interrupted cancellation and records undelivered cleanup", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const first = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, first.service);
        yield* first.service.step;
        yield* h.editIntent((intent) => {
          intent.endReason = "Arming failed.";
        });
        h.failRelease();
        h.failQueue(true);
        const second = yield* h.boot(FROM);
        expect(yield* second.service.step).toEqual(Option.some("cancelled"));
        const final = yield* h.archived(intentId);
        expect(final.endReason).toContain("Arming failed.");
        expect(final.endReason).toContain("Could not resume all held queues.");
        expect(final.endReason).toContain(`notice not confirmed for ${A}`);
        expect(yield* h.exists("go", intentId)).toBe(false);
      }),
    );

    it.effect("cancels while threads still work when the watchdog refuses to arm", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { service, hold } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        yield* h.writeStatus(intentId, {
          phase: "done",
          outcome: "failed",
          message: "No rollback installer for 9.9.8 in the store.",
        });
        expect(yield* service.step).toEqual(Option.some("cancelled"));
        expect(yield* hold.isHeld).toBe(false);
        expect(h.sent.find((m) => kindOf(m) === "alert-cancelled")?.text).toContain(
          "No rollback installer",
        );
        expect(h.sent.find((m) => kindOf(m) === "cancelled")?.threadId).toBe(A);
        expect((yield* h.archived(intentId)).endReason).toContain("watchdog stopped");
      }),
    );
  });

  describe("arming before the hold", () => {
    it.effect("holds nothing until the watchdog proved the rollback", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { service, hold } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        h.shells.set(ISSUER, idle(ISSUER));
        // Idle, but the preflight is still running: no status yet, then an unproven one.
        expect(yield* service.step).toEqual(Option.some("collecting_eta"));
        yield* h.writeStatus(intentId, {
          rollback: { installerPath: "x", sha256: "b".repeat(64), verified: false },
        });
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes + 1));
        expect(yield* service.step).toEqual(Option.some("collecting_eta"));
        expect(yield* hold.isHeld).toBe(false);
        expect((yield* h.pending).threads.every((t) => t.phase === "involved")).toBe(true);
        yield* h.writeStatus(intentId, {});
        expect(yield* service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* hold.isHeld).toBe(true);
      }),
    );

    it.effect("does not hold past the target while threads are busy, only once all are ready", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { service, hold } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        yield* service.reportEta({ threadId: A, minutes: 5, savePoint: "push" });
        yield* service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
        yield* service.step;
        yield* TestClock.adjust(Duration.minutes(6));
        yield* h.writeStatus(intentId, {});
        expect(yield* service.step).toEqual(Option.some("postponed"));
        expect(yield* hold.isHeld).toBe(false);
        expect((yield* h.pending).waiting?.map((t) => [t.title, t.reason])).toEqual([
          [`Title ${ISSUER}`, "running"],
          [`Title ${A}`, "running"],
        ]);
        // Hours of waiting hold nothing back.
        yield* TestClock.adjust(Duration.minutes(60));
        expect(yield* service.step).toEqual(Option.some("postponed"));
        expect(yield* hold.isHeld).toBe(false);
        expect(h.resumedQueues()).toBe(0);
        h.shells.set(ISSUER, idle(ISSUER));
        h.shells.set(A, idle(A));
        expect(yield* service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* hold.isHeld).toBe(true);
      }),
    );

    it.effect("does not wait for a wake after a thread's ETA turn unless the user wrote", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { service } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        yield* service.reportEta({ threadId: A, minutes: 5, savePoint: "push" });
        yield* service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
        yield* service.step;
        yield* TestClock.adjust(Duration.minutes(1));
        // Both ended the turn that answered; a child result or an update notice woke them.
        const wake = {
          activeRunId: RunId.make("run-wake"),
          activityRunStartedAt: DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
        };
        h.shells.set(A, shell(A, wake));
        h.shells.set(
          ISSUER,
          shell(ISSUER, { ...wake, latestUserAuthoredMessageAt: wake.activityRunStartedAt }),
        );
        yield* TestClock.adjust(Duration.minutes(5));
        yield* h.writeStatus(intentId, {});
        expect(yield* service.step).toEqual(Option.some("postponed"));
        expect((yield* h.pending).waiting?.map((t) => [t.title, t.reason])).toEqual([
          [`Title ${ISSUER}`, "running"],
        ]);
        h.shells.set(ISSUER, shell(ISSUER, wake));
        expect(yield* service.step).toEqual(Option.some("handed_to_watchdog"));
      }),
    );

    it.effect("cancels without ever holding when the watchdog does not arm in time", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { service, hold } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        h.shells.set(ISSUER, idle(ISSUER));
        yield* TestClock.adjust(Duration.minutes(limits.armTimeoutMinutes));
        expect(yield* service.step).toEqual(Option.some("cancelled"));
        expect(yield* hold.isHeld).toBe(false);
        expect(h.sent.find((m) => kindOf(m) === "alert-cancelled")?.text).toContain(
          "can go back to the old version",
        );
        expect((yield* h.archived(intentId)).phase).toBe("cancelled");
      }),
    );

    it.effect("cancels cleanly when T3 restarts while the watchdog is still arming", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const first = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, first.service);
        yield* first.service.step;
        h.shells.set(ISSUER, idle(ISSUER));
        h.shells.set(A, idle(A));
        expect(yield* first.service.step).toEqual(Option.some("collecting_eta"));
        expect(yield* first.hold.isHeld).toBe(false);
        const second = yield* h.boot(FROM);
        expect(yield* second.service.step).toEqual(Option.some("cancelled"));
        expect(yield* second.hold.isHeld).toBe(false);
        expect(yield* h.exists("go", intentId)).toBe(false);
        expect(h.sent.find((m) => kindOf(m) === "alert-cancelled")?.threadId).toBe(ISSUER);
        expect((yield* h.archived(intentId)).endReason).toContain("restarted before");
      }),
    );
  });

  describe("postponed", () => {
    /** Past the save point with the issuer idle and thread A held up by `blocker`. */
    const postponedFor = Effect.fn("test.postponedFor")(function* (
      blocker: Partial<OrchestrationV2ThreadShell>,
      {
        issuer = idle(ISSUER),
        issuerReports = true,
        aReports = true,
        prepare = () => {},
      }: {
        readonly issuer?: OrchestrationV2ThreadShell | null;
        /** Without a report, the issuer simply ended its turn. */
        readonly issuerReports?: boolean;
        /** Without a report, thread A gets the reminder at the save point. */
        readonly aReports?: boolean;
        readonly prepare?: (h: Effect.Success<ReturnType<typeof harness>>) => void;
      } = {},
    ) {
      const h = yield* harness([running(ISSUER), running(A)]);
      const server = yield* h.boot(FROM);
      const { intentId } = yield* enqueue(h, server.service);
      yield* h.writeStatus(intentId, {});
      yield* server.service.step;
      if (aReports) yield* server.service.reportEta({ threadId: A, minutes: 5, savePoint: "push" });
      if (issuerReports)
        yield* server.service.reportEta({ threadId: ISSUER, minutes: 0, savePoint: "now" });
      else h.shells.set(ISSUER, idle(ISSUER));
      yield* server.service.step;
      if (issuer === null) h.shells.delete(ISSUER);
      else h.shells.set(ISSUER, issuer);
      h.shells.set(A, shell(A, blocker));
      prepare(h);
      yield* TestClock.adjust(Duration.minutes(5));
      // The missing report ends the ETA round first; the save point is judged on the next step.
      if (!aReports) yield* server.service.step;
      const undoSave = yield* h.keepIntent;
      expect(yield* server.service.step).toEqual(Option.some("postponed"));
      return { h, server, intentId, undoSave };
    });
    /** The notices that landed: a repeated command is answered from its receipt. */
    const told = (h: { readonly sent: ReadonlyArray<Message> }) =>
      h.sent.filter(
        (m, at) =>
          kindOf(m)?.startsWith("postponed") &&
          h.sent.findIndex((other) => other.commandId === m.commandId) === at,
      );
    const jobs = { pendingBackgroundTasks: [{}] } as unknown as Partial<OrchestrationV2ThreadShell>;

    it.effect("shows who the update waits for and holds nothing", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(jobs);
        expect((yield* h.pending).waiting).toEqual([
          { threadId: A, title: `Title ${A}`, reason: "background jobs" },
        ]);
        const status = yield* server.service.statusChanges.pipe(Stream.take(1), Stream.runCollect);
        expect(status[0]).toMatchObject({
          phase: "preparing",
          waitingFor: [{ title: `Title ${A}`, reason: "background jobs" }],
        });
        expect(yield* server.hold.isHeld).toBe(false);
        expect(h.resumedQueues()).toBe(0);
      }),
    );

    it.effect("tells the thread that queued it once, naming who the update waits for", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(jobs);
        expect(told(h).map((m) => m.threadId)).toEqual([ISSUER]);
        expect(told(h)[0]!.text).toContain(`Title ${A} (background jobs)`);
        // The next round is postponed too: the issuer knows already.
        h.shells.set(A, idle(A));
        h.shells.set(ISSUER, running(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("collecting_eta"));
        yield* server.service.step;
        yield* server.service.reportEta({ threadId: ISSUER, minutes: 1, savePoint: "now" });
        yield* server.service.step;
        h.shells.set(ISSUER, shell(ISSUER, jobs));
        yield* TestClock.adjust(Duration.minutes(5));
        yield* server.service.step;
        expect((yield* h.pending).phase).toBe("postponed");
        expect((yield* h.pending).round).toBe(1);
        expect(told(h)).toHaveLength(1);
      }),
    );

    it.effect("keeps trying to tell the thread that queued it until the notice lands", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(jobs, { prepare: (h) => h.failQueue(true) });
        expect(told(h)).toHaveLength(0);
        expect(yield* server.service.step).toEqual(Option.some("postponed"));
        expect(told(h)).toHaveLength(0);
        h.failQueue(false);
        expect(yield* server.service.step).toEqual(Option.some("postponed"));
        expect(told(h).map((m) => m.threadId)).toEqual([ISSUER]);
        yield* server.service.step;
        expect(told(h)).toHaveLength(1);
      }),
    );

    it.effect("never reopens a finished or stopped thread to say that the update waits", () =>
      Effect.gen(function* () {
        const over = [
          shell(ISSUER, { settledOverride: "settled" }),
          shell(ISSUER, { latestRunStopRequested: true }),
          null,
        ];
        for (const issuer of over) {
          const { h, server } = yield* postponedFor(jobs, { issuer });
          yield* server.service.step;
          expect(told(h)).toHaveLength(0);
        }
      }),
    );

    it.effect("tells a thread that waits on an approval only after the answer", () =>
      Effect.gen(function* () {
        const asking = shell(ISSUER, {
          pendingRuntimeRequest: {},
        } as unknown as Partial<OrchestrationV2ThreadShell>);
        const { h, server } = yield* postponedFor(jobs, { issuer: asking });
        expect(told(h)).toHaveLength(0);
        h.shells.set(ISSUER, idle(ISSUER));
        yield* server.service.step;
        expect(told(h)).toHaveLength(1);
      }),
    );

    it.effect("waits for any run of the thread that queued it, such as a scheduled job", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(jobs, { issuerReports: false });
        expect(told(h)).toHaveLength(1);
        h.shells.set(A, idle(A));
        h.shells.set(
          ISSUER,
          shell(ISSUER, {
            activeRunId: RunId.make("run-scheduled"),
            activityRunStartedAt: yield* DateTime.now,
          }),
        );
        expect(yield* server.service.step).toEqual(Option.some("collecting_eta"));
        expect(yield* server.hold.isHeld).toBe(false);
        h.shells.set(ISSUER, idle(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
      }),
    );

    it.effect("does not reopen a thread that was settled while the reminders went out", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(
          { activeRunId: RunId.make("run-busy") },
          {
            aReports: false,
            prepare: (h) =>
              h.onSteer((message) => {
                if (kindOf(message)?.startsWith("reminder"))
                  h.shells.set(ISSUER, shell(ISSUER, { settledOverride: "settled" }));
              }),
          },
        );
        expect(h.sent.some((m) => kindOf(m)?.startsWith("reminder"))).toBe(true);
        expect(told(h)).toHaveLength(0);
        yield* server.service.step;
        expect(told(h)).toHaveLength(0);
      }),
    );

    it.effect("tells it once when the save after a refused steer is lost", () =>
      Effect.gen(function* () {
        const { h, server, undoSave } = yield* postponedFor(jobs, {
          issuer: running(ISSUER),
          prepare: (h) => h.failSteer(),
        });
        expect(told(h)).toHaveLength(1);
        yield* undoSave;
        h.shells.set(ISSUER, idle(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("postponed"));
        expect(told(h)).toHaveLength(1);
      }),
    );

    it.effect("goes ahead on its own once the waited-for thread is idle", () =>
      Effect.gen(function* () {
        const { h, server, intentId } = yield* postponedFor(jobs);
        yield* TestClock.adjust(Duration.minutes(30));
        expect(yield* server.service.step).toEqual(Option.some("postponed"));
        expect(yield* server.hold.isHeld).toBe(false);
        h.shells.set(A, idle(A));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* server.hold.isHeld).toBe(true);
        expect((yield* h.pending).threads.map((t) => t.phase)).toEqual(["paused", "paused"]);
        expect(yield* h.exists("go", intentId)).toBe(false);
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* h.exists("go", intentId)).toBe(true);
      }),
    );

    it.effect("asks for a fresh ETA when the others kept working past the waited-for thread", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(jobs);
        h.shells.set(A, idle(A));
        h.shells.set(ISSUER, running(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("collecting_eta"));
        const intent = yield* h.pending;
        expect(intent.round).toBe(1);
        expect(intent.threads.every((t) => t.eta === undefined)).toBe(true);
        yield* server.service.step;
        expect(
          h.sent.filter((m) => m.commandId.includes("eta_request-r1")).map((m) => m.threadId),
        ).toEqual([ISSUER]);
        expect(yield* server.hold.isHeld).toBe(false);
        h.shells.set(ISSUER, idle(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
      }),
    );

    it.effect("notifies an idle earlier recipient when the watchdog stops in a new round", () =>
      Effect.gen(function* () {
        const { h, server, intentId } = yield* postponedFor(jobs);
        h.shells.set(A, idle(A));
        h.shells.set(ISSUER, running(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("collecting_eta"));
        yield* h.writeStatus(intentId, { phase: "done", outcome: "failed" });
        expect(yield* server.service.step).toEqual(Option.some("cancelled"));
        expect(
          h.sent.filter((m) => m.threadId === A && kindOf(m)?.startsWith("cancelled")),
        ).toHaveLength(1);
        expect(yield* server.service.step).toEqual(Option.none());
      }),
    );

    it.effect("cancels after the postpone window, naming the thread, and holds nothing", () =>
      Effect.gen(function* () {
        const { h, server, intentId } = yield* postponedFor(jobs);
        yield* TestClock.adjust(Duration.minutes(limits.postponeWindowMinutes - 1));
        expect(yield* server.service.step).toEqual(Option.some("postponed"));
        yield* TestClock.adjust(Duration.minutes(1));
        expect(yield* server.service.step).toEqual(Option.some("cancelled"));
        expect(yield* server.hold.isHeld).toBe(false);
        const alert = h.sent.find((m) => kindOf(m) === "alert-cancelled")!;
        expect(alert.threadId).toBe(ISSUER);
        expect(alert.text).toContain(`Title ${A} (background jobs)`);
        expect(alert.text).toContain("Nothing was installed");
        expect((yield* h.archived(intentId)).phase).toBe("cancelled");
        expect(Option.isNone(yield* server.service.step)).toBe(true);
      }),
    );

    it.effect("hands over rather than cancels when threads settle as the window ends", () =>
      Effect.gen(function* () {
        const { h, server } = yield* postponedFor(jobs);
        yield* TestClock.adjust(Duration.minutes(limits.postponeWindowMinutes));
        h.shells.set(A, idle(A));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
      }),
    );

    it.effect("stays postponed while the rollback is not proven, then cancels unarmed", () =>
      Effect.gen(function* () {
        const { h, server, intentId } = yield* postponedFor(jobs);
        yield* h.writeStatus(intentId, {
          rollback: { installerPath: "x", sha256: "b".repeat(64), verified: false },
        });
        h.shells.set(A, idle(A));
        yield* TestClock.adjust(Duration.minutes(limits.armTimeoutMinutes));
        expect(yield* server.service.step).toEqual(Option.some("cancelled"));
        expect(yield* server.hold.isHeld).toBe(false);
        expect(h.resumedQueues()).toBe(1); // cancel always resumes parked runs (restart loses the hold flag)
      }),
    );
  });

  describe("watchdog", () => {
    it.effect("releases the watchdog only with a verified rollback", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* handOver(h, server);
        yield* h.writeStatus(intentId, {
          rollback: { installerPath: "x", sha256: "b".repeat(64), verified: false },
        });
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* h.exists("go", intentId)).toBe(false);
        yield* TestClock.adjust(Duration.minutes(limits.armTimeoutMinutes));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        expect(yield* server.hold.isHeld).toBe(false);
        expect((yield* h.pending).outcome?.detail).toContain("can go back to the old version");
      }),
    );

    it.effect("ends the hold when the update does not proceed within the hold cap", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* handOver(h, server);
        yield* h.writeStatus(intentId, {
          rollback: { installerPath: "x", sha256: "b".repeat(64), verified: false },
        });
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes - 1));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* server.hold.isHeld).toBe(true);
        yield* TestClock.adjust(Duration.minutes(1));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        expect(yield* server.hold.isHeld).toBe(false);
        expect(h.resumedQueues()).toBe(1);
        expect((yield* h.pending).outcome?.detail).toContain(`${limits.holdCapMinutes} min`);
        expect(yield* h.exists("go", intentId)).toBe(false);
      }),
    );

    it.effect("gives up on a released watchdog that never closes T3 and alerts the issuer", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* handOver(h, server);
        yield* h.writeStatus(intentId, {});
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* h.exists("go", intentId)).toBe(true);
        // The release carries the whole minute T3 is expected back, for the closed-T3 toast.
        const go = JSON.parse(yield* h.read("go", intentId)) as { at: string; backAt?: string };
        const backAt = Date.parse(go.backAt ?? "");
        expect(backAt % 60_000).toBe(0);
        expect(backAt - Date.parse(go.at)).toBeGreaterThanOrEqual(
          limits.installEstimateMinutes * 60_000,
        );
        expect(backAt - Date.parse(go.at)).toBeLessThan(
          (limits.installEstimateMinutes + 1) * 60_000,
        );
        yield* TestClock.adjust(Duration.minutes(limits.closeStallMinutes - 1));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* server.hold.isHeld).toBe(true);
        yield* TestClock.adjust(Duration.minutes(1));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        // The claim keeps a late watchdog from closing T3 after the held runs restart.
        expect(JSON.parse(yield* h.read("closeClaim", intentId)).by).toBe("server");
        expect(yield* server.hold.isHeld).toBe(false);
        expect(h.resumedQueues()).toBe(1);
        // Sends since the update began are released: they were held by its hold, not by a person.
        expect(h.resumedSince()).toEqual([(yield* h.pending).createdAt]);
        const alert = h.sent.find((m) => m.threadId === ISSUER && kindOf(m) === "continue")!;
        expect(alert.notification?.outcome).toBe("failed");
        expect(alert.text).toContain("did not close T3 Code");
        expect(alert.text).toContain("t3_user_ping");
        expect(h.sent.some((m) => m.threadId === A && kindOf(m) === "continue")).toBe(true);
      }),
    );

    it.effect("waits on a watchdog that claimed the close while its status moves", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* handOver(h, server);
        yield* h.writeStatus(intentId, {});
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        yield* h.write("closeClaim", intentId, JSON.stringify({ id: intentId, by: "watchdog" }));
        yield* TestClock.adjust(Duration.minutes(limits.closeStallMinutes - 1));
        yield* h.writeStatus(intentId, {
          phase: "waiting_for_exit",
          updatedAt: DateTime.formatIso(yield* DateTime.now),
        });
        yield* TestClock.adjust(Duration.minutes(1));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        yield* TestClock.adjust(Duration.minutes(limits.closeStallMinutes - 1));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        expect(yield* server.hold.isHeld).toBe(false);
        expect((yield* h.pending).outcome?.detail).toContain("claimed the close");
      }),
    );

    it.effect("releases the watchdog on the tick the hold cap ends when all is ready", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* handOver(h, server);
        yield* h.writeStatus(intentId, {});
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes + 1));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* h.exists("go", intentId)).toBe(true);
        expect(yield* server.hold.isHeld).toBe(true);
        expect(h.resumedQueues()).toBe(0);
      }),
    );

    it.effect("ends the hold at the hold cap for an intent saved without one", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* handOver(h, server);
        yield* h.writeStatus(intentId, {
          rollback: { installerPath: "x", sha256: "b".repeat(64), verified: false },
        });
        yield* h.editIntent((intent) => {
          delete intent.holdUntil;
        });
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes - 1));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        yield* TestClock.adjust(Duration.minutes(1));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        expect((yield* h.pending).outcome?.detail).toContain(`${limits.holdCapMinutes} min`);
      }),
    );

    const goWithoutRecord = Effect.fn("test.goWithoutRecord")(function* (
      h: Harness,
      server: Effect.Success<ReturnType<Harness["boot"]>>,
      claimedBy?: "watchdog",
    ) {
      const intentId = yield* handOver(h, server);
      yield* h.writeStatus(intentId, {});
      // The release was written, but saving that it was released failed.
      yield* h.write("go", intentId, JSON.stringify({ id: intentId, at: "1970-01-01T00:00:00Z" }));
      if (claimedBy !== undefined)
        yield* h.write("closeClaim", intentId, JSON.stringify({ id: intentId, by: claimedBy }));
      return intentId;
    });

    it.effect("keeps the hold when the hold cap ends over a release that was not recorded", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* goWithoutRecord(h, server, "watchdog");
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes));
        expect(yield* server.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* server.hold.isHeld).toBe(true);
        expect(h.resumedQueues()).toBe(0);
        expect((yield* h.pending).watchdog?.goAt).toBeDefined();
        yield* TestClock.adjust(Duration.minutes(limits.closeStallMinutes));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        expect((yield* h.pending).outcome?.detail).toContain("claimed the close");
        expect(yield* h.exists("go", intentId)).toBe(true);
      }),
    );

    it.effect("calls the watchdog off before it resumes over a release that was not recorded", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        const intentId = yield* goWithoutRecord(h, server);
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        expect(JSON.parse(yield* h.read("closeClaim", intentId)).by).toBe("server");
        expect(yield* h.exists("go", intentId)).toBe(false);
        expect(h.resumedQueues()).toBe(1);
      }),
    );
  });

  describe("after restart", () => {
    it.effect("acknowledges the health check and confirms every pickup", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), idle(A)]);
        const first = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, first.service);
        yield* h.writeStatus(intentId, {});
        h.shells.set(A, running(A));
        yield* first.service.step;
        h.shells.set(A, idle(A));
        h.shells.set(ISSUER, idle(ISSUER));
        yield* TestClock.adjust(Duration.minutes(limits.etaReplyMinutes));
        expect(yield* first.service.step).toEqual(Option.some("handed_to_watchdog"));
        yield* first.service.step;
        const second = yield* h.boot(TARGET);
        yield* h.writeStatus(intentId, { phase: "health_check" });
        expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(yield* h.exists("ack", intentId)).toBe(true);
        yield* h.writeStatus(intentId, {
          phase: "done",
          outcome: "installed",
          message: "Installed.",
        });
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        const continuations = h.sent.filter((m) => kindOf(m) === "continue");
        expect(continuations.map((m) => [m.threadId, m.dispatchMode.type])).toEqual([
          [ISSUER, "queue_after_active"],
          [A, "queue_after_active"],
        ]);
        expect(continuations[1]!.text).toContain(`updated to ${TARGET}`);
        yield* TestClock.adjust(Duration.seconds(10));
        h.pickUp(A);
        h.pickUp(ISSUER);
        expect(yield* second.service.step).toEqual(Option.some("done"));
        const final = yield* h.archived(intentId);
        expect(final.pickup?.pickedUp).toEqual([ISSUER, A]);
        expect(final.pickup?.missing).toEqual([]);
      }),
    );

    it.effect("starts no work on an unreadable verdict while the watchdog can roll back", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, second } = yield* restartUnconfirmed(h);
        yield* h.breakStatus(intentId);
        yield* second.service.holdForVerdict;
        expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
        // Past the four minutes that used to end the wait; the watchdog waits for eight.
        yield* TestClock.adjust(Duration.minutes(limits.verdictWaitMinutes + 1));
        expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(h.sent.filter((m) => kindOf(m) === "continue")).toEqual([]);
        expect(h.resumedQueues()).toBe(0);
        yield* TestClock.adjust(Duration.seconds(limits.ackTimeoutSeconds));
        yield* whileClockRuns(second.service.awaitVerdict);
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        expect((yield* h.pending).outcome?.result).toBe("unknown");
      }),
    );

    it.effect("leaves a watchdog that waits longer for a big database its turn", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched, second } = yield* restartUnconfirmed(h);
        const ackWithinSeconds = 1200;
        yield* h.writeStatus(intentId, { ...launched, ackWithinSeconds });
        expect(yield* second.service.holdForVerdict).toBe(true);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS + 60));
        yield* Effect.flip(second.service.admitCommand);
        // Not even when the status cannot be read for a moment.
        yield* h.breakStatus(intentId);
        yield* TestClock.adjust(Duration.seconds(60));
        yield* Effect.flip(second.service.admitCommand);
        yield* h.writeStatus(intentId, { ...launched, ackWithinSeconds });
        yield* TestClock.adjust(
          Duration.seconds(ackWithinSeconds + 240 - ROLLBACK_WINDOW_SECONDS - 121),
        );
        expect(yield* refuses(h, TARGET)).toBe(true); // a restart one second before the end
        yield* Effect.flip(second.service.admitCommand);
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        // The watchdog's wait and what it needs after that are over: nobody else will decide.
        yield* TestClock.adjust(Duration.seconds(1));
        expect(yield* refuses(h, TARGET)).toBe(false);
        yield* whileClockRuns(second.service.awaitVerdict);
        yield* second.service.admitCommand;
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
      }),
    );

    it.effect("assumes the longest wait until it has read how long the watchdog waits", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched } = yield* restartUnconfirmed(h);
        yield* h.breakStatus(intentId);
        expect(yield* refuses(h, TARGET)).toBe(true);
        // Launched 400 s ago, so the watchdog of a big database decides 800 s from now.
        yield* TestClock.adjust(Duration.seconds(400));
        const { service } = yield* h.boot(TARGET);
        expect(yield* service.holdForVerdict).toBe(true);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS + 100));
        expect(yield* service.holdForVerdict).toBe(true);
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        // A status without a usable wait says nothing about it.
        for (const ackWithinSeconds of [undefined, 0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
          const { ackWithinSeconds: _, ...rest } = launched;
          yield* h.writeStatus(
            intentId,
            ackWithinSeconds === undefined ? rest : { ...rest, ackWithinSeconds },
          );
          expect(yield* service.holdForVerdict).toBe(true);
        }
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        // A status that says a shorter wait ends it sooner.
        yield* h.writeStatus(intentId, launched);
        expect(yield* service.holdForVerdict).toBe(false);
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
      }),
    );

    it.effect("refuses while a live watchdog's update can be seen in no file", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched } = yield* restartUnconfirmed(h);
        yield* h.breakStatus(intentId);
        yield* h.editIntent(gaveUp);
        expect(yield* refuses(h, TARGET)).toBe(true);
        expect(yield* refuses(h, FROM)).toBe(false); // the record names another version
        yield* h.dropIntent;
        const { service } = yield* h.boot(TARGET);
        expect(yield* service.holdForVerdict).toBe(true);
        yield* Effect.flip(service.admitCommand);

        // The status is readable again: its wait counts, and only a claim ends it.
        yield* h.writeStatus(intentId, { ...launched, ackWithinSeconds: 1200 });
        yield* TestClock.adjust(Duration.seconds(UNKNOWN_WINDOW_SECONDS - 1));
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* Effect.flip(service.admitCommand);
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        yield* whileClockRuns(service.awaitVerdict);
        yield* service.admitCommand;
        expect((yield* h.takeClaim(intentId)).by).toBe("server");

        // A result opens T3 at once, and so does a lock that a dead watchdog left behind.
        yield* h.breakStatus(intentId);
        const { service: next } = yield* h.boot(TARGET);
        expect(yield* next.holdForVerdict).toBe(true);
        yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
        yield* whileClockRuns(next.awaitVerdict);
        yield* next.admitCommand;
        yield* h.breakStatus(intentId);
        yield* TestClock.adjust(Duration.hours(1));
        yield* h.ageLock;
        expect(yield* refuses(h, TARGET)).toBe(false);
      }),
    );

    it.effect("refuses commands exactly while the watchdog can roll back", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        expect(yield* refuses(h, TARGET)).toBe(false); // no update at all

        const { intentId, launched, second } = yield* restartUnconfirmed(h);
        expect(yield* second.service.holdForVerdict).toBe(true);
        expect((yield* Effect.flip(second.service.admitCommand))._tag).toBe(
          "UpdateUnconfirmedError",
        );
        expect(yield* refuses(h, TARGET)).toBe(true); // T3 restarted again inside the window
        expect(yield* refuses(h, FROM)).toBe(false); // rolled back: its database is the restored one

        for (const outcome of ["installed", "rolled_back", "failed"] as const) {
          yield* h.writeStatus(intentId, { phase: "done", outcome });
          expect(yield* refuses(h, TARGET)).toBe(false);
        }
        yield* h.breakStatus(intentId);
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* h.unlock; // the watchdog ended
        expect(yield* refuses(h, TARGET)).toBe(false);
        expect((yield* h.takeClaim(intentId)).by).toBe("server");

        // A restart does not start the wait again: it counts from when T3 was launched.
        yield* h.lock(intentId);
        yield* h.writeStatus(intentId, launched);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS - 1));
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* TestClock.adjust(Duration.seconds(1));
        expect(yield* refuses(h, TARGET)).toBe(false);
        expect((yield* h.takeClaim(intentId)).by).toBe("server");

        // Without that time the wait counts from this start, unless the lock is a leftover.
        yield* h.breakStatus(intentId);
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* h.ageLock;
        yield* TestClock.adjust(Duration.hours(1));
        expect(yield* refuses(h, TARGET)).toBe(false);
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
      }),
    );

    it.effect("refuses while the lock names an update still being judged, without its record", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched } = yield* restartUnconfirmed(h);
        // The old server gave up on a stalled watchdog, which then installed after all.
        yield* h.editIntent(gaveUp);
        expect(yield* refuses(h, TARGET)).toBe(true);
        expect(yield* refuses(h, FROM)).toBe(false);
        yield* h.dropIntent;
        expect(yield* refuses(h, TARGET)).toBe(true);
        expect(yield* refuses(h, TARGET)).toBe(true); // restarted again inside the window
        expect(yield* refuses(h, FROM)).toBe(false);

        // A rollback says `installing` too, and somebody may open the new version meanwhile.
        yield* h.writeStatus(intentId, { phase: "installing" });
        expect(yield* refuses(h, TARGET)).toBe(true);
        expect(yield* refuses(h, FROM)).toBe(false);
        // Anything that does not name such an update opens T3 at once, as without an update.
        for (const outcome of ["installed", "rolled_back", "failed"] as const) {
          yield* h.writeStatus(intentId, { ...launched, outcome });
          expect(yield* refuses(h, TARGET)).toBe(false);
        }
        yield* h.writeStatus(intentId, launched);
        yield* h.breakLock; // it is there, so a watchdog is busy with some update
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* h.unlock;
        expect(yield* refuses(h, TARGET)).toBe(false);

        // The bound and the claim are those of an update with a record.
        yield* h.lock(intentId);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS - 1));
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* TestClock.adjust(Duration.seconds(1));
        expect(yield* refuses(h, TARGET)).toBe(false);
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
        yield* h.writeStatus(intentId, {
          ...launched,
          updatedAt: DateTime.formatIso(yield* DateTime.now),
        });
        expect(yield* refuses(h, TARGET)).toBe(true);
        yield* TestClock.adjust(Duration.hours(1));
        yield* h.ageLock; // left by a watchdog that died
        expect(yield* refuses(h, TARGET)).toBe(false);
      }),
    );

    it.effect("acknowledges a late install after the old server archived the update", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched, second } = yield* restartUnconfirmed(h);
        yield* h.dropIntent;
        yield* h.writeStatus(intentId, { phase: "installing" });
        const { reasons, layer } = yield* loggedReasons;
        expect(yield* second.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
        yield* second.service.consumePending;
        expect(yield* whileClockRuns(Queue.take(reasons))).toBe("watchdog's turn");
        expect(yield* h.exists("ack", intentId)).toBe(false);
        yield* h.writeStatus(intentId, launched);
        expect(yield* whileClockRuns(Queue.take(reasons))).toBe("watchdog's turn");
        expect(JSON.parse(yield* h.read("ack", intentId))).toEqual({
          id: intentId,
          serverVersion: TARGET,
        });
        yield* Effect.flip(second.service.admitCommand);
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
        yield* whileClockRuns(second.service.awaitVerdict);
        yield* second.service.admitCommand;
        expect(yield* second.service.step).toEqual(Option.none());
      }),
    );

    it.effect("continues the threads of an update it gave up on once, after the verdict", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { intentId, second } = yield* restartUnconfirmed(h);
        yield* h.editIntent(gaveUp);
        const { reasons, layer } = yield* loggedReasons;
        expect(yield* second.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
        expect(yield* h.exists("ack", intentId)).toBe(false);
        yield* second.service.consumePending;
        expect(yield* whileClockRuns(Queue.take(reasons))).toBe("watchdog's turn");
        expect(yield* h.exists("ack", intentId)).toBe(true);
        yield* Effect.flip(second.service.admitCommand);
        for (let round = 0; round < 3; round++) {
          expect(yield* second.service.step).toEqual(Option.some("resuming"));
          yield* TestClock.adjust(Duration.minutes(limits.pickupMinutes));
        }
        expect(h.sent.filter((m) => kindOf(m) === "continue")).toEqual([]);
        expect((yield* h.pending).threads.map((thread) => thread.phase)).toEqual([
          "paused",
          "paused",
        ]);
        yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
        yield* whileClockRuns(second.service.awaitVerdict);
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        h.pickUp(ISSUER);
        h.pickUp(A);
        expect(yield* second.service.step).toEqual(Option.some("done"));
        expect((yield* h.archived(intentId)).outcome?.result).toBe("installed");
        expect(
          h.sent.filter((m) => kindOf(m) === "continue").map((message) => message.threadId),
        ).toEqual([ISSUER, A]);
      }),
    );

    it.effect("acknowledges the judged update without advancing another update's journal", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched, second } = yield* restartUnconfirmed(h);
        // The record already belongs to the next update, whose watchdog stopped.
        yield* h.editIntent((intent) => {
          intent.id = "update-next";
        });
        yield* h.copyFolder(intentId, "update-next");
        yield* h.writeStatus("update-next", { phase: "done", outcome: "failed" });
        yield* h.writeStatus(intentId, launched);
        const before = yield* h.pending;
        const { reasons, layer } = yield* loggedReasons;
        expect(yield* second.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
        yield* second.service.consumePending;
        yield* second.service.step;
        expect(yield* whileClockRuns(Queue.take(reasons))).toBe("watchdog's turn");
        expect(JSON.parse(yield* h.read("ack", intentId))).toEqual({
          id: intentId,
          serverVersion: TARGET,
        });
        expect(yield* h.exists("ack", "update-next")).toBe(false);
        expect(yield* h.pending).toEqual(before);
        yield* Effect.flip(second.service.admitCommand);
        expect(h.sent.filter((m) => kindOf(m) === "continue")).toEqual([]);
        yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
        yield* whileClockRuns(second.service.awaitVerdict);
        yield* second.service.admitCommand;
      }),
    );

    it.effect.skipIf(!WINDOWS)(
      "recovers the ID of an unreadable old lock before accepting commands",
      () =>
        Effect.gen(function* () {
          const h = yield* harness([running(ISSUER)]);
          const { intentId, second } = yield* restartUnconfirmed(h);
          const files = yield* h.inServer(Intent.paths(intentId));
          const watchdog = yield* pausedWatchdog;
          expect(yield* watchdog.claim(files.watchdogLive)).toBe(true);
          yield* h.dropIntent;
          yield* h.breakLock;
          yield* h.ageLock;
          yield* TestClock.adjust(Duration.hours(2));
          const { reasons, layer } = yield* loggedReasons;
          expect(yield* second.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
          yield* second.service.consumePending;
          yield* Effect.flip(second.service.admitCommand);
          expect(yield* h.exists("ack", intentId)).toBe(false);
          yield* h.lock(intentId);
          yield* h.ageLock;
          expect(yield* whileClockRuns(Queue.take(reasons))).toBe("watchdog's turn");
          expect(yield* h.exists("ack", intentId)).toBe(true);
          expect(yield* h.lookAtClaim(intentId)).toBe("free");
          yield* Effect.flip(second.service.admitCommand);
          yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
          yield* whileClockRuns(second.service.awaitVerdict);
          yield* second.service.admitCommand;
        }),
    );

    it.effect.each(["temporary", "persistent", "different lock", "installing", "claimed"])(
      "rechecks late acknowledgement after a write conflict: %s",
      (conflict) =>
        Effect.gen(function* () {
          const h = yield* harness([running(ISSUER)]);
          const { intentId } = yield* restartUnconfirmed(h);
          yield* h.dropIntent;
          const fs = yield* FileSystem.FileSystem;
          const files = yield* h.inServer(Intent.paths(intentId));
          const writes: number[] = [];
          const { service } = yield* h.boot(TARGET).pipe(
            Effect.provideService(FileSystem.FileSystem, {
              ...fs,
              writeFileString: (file, data, options) =>
                Effect.gen(function* () {
                  if (file === files.ack) {
                    writes.push(yield* Clock.currentTimeMillis);
                    if (writes.length === 1 || conflict === "persistent") {
                      if (conflict === "different lock")
                        yield* fs.writeFileString(files.lock, '{"id":"other"}');
                      if (conflict === "installing") {
                        const status = JSON.parse(yield* fs.readFileString(files.status));
                        yield* fs.writeFileString(
                          files.status,
                          JSON.stringify({ ...status, phase: "installing" }),
                        );
                      }
                      if (conflict === "claimed")
                        yield* fs.writeFileString(files.rollbackClaim, "{}");
                      // A directory cannot be opened for writing as a file.
                      return yield* fs.writeFileString(files.dir, data, options);
                    }
                  }
                  return yield* fs.writeFileString(file, data, options);
                }),
            }),
          );
          const { reasons, layer } = yield* loggedReasons;
          expect(yield* service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
          yield* service.consumePending;
          const result = yield* whileClockRuns(
            Effect.raceFirst(Queue.take(reasons), Effect.as(service.awaitVerdict, "accepted")),
          );
          expect(result).toBe(conflict === "claimed" ? "accepted" : "watchdog's turn");
          const retry = conflict === "temporary" || conflict === "persistent";
          expect(writes).toHaveLength(retry ? 2 : 1);
          if (retry) expect(writes[1]! - writes[0]!).toBeGreaterThanOrEqual(1000);
          expect(yield* h.exists("ack", intentId)).toBe(conflict === "temporary");
        }),
    );

    it.effect("claims the decision before it accepts, and a second restart keeps it", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched } = yield* restartUnconfirmed(h);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS));
        const at = DateTime.formatIso(yield* DateTime.now);
        expect(yield* refuses(h, TARGET)).toBe(false);
        // The watchdog's clock may still allow a rollback; the claim already forbids it.
        yield* h.writeStatus(intentId, { ...launched, updatedAt: at });
        expect(yield* refuses(h, TARGET)).toBe(false);
        expect(yield* h.takeClaim(intentId)).toEqual({ id: intentId, by: "server", at });
        expect(yield* refuses(h, TARGET)).toBe(true);
        // The intent is unreadable: the lock names the update as well.
        yield* h.breakIntent;
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS));
        expect(yield* refuses(h, TARGET)).toBe(false);
        expect((yield* h.takeClaim(intentId)).id).toBe(intentId);
      }),
    );

    it.effect.skipIf(!WINDOWS)(
      "leaves rollback to a sleeping watchdog across a clock jump and another restart",
      () =>
        Effect.gen(function* () {
          const h = yield* harness([running(ISSUER)]);
          const { intentId, second } = yield* restartUnconfirmed(h);
          const watchdog = yield* pausedWatchdog;
          const path = yield* Path.Path;
          const { dir } = yield* h.inServer(Intent.paths(intentId));
          expect(yield* watchdog.claim(path.join(dir, "watchdog.live"))).toBe(true);
          yield* h.ageLock;
          yield* TestClock.adjust(Duration.hours(2));
          expect(yield* second.service.holdForVerdict).toBe(true);
          yield* Effect.flip(second.service.admitCommand);
          yield* h.dropIntent;
          yield* h.breakStatus(intentId);
          expect(yield* refuses(h, TARGET)).toBe(true);
          expect(yield* h.lookAtClaim(intentId)).toBe("free");
          expect(yield* watchdog.claim(yield* h.claimFile(intentId))).toBe(true);
          yield* watchdog.die;
          yield* whileClockRuns(second.service.awaitVerdict);
          yield* second.service.admitCommand;
        }),
    );

    it.effect.skipIf(!WINDOWS)(
      "refuses past every bound while the watchdog rolls back, and accepts once it died",
      () =>
        Effect.gen(function* () {
          const h = yield* harness([running(ISSUER)]);
          const { intentId, second } = yield* restartUnconfirmed(h);
          const watchdog = yield* pausedWatchdog;
          expect(yield* watchdog.claim(yield* h.claimFile(intentId))).toBe(true);
          expect(yield* h.lookAtClaim(intentId)).toBe("held"); // any other error gives up some time
          yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS));
          expect(yield* second.service.holdForVerdict).toBe(true);
          yield* second.service.step;
          yield* TestClock.adjust(Duration.hours(2));
          expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
          yield* h.unlock;
          expect(yield* refuses(h, TARGET)).toBe(true);
          expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
          expect(h.sent.filter((m) => kindOf(m) === "continue")).toEqual([]);
          yield* h.lock(intentId);
          yield* h.breakIntent;
          expect(yield* refuses(h, TARGET)).toBe(true);
          expect(yield* refuses(h, FROM)).toBe(false); // rolled back already
          yield* Effect.flip(second.service.admitCommand);

          yield* watchdog.die;
          yield* whileClockRuns(second.service.awaitVerdict);
          yield* second.service.admitCommand;
          expect(yield* refuses(h, TARGET)).toBe(false);
          expect((yield* h.takeClaim(intentId)).by).toBe("watchdog");
        }),
    );

    it.effect.skipIf(!WINDOWS)("leaves a late watchdog nothing to claim", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId } = yield* restartUnconfirmed(h);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS));
        expect(yield* refuses(h, TARGET)).toBe(false);
        const watchdog = yield* pausedWatchdog;
        expect(yield* watchdog.claim(yield* h.claimFile(intentId))).toBe(false);
        expect(yield* refuses(h, TARGET)).toBe(false);
      }),
    );

    it.effect.skipIf(!WINDOWS)("lets exactly one side win when both claim at once", () =>
      Effect.gen(function* () {
        const h = yield* harness([]);
        const watchdog = yield* pausedWatchdog;
        for (let round = 0; round < 60; round++) {
          const { server, watchdogWon } = yield* h.race(`race-${round}`, round % 3, watchdog.claim);
          expect(server).toBe(watchdogWon ? "held" : "decided");
        }
      }),
    );

    it.effect.skipIf(!WINDOWS)(
      "does not repeat the full wait for a leftover lock and an inaccessible claim",
      () =>
        Effect.gen(function* () {
          const h = yield* harness([running(ISSUER)]);
          const { intentId } = yield* restartUnconfirmed(h);
          yield* h.dropIntent;
          yield* h.denyClaim(intentId);
          yield* h.ageLock;
          yield* TestClock.adjust(Duration.hours(2));
          // A legacy watchdog left no handle. Only a short retry remains after its lock expired.
          for (let boot = 0; boot < 2; boot++) {
            const { service } = yield* h.boot(TARGET);
            const { reasons, layer } = yield* loggedReasons;
            expect(yield* service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
            expect(
              yield* whileClockRuns(
                Effect.raceFirst(Queue.take(reasons), Effect.as(service.awaitVerdict, "accepted")),
              ),
            ).toBe("accepted");
            yield* service.admitCommand;
          }
          const files = yield* h.inServer(Intent.paths(intentId));
          const watchdog = yield* pausedWatchdog;
          expect(yield* watchdog.claim(files.watchdogLive)).toBe(true);
          const { service } = yield* h.boot(TARGET);
          const { reasons, layer } = yield* loggedReasons;
          expect(yield* service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
          expect(
            yield* whileClockRuns(
              Effect.raceFirst(Queue.take(reasons), Effect.as(service.awaitVerdict, "accepted")),
            ),
          ).toBe("claim held");
          yield* watchdog.die;
          yield* whileClockRuns(service.awaitVerdict);
          yield* h.lock(intentId);
          expect(yield* refuses(h, TARGET)).toBe(false);
          // A marker we cannot probe is not evidence that the process is gone.
          const fs = yield* FileSystem.FileSystem;
          yield* fs.chmod(files.watchdogLive, 0o444);
          yield* Effect.addFinalizer(() => Effect.ignore(fs.chmod(files.watchdogLive, 0o666)));
          yield* h.ageLock;
          const uncertain = yield* h.boot(TARGET);
          expect(yield* uncertain.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
          expect(
            yield* whileClockRuns(
              Effect.raceFirst(
                Queue.take(reasons),
                Effect.as(uncertain.service.awaitVerdict, "accepted"),
              ),
            ),
          ).toBe("claim failing");
        }),
    );

    it.effect("still opens T3 when the claim can never be written, long after any rollback", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId } = yield* restartUnconfirmed(h);
        const second = yield* h.boot(TARGET, { ackTimeoutSeconds: 1 });
        yield* h.dropFolder(intentId);
        yield* TestClock.adjust(Duration.seconds(UNKNOWN_WINDOW_SECONDS));
        const from = DateTime.toEpochMillis(yield* DateTime.now);
        expect(yield* second.service.holdForVerdict).toBe(true);
        yield* whileClockRuns(second.service.awaitVerdict);
        const waited = DateTime.toEpochMillis(yield* DateTime.now) - from;
        expect(waited).toBeGreaterThanOrEqual(4 * MINUTE);

        // Without its lock the watchdog has ended, so a few tries are enough.
        yield* h.unlock;
        const third = yield* h.boot(TARGET);
        expect(yield* third.service.holdForVerdict).toBe(true);
        yield* whileClockRuns(third.service.awaitVerdict);
        yield* third.service.admitCommand;
      }),
    );

    it.effect("logs once a minute why it still refuses", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId } = yield* restartUnconfirmed(h);
        const { reasons, layer } = yield* loggedReasons;
        const patient = yield* h.boot(TARGET, { ackTimeoutSeconds: 1_000_000 });
        const from = DateTime.toEpochMillis(yield* DateTime.now);
        expect(yield* patient.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
        expect(yield* whileClockRuns(Queue.take(reasons))).toBe("watchdog's turn");
        const waited = DateTime.toEpochMillis(yield* DateTime.now) - from;
        expect(waited).toBeGreaterThanOrEqual(59_000);

        // The claim cannot be written: T3 opens after 241 tries, one a second.
        const failing = yield* loggedReasons;
        const { service } = yield* h.boot(TARGET, { ackTimeoutSeconds: 1 });
        yield* h.dropFolder(intentId);
        yield* TestClock.adjust(Duration.seconds(UNKNOWN_WINDOW_SECONDS));
        expect(yield* service.holdForVerdict.pipe(Effect.provide(failing.layer))).toBe(true);
        yield* whileClockRuns(service.awaitVerdict);
        expect(yield* Queue.clear(failing.reasons)).toEqual(Array(3).fill("claim failing"));
      }),
    );

    it.effect.skipIf(!WINDOWS)("logs that a live watchdog holds the claim", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, second } = yield* restartUnconfirmed(h);
        const watchdog = yield* pausedWatchdog;
        expect(yield* watchdog.claim(yield* h.claimFile(intentId))).toBe(true);
        const { reasons, layer } = yield* loggedReasons;
        expect(yield* second.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
        expect(yield* whileClockRuns(Queue.take(reasons))).toBe("claim held");
      }),
    );

    it.effect.skipIf(!WINDOWS)(
      "takes a claim it may not open for held, but only while that watchdog can live",
      () =>
        Effect.gen(function* () {
          const h = yield* harness([running(ISSUER)]);
          const { intentId } = yield* restartUnconfirmed(h);
          yield* h.denyClaim(intentId);
          yield* TestClock.adjust(Duration.minutes(5));
          const { reasons, layer } = yield* loggedReasons;
          const second = yield* h.boot(TARGET, { ackTimeoutSeconds: 1 });
          expect(yield* second.service.holdForVerdict.pipe(Effect.provide(layer))).toBe(true);
          // 300 tries; a claim that cannot be written ends the wait after 241.
          expect(
            yield* whileClockRuns(
              Effect.raceFirst(
                Queue.takeN(reasons, 5),
                Effect.as(second.service.awaitVerdict, "accepted"),
              ),
            ),
          ).toEqual(Array(5).fill("claim held"));
          yield* Effect.flip(second.service.admitCommand);
          yield* h.unlock; // that watchdog ended
          yield* whileClockRuns(second.service.awaitVerdict);

          yield* h.lock(intentId);
          yield* TestClock.adjust(Duration.hours(1));
          yield* h.ageLock; // or it died
          const third = yield* h.boot(TARGET, { ackTimeoutSeconds: 1 });
          expect(yield* third.service.holdForVerdict).toBe(true);
          yield* whileClockRuns(third.service.awaitVerdict);
          yield* third.service.admitCommand;
        }),
    );

    it.effect("waits for the verdict when it does not know that the watchdog was released", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, second } = yield* restartUnconfirmed(h);
        yield* h.editIntent((intent) => {
          delete (intent.watchdog as Record<string, unknown>).goAt;
        });
        yield* h.dropRelease(intentId);
        expect(yield* second.service.holdForVerdict).toBe(true);
        expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
        yield* Effect.flip(second.service.admitCommand);
        yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        expect((yield* h.pending).outcome?.result).toBe("installed");
        yield* second.service.admitCommand;
      }),
    );

    it.effect("accepts commands again as soon as the update is confirmed", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, second } = yield* restartUnconfirmed(h);
        yield* second.service.holdForVerdict;
        yield* second.service.step;
        expect(yield* h.exists("ack", intentId)).toBe(true);
        yield* Effect.flip(second.service.admitCommand);
        yield* h.writeStatus(intentId, { phase: "done", outcome: "installed" });
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        yield* second.service.admitCommand;
      }),
    );

    it.effect("accepts commands again once the watchdog is gone, without any step", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId } = yield* restartUnconfirmed(h);
        yield* h.breakStatus(intentId);
        const { service } = yield* TestClock.withLive(h.boot(TARGET));
        yield* TestClock.withLive(service.holdForVerdict);
        yield* Effect.flip(service.admitCommand);
        yield* h.unlock;
        yield* service.awaitVerdict;
        yield* service.admitCommand;
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
      }),
    );

    it.effect("accepts commands again at the bound when nothing about the update is readable", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId } = yield* restartUnconfirmed(h);
        yield* h.breakStatus(intentId);
        yield* h.breakIntent;
        yield* h.breakLock;
        yield* h.ageLock;
        yield* TestClock.adjust(Duration.hours(2));
        const fs = yield* FileSystem.FileSystem;
        const { lock } = yield* h.inServer(Intent.paths());
        let reads = 0;
        const { service } = yield* h.boot(TARGET).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            readFileString: (file, options) => {
              if (file !== lock) return fs.readFileString(file, options);
              reads++;
              return Effect.succeed("unreadable");
            },
          }),
        );
        expect(yield* service.holdForVerdict).toBe(true);
        yield* TestClock.adjust(Duration.seconds(UNKNOWN_WINDOW_SECONDS - 1));
        yield* Effect.flip(service.admitCommand);
        yield* whileClockRuns(service.awaitVerdict);
        yield* service.admitCommand;
        expect(reads).toBe(1 + UNKNOWN_WINDOW_SECONDS);
      }),
    );

    it.effect("claims the decision when only the lock cannot be read", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId } = yield* restartUnconfirmed(h);
        yield* h.editIntent(gaveUp);
        yield* h.breakLock;
        const { service } = yield* h.boot(TARGET);
        expect(yield* service.holdForVerdict).toBe(true);
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS - 1));
        yield* Effect.flip(service.admitCommand);
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        yield* whileClockRuns(service.awaitVerdict);
        yield* service.admitCommand;
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
      }),
    );

    it.effect("finds its update once the lock can be read again", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, launched } = yield* restartUnconfirmed(h);
        yield* h.dropIntent;
        yield* h.breakLock;
        const { service } = yield* h.boot(TARGET);
        expect(yield* service.holdForVerdict).toBe(true);
        const { service: other } = yield* h.boot(TARGET);
        expect(yield* other.holdForVerdict).toBe(true);
        yield* h.lock(intentId);
        yield* TestClock.withLive(Effect.sleep(Duration.millis(200)));
        // The end of the wait then needs the claim ...
        yield* TestClock.adjust(Duration.seconds(ROLLBACK_WINDOW_SECONDS - 1));
        yield* Effect.flip(service.admitCommand);
        expect(yield* h.lookAtClaim(intentId)).toBe("free");
        yield* whileClockRuns(service.awaitVerdict);
        expect((yield* h.takeClaim(intentId)).by).toBe("server");
        yield* whileClockRuns(other.awaitVerdict);

        // ... and a result opens T3 at once, with the lock still there.
        yield* h.breakLock;
        const { service: next } = yield* h.boot(TARGET);
        expect(yield* next.holdForVerdict).toBe(true);
        yield* h.lock(intentId);
        yield* h.writeStatus(intentId, { ...launched, phase: "done", outcome: "installed" });
        const before = DateTime.toEpochMillis(yield* DateTime.now);
        yield* whileClockRuns(next.awaitVerdict);
        yield* next.admitCommand;
        expect(DateTime.toEpochMillis(yield* DateTime.now) - before).toBeLessThan(
          ROLLBACK_WINDOW_SECONDS * 1000,
        );
      }),
    );

    it.effect("continues no thread that was stopped or settled before the restart", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A), running(B)]);
        const first = yield* h.boot(FROM);
        const intentId = yield* handOver(h, first);
        // A delegate its owner cancelled with task_cancel, and a thread settled meanwhile.
        h.shells.set(A, shell(A, { status: "interrupted", latestRunStopRequested: true }));
        h.shells.set(B, shell(B, { settledOverride: "settled" }));
        yield* h.writeStatus(intentId, {});
        expect(yield* first.service.step).toEqual(Option.some("handed_to_watchdog"));
        const second = yield* h.boot(TARGET);
        yield* h.writeStatus(intentId, {
          phase: "done",
          outcome: "installed",
          message: "Installed.",
        });
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        const continuations = h.sent.filter((m) => kindOf(m) === "continue");
        expect(continuations.map((m) => m.threadId)).toEqual([ISSUER]);
        expect(continuations[0]!.text).toContain("No other threads were paused.");
      }),
    );

    it.effect("retries a continuation once, then alerts the issuer", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { intentId, second } = yield* restartWith(h, {
          phase: "done",
          outcome: "installed",
          message: "Installed.",
        });
        h.pickUp(ISSUER);
        yield* TestClock.adjust(Duration.minutes(limits.pickupMinutes));
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        // The same message under the same command: if the first one landed, this adds nothing.
        const toA = h.sent.filter((m) => m.threadId === A && kindOf(m) === "continue");
        expect(toA.length).toBe(2);
        expect(toA[1]).toEqual(toA[0]);
        yield* TestClock.adjust(Duration.minutes(limits.pickupMinutes));
        expect(yield* second.service.step).toEqual(Option.some("done"));
        const alert = h.sent.find((m) => kindOf(m) === "alert-pickup")!;
        expect(alert.threadId).toBe(ISSUER);
        expect(alert.text).toContain(`Title ${A} (${A})`);
        expect((yield* h.archived(intentId)).pickup?.missing).toEqual([A]);
      }),
    );

    it.effect("reports a run that could not start, not one a person took out of the queue", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A), running(B)]);
        const { intentId, second } = yield* restartWith(h, {
          phase: "done",
          outcome: "installed",
          message: "Installed.",
        });
        h.pickUp(ISSUER);
        h.endUnstarted(A, "failed");
        h.endUnstarted(B, "cancelled");
        expect(yield* second.service.step).toEqual(Option.some("done"));
        expect(h.sent.filter((m) => kindOf(m) === "continue").length).toBe(3);
        const alert = h.sent.find((m) => kindOf(m) === "alert-pickup")!;
        expect(alert.text).toContain(`Title ${A} (${A})`);
        expect(alert.text).not.toContain(`Title ${B}`);
        expect((yield* h.archived(intentId)).pickup).toMatchObject({
          pickedUp: [ISSUER],
          missing: [A],
        });
      }),
    );

    it.effect("tells the issuer why a rollback happened and where the log is", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { intentId, second } = yield* restartWith(h, {
          phase: "done",
          outcome: "rolled_back",
          message: "The new build did not pass its health check.",
        });
        const issuer = h.sent.find((m) => kindOf(m) === "continue")!;
        expect(issuer.notification?.outcome).toBe("failed");
        expect(issuer.text).toContain(`rolled back to ${FROM}`);
        expect(issuer.text).toContain("did not pass its health check");
        expect(issuer.text).toContain("watchdog.log");
        h.pickUp(ISSUER);
        expect(yield* second.service.step).toEqual(Option.some("rolled_back"));
        expect((yield* h.archived(intentId)).outcome?.result).toBe("rolled_back");
      }),
    );

    it.effect("treats a release that was not recorded as the watchdog's when T3 restarts", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const first = yield* h.boot(FROM);
        const intentId = yield* handOver(h, first);
        yield* h.writeStatus(intentId, {});
        yield* h.write(
          "go",
          intentId,
          JSON.stringify({ id: intentId, at: "1970-01-01T00:00:00Z" }),
        );
        yield* h.write("closeClaim", intentId, JSON.stringify({ id: intentId, by: "watchdog" }));
        const second = yield* h.boot(FROM);
        expect(yield* second.service.step).toEqual(Option.some("handed_to_watchdog"));
        expect(h.resumedQueues()).toBe(0);
        expect((yield* h.pending).watchdog?.goAt).toBeDefined();
      }),
    );

    it.effect("holds nothing after a restart in the hold window and resumes what was parked", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const first = yield* h.boot(FROM);
        const intentId = yield* handOver(h, first);
        expect(yield* first.hold.isHeld).toBe(true);
        expect(h.resumedQueues()).toBe(0);
        // T3 restarts before the watchdog was released: the in-memory hold is gone.
        const second = yield* h.boot(FROM);
        expect(yield* second.hold.isHeld).toBe(false);
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        expect(yield* second.hold.isHeld).toBe(false);
        // Runs parked before the restart start again, counted from when the update began.
        expect(h.resumedQueues()).toBe(1);
        expect(h.resumedSince()).toEqual([(yield* h.pending).createdAt]);
        expect(yield* h.exists("go", intentId)).toBe(false);
        const resuming = yield* h.pending;
        expect(resuming.phase).toBe("resuming");
        expect(resuming.outcome?.result).toBe("failed");
        expect(resuming.outcome?.detail).toContain("nothing was installed");
        expect(yield* second.service.step).toEqual(Option.some("resuming"));
        expect(h.sent.filter((m) => kindOf(m) === "continue").map((m) => m.threadId)).toEqual([
          ISSUER,
        ]);
        yield* TestClock.adjust(Duration.seconds(10));
        h.pickUp(ISSUER);
        expect(yield* second.service.step).toEqual(Option.some("failed"));
        expect(yield* second.hold.isHeld).toBe(false);
        expect((yield* h.archived(intentId)).phase).toBe("failed");
      }),
    );

    it.effect("cancels an update the server restarted on before handing it over", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const first = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, first.service);
        yield* first.service.step;
        const second = yield* h.boot(FROM);
        expect(yield* second.service.step).toEqual(Option.some("cancelled"));
        expect(h.sent.find((m) => kindOf(m) === "alert-cancelled")?.threadId).toBe(ISSUER);
        expect((yield* h.archived(intentId)).endReason).toContain("restarted before");
      }),
    );
  });

  describe("why an update did not install, for clients", () => {
    const failureOf = (service: SafeUpdateService.SafeUpdateService["Service"]) =>
      service.failureChanges.pipe(Stream.take(1), Stream.runHead, Effect.map(Option.getOrThrow));

    it.effect("reports a cancelled update as cancelled, with its reason and before it ends", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER), running(A)]);
        const { service } = yield* h.boot(FROM);
        const { intentId } = yield* enqueue(h, service);
        yield* service.step;
        // What a client gets, up to the end of the update.
        const seen = yield* Stream.zipLatest(service.statusChanges, service.failureChanges).pipe(
          Stream.takeUntil(([status]) => status === null),
          Stream.runCollect,
          Effect.forkScoped({ startImmediately: true }),
        );
        yield* Effect.yieldNow;
        yield* h.writeStatus(intentId, {
          phase: "done",
          outcome: "failed",
          message: "The copied T3 did not answer within 120 s.",
        });
        expect(yield* service.step).toEqual(Option.some("cancelled"));
        const cancelled = {
          targetVersion: TARGET,
          detail: "The update watchdog stopped: The copied T3 did not answer within 120 s.",
          cancelled: true,
        };
        expect(yield* failureOf(service)).toEqual(cancelled);
        expect((yield* Fiber.join(seen)).at(-1)).toEqual([null, cancelled]);

        // The next update starts without the old reason.
        yield* enqueue(h, service);
        yield* service.step;
        expect(yield* failureOf(service)).toBeNull();
      }),
    );

    it.effect("reports an update that ended after the pause as cancelled if T3 never closed", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const server = yield* h.boot(FROM);
        yield* handOver(h, server);
        yield* TestClock.adjust(Duration.minutes(limits.holdCapMinutes));
        yield* h.editIntent((intent) => {
          intent.holdUntil = "1970-01-01T00:00:00.000Z";
        });
        h.shells.set(ISSUER, running(ISSUER));
        expect(yield* server.service.step).toEqual(Option.some("resuming"));
        const failure = yield* failureOf(server.service);
        expect(failure).toMatchObject({ targetVersion: TARGET, cancelled: true });
        expect(failure?.detail).toContain("nothing was installed");
      }),
    );

    it.effect("reports a rollback, and an old version without a verdict, as not cancelled", () =>
      Effect.gen(function* () {
        const h = yield* harness([running(ISSUER)]);
        const { second } = yield* restartWith(h, { phase: "done", outcome: "rolled_back" });
        const failure = yield* failureOf(second.service);
        expect(failure?.targetVersion).toBe(TARGET);
        expect(failure).not.toHaveProperty("cancelled");

        const silent = yield* harness([running(ISSUER)]);
        yield* restartUnconfirmed(silent);
        const old = yield* silent.boot(FROM);
        yield* old.service.step;
        yield* TestClock.adjust(Duration.minutes(limits.verdictWaitMinutes));
        expect(yield* old.service.step).toEqual(Option.some("resuming"));
        const unknown = yield* failureOf(old.service);
        expect(unknown?.detail).toContain("did not report a result");
        expect(unknown).not.toHaveProperty("cancelled");
      }),
    );
  });
});
