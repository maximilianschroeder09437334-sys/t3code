import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  UserInputDraftAnswer,
  UserInputDraftSaveResult,
  UserInputDraftsSnapshot,
} from "@t3tools/contracts/userInputDrafts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { makeThreadRequestsResolvedAnnouncer, onThreadRequestsResolved } from "./threadRequests.ts";
import {
  createUserInputDraftSync,
  USER_INPUT_ECHO_TIMEOUT_MS,
  USER_INPUT_NOTE_DEBOUNCE_MS,
  type UserInputDraftEditStamp,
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
/** When the other device's answers in `snapshot` were written, and what this device's clock reads. */
const REMOTE_AT = "2026-12-05T10:00:00.000Z";
const DEVICE_NOW = Date.parse("2026-12-05T11:00:00.000Z");

interface Saved extends UserInputDraftEditStamp {
  readonly requestId: string;
  readonly answer: UserInputDraftAnswer;
  readonly reply: (result: UserInputDraftSaveResult | "lost") => Promise<void>;
}

const settled = async () => {
  for (let tick = 0; tick < 6; tick++) await Promise.resolve();
};

function setup(storage?: Map<string, string>, startAt = 0) {
  const local = new Map<string, UserInputDraftAnswer>();
  const pushed: Array<{ questionId: string; answer: UserInputDraftAnswer }> = [];
  const cleared: string[] = [];
  const pushedTo: string[] = [];
  const timers = new Map<number, { run: () => void; at: number }>();
  const saved: Saved[] = [];
  let now = startAt;
  let nextTimer = 0;
  const finishers: Array<{ finish: () => void; fail: () => void }> = [];
  const settle = async (end: "finish" | "fail") => {
    finishers.splice(0).forEach((finisher) => finisher[end]());
    await settled();
  };
  const sync = createUserInputDraftSync({
    ...(storage && {
      storage: () => ({
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
        removeItem: (key: string) => void storage.delete(key),
      }),
    }),
    sourceId: ME,
    readLocal: (t) => local.get(t.questionId),
    writeLocal: (t, answer) => void local.set(t.questionId, answer),
    push: (t, answer) => {
      pushed.push({ questionId: t.questionId, answer });
      pushedTo.push(t.requestId);
      return new Promise<void>((resolve, reject) =>
        finishers.push({ finish: resolve, fail: () => reject(new Error("offline")) }),
      );
    },
    save: (t, answer, { typedAt, sourceId }) =>
      new Promise((resolve, reject) => {
        const reply = (result: UserInputDraftSaveResult | "lost") => {
          if (result === "lost") reject(new Error("offline"));
          else resolve(result);
          return settled();
        };
        saved.push({ requestId: t.requestId, answer, typedAt, sourceId, reply });
      }),
    now: () => DEVICE_NOW + now,
    toHostTime: (_environmentId, clientMs) => clientMs,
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
    pushedTo,
    saved,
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
    acknowledge: () => settle("finish"),
    /** Every write sent so far fails, as without a connection. */
    disconnect: () => settle("fail"),
  };
}

const snapshot = (
  sourceId: string,
  answer: UserInputDraftAnswer,
  questionId = "note",
  requestId = "request-1",
  updatedAt = REMOTE_AT,
): UserInputDraftsSnapshot => ({
  drafts: [
    {
      threadId,
      requestId,
      updatedAt,
      questions: { [questionId]: { answer, sourceId, updatedAt } },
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

  it("keeps its own write when the ack lands before the server's echo", async () => {
    const { sync, local, acknowledge } = setup();
    local.set("note", { selectedOptionValues: ["Wide"] });
    sync.localEdit(target, { selectedOptionValues: ["Wide"] }, "option");
    // The phone's earlier answer is still the newest snapshot when the ack arrives.
    sync.receive(environmentId, snapshot("phone", { selectedOptionValues: ["Narrow"] }));
    await acknowledge();
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Wide"] });
    sync.receive(environmentId, snapshot(ME, { selectedOptionValues: ["Wide"] }));
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Wide"] });
    // Once the echo is in, a later answer from the phone applies again.
    sync.receive(environmentId, snapshot("phone", { selectedOptionValues: ["Later"] }));
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Later"] });
  });

  it("stops waiting for an echo that never comes", async () => {
    const { sync, local, acknowledge, advance } = setup();
    local.set("note", { selectedOptionValues: ["Wide"] });
    sync.localEdit(target, { selectedOptionValues: ["Wide"] }, "option");
    sync.receive(environmentId, snapshot("phone", { selectedOptionValues: ["Narrow"] }));
    await acknowledge();
    advance(USER_INPUT_ECHO_TIMEOUT_MS - 1);
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Wide"] });
    advance(1);
    expect(local.get("note")).toEqual({ selectedOptionValues: ["Narrow"] });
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

describe("writes that fail without a connection", () => {
  const typed = { customAnswer: "typed offline" };
  const older = { customAnswer: "from the PC" };

  async function editOffline(storage?: Map<string, string>) {
    const client = setup(storage);
    client.sync.receive(environmentId, snapshot("pc", older));
    client.local.set("note", typed);
    client.sync.localEdit(target, typed, "note");
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    await client.disconnect();
    return client;
  }

  it("restores a failed note before reconnect and forgets it after acknowledgement", async () => {
    const storage = new Map<string, string>();
    await editOffline(storage);
    const next = setup(storage);
    expect(next.local.get("note")).toEqual(typed);
    expect(next.sync.isAwaitingSharedNote(target)).toBe(true);
    next.sync.receive(environmentId, snapshot("pc", older));
    expect(next.sync.isAwaitingSharedNote(target)).toBe(false);
    expect(next.local.get("note")).toEqual(typed);
    expect(next.pushed.map((write) => write.answer)).toEqual([typed]);
    await next.acknowledge();
    expect(storage.size).toBe(0);
  });

  it("keeps a debounced edit across reload even when an older send completes", async () => {
    const storage = new Map<string, string>();
    const client = setup(storage);
    client.sync.localEdit(target, older, "option");
    client.sync.localEdit(target, typed, "note");
    await client.acknowledge();
    const next = setup(storage);
    expect(next.local.get("note")).toEqual(typed);
    next.sync.requestsResolved(environmentId, threadId, [], ["request-1"]);
    expect(storage.size).toBe(0);
  });

  it("stops waiting when typing replaces a restored edit before the first snapshot", async () => {
    const storage = new Map<string, string>();
    await editOffline(storage);
    const next = setup(storage);
    const copy = { ...target, requestId: "request-1:waiting" };
    expect(next.sync.isAwaitingSharedNote(copy)).toBe(true);
    next.sync.localEdit(copy, { customAnswer: "just typed" }, "note");
    expect(next.sync.isAwaitingSharedNote(target)).toBe(false);
  });

  it("keeps a restored note eligible for conflict resolution after a failed retry", async () => {
    const storage = new Map<string, string>();
    await editOffline(storage);
    const next = setup(storage);
    next.sync.receive(environmentId, { drafts: [] });
    await next.disconnect();
    next.sync.setEnabled(environmentId, false);
    next.sync.setFocused(target, true);
    expect(next.sync.isAwaitingSharedNote(target)).toBe(true);
    next.sync.setEnabled(environmentId, true);
    const latest = { customAnswer: "saved elsewhere" };
    next.sync.receive(
      environmentId,
      snapshot("pc", latest, "note", "request-1", "2026-12-05T11:01:00.000Z"),
    );
    expect(next.sync.isAwaitingSharedNote(target)).toBe(false);
    expect(next.local.get("note")).toEqual(latest);
    expect(next.pushed).toHaveLength(1);
    expect(storage.size).toBe(0);
  });

  it("respects a later edit on the other device across reload even on focus", async () => {
    const storage = new Map<string, string>();
    await editOffline(storage);
    const next = setup(storage);
    const later = { customAnswer: "later" };
    next.sync.setFocused(target, true);
    next.sync.receive(
      environmentId,
      snapshot("pc", later, "note", "request-1", "2026-12-05T11:01:00.000Z"),
    );
    expect(next.local.get("note")).toEqual(later);
    expect(next.sync.isAwaitingSharedNote(target)).toBe(false);
    expect(next.pushed).toEqual([]);
    expect(storage.size).toBe(0);
  });

  it("keeps edits made before capabilities return and moves them to a waiting copy", () => {
    const storage = new Map<string, string>();
    const first = setup(storage);
    first.sync.setEnabled(environmentId, false);
    first.sync.localEdit(target, typed, "note");
    first.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(first.pushed).toEqual([]);
    const next = setup(storage);
    next.sync.requestsResolved(environmentId, threadId, ["request-1:waiting"], ["request-1"]);
    const restored = setup(storage);
    restored.sync.receive(environmentId, { drafts: [] });
    expect(restored.local.get("note")).toEqual(typed);
    expect(restored.pushedTo).toEqual(["request-1:waiting"]);
  });

  it("keeps the newer text while offline and sends it after the reconnect", async () => {
    const { sync, local, pushed, advance, acknowledge } = await editOffline();
    advance(USER_INPUT_ECHO_TIMEOUT_MS);
    expect(local.get("note")).toEqual(typed);

    sync.receive(environmentId, snapshot("pc", older));
    expect(local.get("note")).toEqual(typed);
    expect(pushed.map((write) => write.answer)).toEqual([typed, typed]);

    await acknowledge();
    sync.receive(environmentId, snapshot(ME, typed));
    sync.receive(environmentId, snapshot("pc", { customAnswer: "a later PC edit" }));
    expect(local.get("note")).toEqual({ customAnswer: "a later PC edit" });
  });

  it("takes the other device's text when that was written later", async () => {
    const { sync, local, pushed } = await editOffline();
    const later = { customAnswer: "typed on the PC afterwards" };
    sync.receive(
      environmentId,
      snapshot("pc", later, "note", "request-1", "2026-12-05T11:01:00.000Z"),
    );
    expect(local.get("note")).toEqual(later);
    expect(pushed).toHaveLength(1);
  });

  it("keeps the local text when the clocks are too close to tell which is newer", async () => {
    const { sync, local, pushed } = await editOffline();
    sync.receive(
      environmentId,
      snapshot("pc", { customAnswer: "?" }, "note", "request-1", "2026-12-05T11:00:01.000Z"),
    );
    expect(local.get("note")).toEqual(typed);
    expect(pushed).toHaveLength(2);
  });

  it("keeps trying when the resend fails too", async () => {
    const { sync, local, pushed, disconnect } = await editOffline();
    sync.receive(environmentId, snapshot("pc", older));
    await disconnect();
    sync.receive(environmentId, snapshot("pc", older));
    expect(local.get("note")).toEqual(typed);
    expect(pushed).toHaveLength(3);
  });

  it("sends the text to the waiting copy when the survey became one meanwhile", async () => {
    const { sync, local, pushedTo } = await editOffline();
    sync.requestsResolved(environmentId, threadId, ["request-1:waiting"], ["request-1"]);
    sync.receive(environmentId, snapshot("pc", older, "note", "request-1:waiting", REMOTE_AT));
    expect(local.get("note")).toEqual(typed);
    expect(pushedTo).toEqual(["request-1", "request-1:waiting"]);
  });

  it("resends a write that fails after the reconnect was already heard", async () => {
    const { sync, local, pushed, advance, disconnect } = setup();
    local.set("note", typed);
    sync.localEdit(target, typed, "note");
    advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    sync.receive(environmentId, snapshot("pc", older));
    await disconnect();
    expect(local.get("note")).toEqual(typed);
    expect(pushed).toHaveLength(2);
  });

  it("keeps a note too long to share through reloads, until it is shortened", () => {
    const storage = new Map<string, string>();
    const long = { customAnswer: `${"x".repeat(16_383)}\u{1F600}`, selectedOptionValues: ["Wide"] };
    const first = setup(storage);
    first.sync.localEdit(target, long, "note");
    first.sync.localEdit({ ...target, questionId: "cleared" }, { customAnswer: "" }, "note");
    const [[key, stored]] = [...storage] as [[string, string]];
    storage.set(key, JSON.stringify([{ target: "unreadable" }, ...JSON.parse(stored)]));

    // Saving another answer writes the whole list again.
    setup(storage).sync.localEdit({ ...target, questionId: "other" }, older, "note");
    const next = setup(storage);
    expect(Object.fromEntries(next.local)).toEqual({
      note: long,
      cleared: { customAnswer: "" },
      other: older,
    });
    next.sync.receive(environmentId, { drafts: [] });
    next.sync.receive(
      environmentId,
      snapshot("pc", older, "note", "request-1", "2026-12-05T12:00:00.000Z"),
    );
    next.sync.setFocused(target, true);
    next.sync.setFocused(target, false);
    expect(next.local.get("note")).toEqual(long);
    expect(next.pushed.map((write) => write.questionId).sort()).toEqual(["cleared", "other"]);

    next.sync.localEdit(target, typed, "note");
    next.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(next.pushed.slice(2)).toEqual([{ questionId: "note", answer: typed }]);
  });

  it("forgets the unsent text of a survey that closed", async () => {
    const { sync, pushed } = await editOffline();
    sync.requestsResolved(environmentId, threadId, [], ["request-1"]);
    sync.receive(environmentId, { drafts: [] });
    expect(pushed).toHaveLength(1);
  });
});

describe("resolved requests", () => {
  it("clears server drafts of a request that is no longer pending, once", () => {
    const { sync, cleared, local } = setup();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "old" }));
    sync.requestsResolved(environmentId, threadId, ["request-2"], ["request-1"]);
    sync.requestsResolved(environmentId, threadId, ["request-2"], ["request-1"]);
    expect(cleared).toEqual(["request-1"]);
    local.clear();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "again" }));
    expect(local.has("note")).toBe(false);
  });

  it("leaves the drafts of requests that are still pending", () => {
    const { sync, cleared } = setup();
    sync.receive(environmentId, snapshot("phone", { customAnswer: "keep" }));
    sync.requestsResolved(environmentId, threadId, ["request-1"], []);
    expect(cleared).toEqual([]);
  });

  it("drops an unsent edit for a request that resolved meanwhile", () => {
    const { sync, pushed, advance } = setup();
    sync.localEdit(target, { customAnswer: "late" }, "note");
    sync.requestsResolved(environmentId, threadId, [], ["request-1"]);
    advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(pushed).toEqual([]);
  });

  it("keeps the draft of a request the thread has not announced", () => {
    const { sync, cleared, local, pushed, advance } = setup();
    sync.requestsResolved(environmentId, threadId, [], []);
    sync.receive(environmentId, snapshot("phone", { customAnswer: "typed there" }));
    expect(local.get("note")).toEqual({ customAnswer: "typed there" });
    sync.localEdit(target, { customAnswer: "typed here" }, "note");
    sync.requestsResolved(environmentId, threadId, [], []);
    advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(pushed).toEqual([{ questionId: "note", answer: { customAnswer: "typed here" } }]);
    expect(cleared).toEqual([]);
  });

  it("applies the drafts of a request that is pending again", () => {
    const { sync, local } = setup();
    sync.requestsResolved(environmentId, threadId, [], ["request-1"]);
    sync.requestsResolved(environmentId, threadId, ["request-1"], []);
    sync.receive(environmentId, snapshot("phone", { customAnswer: "again" }));
    expect(local.get("note")).toEqual({ customAnswer: "again" });
  });
});

describe("drafts of a survey that arrives while the thread is open", () => {
  const survey = (status: "pending" | "resolved") => ({
    id: RuntimeRequestId.make("request-1"),
    status,
  });

  function setupAnnounced() {
    const client = setup();
    const unsubscribe = onThreadRequestsResolved((event) =>
      client.sync.requestsResolved(
        event.environmentId,
        event.threadId,
        event.pendingRequestIds,
        event.resolvedRequestIds,
      ),
    );
    return {
      ...client,
      announce: makeThreadRequestsResolvedAnnouncer(environmentId, threadId),
      [Symbol.dispose]: unsubscribe,
    };
  }

  it("applies another device's answer whichever of the two lands first", () => {
    for (const surveyFirst of [true, false]) {
      using client = setupAnnounced();
      client.announce([]);
      if (surveyFirst) client.announce([survey("pending")]);
      client.sync.receive(environmentId, snapshot("phone", { customAnswer: "typed there" }));
      if (!surveyFirst) client.announce([survey("pending")]);
      expect(client.local.get("note")).toEqual({ customAnswer: "typed there" });
      expect(client.cleared).toEqual([]);

      client.announce([survey("resolved")]);
      expect(client.cleared).toEqual(["request-1"]);
    }
  });
});

it("takes a shared answer over on request, also when it was cleared or the field is focused", () => {
  const { sync, local, pushed } = setup();
  expect(sync.takeSharedNote(target)).toBeUndefined();
  sync.receive(environmentId, snapshot("other", { customAnswer: "" }));
  expect(local.has("note")).toBe(false);
  const waiting = { ...target, requestId: "request-1:waiting" };
  expect(sync.takeSharedNote(waiting)).toBe("");
  local.clear();

  sync.setFocused(target, true);
  const answer = { customAnswer: "new", selectedOptionValues: ["Wide"] };
  sync.receive(environmentId, snapshot("other", answer));
  expect(local.has("note")).toBe(false);
  // The waiting copy asks the same question, so an answer still under the first id counts.
  expect(sync.takeSharedNote(waiting)).toBe("new");
  local.clear();
  expect(sync.takeSharedNote(target)).toBe("new");
  expect(local.get("note")).toEqual(answer);
  expect(pushed).toEqual([]);
});

it("lets another device's older answer win over text that was only confirmed, also after a restart", async () => {
  for (const restarted of [false, true]) {
    const storage = new Map<string, string>();
    const first = setup(storage);
    first.sync.localEdit(target, { customAnswer: "left over" }, "note");
    first.sync.yieldToShared(target);
    first.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(first.pushed).toEqual([]);

    const client = restarted ? setup(storage) : first;
    client.sync.receive(environmentId, snapshot("pc", { customAnswer: "new" }));
    expect(client.local.get("note")).toEqual({ customAnswer: "new" });
    expect(client.pushed).toEqual([]);
    expect(storage.size).toBe(0);
  }
});

it("replaces a restored note even if Back focused the same question again", () => {
  const { sync, local, pushed } = setup();
  const restored = { customAnswer: "old" };
  local.set("note", restored);
  sync.localEdit(target, restored, "note");
  sync.yieldToShared(target);
  sync.setFocused(target, true);
  sync.receive(environmentId, snapshot("pc", { customAnswer: "" }));
  expect(local.get("note")).toEqual({ customAnswer: "" });
  expect(pushed).toEqual([]);
});

it("shares confirmed text when no other device wrote, and typing afterwards counts as new", () => {
  const { sync, local, pushed, advance } = setup();
  sync.localEdit(target, { customAnswer: "left over" }, "note");
  sync.yieldToShared(target);
  sync.receive(environmentId, { drafts: [] });
  expect(pushed.map((write) => write.answer)).toEqual([{ customAnswer: "left over" }]);

  const typed = { customAnswer: "typed" };
  sync.yieldToShared(target);
  local.set("note", typed);
  sync.localEdit(target, typed, "note");
  advance(USER_INPUT_NOTE_DEBOUNCE_MS);
  sync.receive(environmentId, snapshot("pc", { customAnswer: "new" }));
  expect(local.get("note")).toEqual(typed);
  expect(pushed.at(-1)?.answer).toEqual(typed);
});

describe("an environment that orders edits by when they were typed", () => {
  const typed = { customAnswer: "typed here" };
  const rival = { customAnswer: "typed on the PC" };
  const waitsToBeSent = (storage: Map<string, string>) => storage.has("t3:pending-survey-edits:v1");
  const at = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(DEVICE_NOW + ms));

  function setupOrdered(storage?: Map<string, string>, startAt?: number) {
    const client = setup(storage, startAt);
    client.sync.setEnabled(environmentId, true, true);
    return {
      ...client,
      type(answer: UserInputDraftAnswer, requestId = target.requestId) {
        client.local.set("note", answer);
        client.sync.localEdit({ ...target, requestId }, answer, "note");
      },
      share: (...args: Parameters<typeof snapshot>) =>
        client.sync.receive(environmentId, snapshot(...args)),
      move: () =>
        client.sync.requestsResolved(environmentId, threadId, ["request-1:waiting"], ["request-1"]),
    };
  }

  it.each([
    { order: "before", sharedAt: 1_000, shown: rival, sent: 0 },
    { order: "after", sharedAt: -1_000, shown: typed, sent: 1 },
  ])(
    "keeps the later of two edits a second apart when this one was typed $order the other",
    async ({ sharedAt, shown, sent }) => {
      const storage = new Map<string, string>();
      const first = setupOrdered(storage);
      first.type(typed);
      // The app restarts offline and reconnects a minute later.
      const next = setupOrdered(storage, 60_000);
      expect(next.local.get("note")).toEqual(typed);
      next.share("pc", rival, "note", "request-1", at(sharedAt));
      expect(next.saved).toHaveLength(sent);
      await next.saved[0]?.reply({});
      expect(next.local.get("note")).toEqual(shown);
      expect(next.saved.map((edit) => edit.typedAt)).toEqual(sent ? [DEVICE_NOW] : []);
      expect(waitsToBeSent(storage)).toBe(false);
    },
  );

  it("sends the same edit again when the reply was lost, until it shows up", async () => {
    const storage = new Map<string, string>();
    const first = setupOrdered(storage);
    first.type(typed);
    first.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    await first.saved[0]!.reply("lost");
    first.sync.receive(environmentId, { drafts: [] });
    expect(first.saved[1]).toMatchObject({ typedAt: DEVICE_NOW, sourceId: ME, answer: typed });

    // The app ends before the second reply. The edit had arrived.
    const next = setupOrdered(storage, 60_000);
    next.share(ME, typed, "note", "request-1", at(0));
    expect(next.saved).toEqual([]);
    expect(next.local.get("note")).toEqual(typed);
    expect(waitsToBeSent(storage)).toBe(false);
    // Kept as the saved copy, in case the server forgets it.
    expect(storage.size).toBe(1);
  });

  it("tells red, blue and red again apart, whichever reply comes late", async () => {
    const storage = new Map<string, string>();
    const client = setupOrdered(storage);
    const red = () => ({ customAnswer: "red" });
    client.share("pc", red());
    client.type({ customAnswer: "blue" });
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    client.type(red());
    client.move();
    expect(client.saved.map((edit) => [edit.requestId, edit.answer.customAnswer])).toEqual([
      ["request-1", "blue"],
      ["request-1:waiting", "red"],
    ]);
    expect(client.saved[1]!.typedAt).toBeGreaterThan(client.saved[0]!.typedAt);
    await client.saved[0]!.reply({});
    client.share(ME, { customAnswer: "blue" }, "note", "request-1:waiting", at(0));
    expect(client.local.get("note")).toEqual(red());
    expect(setup(storage).local.get("note")).toEqual(red());
    await client.saved[1]!.reply({});
    expect(waitsToBeSent(storage)).toBe(false);
  });

  it("sends what was typed just before the survey became its waiting copy, without a snapshot", () => {
    const client = setupOrdered();
    client.sync.setFocused(target, true);
    client.type(typed);
    client.move();
    client.sync.setFocused(target, false);
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(client.saved.map((edit) => edit.requestId)).toEqual(["request-1:waiting"]);
  });

  it("takes the other device's answer once the server calls this one older", async () => {
    const client = setupOrdered();
    client.type(typed);
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    client.share("pc", { customAnswer: "before both" }, "note", "request-1", at(-5_000));
    await client.saved[0]!.reply({ refused: "superseded" });
    // That answer is not in the snapshot yet, and the one in it is older than this edit.
    expect(client.local.get("note")).toEqual(typed);
    client.share("pc", rival, "note", "request-1:waiting", at(100));
    expect(client.local.get("note")).toEqual(rival);
    expect(client.saved).toHaveLength(1);
  });

  it("puts an edit after the text it changed, also when this clock is behind", () => {
    const client = setupOrdered();
    client.share("pc", rival, "note", "request-1", at(60_000));
    client.type(typed);
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(client.saved[0]!.typedAt).toBe(DEVICE_NOW + 60_001);
  });

  it("does not bring back the answer to a survey that closed meanwhile", async () => {
    const storage = new Map<string, string>();
    setupOrdered(storage).type(typed);
    const next = setupOrdered(storage);
    next.sync.receive(environmentId, { drafts: [] });
    await next.saved[0]!.reply({ refused: "closed" });
    next.sync.receive(environmentId, { drafts: [] });
    expect(next.saved).toHaveLength(1);
    expect(waitsToBeSent(storage)).toBe(false);
  });

  it("keeps an answer the survey has no room for, and tries an unreadable survey again", async () => {
    const storage = new Map<string, string>();
    const client = setupOrdered(storage);
    client.type(typed);
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    await client.saved[0]!.reply({ refused: "unreadable" });
    client.advance(USER_INPUT_ECHO_TIMEOUT_MS);
    expect(client.saved[1]?.typedAt).toBe(client.saved[0]!.typedAt);
    await client.saved[1]!.reply({ refused: "full" });
    client.share("pc", rival, "note", "request-1", at(60_000));
    expect(client.saved).toHaveLength(2);
    expect(client.local.get("note")).toEqual(typed);
    expect(setup(storage).local.get("note")).toEqual(typed);

    client.type({ customAnswer: "short" });
    client.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    expect(client.saved[2]?.answer).toEqual({ customAnswer: "short" });
  });

  async function savedThenRestarted() {
    const storage = new Map<string, string>();
    const first = setupOrdered(storage);
    first.type(typed);
    first.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    await first.saved[0]!.reply({});
    return { storage, next: setupOrdered(storage, 60_000) };
  }

  it("gives a restarted server the answer it forgot, and shows it once it is back", async () => {
    const { storage, next } = await savedThenRestarted();
    expect(next.local.get("note")).toBeUndefined();
    next.sync.receive(environmentId, { drafts: [] });
    await next.saved[0]!.reply({ refused: "unreadable" });
    next.sync.receive(environmentId, { drafts: [] });
    expect(next.saved.map((edit) => edit.typedAt)).toEqual([DEVICE_NOW, DEVICE_NOW]);
    await next.saved[1]!.reply({});
    // Every app run has its own id, so this one takes it like another device's answer.
    next.share("earlier-run", typed, "note", "request-1:waiting", at(0));
    expect(next.local.get("note")).toEqual(typed);
    expect(next.saved).toHaveLength(2);

    next.sync.requestsResolved(environmentId, threadId, ["request-1:waiting"], ["request-1"]);
    expect(storage.size).toBe(1);
    next.sync.requestsResolved(environmentId, threadId, [], ["request-1", "request-1:waiting"]);
    expect(storage.size).toBe(0);
  });

  it("does not bring a saved answer back to a closed survey or over a newer one", async () => {
    const closed = await savedThenRestarted();
    closed.next.sync.receive(environmentId, { drafts: [] });
    await closed.next.saved[0]!.reply({ refused: "closed" });
    expect(closed.next.local.get("note")).toBeUndefined();
    expect(closed.storage.size).toBe(0);

    const replaced = await savedThenRestarted();
    replaced.next.share("pc", rival, "note", "request-1", at(1_000));
    expect(replaced.next.saved).toEqual([]);
    expect(replaced.next.local.get("note")).toEqual(rival);
    expect(replaced.storage.size).toBe(0);
  });

  it("keeps what two windows of the app typed, each in the other's storage", async () => {
    const storage = new Map<string, string>();
    const [one, two] = [setupOrdered(storage), setupOrdered(storage)];
    const other = { ...target, threadId: ThreadId.make("thread-2") };
    one.type(typed);
    two.sync.localEdit(other, rival, "note");
    one.type({ customAnswer: "typed here, longer" });
    const stored = () =>
      (JSON.parse(storage.get("t3:pending-survey-edits:v1") ?? "[]") as Array<Saved>).map(
        ({ answer }) => answer.customAnswer,
      );
    expect(stored()).toEqual(["typed here, longer", "typed on the PC"]);

    one.advance(USER_INPUT_NOTE_DEBOUNCE_MS);
    await one.saved[0]!.reply({});
    expect(stored()).toEqual(["typed on the PC"]);
  });
});
