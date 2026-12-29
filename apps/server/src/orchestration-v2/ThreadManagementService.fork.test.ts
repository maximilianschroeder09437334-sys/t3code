import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { expect, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

it.each(["thread.model-selection.set", "provider.switch"] as const)(
  "stamps a client's %s as the person's pick, overriding a claimed actor",
  (type) => {
    const stamped = ThreadManagementService.withCreationProvenance(
      {
        type,
        commandId: CommandId.make("command:thread-management:model"),
        threadId: ThreadId.make("thread:thread-management:model"),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5-codex" },
        createdBy: "agent",
      },
      { createdBy: "user", creationSource: "web" },
    );
    expect(stamped).toMatchObject({ type, createdBy: "user" });
    expect(stamped).not.toHaveProperty("creationSource");
  },
);

const layerReceiptsTest = CommandReceiptStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
);

it.effect(
  "binds internal reminders to their owner and forwards the atomic idle recovery guard",
  () => {
    const threadId = ThreadId.make("thread:guarded-recovery");
    const projectId = ProjectId.make("project:guarded-recovery");
    const sourceId = RunId.make("run:guarded-recovery");
    const selection = { instanceId: ProviderInstanceId.make("codex"), model: "test" };
    const commands: unknown[] = [];
    const layer = ThreadManagementService.layer.pipe(
      Layer.provide(Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({})),
      Layer.provide(
        Layer.mock(Orchestrator.OrchestratorV2)({
          getThreadRecords: () =>
            Effect.succeed({
              thread: {
                id: threadId,
                projectId,
                archivedAt: null,
                deletedAt: null,
                modelSelection: selection,
              },
              runs: [{ id: sourceId, ordinal: 1, status: "completed" }],
              providerTurns: [],
            } as never),
          dispatch: (command) =>
            Effect.sync(() => {
              commands.push(command);
            }).pipe(
              Effect.andThen(Effect.die("Fixture stops after observing the guarded dispatch")),
            ),
        }),
      ),
      Layer.provide(
        ServerSettings.layerTest({
          providerInstances: { [selection.instanceId]: { driver: "codex", enabled: true } },
        }),
      ),
      Layer.provideMerge(layerReceiptsTest),
    );
    return Effect.gen(function* () {
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const base = {
        threadId,
        projectId,
        commandId: CommandId.make("command:guarded-recovery"),
        messageId: MessageId.make("message:guarded-recovery"),
        text: "Recover registered work",
        attachments: [],
        modelSelection: selection,
        createdBy: "agent" as const,
        creationSource: "server" as const,
      };
      const held = yield* threads
        .sendToThread({ ...base, mode: "steer", expectedRunId: sourceId })
        .pipe(Effect.flip);
      expect(held).toBeInstanceOf(ThreadManagementService.ThreadManagementNoSteerableRunError);
      expect(commands).toHaveLength(0);
      yield* threads
        .sendToThread({
          ...base,
          mode: "auto",
          hookContinuationOfRunId: sourceId,
          hookStageWorkspaceRoot: "/workspace",
        })
        .pipe(Effect.exit);
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({
        type: "message.dispatch",
        hookContinuationOfRunId: sourceId,
        hookStageWorkspaceRoot: "/workspace",
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "server",
      });
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "holds another agent's send to an idle thread and delivers everything else as asked",
  () => {
    const projectId = ProjectId.make("project:agent-queued-send");
    const selection = { instanceId: ProviderInstanceId.make("codex"), model: "test" };
    const parentId = ThreadId.make("thread:parent");
    const idle = ThreadId.make("thread:idle");
    const settled = ThreadId.make("thread:settled");
    const running = ThreadId.make("thread:running");
    const peer = ThreadId.make("thread:peer");
    const answering = ThreadId.make("thread:answering");
    const successor = ThreadId.make("thread:successor");
    const child = ThreadId.make("thread:child");
    const holding = ThreadId.make("thread:holding");
    // Holds the peer's notice from an earlier turn, which an urgent send leaves alone.
    const holdingOld = ThreadId.make("thread:holding-old");
    const heldRun = {
      id: RunId.make("run:held"),
      ordinal: 2,
      status: "queued",
      queueHeld: true,
      userMessageId: MessageId.make("message:held"),
    };
    const active = (threadId: ThreadId) => ({
      id: RunId.make(`run:${threadId}`),
      ordinal: 2,
      status: "running",
      activeAttemptId: `attempt:${threadId}`,
      requestedAt: DateTime.makeUnsafe(2_000),
    });
    // Senders are mid-turn; the answering one's turn took a message from the idle target.
    const records = (threadId: ThreadId) =>
      threadId === peer || threadId === answering || threadId === child
        ? {
            thread: {
              id: threadId,
              lineage: { parentThreadId: parentId },
              ...(threadId === child ? { ownership: { ownerThreadId: idle } } : {}),
            },
            runs: [active(threadId)],
            messages: [{ senderThreadId: threadId === answering ? idle : parentId }],
          }
        : {
            thread: {
              id: threadId,
              projectId,
              archivedAt: null,
              deletedAt: null,
              modelSelection: selection,
              lineage: { parentThreadId: parentId },
              settledOverride: threadId === settled ? "settled" : null,
              ...(threadId === successor ? { launchedBy: { threadId: peer } } : {}),
            },
            runs: [
              { id: RunId.make(`run:${threadId}:1`), ordinal: 1, status: "completed" },
              ...(threadId === running ? [active(threadId)] : []),
              ...(threadId === holding || threadId === holdingOld ? [heldRun] : []),
            ],
            messages: [
              {
                id: heldRun.userMessageId,
                senderThreadId: peer,
                text: "held notice",
                createdAt: DateTime.makeUnsafe(threadId === holdingOld ? 1_000 : 3_000),
              },
            ],
            providerTurns:
              threadId === running
                ? [{ runAttemptId: `attempt:${threadId}`, status: "running" }]
                : [],
          };
    const commands: Array<Extract<OrchestrationV2Command, { type: "message.dispatch" }>> = [];
    const promotions: Array<unknown> = [];
    const layer = (holdAgentNoticesForIdleThreads: boolean) =>
      ThreadManagementService.layer.pipe(
        Layer.provide(Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({})),
        Layer.provide(
          Layer.mock(Orchestrator.OrchestratorV2)({
            // Applies the run filter as the store does, so a send sees only the runs it asks for.
            getThreadRecords: (threadId, _fields, filter) =>
              Effect.sync(() => {
                const all = records(threadId);
                const statuses = filter?.runStatuses;
                if (statuses === undefined) return all as never;
                const executed = all.runs.findLast((run) => run.status !== "queued");
                return {
                  ...all,
                  runs: all.runs.filter(
                    (run) =>
                      (statuses as ReadonlyArray<string>).includes(run.status) ||
                      (filter?.includeLatestExecutedRun === true && run === executed),
                  ),
                } as never;
              }),
            dispatch: (command) =>
              Effect.sync(() => {
                if (command.type === "message.dispatch") commands.push(command);
                else promotions.push(command);
              }).pipe(
                Effect.andThen(
                  // The held copy's start is refused as if it had already left the queue.
                  command.type === "queued-run.start" ||
                    (command.type === "message.dispatch" &&
                      command.holdWhileIdle === true &&
                      command.text === "refused hold")
                    ? Effect.fail("refused" as never)
                    : command.type === "message.dispatch" && command.text.startsWith("urgent re")
                      ? Effect.succeed({} as never)
                      : Effect.die("Fixture stops after observing the dispatch"),
                ),
              ),
          }),
        ),
        Layer.provide(
          ServerSettings.layerTest({
            holdAgentNoticesForIdleThreads,
            providerInstances: { [selection.instanceId]: { driver: "codex", enabled: true } },
          }),
        ),
        Layer.provideMerge(layerReceiptsTest),
      );
    const send = (
      id: string,
      input: Partial<ThreadManagementService.ThreadManagementSendInput> & {
        readonly createdBy: "agent" | "user";
      },
    ) =>
      Effect.gen(function* () {
        const threads = yield* ThreadManagementService.ThreadManagementService;
        return yield* threads
          .sendToThread({
            threadId: idle,
            projectId,
            commandId: CommandId.make(`command:agent-queued-send:${id}`),
            messageId: MessageId.make(`message:agent-queued-send:${id}`),
            text: id,
            attachments: [],
            mode: "queue",
            creationSource: input.createdBy === "user" ? "web" : "mcp",
            ...(input.createdBy === "agent" ? { senderThreadId: peer } : {}),
            ...input,
          })
          .pipe(Effect.exit);
      });
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        yield* send("idle notice", { createdBy: "agent" });
        yield* send("settled notice", { createdBy: "agent", threadId: settled });
        yield* send("answer", { createdBy: "agent", senderThreadId: answering });
        yield* send("person", { createdBy: "user" });
        yield* send("running", { createdBy: "agent", threadId: running });
        yield* send("urgent", { createdBy: "agent", urgentReason: "blocking question" });
        yield* send("parent order", { createdBy: "agent", senderThreadId: parentId });
        yield* send("scheduled", { createdBy: "agent", scheduledTaskId: "scheduled:1" as never });
        yield* send("fresh", { createdBy: "agent", freshContext: true });
        yield* send("launcher order", { createdBy: "agent", threadId: successor });
        yield* send("child report", { createdBy: "agent", senderThreadId: child });
        yield* send("refused hold", { createdBy: "agent" });
        yield* send("urgent retry", {
          createdBy: "agent",
          threadId: holding,
          messageId: heldRun.userMessageId,
          urgentReason: "blocking question",
        });
        yield* send("urgent reworded", {
          createdBy: "agent",
          threadId: holding,
          urgentReason: "blocking question",
        });
        yield* send("urgent resend, new topic", {
          createdBy: "agent",
          threadId: holdingOld,
          urgentReason: "blocking question",
        });
      }).pipe(Effect.provide(layer(true)));
      yield* send("setting off", { createdBy: "agent" }).pipe(Effect.provide(layer(false)));
      const held = { type: "queue_after_active" };
      const starts = { type: "start_immediately" };
      expect(
        commands.map((command) => [
          command.text,
          command.dispatchMode,
          command.deliveryIntent,
          command.holdWhileIdle,
        ]),
      ).toEqual([
        ["idle notice", held, undefined, true],
        ["settled notice", held, undefined, true],
        ["answer", starts, "auto", undefined],
        ["person", { type: "queue_after_active" }, undefined, undefined],
        [
          "running",
          { type: "steer_active", targetRunId: RunId.make(`run:${running}`) },
          "auto",
          undefined,
        ],
        ["urgent", starts, "auto", undefined],
        ["parent order", starts, "auto", undefined],
        ["scheduled", { type: "queue_after_active" }, undefined, undefined],
        ["fresh", { type: "queue_after_active" }, undefined, undefined],
        ["launcher order", starts, "auto", undefined],
        ["child report", starts, "auto", undefined],
        ["refused hold", held, undefined, true],
        ["refused hold", starts, "auto", undefined],
        ["urgent retry", starts, "auto", undefined],
        ["urgent reworded", starts, "auto", undefined],
        ["urgent resend, new topic", starts, "auto", undefined],
        ["setting off", starts, "auto", undefined],
      ]);
      // A refused hold delivers under a new command, since the refused one has a receipt. A
      // refused urgent start resends under the send's own command, which replays the held copy.
      expect(
        commands
          .filter((command) => ["refused hold", "urgent retry"].includes(command.text))
          .map((c) => c.commandId),
      ).toEqual([
        "command:agent-queued-send:refused hold",
        "command:agent-queued-send:refused hold:deliver-now",
        "command:agent-queued-send:urgent retry",
      ]);
      // An urgent retry starts only its held copy; reworded, the urgent send replaces it. A
      // notice from the sender's earlier turn is unrelated and stays held.
      expect(promotions).toEqual([
        {
          type: "queued-run.start",
          commandId: "command:agent-queued-send:urgent retry:urgent",
          threadId: holding,
          runId: heldRun.id,
          onlyThisRun: true,
        },
        {
          type: "queued-run.cancel",
          commandId: "command:agent-queued-send:urgent reworded:replaces",
          threadId: holding,
          runId: heldRun.id,
        },
      ]);
    });
  },
);
