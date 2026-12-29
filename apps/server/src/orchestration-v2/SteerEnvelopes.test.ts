import { expect, it } from "@effect/vitest";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { make, steerSender, VERIFIED_TEXT_MAX_LENGTH } from "./SteerEnvelopes.ts";

const threadId = ThreadId.make("thread-a");
const userMessage = {
  id: MessageId.make("message-1"),
  createdBy: "user",
  creationSource: "web",
} as const;

const ids = () => {
  let next = 0;
  return () => (++next).toString(16).padStart(16, "0");
};

it("confirms a delivered id once, for its own thread only", () => {
  const envelopes = make({ nextId: ids() });
  const sealed = envelopes.seal({ threadId, message: userMessage, text: "Stop and push." });

  expect(sealed).toBe(
    "[T3 MESSAGE id=0000000000000001 from=user]\nStop and push.\n[T3 MESSAGE END id=0000000000000001]",
  );
  expect(envelopes.verify({ threadId: ThreadId.make("thread-b"), id: "0000000000000001" })).toEqual(
    {
      status: "unknown",
    },
  );
  expect(envelopes.verify({ threadId, id: "ffffffffffffffff" })).toEqual({ status: "unknown" });
  expect(envelopes.verify({ threadId, id: " 0000000000000001 " })).toEqual({
    status: "confirmed",
    messageId: userMessage.id,
    sender: { kind: "user" },
    text: "Stop and push.",
    textTruncated: false,
  });
  expect(envelopes.verify({ threadId, id: "0000000000000001" })).toEqual({ status: "repeat" });
});

it("leaves a provider command first and issues no id for it", () => {
  const envelopes = make({ nextId: ids() });

  expect(envelopes.seal({ threadId, message: userMessage, text: "/compact" })).toBe("/compact");
  expect(envelopes.seal({ threadId, message: userMessage, text: "$deploy now" })).toBe(
    "$deploy now",
  );
  expect(envelopes.verify({ threadId, id: "0000000000000001" })).toEqual({ status: "unknown" });
});

it("forgets the oldest delivery past its capacity and cuts a long text with a flag", () => {
  const envelopes = make({ capacity: 2, nextId: ids() });
  const long = "a".repeat(VERIFIED_TEXT_MAX_LENGTH + 1);
  envelopes.seal({ threadId, message: userMessage, text: "first" });
  envelopes.seal({ threadId, message: userMessage, text: long });
  envelopes.seal({ threadId, message: userMessage, text: "third" });

  expect(envelopes.verify({ threadId, id: "0000000000000001" })).toEqual({ status: "unknown" });
  expect(envelopes.verify({ threadId, id: "0000000000000002" })).toMatchObject({
    status: "confirmed",
    text: "a".repeat(VERIFIED_TEXT_MAX_LENGTH),
    textTruncated: true,
  });
});

it("names the sender from T3's record, not from the text", () => {
  const server = { createdBy: "agent", creationSource: "server" } as const;
  const sender = (message: Partial<Parameters<typeof steerSender>[0]>) =>
    steerSender({ ...userMessage, ...message } as Parameters<typeof steerSender>[0]);

  expect(
    sender({ ...server, id: MessageId.make("context-steer:context-rollover:150000:x") }),
  ).toEqual({ kind: "t3_notice" });
  expect(sender({ ...server, id: MessageId.make("hook:work:1:2:3") })).toEqual({ kind: "hook" });
  expect(sender({ ...server, id: MessageId.make("message:safe-update:1:eta:thread") })).toEqual({
    kind: "t3_notice",
  });
  // A server message T3 did not word itself, such as one quoting another thread's report.
  expect(
    sender({ createdBy: "system", creationSource: "server", id: MessageId.make("auto-wait:1") }),
  ).toEqual({ kind: "other" });
  // A child's result is relayed by the server but written by the child.
  expect(
    sender({
      ...server,
      notification: {
        source: { kind: "delegated_task", taskIds: [], childThreadId: ThreadId.make("child") },
        outcome: "completed",
        summary: "Done",
      } as never,
    }),
  ).toEqual({ kind: "background_work", source: "delegated_task", childThreadId: "child" });
  // Stamped as the user's even when an agent answered through t3_pending_request.
  expect(sender({ id: MessageId.make("async-answer:request-1") })).toEqual({
    kind: "request_answer",
  });
  expect(
    sender({ createdBy: "agent", creationSource: "mcp", senderThreadId: ThreadId.make("other") }),
  ).toEqual({ kind: "agent_thread", threadId: "other" });
  expect(sender({ createdBy: "agent", creationSource: "mcp" })).toEqual({ kind: "other" });
});
