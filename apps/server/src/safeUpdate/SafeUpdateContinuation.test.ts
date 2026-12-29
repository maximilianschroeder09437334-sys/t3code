/**
 * What a thread gets after a safe update restarted T3: real threads, runs, outbox and restart
 * recovery over one database file, opened by the server before the restart and the one after it.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import * as DispatchHold from "../orchestration-v2/DispatchHold.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as SafeUpdateConfig from "./SafeUpdateConfig.ts";
import * as Intent from "./SafeUpdateIntent.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";
import { expect, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import { TEST_MODEL_SELECTION } from "../../testkit/PersistenceFixtures.ts";

const TARGET = "9.9.9";
const UPDATE = "update-1";
const THREAD = ThreadId.make("cut-by-the-update");
const ISSUER = ThreadId.make("issuer");

const world = Effect.fn("test.world")(function* (continueThreadsAfterServerUpdate = true) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-safe-update-continue-" });
  const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
  /** One server process; its turns stay open, so the next restart cuts them. */
  const server = Layer.suspend(() =>
    Layer.fresh(
      ProviderReplayHarness.layerWithRegistry(
        { name: "safe-update-continuation" },
        ProviderAdapterRegistry.layerFromAdapters([
          makeCapturingCodexAdapter(turns, {
            response: "Done.",
            modelSelection: TEST_MODEL_SELECTION,
            holdTurn: Effect.never,
          }),
        ]),
        {
          databaseLayer: SqlitePersistence.layerFromPath(path.join(baseDir, "state.sqlite")).pipe(
            Layer.provide(NodeServices.layer),
          ),
          runEffectWorker: false,
          continueThreadsAfterServerUpdate,
        },
      ),
    ),
  );
  const config = ServerConfig.layerTest(process.cwd(), baseDir);

  /** Starts a run; `run` is how many of the thread's runs have then reached the provider. */
  const send = Effect.fn("test.send")(function* (threadId: ThreadId, text: string, run = 1) {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "agent",
      creationSource: "server",
      commandId: CommandId.make(`${threadId}:send:${text}`),
      threadId,
      messageId: MessageId.make(`${threadId}:message:${text}`),
      text,
      attachments: [],
      modelSelection: TEST_MODEL_SELECTION,
      dispatchMode: { type: "start_immediately" },
    });
    yield* work;
    yield* started(threadId, run);
  });

  /** The old server: every thread is mid-turn when the watchdog closes T3. */
  const cutByUpdate = Effect.fn("test.cutByUpdate")(function* (threadIds: ReadonlyArray<ThreadId>) {
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      for (const threadId of threadIds) {
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${threadId}:create`),
          threadId,
          projectId: ProjectId.make("project"),
          title: `Title ${threadId}`,
          modelSelection: TEST_MODEL_SELECTION,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: baseDir,
        });
        yield* send(threadId, "Scheduled check.");
      }
      yield* recordUpdate(threadIds);
      yield* recovery.prepareForShutdown;
      yield* recovery.reconcile("shutdown");
    }).pipe(Effect.provide(server));
  });

  /** The update as the old server left it, and the watchdog's good verdict. */
  const recordUpdate = Effect.fn("test.recordUpdate")(function* (
    threadIds: ReadonlyArray<ThreadId>,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const intent: Intent.SafeUpdateIntent = {
      version: 2,
      id: UPDATE,
      revision: 0,
      ownerBoot: "old-server",
      createdAt: now,
      updatedAt: now,
      ...(threadIds.includes(ISSUER) ? { issuingThreadId: ISSUER } : {}),
      issuerTitle: "Settings",
      installerPath: path.join(baseDir, "setup.exe"),
      sha256: "a".repeat(64),
      targetVersion: TARGET,
      fromVersion: "9.9.8",
      installDir: baseDir,
      phase: "handed_to_watchdog",
      threads: threadIds.map((threadId) => ({
        threadId,
        title: `Title ${threadId}`,
        lastRunId: null,
        lastActivityAt: null,
        phase: "paused",
      })),
      watchdog: { launchedAt: now, handedAt: now, goAt: now },
    };
    yield* Effect.gen(function* () {
      yield* Intent.withWriter((lease) => Intent.record(intent, lease));
      yield* fs.writeFileString(
        (yield* Intent.paths(UPDATE)).status,
        yield* Intent.encodeStatus({
          id: UPDATE,
          phase: "done",
          outcome: "installed",
          targetVersion: TARGET,
          message: "Installed.",
          updatedAt: now,
        }),
      );
    }).pipe(Effect.provide(config));
  });

  /** The new server after its startup recovery, before its effect worker runs. */
  const updated = <A, E, R>(
    body: (update: SafeUpdateService.SafeUpdateService["Service"]) => Effect.Effect<A, E, R>,
    limits: Partial<SafeUpdateConfig.SafeUpdateLimits> = {},
    /** What the safe update gets instead of the server's own thread service. */
    broken: (threads: Threads, events: Events) => Threads = (threads) => threads,
  ) =>
    Effect.gen(function* () {
      yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const events = yield* EventSink.EventSinkV2;
      return yield* body(
        yield* SafeUpdateService.make({ runningVersion: TARGET, drive: false }).pipe(
          Effect.provide(
            Layer.mergeAll(
              config,
              Layer.succeed(
                ThreadManagementService.ThreadManagementService,
                broken(threads, events),
              ),
              DispatchHold.layer,
              Layer.succeed(SafeUpdateConfig.SafeUpdateConfig, {
                ...SafeUpdateConfig.defaults,
                ...limits,
              }),
              Layer.succeed(
                SafeUpdateService.SafeUpdateHost,
                SafeUpdateService.SafeUpdateHost.of({
                  platform: "win32",
                  defaultInstallDir: Option.none(),
                  fileVersion: () => Effect.succeedNone,
                  isElevated: Effect.succeed(false),
                  launchWatchdog: () => Effect.die("nothing is installed here"),
                }),
              ),
            ),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(server));

  const archived = Effect.gen(function* () {
    const files = yield* Intent.paths(UPDATE);
    return JSON.parse(yield* fs.readFileString(files.archived)) as Intent.SafeUpdateIntent;
  }).pipe(Effect.provide(config));

  return { cutByUpdate, updated, archived, send, turns: Ref.get(turns) };
});

type Threads = ThreadManagementService.ThreadManagementService["Service"];
type Events = EventSink.EventSinkV2["Service"];

/** The first send is refused, which the orchestrator remembers under that command's ID. */
const refusesFirstSend = (threads: Threads, events: Events): Threads => {
  let refused = false;
  return {
    ...threads,
    dispatch: (command) => {
      if (refused || command.type !== "message.dispatch") return threads.dispatch(command);
      refused = true;
      return Effect.gen(function* () {
        yield* events
          .commitRejectedCommand({
            commandId: command.commandId,
            threadId: command.threadId,
            commandType: command.type,
            rejectedAt: yield* DateTime.now,
            error: "Refused once.",
          })
          .pipe(Effect.orDie);
        return yield* Effect.die("Refused once.");
      });
    },
  };
};

const unreadableRuns = (threads: Threads): Threads => ({
  ...threads,
  getThreadRecords: () => Effect.die("The thread cannot be read."),
});

/** Everything T3's effect worker has to do now. */
const work = Effect.gen(function* () {
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  yield* worker.drain();
});

const runsOf = (threadId: ThreadId) =>
  Orchestrator.OrchestratorV2.pipe(
    Effect.flatMap((orchestrator) => orchestrator.getThreadProjection(threadId)),
    Effect.map(({ runs }) => runs),
  );

/** Waits until this many of the thread's runs reached the provider. */
const started = Effect.fn("test.started")(function* (threadId: ThreadId, runs: number) {
  const events = yield* EventSink.EventSinkV2;
  yield* events.stream({ threadId, afterSequence: 0 }).pipe(
    Stream.filterMap(({ event }) =>
      event.type === "run.updated" && event.payload.status === "running"
        ? Result.succeed(event.payload.id)
        : Result.failVoid,
    ),
    Stream.changes,
    Stream.take(runs),
    Stream.runDrain,
  );
});

it.layer(NodeServices.layer, { excludeTestServices: true })("safe update continuation", (it) => {
  it.effect.each(["recovery", "the update"] as const)(
    "continues a cut turn once when %s looks at it first",
    (first) =>
      Effect.gen(function* () {
        const { cutByUpdate, updated, archived, turns } = yield* world();
        yield* cutByUpdate([THREAD]);
        yield* updated((update) =>
          Effect.gen(function* () {
            if (first === "recovery") yield* work;
            yield* update.step;
            yield* work;
            yield* started(THREAD, 2);
            yield* update.step;
            yield* work;
            const runs = yield* runsOf(THREAD);
            expect(runs.map((run) => [run.status, run.restartContinuationOfRunId])).toEqual([
              ["cancelled", undefined],
              ["running", runs[0]!.id],
            ]);
          }),
        );
        expect((yield* turns).length).toBe(2);
        expect((yield* archived).pickup).toMatchObject({ pickedUp: [THREAD], missing: [] });
      }),
  );

  it.effect("continues a cut turn itself when restart recovery does not", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated } = yield* world(false);
      yield* cutByUpdate([THREAD]);
      yield* updated((update) =>
        Effect.gen(function* () {
          yield* work;
          yield* update.step;
          yield* work;
          const runs = yield* runsOf(THREAD);
          expect(runs.map((run) => run.userMessageId)).toEqual([
            `${THREAD}:message:Scheduled check.`,
            expect.stringContaining(`:continue:${THREAD}`),
          ]);
        }),
      );
    }),
  );

  it.effect("tells the issuer the result without asking it to continue again", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated } = yield* world();
      yield* cutByUpdate([ISSUER, THREAD]);
      yield* updated((update) =>
        Effect.gen(function* () {
          yield* work;
          yield* update.step;
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const { messages, runs } = yield* orchestrator.getThreadProjection(ISSUER);
          expect(runs.length).toBe(3);
          const result = messages.find((message) => message.id === runs[2]!.userMessageId)!;
          expect(result.text).toContain(`T3 Code was updated to ${TARGET}.`);
          expect(result.text).toContain(`Title ${THREAD}`);
          expect(result.text).not.toContain("Continue from your save point");
          expect((yield* runsOf(THREAD)).length).toBe(2);
        }),
      );
    }),
  );

  /** No time to pick up: every look after a send is the last one before the next attempt. */
  const impatient = { pickupMinutes: 0 };
  const CONTINUATION = expect.stringContaining(`:continue:${THREAD}`);

  it.effect("leaves a continuation queued behind a long run alone and reports it as waiting", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated, archived, send } = yield* world(false);
      yield* cutByUpdate([THREAD]);
      yield* updated(
        (update) =>
          Effect.gen(function* () {
            yield* work;
            yield* send(THREAD, "Something long.", 2);
            yield* update.step;
            const last = yield* update.step;
            yield* work;
            const runs = yield* runsOf(THREAD);
            expect(runs.map((run) => [run.status, run.userMessageId])).toEqual([
              ["cancelled", `${THREAD}:message:Scheduled check.`],
              ["running", `${THREAD}:message:Something long.`],
              ["queued", CONTINUATION],
            ]);
            expect(last).toEqual(Option.some("done"));
          }),
        impatient,
      );
      expect((yield* archived).pickup).toMatchObject({
        pickedUp: [],
        missing: [],
        waiting: [THREAD],
      });
    }),
  );

  it.effect("does not take another run for the pickup and sends a refused one again", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated, archived, send } = yield* world(false);
      yield* cutByUpdate([THREAD]);
      yield* updated(
        (update) =>
          Effect.gen(function* () {
            yield* work;
            expect(yield* update.step).toEqual(Option.some("resuming"));
            expect((yield* runsOf(THREAD)).length).toBe(1);
            yield* send(THREAD, "Something else.", 2);
            expect(yield* update.step).toEqual(Option.some("resuming"));
            expect((yield* runsOf(THREAD)).map((run) => run.userMessageId)).toEqual([
              `${THREAD}:message:Scheduled check.`,
              `${THREAD}:message:Something else.`,
              CONTINUATION,
            ]);
            const last = yield* update.step;
            expect(last).toEqual(Option.some("done"));
          }),
        impatient,
        refusesFirstSend,
      );
      expect((yield* archived).pickup).toMatchObject({ pickedUp: [], waiting: [THREAD] });
    }),
  );

  it.effect("sends nothing again to a thread settled while its continuation was missing", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated, archived } = yield* world(false);
      yield* cutByUpdate([THREAD]);
      yield* updated(
        (update) =>
          Effect.gen(function* () {
            const orchestrator = yield* Orchestrator.OrchestratorV2;
            yield* work;
            yield* update.step;
            yield* orchestrator.dispatch({
              type: "thread.settle",
              commandId: CommandId.make("settle"),
              threadId: THREAD,
            });
            const last = yield* update.step;
            const { runs, thread } = yield* orchestrator.getThreadProjection(THREAD);
            expect(runs.length).toBe(1);
            expect(thread.settledOverride).toBe("settled");
            expect(last).toEqual(Option.some("done"));
          }),
        impatient,
        refusesFirstSend,
      );
      expect((yield* archived).pickup).toMatchObject({ pickedUp: [], missing: [] });
    }),
  );

  it.effect("sends nothing again to a thread stopped while its continuation was queued", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated, archived, send } = yield* world(false);
      yield* cutByUpdate([THREAD]);
      yield* updated(
        (update) =>
          Effect.gen(function* () {
            const orchestrator = yield* Orchestrator.OrchestratorV2;
            yield* work;
            yield* send(THREAD, "Something long.", 2);
            yield* update.step;
            yield* orchestrator.dispatch({
              type: "thread.stop",
              commandId: CommandId.make("stop"),
              threadId: THREAD,
            });
            yield* work;
            const last = yield* update.step;
            const runs = yield* runsOf(THREAD);
            expect(runs.map((run) => [run.userMessageId, run.queueHeld])).toEqual([
              [`${THREAD}:message:Scheduled check.`, undefined],
              [`${THREAD}:message:Something long.`, undefined],
              [CONTINUATION, true],
            ]);
            expect(last).toEqual(Option.some("done"));
          }),
        impatient,
      );
      const { pickup } = yield* archived;
      expect(pickup).toMatchObject({ pickedUp: [], missing: [] });
      expect(pickup?.waiting ?? []).toEqual([]);
    }),
  );

  it.effect(
    "ends the update when restart recovery stays undecided, without a send of its own",
    () =>
      Effect.gen(function* () {
        const { cutByUpdate, updated, archived } = yield* world();
        yield* cutByUpdate([THREAD]);
        yield* updated(
          (update) =>
            Effect.gen(function* () {
              // The effect worker never runs, so recovery's own continuation stays due.
              yield* update.step;
              const last = yield* update.step;
              expect((yield* runsOf(THREAD)).length).toBe(1);
              expect(last).toEqual(Option.some("done"));
            }),
          impatient,
        );
        expect((yield* archived).pickup).toMatchObject({ missing: [], waiting: [THREAD] });
      }),
  );

  it.effect("sends nothing to a thread it cannot read and reports it as missing", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated, archived } = yield* world(false);
      yield* cutByUpdate([THREAD]);
      yield* updated(
        (update) =>
          Effect.gen(function* () {
            yield* work;
            yield* update.step;
            const last = yield* update.step;
            expect((yield* runsOf(THREAD)).length).toBe(1);
            expect(last).toEqual(Option.some("done"));
          }),
        impatient,
        unreadableRuns,
      );
      expect((yield* archived).pickup).toMatchObject({ pickedUp: [], missing: [THREAD] });
    }),
  );

  it.effect("tells the issuer the result when restart recovery stays undecided", () =>
    Effect.gen(function* () {
      const { cutByUpdate, updated } = yield* world();
      yield* cutByUpdate([ISSUER]);
      yield* updated(
        (update) =>
          Effect.gen(function* () {
            yield* update.step;
            yield* update.step;
            const orchestrator = yield* Orchestrator.OrchestratorV2;
            const { messages } = yield* orchestrator.getThreadProjection(ISSUER);
            const results = messages.filter((message) => message.id.includes(`:${UPDATE}:`));
            expect(results.length).toBe(1);
            expect(results[0]!.text).toContain(`T3 Code was updated to ${TARGET}.`);
            expect(results[0]!.text).not.toContain("Continue from your save point");
          }),
        impatient,
      );
    }),
  );
});
