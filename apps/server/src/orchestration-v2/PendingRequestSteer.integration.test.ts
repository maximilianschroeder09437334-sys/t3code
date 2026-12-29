import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ProviderTurn,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts/orchestrationV2";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import type {
  ProviderAdapterEvent,
  ProviderAdapterSteerInput,
  ProviderAdapterTurnInput,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";

// Claude aborts a pending AskUserQuestion/approval ("Tool permission request aborted") when a steer
// reaches the turn, so a delivery that is not the user's own must wait until the request resolves.
const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "test-model" };
const threadId = ThreadId.make("thread:pending-request-steer");

const scenario = (input: {
  /** The pending request's kind; the notice must wait for either. */
  readonly kind: "user_input" | "command";
  readonly resolveBeforeNotice: boolean;
  /** A leftover request from an earlier provider turn must not hold deliveries back. */
  readonly leftover?: boolean;
  /** A user's own steer still reaches the turn while a request is open. */
  readonly sender?: "child" | "user";
}) =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("pending-request-steer");
    const events = yield* Queue.unbounded<ProviderAdapterEvent>();
    const started: ProviderAdapterTurnInput[] = [];
    const turns: OrchestrationV2ProviderTurn[] = [];
    const steers: ProviderAdapterSteerInput[] = [];
    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(ClaudeProviderCapabilities),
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
              capabilities: ClaudeProviderCapabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            steerAcknowledgedByEvent: true as const,
            ensureThread: ({ threadId: appThreadId }) =>
              Effect.succeed({
                id: ProviderThreadId.make(`provider-thread:${appThreadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: open.providerSessionId,
                appThreadId,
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
            startTurn: (turn) =>
              Effect.gen(function* () {
                started.push(turn);
                const providerTurn: OrchestrationV2ProviderTurn = {
                  id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: {
                    driver,
                    nativeId: `native:${turn.attemptId}`,
                    strength: "strong",
                  },
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt: now,
                  completedAt: null,
                };
                turns.push(providerTurn);
                yield* Queue.offer(events, { type: "provider_turn.updated", driver, providerTurn });
              }),
            steerTurn: (steer) =>
              Effect.gen(function* () {
                steers.push(steer);
                yield* Queue.offer(events, {
                  type: "steer.updated",
                  driver,
                  threadId: steer.threadId,
                  runId: steer.runId,
                  messageId: steer.message.messageId,
                  status: "completed",
                });
              }),
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: () => Effect.void,
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    };

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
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
        projectId: ProjectId.make("project:pending-request-steer"),
        title: "Pending request steer",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "feature/x",
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      const running = yield* watch(
        (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
      );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("first"),
        threadId,
        messageId: MessageId.make("message:first"),
        text: "Build it",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(running);

      // The model asks the user a question (or for an approval) and waits for the answer.
      const turn = turns[0]!;
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      const requestNodeId = NodeId.make("node:survey");
      const request: OrchestrationV2RuntimeRequest = {
        id: RuntimeRequestId.make("request:survey"),
        nodeId: requestNodeId,
        providerTurnId: input.leftover ? ProviderTurnId.make("provider-turn:leftover") : turn.id,
        nativeRequestRef: null,
        kind: input.kind,
        status: "pending",
        responseCapability: {
          type: "live",
          providerSessionId: started[0]!.providerThread.providerSessionId!,
        },
        createdAt: now,
        resolvedAt: null,
      };
      const requestItemBase = {
        id: TurnItemId.make("item:survey"),
        threadId,
        runId: started[0]!.runId,
        nodeId: requestNodeId,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.id,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        title: null,
        startedAt: now,
        updatedAt: now,
        requestId: request.id,
      };
      let sequence = 0;
      // The adapter's node, request and item events for a question or approval, in one write.
      const requestEvents = (status: "pending" | "resolved") =>
        [
          {
            id: EventId.make(`event:node-${status}-${sequence++}`),
            type: "node.updated",
            threadId,
            runId: started[0]!.runId,
            nodeId: requestNodeId,
            driver,
            occurredAt: now,
            payload: {
              id: requestNodeId,
              threadId,
              runId: started[0]!.runId,
              parentNodeId: started[0]!.rootNodeId,
              rootNodeId: started[0]!.rootNodeId,
              kind: input.kind === "user_input" ? "user_input_request" : "approval_request",
              status: status === "pending" ? "waiting" : "completed",
              countsForRun: false,
              providerThreadId: turn.providerThreadId,
              providerTurnId: turn.id,
              nativeItemRef: null,
              runtimeRequestId: request.id,
              checkpointScopeId: null,
              startedAt: now,
              completedAt: status === "pending" ? null : now,
            },
          },
          {
            id: EventId.make(`event:request-${status}-${sequence++}`),
            type: "runtime-request.updated",
            threadId,
            nodeId: requestNodeId,
            driver,
            occurredAt: now,
            payload: { ...request, status, resolvedAt: status === "pending" ? null : now },
          },
          {
            id: EventId.make(`event:item-${status}-${sequence++}`),
            type: "turn-item.updated",
            threadId,
            runId: started[0]!.runId,
            nodeId: requestNodeId,
            driver,
            occurredAt: now,
            payload: {
              ...requestItemBase,
              status: status === "pending" ? "waiting" : "completed",
              completedAt: status === "pending" ? null : now,
              ...(input.kind === "user_input"
                ? { type: "user_input_request" as const, questions: [] }
                : { type: "approval_request" as const, requestKind: "command" as const }),
            },
          },
        ] as const satisfies ReadonlyArray<OrchestrationV2DomainEvent>;
      const writeRequest = (status: "pending" | "resolved") =>
        eventSink.write({
          commandId: CommandId.make(`request-${status}`),
          events: requestEvents(status),
        });
      yield* writeRequest("pending");
      if (input.resolveBeforeNotice) yield* writeRequest("resolved");

      if (input.sender === "user") {
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("user-steer"),
          threadId,
          messageId: MessageId.make("message:user-steer"),
          text: "Also check X",
          attachments: [],
          dispatchMode: { type: "steer_active", targetRunId: started[0]!.runId },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        assert.lengthOf(steers, 1, "a user's own steer is not held back");
        return;
      }

      // A delegated child finishes while the request is open.
      const noticeId = MessageId.make("message:child-result");
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("child-result"),
        threadId,
        messageId: noticeId,
        text: "Child finished",
        attachments: [],
        notification: {
          source: { kind: "delegated_task", taskIds: [NodeId.make("node:child-task")] },
          outcome: "completed",
          summary: "Child finished",
        },
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
      yield* worker.drain();

      const projection = yield* orchestrator.getThreadProjection(threadId);
      if (input.resolveBeforeNotice || input.leftover) {
        // A resolved or leftover request no longer holds deliveries back.
        assert.lengthOf(steers, 1);
        return;
      }
      assert.lengthOf(steers, 0, "the pending request stays open: nothing steers the turn");
      assert.equal(
        projection.runtimeRequests.find((candidate) => candidate.id === request.id)?.status,
        "pending",
      );
      const queued = projection.runs.filter((run) => run.status === "queued");
      assert.lengthOf(queued, 1);
      assert.equal(queued[0]!.userMessageId, noticeId);
      assert.lengthOf(started, 1);

      // The user answers, the turn ends, and the notice becomes the next turn.
      const next = yield* watch(
        (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
      );
      yield* writeRequest("resolved");
      const done = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "completed",
      );
      yield* Queue.offer(events, {
        type: "provider_turn.updated",
        driver,
        providerTurn: { ...turn, status: "completed", completedAt: now },
      });
      yield* Queue.offer(events, {
        type: "turn.terminal",
        driver,
        providerThreadId: turn.providerThreadId,
        providerTurnId: turn.id,
        runOrdinal: started[0]!.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      });
      yield* Fiber.join(done);
      // The queue may promote the notice just after the run completes, so keep draining.
      yield* worker
        .drain()
        .pipe(
          Effect.andThen(Effect.yieldNow),
          Effect.repeat({ until: () => next.pollUnsafe() !== undefined }),
        );
      yield* Fiber.join(next);
      assert.lengthOf(started, 2);
      assert.include(started[1]!.message.text, "Child finished");
      assert.lengthOf(steers, 0);
    }).pipe(
      Effect.provide(
        ProviderReplayHarness.layerWithRegistry(
          { name: "pending-request-steer" },
          ProviderAdapterRegistry.layerSingle(adapter),
          { runEffectWorker: false },
        ),
      ),
    );
  });

it.effect.each(["user_input", "command"] as const)(
  "queues a delegated task result behind a pending %s request instead of steering the turn",
  (kind) => scenario({ kind, resolveBeforeNotice: false }),
);

it.effect("steers a delegated task result into the turn once the request is resolved", () =>
  scenario({ kind: "user_input", resolveBeforeNotice: true }),
);

it.effect("steers a delegated task result past a leftover request from an earlier turn", () =>
  scenario({ kind: "user_input", resolveBeforeNotice: false, leftover: true }),
);

it.effect("still steers the user's own message while a request is open", () =>
  scenario({ kind: "user_input", resolveBeforeNotice: false, sender: "user" }),
);
