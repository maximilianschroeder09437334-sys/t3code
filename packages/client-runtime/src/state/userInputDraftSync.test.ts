import {
  EnvironmentId,
  ThreadId,
  type UserInputDraftAnswer,
  type UserInputDraftsSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createUserInputDraftSync,
  USER_INPUT_NOTE_DEBOUNCE_MS,
  type UserInputDraftTarget,
} from "./userInputDraftSync.ts";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");
const target: UserInputDraftTarget = {
  environmentId,
  threadId,
  requestId: "request-1",
  questionId: "note",
};
const ME = "this-device";

function setup() {
  const local = new Map<string, UserInputDraftAnswer>();
  const pushed: Array<{ questionId: string; answer: UserInputDraftAnswer }> = [];
  const cleared: string[] = [];
  const timers = new Map<number, { run: () => void; at: number }>();
  let now = 0;
  let nextTimer = 0;
  const finishers: Array<() => void> = [];
  const sync = createUserInputDraftSync({
    sourceId: ME,
    readLocal: (t) => local.get(t.questionId),
    writeLocal: (t, answer) => void local.set(t.questionId, answer),
    push: (t, answer) => {
      pushed.push({ questionId: t.questionId, answer });
      return new Promise<void>((resolve) => finishers.push(resolve));
    },
    clear: async (_environmentId, _threadId, requestId) => void cleared.push(requestId),
    schedule: (run, ms) => {
      const id = nextTimer++;
      timers.set(id, { run, at: now + ms });
      return () => void timers.delete(id);
    },
  });
  sync.setEnabled(environmentId, true);
  return {
    sync,
    local,
    pushed,
    cleared,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of timers) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
      }
    },
    /** The server acknowledges every write sent so far. */
    async acknowledge() {
      finishers.splice(0).forEach((finish) => finish());
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

const snapshot = (
  sourceId: string,
  answer: UserInputDraftAnswer,
  questionId = "note",
  requestId = "request-1",
): UserInputDraftsSnapshot => ({
  drafts: [
    {
      threadId,
      requestId,
      updatedAt: "2026-12-05T10:00:00.000Z",
      questions: { [questionId]: { answer, sourceId, updatedAt: "2026-12-05T10:00:00.000Z" } },
    },
  ],
});

describe("pushing local edits", () => {
  it("sends an option tap at once", () => {
    const { sync, pushed } = setup();
    sync.localEdit(target, { selectedOptionValues: ["Wide"] }, "option");
    expect(pushed).toEqual([{ questionId: "note", answer: { selectedOptionValues: ["Wide"] } }]);
  });

  it("sends typing once, after the field has been quiet for the debounce", () => {
    const { sync, pushed, advance } = setup();
    sync.localEdit(target, { customAnswer: "h" }, "note");
    advance(USER_INPUT_NOTE_DEBOUNCE_MS - 1);
    sync.localEdit(target, { customAnswer: "hi" }, "note");
    advance(USER_INPUT_NOTE_DEBOUNCE_MS - 1);
    expect(pushed).toEqual([]);
    advance(1);
    expect(pushed).toEqual([{ questionId: "note", answer: { customAnswer: "hi" } }]);
  });

  it("keeps attachment state on the device", () => {
    const { sync, pushed } = setup();
    sync.localEdit(
      target,
      { customAnswer: "x", attachmentCount: 2, attachmentsBlocked: true } as UserInputDraftAnswer,
      "option",
    );
    expect(pushed[0]?.answer).toEqual({ customAnswer: "x" });
  });

  it("sends nothing for a server without draft sync", () => {
    const { sync, pushed } = setup();
    sync.setEnabled(environmentId, false);
    sync.localEdit(target, { customAnswer: "hi" }, "option");
    expect(pushed).toEqual([]);
  });
});

describe("applying remote drafts", () => {
  it("applies another device's picks and note", () => {
    const { sync, local } = setup();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "from phone" }));
    expect(local.get("note")).toEqual({ customAnswer: "from phone" });
  });

  it("ignores its own echo", () => {
    const { sync, local } = setup();
    sync.receive(environmentId, snapshot(ME, { customAnswer: "mine" }));
    expect(local.has("note")).toBe(false);
  });

  it("does not clobber a focused field, then catches up on blur", () => {
    const { sync, local } = setup();
    local.set("note", { customAnswer: "typing" });
    sync.setFocused(target, true);
    sync.receive(environmentId, snapshot("phone", { customAnswer: "remote" }));
    expect(local.get("note")).toEqual({ customAnswer: "typing" });
    sync.setFocused(target, false);
    expect(local.get("note")).toEqual({ customAnswer: "remote" });
  });

  it("does not clobber an edit that has not been sent yet", () => {
    const { sync, local, advance } = setup();
    local.set("note", { customAnswer: "typing" });
    sync.localEdit(target, { customAnswer: "typing" }, "note");
    sync.receive(environmentId, snapshot("phone", { customAnswer: "remote" }));
    expect(local.get("note")).toEqual({ customAnswer: "typing" });
    advance(USER_INPUT_NOTE_DEBOUNCE_MS);
  });

  it("does not revert a write that is still on its way to the server", async () => {
    const { sync, local, acknowledge } = setup();
    local.set("note", { selectedOptionValues: ["Wide"] });
    sync.localEdit(target, { selectedOptionValues: ["Wide"] }, "option");
    sync.receive(environmentId, snapshot("phone", { selectedOptionValues: ["Narrow"] }));
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Wide"] });
    sync.receive(environmentId, snapshot(ME, { selectedOptionValues: ["Wide"] }));
    await acknowledge();
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Wide"] });
  });

  it("flushes an unsent edit when the field loses focus", () => {
    const { sync, pushed } = setup();
    sync.setFocused(target, true);
    sync.localEdit(target, { customAnswer: "hi" }, "note");
    expect(pushed).toEqual([]);
    sync.setFocused(target, false);
    expect(pushed).toEqual([{ questionId: "note", answer: { customAnswer: "hi" } }]);
  });

  it("applies drafts that arrived before sync was enabled", () => {
    const { sync, local } = setup();
    sync.setEnabled(environmentId, false);
    sync.receive(environmentId, snapshot("phone", { customAnswer: "early" }));
    expect(local.has("note")).toBe(false);
    sync.setEnabled(environmentId, true);
    expect(local.get("note")).toEqual({ customAnswer: "early" });
  });
});

describe("resolved requests", () => {
  it("clears server drafts of a request that is no longer pending, once", () => {
    const { sync, cleared, local } = setup();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "old" }));
    sync.requestsResolved(environmentId, threadId, ["request-2"]);
    sync.requestsResolved(environmentId, threadId, ["request-2"]);
    expect(cleared).toEqual(["request-1"]);
    local.clear();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "again" }));
    expect(local.has("note")).toBe(false);
  });

  it("leaves the drafts of requests that are still pending", () => {
    const { sync, cleared } = setup();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "keep" }));
    sync.requestsResolved(environmentId, threadId, ["request-1"]);
    expect(cleared).toEqual([]);
  });

  it("drops an unsent edit for a request that resolved meanwhile", () => {
    const { sync, pushed, advance } = setup();
    sync.localEdit(target, { customAnswer: "late" }, "note");
    sync.requestsResolved(environmentId, threadId, []);
    advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(pushed).toEqual([]);
  });
});
