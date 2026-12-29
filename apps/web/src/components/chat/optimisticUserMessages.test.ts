import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ChatMessage } from "../../types";
import {
  applyOptimisticUserMessagesAction,
  createOptimisticBlobPreviews,
  dropOptimisticHandoff,
  emptyOptimisticUserMessages,
  handOffOptimisticMessagesToRoute,
  optimisticUserMessagesFromRouteHandoff,
  peekOptimisticRouteHandoff,
  reconcileOptimisticUserMessages,
  releaseOptimisticRouteHandoff,
} from "./optimisticUserMessages";

const threadA = ThreadId.make("thread-a");
const threadB = ThreadId.make("thread-b");

function message(id: string, ...previewUrls: string[]): ChatMessage {
  return {
    id: MessageId.make(id),
    role: "user",
    text: id,
    runId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    streaming: false,
    ...(previewUrls.length > 0
      ? {
          attachments: previewUrls.map((previewUrl, index) => ({
            type: "image",
            id: `${id}-image-${index}`,
            name: "image.png",
            mimeType: "image/png",
            sizeBytes: 1,
            previewUrl,
          })),
        }
      : {}),
  } as ChatMessage;
}

const ids = (...values: string[]) => new Set(values.map((value) => MessageId.make(value)));

describe("optimistic user messages", () => {
  it("an acknowledged message stays gone after the server drops its row", () => {
    let state = applyOptimisticUserMessagesAction(emptyOptimisticUserMessages(threadA), threadA, [
      message("m1"),
      message("m2", "blob:two"),
      // A draft image restored after a reload previews from a data URL, not a blob.
      message("m3", "data:image/png;base64,AA==", "blob:three"),
    ]);
    state = reconcileOptimisticUserMessages(state, threadA, ids("m1", "m2", "m3"));
    expect(state.messages).toEqual([]);
    expect(state.handoff).toEqual({ m2: ["blob:two"], m3: [null, "blob:three"] });

    // A cancelled queued run or a rewind removes the server's copy again.
    state = reconcileOptimisticUserMessages(state, threadA, ids());
    expect(state.messages).toEqual([]);

    state = dropOptimisticHandoff(state, threadA, MessageId.make("m2"));
    state = dropOptimisticHandoff(state, threadA, MessageId.make("m3"));
    expect(state.handoff).toEqual({});
  });

  it("releases the previous thread's messages when the thread changes", () => {
    let state = applyOptimisticUserMessagesAction(emptyOptimisticUserMessages(threadA), threadA, [
      message("a1"),
    ]);
    state = reconcileOptimisticUserMessages(state, threadB, ids());
    state = reconcileOptimisticUserMessages(state, threadA, ids());
    expect(state).toEqual(emptyOptimisticUserMessages(threadA));
  });

  it("drops a late update for a thread the view has left", () => {
    const state = reconcileOptimisticUserMessages(
      applyOptimisticUserMessagesAction(emptyOptimisticUserMessages(threadA), threadA, [
        message("a1"),
      ]),
      threadB,
      ids(),
    );
    expect(applyOptimisticUserMessagesAction(state, threadA, [message("a2")])).toBe(state);
  });

  it("a message handed to another view keeps its previews when the sending view goes away", () => {
    using revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const previews = createOptimisticBlobPreviews();
    const sent = message("m1", "blob:m1");
    previews.track(threadA, sent);
    previews.track(threadA, message("m2", "blob:m2"));

    previews.forget(threadA, sent);
    const receiving = createOptimisticBlobPreviews({
      threadKey: "env:thread-a",
      threadId: threadA,
      messages: [sent],
    });
    previews.revokeThread(threadA);
    expect(revoke.mock.calls.map(([url]) => url)).toEqual(["blob:m2"]);
    receiving.revokeThread(threadA);
    expect(revoke.mock.calls.map(([url]) => url)).toEqual(["blob:m2", "blob:m1"]);
  });
});

describe("route handoff", () => {
  it("starts the receiving view with the sent message until its view commits", () => {
    const sent = message("home-1");
    const handoff = { threadKey: "env:thread-a", threadId: threadA, messages: [sent] };
    handOffOptimisticMessagesToRoute(handoff);

    // Render and a StrictMode replay read the same handoff.
    expect(peekOptimisticRouteHandoff("env:thread-a")).toBe(handoff);
    expect(peekOptimisticRouteHandoff("env:thread-a")).toBe(handoff);
    expect(peekOptimisticRouteHandoff("env:thread-b")).toBeNull();
    let state = optimisticUserMessagesFromRouteHandoff(handoff, threadA);
    expect(state.messages).toEqual([sent]);
    expect(optimisticUserMessagesFromRouteHandoff(handoff, threadB).messages).toEqual([]);

    releaseOptimisticRouteHandoff(handoff);
    expect(peekOptimisticRouteHandoff("env:thread-a")).toBeNull();

    // The server's copy replaces it the usual way.
    state = reconcileOptimisticUserMessages(state, threadA, ids("home-1"));
    expect(state.messages).toEqual([]);
  });

  it("releasing an older handoff keeps a newer one for the same thread", () => {
    const older = { threadKey: "env:thread-a", threadId: threadA, messages: [message("m1")] };
    const newer = { threadKey: "env:thread-a", threadId: threadA, messages: [message("m2")] };
    handOffOptimisticMessagesToRoute(older);
    handOffOptimisticMessagesToRoute(newer);

    releaseOptimisticRouteHandoff(older);
    expect(peekOptimisticRouteHandoff("env:thread-a")).toBe(newer);
    releaseOptimisticRouteHandoff(newer);
  });
});
