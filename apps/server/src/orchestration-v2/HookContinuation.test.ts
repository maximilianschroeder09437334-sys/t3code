import { assert, it } from "@effect/vitest";
import {
  MessageId,
  RunId,
  ThreadId,
  ProviderInstanceId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { continueHookRun } from "./HookContinuation.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

it.effect("dispatches one replay-safe continuation and carries its staged workspace", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("hook-test-thread");
    const sourceRunId = RunId.make("hook-test-run");
    const originalId = MessageId.make("hook-original-message");
    let delivered = false;
    const commands: Parameters<
      ThreadManagementService.ThreadManagementService["Service"]["dispatch"]
    >[0][] = [];
    const projection = {
      runs: [
        {
          id: sourceRunId,
          status: "completed",
          userMessageId: originalId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" },
        },
      ],
      messages: [{ id: originalId, text: "Please build this." }],
    } as unknown as OrchestrationV2ThreadProjection;
    const layer = Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadRecords: (_thread, _fields, filter) =>
        Effect.succeed({
          ...projection,
          messages: filter?.messageIds?.includes(originalId)
            ? projection.messages
            : delivered
              ? [{ id: MessageId.make(`message:hook-continuation:${sourceRunId}`) } as never]
              : [],
        }),
      dispatch: (command) => {
        commands.push(command);
        delivered = true;
        return Effect.succeed({} as never);
      },
    });
    const input = { threadId, sourceRunId, stageWorkspaceRoot: "C:/workspace" };
    yield* continueHookRun(input).pipe(Effect.provide(layer));
    yield* continueHookRun(input).pipe(Effect.provide(layer));
    assert.lengthOf(commands, 1);
    const command = commands[0]!;
    assert.equal(command.type, "message.dispatch");
    if (command.type === "message.dispatch") {
      assert.equal(command.hookContinuationOfRunId, sourceRunId);
      assert.equal(command.hookStageWorkspaceRoot, "C:/workspace");
      assert.equal(command.creationSource, "server");
      assert.equal(command.modelSelection?.model, "gpt-6");
    }
  }),
);

it.effect("reprompts a hook-blocked run with the denial without retrying the blocked action", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("hook-denied-thread");
    const sourceRunId = RunId.make("hook-denied-run");
    const originalId = MessageId.make("hook-denied-original");
    const commands: Parameters<
      ThreadManagementService.ThreadManagementService["Service"]["dispatch"]
    >[0][] = [];
    const projection = {
      runs: [
        {
          id: sourceRunId,
          status: "failed",
          userMessageId: originalId,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" },
        },
      ],
      messages: [{ id: originalId, text: "Please do the work. Do not edit other files." }],
    } as unknown as OrchestrationV2ThreadProjection;
    yield* continueHookRun({ threadId, sourceRunId, denialMessage: "Use both headings." }).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (_thread, _fields, filter) =>
            Effect.succeed({
              ...projection,
              messages: filter?.messageIds?.includes(originalId) ? projection.messages : [],
            }),
          dispatch: (command) => {
            commands.push(command);
            return Effect.succeed({} as never);
          },
        }),
      ),
    );
    assert.lengthOf(commands, 1);
    const command = commands[0]!;
    assert.equal(command.type, "message.dispatch");
    if (command.type === "message.dispatch") {
      assert.include(command.text, "Use both headings.");
      assert.include(command.text, "Do not repeat or bypass the blocked action");
      assert.equal(command.hookContinuationOfRunId, sourceRunId);
    }
  }),
);

it.effect.each([
  "Full Stop: prepare only.",
  "Please do not write code yet.",
  "Do not proceed until I approve.",
])("does not resume work after a stop: %s", (originalText) =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("hook-stop-thread");
    const sourceRunId = RunId.make("hook-stop-run");
    const originalId = MessageId.make("hook-stop-original");
    let dispatches = 0;
    const projection = {
      runs: [{ id: sourceRunId, status: "completed", userMessageId: originalId }],
      messages: [{ id: originalId, text: originalText }],
    } as unknown as OrchestrationV2ThreadProjection;
    yield* continueHookRun({ threadId, sourceRunId }).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (_thread, _fields, filter) =>
            Effect.succeed({
              ...projection,
              messages: filter?.messageIds?.includes(originalId) ? projection.messages : [],
            }),
          dispatch: () => {
            dispatches++;
            return Effect.succeed({} as never);
          },
        }),
      ),
    );
    assert.equal(dispatches, 0);
  }),
);

it.effect("corrects a denied handoff after a chain of completed continuations", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("hook-denial-after-work");
    const ids = [0, 1, 2, 3].map((index) => RunId.make(`work-chain-${index}`));
    const originalId = MessageId.make("work-original");
    const commands: Parameters<
      ThreadManagementService.ThreadManagementService["Service"]["dispatch"]
    >[0][] = [];
    const projection = {
      messages: [{ id: originalId, text: "Continue the requested work." }],
      runs: ids.map((id, index) => ({
        id,
        status: index === 3 ? "failed" : "completed",
        userMessageId: index === 0 ? originalId : MessageId.make(`automatic-${index}`),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6" },
        ...(index === 0 ? {} : { hookContinuationOfRunId: ids[index - 1] }),
      })),
    } as unknown as OrchestrationV2ThreadProjection;
    yield* continueHookRun({
      threadId,
      sourceRunId: ids[3]!,
      denialMessage: "Fix report format.",
    }).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: (_thread, _fields, filter) =>
            Effect.succeed({
              ...projection,
              messages: filter?.messageIds?.includes(originalId) ? projection.messages : [],
            }),
          dispatch: (command) => {
            commands.push(command);
            return Effect.succeed({} as never);
          },
        }),
      ),
    );
    assert.lengthOf(commands, 1);
    if (commands[0]?.type === "message.dispatch") {
      assert.include(commands[0].text, "Fix report format.");
      assert.include(
        commands[0].text,
        "If the previous response was waiting for user input or approval, correct only that response and wait.",
      );
    }
  }),
);

it.effect("stops repeated denied handoff corrections after three failed attempts", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("hook-denial-loop");
    const ids = [0, 1, 2].map((index) => RunId.make(`denial-loop-${index}`));
    const projection = {
      messages: [],
      runs: ids.map((id, index) => ({
        id,
        status: "failed",
        userMessageId: MessageId.make(`denial-message-${index}`),
        ...(index === 0 ? {} : { hookContinuationOfRunId: ids[index - 1] }),
      })),
    } as unknown as OrchestrationV2ThreadProjection;
    let dispatches = 0;
    yield* continueHookRun({
      threadId,
      sourceRunId: ids[2]!,
      denialMessage: "Fix the report.",
    }).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: () => Effect.succeed(projection),
          dispatch: () => {
            dispatches++;
            return Effect.succeed({} as never);
          },
        }),
      ),
    );
    assert.equal(dispatches, 0);
  }),
);

it.effect("stops an automatic continuation chain after three attempts", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("hook-loop-thread");
    const ids = [0, 1, 2, 3].map((index) => RunId.make(`hook-loop-${index}`));
    const projection = {
      messages: [],
      runs: ids.map((id, index) => ({
        id,
        status: "completed",
        userMessageId: MessageId.make(`hook-loop-message-${index}`),
        ...(index === 0 ? {} : { hookContinuationOfRunId: ids[index - 1] }),
      })),
    } as unknown as OrchestrationV2ThreadProjection;
    let dispatches = 0;
    yield* continueHookRun({ threadId, sourceRunId: ids[3]! }).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadRecords: () => Effect.succeed(projection),
          dispatch: () => {
            dispatches++;
            return Effect.succeed({} as never);
          },
        }),
      ),
    );
    assert.equal(dispatches, 0);
  }),
);
