import { assert, it } from "@effect/vitest";
import {
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { isAgentWritten, refuseAgentMessage } from "./agentRuleMessages.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

const LINE = "PLANS ONLY";
const briefId = MessageId.make("brief");

const check = (input: {
  readonly text: string;
  readonly brief?: string;
  readonly newThread?: true;
  readonly unreadable?: true;
}) =>
  refuseAgentMessage({
    rules: {
      gameRuleEnabled: Effect.succeed(false),
      refuseCommand: () => Effect.succeed(null),
      refuseLaunch: ({ texts }) =>
        Effect.succeed(texts.some((text) => text?.includes(LINE)) ? null : "add the line"),
    },
    target: { instanceId: "antigravity", model: "gemini-4-neon" },
    text: input.text,
    threadId: input.newThread ? undefined : ThreadId.make("thread"),
    getThreadRecords: ((_threadId, fields, filter) =>
      input.unreadable
        ? Effect.fail("unreadable")
        : Effect.succeed({
            runs: [3, 2, 1].map(
              (ordinal) =>
                ({
                  ordinal,
                  userMessageId: ordinal === 1 ? briefId : MessageId.make(`message-${ordinal}`),
                }) as OrchestrationV2Run,
            ),
            messages:
              (fields as ReadonlyArray<string>).includes("messages") &&
              filter?.messageIds?.includes(briefId)
                ? [{ id: briefId, text: input.brief } as OrchestrationV2ConversationMessage]
                : [],
          })) as ProjectionStoreV2Shape["getThreadRecords"],
  });

it.effect("needs the line in the message or in the thread's first one", () =>
  Effect.gen(function* () {
    assert.isNull(yield* check({ text: `${LINE}: plan it`, brief: "hello" }));
    assert.isNull(yield* check({ text: "part three", brief: `${LINE}: plan it` }));
    assert.equal(yield* check({ text: "part three", brief: "hello" }), "add the line");
    assert.equal(yield* check({ text: "build it", newThread: true }), "add the line");
    assert.isNull(yield* check({ text: "build it", unreadable: true }));
  }),
);

it("counts only what an agent wrote, never a person's message or T3's own", () => {
  assert.isTrue(isAgentWritten({ createdBy: "agent", creationSource: "mcp" }));
  assert.isFalse(isAgentWritten({ createdBy: "agent", creationSource: "server" }));
  assert.isFalse(isAgentWritten({ createdBy: "user", creationSource: "mcp" }));
  assert.isFalse(isAgentWritten({ createdBy: "user", creationSource: "web" }));
});
