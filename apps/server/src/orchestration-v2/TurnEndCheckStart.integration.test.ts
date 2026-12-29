// oxlint-disable effecttsgo/node-builtin-import -- reads and writes the staged destination directly
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  RUN_STOPPED_BY_USER_REASON,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import type {
  ProviderAdapter,
  ProviderAdapterEvent,
  ProviderAdapterTurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

import {
  type FakeHookProcess,
  makeFakeHookProcesses,
  settle,
  START_LINE,
} from "../../testkit/FakeHookProcess.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as HookRegistry from "../hooks/HookRegistry.ts";
import * as HookScriptRunner from "../hooks/HookScriptRunner.ts";
import * as HookStagingManager from "../hooks/HookStagingManager.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import { installationNoticeId } from "./runInterruptResult.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test-model" };
const projectId = ProjectId.make("project:check-start");
const threadId = ThreadId.make("thread:check-start");

/** A provider that starts turns and leaves every later event to the test. */
const fakeProvider = Effect.gen(function* () {
  const cwd = yield* checkpointWorkspace("turn-end-check-start");
  const events = yield* Queue.unbounded<ProviderAdapterEvent>();
  const interrupts: Array<{ turn: ProviderTurnId; starts: number }> = [];
  const started: Array<{
    readonly input: ProviderAdapterTurnInput;
    readonly turn: OrchestrationV2ProviderTurn;
  }> = [];
  const adapter: ProviderAdapter["Service"] = {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (open) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        return {
          instanceId,
          driver,
          providerSessionId: open.providerSessionId,
          providerSession: {
            id: open.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd,
            model: modelSelection.model,
            capabilities: CodexProviderCapabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: (thread) =>
            Effect.succeed({
              id: ProviderThreadId.make(`provider-thread:${thread.threadId}`),
              driver,
              providerInstanceId: instanceId,
              providerSessionId: open.providerSessionId,
              appThreadId: thread.threadId,
              ownerNodeId: null,
              nativeThreadRef: { driver, nativeId: "native-thread", strength: "strong" },
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (input) =>
            Effect.gen(function* () {
              const turn: OrchestrationV2ProviderTurn = {
                id: ProviderTurnId.make(`provider-turn:${input.attemptId}`),
                providerThreadId: input.providerThread.id,
                nodeId: input.rootNodeId,
                runAttemptId: input.attemptId,
                nativeTurnRef: {
                  driver,
                  nativeId: `native:${input.attemptId}`,
                  strength: "strong",
                },
                ordinal: input.providerTurnOrdinal,
                status: "running",
                startedAt: now,
                completedAt: null,
              };
              started.push({ input, turn });
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: turn,
              });
            }),
          steerTurn: () => Effect.die("unused"),
          interruptTurn: ({ providerTurnId }) =>
            Effect.sync(() => {
              interrupts.push({ turn: providerTurnId, starts: started.length });
            }),
          respondToRuntimeRequest: () => Effect.die("unused"),
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  };
  return { cwd, events, started, interrupts, adapter };
});

const STAGED_FILE = "page.txt";

/**
 * Lets the provider finish or interrupt one run with an active turn-end check. The
 * hook registry, script runner, ingestor, run execution and orchestrator are the real ones; only
 * the provider and the check's process are stand-ins.
 */
const whileCheckWaits = Effect.fn("whileCheckWaits")(function* <A, E, R>(
  body: (run: {
    readonly processes: ReadonlyArray<FakeHookProcess>;
    /** The check starts now and returns this decision. */
    readonly decide: (decision: unknown) => Effect.Effect<void>;
    readonly stop: Effect.Effect<void>;
    readonly sink: EventSink.EventSinkV2["Service"];
    readonly interrupts: ReadonlyArray<{ turn: ProviderTurnId; starts: number }>;
    readonly turnId: ProviderTurnId;
    readonly sendNext: Effect.Effect<void>;
    readonly terminalStatuses: Effect.Effect<ReadonlyArray<string>>;
    readonly stopOutcome: Effect.Effect<{ status: string; results: string[]; notices: string[] }>;
    /** Runs the queued work, which settles a stored Stop. */
    readonly drain: Effect.Effect<void>;
    /** Waits until the check's decision was acted on. */
    readonly decided: Effect.Effect<void>;
    readonly ended: Effect.Effect<{ readonly status: string; readonly failure: string }>;
    readonly installed: Effect.Effect<string>;
    readonly history: Effect.Effect<{
      status: string;
      notices: string;
      stops: string[];
      installing: ReadonlyArray<string | undefined>;
    }>;
    readonly session: HookStagingManager.HookStageSession;
    readonly disk: typeof HookStagingManager.installFiles;
  }) => Effect.Effect<A, E, R>,
  finish: "complete" | "interrupt" | "handoff" = "complete",
  provider?: { reason: string; stopBefore: boolean },
) {
  const fake = yield* fakeProvider;
  const checks = makeFakeHookProcesses();
  const layerRegistry = HookRegistry.layer.pipe(
    Layer.provide(
      HookScriptRunner.layer.pipe(
        Layer.provide(Layer.succeed(HookScriptRunner.HookProcess, checks.start)),
      ),
    ),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-check-start-" })),
    Layer.provide(NodeServices.layer),
  );
  const layerHooks = ProviderEventIngestor.layerProviderTurnEndHooks.pipe(
    Layer.provideMerge(layerRegistry),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:check-start")),
      }),
    ),
  );
  return yield* Effect.gen(function* () {
    const registry = yield* HookRegistry.HookRegistry;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const draft = yield* registry.createDraft({
      projectId,
      name: "Report format",
      event: "turn_end",
      script: 'return { decision: "allow" };',
    });
    yield* registry.approve({ projectId, hookId: draft.id, reviewedSha256: draft.scriptSha256 });

    const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
      orchestrator.streamDomainEvents.pipe(
        Stream.filter(predicate),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create"),
      threadId,
      projectId,
      title: "Check start",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "feature/x",
      worktreePath: fake.cwd,
      createdBy: "user",
      creationSource: "web",
    });
    const running = yield* watch(
      (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
    );
    const send = (id: string) =>
      orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(id),
        threadId,
        messageId: MessageId.make(`message:${id}`),
        text: "Build the page.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
    yield* send("send");
    yield* worker
      .drain()
      .pipe(
        Effect.andThen(Effect.yieldNow),
        Effect.repeat({ until: () => running.pollUnsafe() !== undefined }),
      );
    yield* Fiber.join(running);

    const { input: startedInput, turn } = fake.started[0]!;
    const { runId } = startedInput;
    const destination = NodePath.join(fake.cwd, STAGED_FILE);
    const disk = { ...HookStagingManager.installFiles };
    const session = {
      installFiles: disk,
      ...HookStagingManager.makeHookStageSession({
        workspaceRoot: fake.cwd,
        threadId,
        runId,
      }),
    };
    yield* Effect.promise(async () => {
      await NodeFSP.writeFile(destination, "old");
      await HookStagingManager.prepareHookStage(session);
      await HookStagingManager.stageHookFile(session, { path: STAGED_FILE, create: false });
      await HookStagingManager.writeHookStagedFile(session, { path: STAGED_FILE, contents: "new" });
    });
    const now = yield* DateTime.now;
    const over = yield* watch(
      (event) =>
        event.type === "run.updated" &&
        ["completed", "failed", "interrupted"].includes(event.payload.status),
    );
    yield* Queue.offer(fake.events, {
      type: "turn_item.updated",
      driver,
      turnItem: {
        id: TurnItemId.make("item:final"),
        threadId,
        runId: startedInput.runId,
        nodeId: startedInput.rootNodeId,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.id,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 110,
        status: "completed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "assistant_message",
        messageId: MessageId.make("message:final"),
        text: "**Next steps in order**\n1. Maxi: nothing needed right now.",
        streaming: false,
      },
    });
    if (finish === "handoff") {
      const moved = yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("bind-worktree"),
        threadId,
        expectedWorktreePath: fake.cwd,
        worktreePath: yield* checkpointWorkspace("turn-end-handoff"),
      });
      assert.isTrue(
        moved.storedEvents.some(({ event }) => event.type === "provider-session.detached"),
      );
    }
    const status = finish === "complete" ? "completed" : "interrupted";
    if (provider?.stopBefore) {
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make("stop-before"),
        threadId,
        runId,
      });
    }
    yield* Queue.offer(fake.events, {
      type: "provider_turn.updated",
      driver,
      providerTurn: { ...turn, status, completedAt: now },
    });
    yield* Queue.offer(fake.events, {
      type: "turn.terminal",
      driver,
      providerThreadId: turn.providerThreadId,
      providerTurnId: turn.id,
      runOrdinal: startedInput.runOrdinal,
      ...(provider === undefined ? {} : { reason: provider.reason }),
      status,
      failure: null,
      threadDisposition: "reusable",
    });

    if (finish === "complete") yield* checks.waitFor(0);
    return yield* body({
      sink: yield* EventSink.EventSinkV2,
      processes: checks.processes,
      interrupts: fake.interrupts,
      turnId: turn.id,
      sendNext: Effect.gen(function* () {
        const next = yield* watch(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        yield* send("next");
        yield* worker.drain();
        yield* Fiber.join(next);
        assert.lengthOf(fake.started, 2);
      }).pipe(Effect.orDie, Effect.scoped),
      terminalStatuses: Effect.gen(function* () {
        const throughSequence = yield* orchestrator.getThreadEventSequence(threadId);
        return yield* orchestrator.streamStoredEventsFrom({ threadId, throughSequence }).pipe(
          Stream.map(({ event }) => {
            // Checkpoint capture updates the settled run again without ending its attempt.
            if (event.type !== "run-attempt.updated" && event.type !== "turn-item.updated")
              return null;
            if (event.runId !== runId) return null;
            if (event.type === "run-attempt.updated" && event.payload.completedAt !== null)
              return event.payload.status;
            if (event.type === "turn-item.updated" && event.payload.type === "run_interrupt_result")
              return event.payload.type;
            return null;
          }),
          Stream.filter((status): status is NonNullable<typeof status> => status !== null),
          Stream.runCollect,
        );
      }).pipe(Effect.orDie),
      decide: (decision) =>
        Effect.sync(() => {
          const process = checks.processes[0]!;
          process.print(START_LINE);
          process.reply(decision);
          process.exit();
        }),
      stopOutcome: Effect.gen(function* () {
        const { runs, turnItems } = yield* orchestrator.getThreadProjection(threadId);
        // Count writes, since duplicate results with the same id would overwrite each other.
        const throughSequence = yield* orchestrator.getThreadEventSequence(threadId);
        const events = yield* orchestrator
          .streamStoredEventsFrom({ threadId, throughSequence })
          .pipe(Stream.runCollect);
        return {
          status: runs.find((run) => run.id === runId)!.status,
          results: events.flatMap(({ event }) =>
            event.type === "turn-item.updated" &&
            event.runId === runId &&
            event.payload.type === "run_interrupt_result"
              ? [event.payload.message]
              : [],
          ),
          notices: turnItems.flatMap((item) =>
            item.type === "system_notice" && item.title === "Stopped by the provider"
              ? [item.message]
              : [],
          ),
        };
      }).pipe(Effect.orDie),
      stop: orchestrator
        .dispatch({
          type: "run.interrupt",
          commandId: CommandId.make("stop"),
          threadId,
          runId,
        })
        .pipe(Effect.orDie, Effect.asVoid),
      drain: worker.drain().pipe(Effect.orDie, Effect.asVoid),
      decided: settle.pipe(
        Effect.repeat({
          until: () => HookStagingManager.getActiveHookStageSession(threadId, runId) === null,
        }),
        Effect.andThen(settle),
      ),
      ended: Fiber.join(over).pipe(
        Effect.andThen(orchestrator.getThreadProjection(threadId)),
        Effect.orDie,
        Effect.map((projection) => ({
          status: projection.runs.find((run) => run.id === runId)!.status,
          failure: projection.turnItems
            .flatMap((item) => (item.type === "error" ? [item.failure.message] : []))
            .join("\n"),
        })),
      ),
      installed: Effect.promise(() => NodeFSP.readFile(destination, "utf8")),
      history: orchestrator.getThreadProjection(threadId).pipe(
        Effect.orDie,
        Effect.map(({ runs, turnItems }) => ({
          status: runs.find((run) => run.id === runId)!.status,
          installing: turnItems.flatMap((item) =>
            item.id === installationNoticeId(startedInput.attemptId) &&
            item.type === "system_notice" &&
            item.status === "running"
              ? [item.level]
              : [],
          ),
          notices: turnItems
            .flatMap((item) => (item.type === "system_notice" ? [item.message] : []))
            .join("\n"),
          stops: turnItems
            .filter((item) => item.type.startsWith("run_interrupt_"))
            .map((item) => item.type),
        })),
      ),
      session,
      disk,
    });
  }).pipe(
    Effect.provide(
      ProviderReplayHarness.layerWithRegistry(
        { name: "turn-end-check-start" },
        ProviderAdapterRegistry.layerSingle(fake.adapter),
        { runEffectWorker: false },
      ).pipe(Layer.provideMerge(layerHooks)),
    ),
  );
});

const INSTALL = { decision: "allow", action: "install-staged-files" };

it.effect.each(["before", "during", "both"] as const)(
  "keeps the provider explanation and one Stop result (timing: %s)",
  (timing) => {
    const reason = "Stop hook: missing approval";
    return whileCheckWaits(
      ({ decide, stop, ended, drain, stopOutcome }) =>
        Effect.gen(function* () {
          if (timing !== "before") yield* stop;
          yield* decide({ decision: "allow" });
          yield* ended;
          yield* drain;
          assert.deepEqual(yield* stopOutcome, {
            status: "interrupted",
            results: [RUN_STOPPED_BY_USER_REASON],
            notices: [reason],
          });
        }),
      "complete",
      { reason, stopBefore: timing !== "during" },
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  },
);

describe("a turn-end check on a busy machine", () => {
  it.effect.each(["interrupt", "handoff"] as const)(
    "only the worktree handoff converts an unchecked interruption to completion (%s)",
    (finish) =>
      whileCheckWaits(
        ({ processes, ended, installed }) =>
          Effect.gen(function* () {
            assert.equal((yield* ended).status, finish === "handoff" ? "completed" : "interrupted");
            assert.lengthOf(processes, 0);
            assert.equal(yield* installed, "old");
          }),
        finish,
      ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("completes a run whose check starts late and allows it", () =>
    whileCheckWaits(({ decide, ended }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("50 seconds");
        yield* decide({ decision: "allow" });
        assert.deepEqual(yield* ended, { status: "completed", failure: "" });
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("blocks a run whose check starts late and denies it", () =>
    whileCheckWaits(({ decide, ended }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("50 seconds");
        yield* decide({ decision: "block", message: "Fix the report." });
        assert.deepEqual(yield* ended, { status: "failed", failure: "Fix the report." });
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("blocks a run whose check never starts, and says so", () =>
    whileCheckWaits(({ processes, ended, installed }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("60 seconds");
        assert.deepEqual(yield* ended, {
          status: "failed",
          failure: "An active hook never started; the operation was blocked.",
        });
        assert.isTrue(processes[0]!.killed);
        assert.equal(yield* installed, "old");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("staged files and a Stop during the turn-end check", () => {
  it.effect.each(["first hash", "second rename", "rollback", "rollback failure"] as const)(
    "records the disk outcome when stopped at the %s",
    (point) =>
      whileCheckWaits(
        ({
          session,
          disk,
          decide,
          stop,
          drain,
          ended,
          history,
          installed,
          decided,
          interrupts,
          turnId,
          sendNext,
          terminalStatuses,
        }) =>
          Effect.gen(function* () {
            const first = NodePath.join(session.workspaceRoot, STAGED_FILE);
            const second = NodePath.join(session.workspaceRoot, "second.txt");
            yield* Effect.promise(async () => {
              await NodeFSP.writeFile(second, "old");
              await HookStagingManager.stageHookFile(session, {
                path: "second.txt",
                create: false,
              });
              await HookStagingManager.writeHookStagedFile(session, {
                path: "second.txt",
                contents: "new",
              });
            });
            const held = Promise.withResolvers<void>();
            const release = Promise.withResolvers<void>();
            disk.sha256 = async (path) => {
              if (point === "first hash" && path === first) {
                held.resolve();
                await release.promise;
              }
              return HookStagingManager.installFiles.sha256(path);
            };
            disk.rename = async (source, target) => {
              if (target === second && point !== "first hash") {
                held.resolve();
                await release.promise;
                if (point !== "second rename") throw new Error("replacement failed");
              }
              if (
                point === "rollback failure" &&
                target === first &&
                String(source).includes("rollback")
              )
                throw new Error("restore failed");
              await NodeFSP.rename(source, target);
            };
            try {
              yield* decide(INSTALL);
              yield* Effect.promise(() => held.promise);
              yield* stop;
              yield* drain;
              const during = yield* history;
              if (point !== "first hash") assert.isEmpty(interrupts);
              release.resolve();
              yield* decided;
              assert.equal((yield* ended).status, "interrupted");
              assert.equal(
                yield* installed,
                point === "first hash" || point === "rollback" ? "old" : "new",
              );
              assert.equal(
                yield* Effect.promise(() => NodeFSP.readFile(second, "utf8")),
                point === "second rename" ? "new" : "old",
              );
              const after = yield* history;
              assert.sameMembers(after.stops, ["run_interrupt_request", "run_interrupt_result"]);
              if (point !== "first hash") {
                assert.equal(during.status, "running");
                assert.deepEqual(during.installing, ["info"]);
                if (point === "second rename") yield* sendNext;
                yield* drain;
                assert.deepEqual(interrupts, [{ turn: turnId, starts: 1 }]);
                assert.deepEqual(yield* terminalStatuses, ["interrupted", "run_interrupt_result"]);
                assert.include(
                  after.notices,
                  point === "second rename"
                    ? "Installed 2"
                    : point === "rollback"
                      ? "rolled back"
                      : "rollback needs attention for page.txt",
                );
              }
            } finally {
              release.resolve();
            }
          }),
      ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("rolls back a stuck verification after installation won", () =>
    whileCheckWaits(({ disk, decide, stop, drain, ended, history, installed }) =>
      Effect.gen(function* () {
        const held = Promise.withResolvers<void>();
        disk.timeoutMs = 500;
        let replaced = false;
        disk.rename = async (source, target) => {
          await NodeFSP.rename(source, target);
          replaced = true;
        };
        disk.sha256 = async (path) => {
          if (replaced) {
            held.resolve();
            return new Promise<string>(() => {});
          }
          return HookStagingManager.installFiles.sha256(path);
        };
        yield* decide(INSTALL);
        yield* Effect.promise(() => held.promise);
        yield* stop;
        yield* drain;
        assert.equal((yield* ended).status, "interrupted");
        assert.equal(yield* installed, "old");
        assert.include((yield* history).notices, "rolled back");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect.each(["before", "after"] as const)(
    "interrupts only the installing turn when Stop commits %s the final write after the file outcome",
    (order) =>
      whileCheckWaits(
        ({
          sink,
          decide,
          stop,
          drain,
          ended,
          installed,
          history,
          sendNext,
          interrupts,
          turnId,
          terminalStatuses,
        }) =>
          Effect.gen(function* () {
            const finishing = yield* Deferred.make<void>();
            const finish = yield* Deferred.make<void>();
            const stopping = yield* Deferred.make<void>();
            const commitStop = yield* Deferred.make<void>();
            const write = sink.writeIfRunCurrent;
            const commit = sink.commitCommand;
            using _finish = vi
              .spyOn(sink, "writeIfRunCurrent")
              .mockImplementation((input) =>
                input.events.some(
                  (event) => event.type === "run.updated" && event.payload.status === "completed",
                )
                  ? Deferred.succeed(finishing, undefined).pipe(
                      Effect.andThen(Deferred.await(finish)),
                      Effect.andThen(write(input)),
                    )
                  : write(input),
              );
            using _stop = vi
              .spyOn(sink, "commitCommand")
              .mockImplementation((input) =>
                input.commandType === "run.interrupt"
                  ? Deferred.succeed(stopping, undefined).pipe(
                      Effect.andThen(Deferred.await(commitStop)),
                      Effect.andThen(commit(input)),
                    )
                  : commit(input),
              );
            yield* decide(INSTALL);
            yield* Deferred.await(finishing);
            assert.include((yield* history).notices, "Installed 1");
            const pendingStop = yield* Effect.forkChild(stop);
            yield* Deferred.await(stopping);
            if (order === "before") {
              yield* Deferred.succeed(commitStop, undefined);
              yield* Fiber.join(pendingStop);
              yield* drain;
              assert.deepEqual(interrupts, [{ turn: turnId, starts: 1 }]);
              assert.equal((yield* history).status, "running");
            }
            yield* Deferred.succeed(finish, undefined);
            const result = yield* ended;
            if (order === "after") {
              yield* Deferred.succeed(commitStop, undefined);
              yield* Fiber.join(pendingStop);
            }
            yield* drain;
            assert.deepEqual(interrupts, [{ turn: turnId, starts: 1 }]);
            assert.equal(result.status, order === "before" ? "interrupted" : "completed");
            yield* sendNext;
            yield* drain;
            assert.deepEqual(interrupts, [{ turn: turnId, starts: 1 }]);
            // Checkpoint capture pairs a late Stop after an already completed attempt.
            assert.deepEqual(yield* terminalStatuses, [result.status, "run_interrupt_result"]);
            assert.equal((yield* history).status, "interrupted");
            assert.equal(yield* installed, "new");
          }),
      ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("installs them when nobody stops the run", () =>
    whileCheckWaits(({ decide, ended, installed, drain, interrupts }) =>
      Effect.gen(function* () {
        yield* decide(INSTALL);
        assert.equal((yield* ended).status, "completed");
        assert.equal(yield* installed, "new");
        yield* drain;
        assert.isEmpty(interrupts);
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("installs nothing after a stored Stop and ends the run as stopped", () =>
    whileCheckWaits(({ decide, stop, decided, ended, installed }) =>
      Effect.gen(function* () {
        yield* stop;
        yield* decide(INSTALL);
        yield* decided;
        assert.equal(yield* installed, "old");
        assert.equal((yield* ended).status, "interrupted");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("installs nothing when the Stop was settled before the check answered", () =>
    whileCheckWaits(({ decide, stop, drain, decided, ended, installed }) =>
      Effect.gen(function* () {
        yield* stop;
        yield* drain;
        assert.equal((yield* ended).status, "interrupted");
        yield* decide(INSTALL);
        yield* decided;
        assert.equal(yield* installed, "old");
        assert.equal((yield* ended).status, "interrupted");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("installs nothing when the Stop comes while the installation is being prepared", () =>
    whileCheckWaits(({ decide, stop, decided, ended, installed, session }) =>
      Effect.gen(function* () {
        // Holds the staging folder, so the run's own installation has to wait behind it.
        const release = Promise.withResolvers<void>();
        const holding = HookStagingManager.installHookStage(session, () =>
          release.promise.then(() => false),
        );
        yield* decide(INSTALL);
        for (let round = 0; round < 20; round += 1) yield* settle;
        yield* stop;
        release.resolve();
        assert.equal(yield* Effect.promise(() => holding), null);
        yield* decided;
        assert.equal(yield* installed, "old");
        assert.equal((yield* ended).status, "interrupted");
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("ends a run as stopped when a denial arrives after the Stop", () =>
    whileCheckWaits(({ decide, stop, ended }) =>
      Effect.gen(function* () {
        yield* stop;
        yield* decide({ decision: "block", message: "Fix the report." });
        assert.deepEqual(yield* ended, { status: "interrupted", failure: "" });
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
