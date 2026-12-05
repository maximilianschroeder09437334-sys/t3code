import { assert, it } from "@effect/vitest";
import { ThreadId, type UserInputDraft, type UserInputDraftSetInput } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as UserInputDrafts from "./UserInputDrafts.ts";

const threadId = ThreadId.make("thread:drafts");
const write = (overrides: Partial<UserInputDraftSetInput> = {}): UserInputDraftSetInput => ({
  threadId,
  requestId: "request-1",
  questionId: "scope",
  answer: { selectedOptionValues: ["Narrow"] },
  sourceId: "phone",
  ...overrides,
});

const readSnapshot = Effect.gen(function* () {
  const drafts = yield* UserInputDrafts.UserInputDrafts;
  const [snapshot] = yield* Stream.runCollect(Stream.take(drafts.changes, 1));
  return snapshot!.drafts;
});

it.layer(UserInputDrafts.layer)("UserInputDrafts", (it) => {
  it.effect("keeps the last write per question and merges other questions", () =>
    Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      yield* drafts.set(write({ answer: { selectedOptionValues: ["Narrow"] } }));
      yield* drafts.set(
        write({ questionId: "note", answer: { customAnswer: "from phone" }, sourceId: "phone" }),
      );
      yield* drafts.set(write({ answer: { selectedOptionValues: ["Wide"] }, sourceId: "desktop" }));
      const [draft] = yield* readSnapshot;
      assert.deepStrictEqual(draft?.questions.scope?.answer, { selectedOptionValues: ["Wide"] });
      assert.strictEqual(draft?.questions.scope?.sourceId, "desktop");
      assert.strictEqual(draft?.questions.note?.answer.customAnswer, "from phone");
      yield* drafts.clear({ threadId, requestId: "request-1" });
    }),
  );

  it.effect("clears one request and leaves another request's draft", () =>
    Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      yield* drafts.set(write({ requestId: "answered" }));
      yield* drafts.set(write({ requestId: "still-pending" }));
      yield* drafts.clear({ threadId, requestId: "answered" });
      yield* drafts.clear({ threadId, requestId: "answered" });
      const remaining = yield* readSnapshot;
      assert.deepStrictEqual(
        remaining.map((draft) => draft.requestId),
        ["still-pending"],
      );
      yield* drafts.clear({ threadId, requestId: "still-pending" });
      assert.deepStrictEqual(yield* readSnapshot, []);
    }),
  );

  it.effect("streams the current drafts first, then each change", () =>
    Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      yield* drafts.set(write({ requestId: "streamed" }));
      let changed = false;
      // The change is written once the first snapshot is delivered, so it cannot be missed.
      const snapshots = yield* drafts.changes.pipe(
        Stream.tap(() =>
          changed
            ? Effect.void
            : Effect.suspend(() => {
                changed = true;
                return drafts.set(
                  write({ requestId: "streamed", answer: { customAnswer: "typed" } }),
                );
              }),
        ),
        Stream.take(2),
        Stream.runCollect,
      );
      assert.deepStrictEqual(
        snapshots.map((snapshot) => snapshot.drafts[0]?.questions.scope?.answer),
        [{ selectedOptionValues: ["Narrow"] }, { customAnswer: "typed" }],
      );
      yield* drafts.clear({ threadId, requestId: "streamed" });
    }),
  );

  it.effect("drops a draft nobody touched for the TTL", () =>
    Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      yield* drafts.set(write({ requestId: "abandoned" }));
      yield* TestClock.adjust(UserInputDrafts.USER_INPUT_DRAFT_TTL_MS + 1);
      yield* drafts.set(write({ requestId: "fresh" }));
      const live = yield* readSnapshot;
      assert.deepStrictEqual(
        live.map((draft) => draft.requestId),
        ["fresh"],
      );
      yield* drafts.clear({ threadId, requestId: "fresh" });
    }),
  );
});

it("pruning keeps the newest drafts once over the cap", () => {
  const base = Date.parse("2026-12-05T00:00:00.000Z");
  const drafts: UserInputDraft[] = Array.from(
    { length: UserInputDrafts.USER_INPUT_DRAFT_MAX_COUNT + 2 },
    (_, index) => ({
      threadId,
      requestId: `request-${index}`,
      updatedAt: DateTime.formatIso(DateTime.makeUnsafe(base + index * 1000)),
      questions: {},
    }),
  );
  const kept = UserInputDrafts.pruneUserInputDrafts(drafts, base + 60_000);
  assert.strictEqual(kept.length, UserInputDrafts.USER_INPUT_DRAFT_MAX_COUNT);
  assert.isFalse(kept.some((draft) => draft.requestId === "request-0"));
  assert.isTrue(kept.some((draft) => draft.requestId === `request-${drafts.length - 1}`));
  assert.strictEqual(UserInputDrafts.pruneUserInputDrafts(kept, base + 60_000), kept);
});
