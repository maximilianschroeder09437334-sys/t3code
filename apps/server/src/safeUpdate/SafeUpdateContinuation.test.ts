/**
 * What a thread gets after a safe update restarted T3: real threads, runs, outbox and restart
 * recovery over one database file, opened by the server before the restart and the one after it.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import { TEST_MODEL_SELECTION } from "../../testkit/PersistenceFixtures.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import * as DispatchHold from "../orchestration-v2/DispatchHold.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as SafeUpdateConfig from "./SafeUpdateConfig.ts";
import * as Intent from "./SafeUpdateIntent.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";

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

  const send = Effect.fn("test.send")(function* (threadId: ThreadId, text: string) {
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
    yield* started(threadId, 1);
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
  ) =>
    Effect.gen(function* () {
      yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
      return yield* body(
        yield* SafeUpdateService.make({ runningVersion: TARGET, drive: false }).pipe(
          Effect.provide(
            Layer.mergeAll(
              config,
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

  return { cutByUpdate, updated, archived, turns: Ref.get(turns) };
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
});
