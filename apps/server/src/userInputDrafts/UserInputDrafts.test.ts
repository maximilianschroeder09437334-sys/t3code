import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as UserInputDrafts from "./UserInputDrafts.ts";
import { assert, it } from "@effect/vitest";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  UserInputDraft,
  UserInputDraftSaveResult,
  UserInputDraftSetInput,
} from "@t3tools/contracts/userInputDrafts";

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

  it.effect("drops expired drafts before a new subscriber's first snapshot", () =>
    Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      yield* drafts.set(write({ requestId: "abandoned" }));
      yield* TestClock.adjust(UserInputDrafts.USER_INPUT_DRAFT_TTL_MS + 1);
      assert.deepStrictEqual(yield* readSnapshot, []);
    }),
  );

  it.effect("ignores new questions past the per-draft cap and oversized answers", () =>
    Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      for (let index = 0; index <= UserInputDrafts.USER_INPUT_DRAFT_MAX_QUESTIONS; index++) {
        yield* drafts.set(write({ requestId: "capped", questionId: `q-${index}` }));
      }
      const huge = "x".repeat(15_000);
      const results: Array<UserInputDraftSaveResult> = [];
      for (let index = 0; index < 5; index++) {
        results.push(
          yield* drafts.set(
            write({
              requestId: "big",
              questionId: `note-${index}`,
              answer: { customAnswer: huge },
            }),
          ),
        );
      }
      assert.deepStrictEqual(results, [{}, {}, {}, {}, { refused: "full" }]);
      const snapshot = yield* readSnapshot;
      const capped = snapshot.find((draft) => draft.requestId === "capped");
      assert.strictEqual(
        Object.keys(capped?.questions ?? {}).length,
        UserInputDrafts.USER_INPUT_DRAFT_MAX_QUESTIONS,
      );
      // Existing questions still update once the draft is full.
      yield* drafts.set(
        write({ requestId: "capped", questionId: "q-0", answer: { customAnswer: "edited" } }),
      );
      const updated = (yield* readSnapshot).find((draft) => draft.requestId === "capped");
      assert.strictEqual(updated?.questions["q-0"]?.answer.customAnswer, "edited");
      const big = snapshot.find((draft) => draft.requestId === "big");
      assert.strictEqual(Object.keys(big?.questions ?? {}).length, 4);
      assert.isTrue(JSON.stringify(big).length <= UserInputDrafts.USER_INPUT_DRAFT_MAX_BYTES);
      yield* drafts.clear({ threadId, requestId: "capped" });
      yield* drafts.clear({ threadId, requestId: "big" });
    }),
  );
});

it.effect("the server clears a draft once its request stops pending", () =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const requestEvent = (id: string, status: string, kind = "user_input") =>
      ({
        type: "runtime-request.updated",
        threadId,
        payload: { id, kind, status },
      }) as unknown as OrchestrationV2DomainEvent;
    yield* Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      yield* UserInputDrafts.clearResolvedDrafts;
      yield* drafts.set(write({ requestId: "answered" }));
      yield* drafts.set(write({ requestId: "approval" }));
      yield* drafts.set(write({ requestId: "waiting" }));
      yield* Queue.offer(events, requestEvent("waiting", "pending"));
      yield* Queue.offer(events, requestEvent("approval", "resolved", "approval"));
      yield* Queue.offer(events, requestEvent("answered", "resolved"));
      const [remaining] = yield* drafts.changes.pipe(
        Stream.filter((snapshot) => !snapshot.drafts.some((d) => d.requestId === "answered")),
        Stream.take(1),
        Stream.runCollect,
      );
      assert.deepStrictEqual(
        remaining?.drafts.map((draft) => draft.requestId),
        ["approval", "waiting"],
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        UserInputDrafts.layer.pipe(
          Layer.merge(
            Layer.mock(Orchestrator.OrchestratorV2)({
              streamDomainEvents: Stream.fromQueue(events),
              getThreadRecords: () => Effect.succeed({ runtimeRequests: [] } as never),
            }),
          ),
        ),
      ),
    );
  }),
);

it.effect(
  "a failed pending request read keeps the draft and the listener processes later events",
  () =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
      let reads = 0;
      yield* Effect.gen(function* () {
        const drafts = yield* UserInputDrafts.UserInputDrafts;
        yield* UserInputDrafts.clearResolvedDrafts;
        yield* drafts.set(write());
        const before = yield* readSnapshot;
        yield* drafts.set(write({ requestId: "answered" }));
        for (const id of ["request-1", "answered"]) {
          yield* Queue.offer(events, {
            type: "runtime-request.updated",
            threadId,
            payload: { id, kind: "user_input", status: "cancelled" },
          } as unknown as OrchestrationV2DomainEvent);
        }
        const [remaining] = yield* drafts.changes.pipe(
          Stream.filter((snapshot) => !snapshot.drafts.some((d) => d.requestId === "answered")),
          Stream.take(1),
          Stream.runCollect,
        );
        assert.strictEqual(reads, 2);
        assert.deepStrictEqual(remaining?.drafts, before);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          UserInputDrafts.layer.pipe(
            Layer.merge(
              Layer.mock(Orchestrator.OrchestratorV2)({
                streamDomainEvents: Stream.fromQueue(events),
                getThreadRecords: () =>
                  ++reads === 1
                    ? Effect.fail(new Error("read failed") as never)
                    : Effect.succeed({ runtimeRequests: [] } as never),
              }),
            ),
          ),
        ),
      );
    }),
);

it.effect("a survey's drafts move to the waiting copy that replaces it, newest answer first", () =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const engine = {
      streamDomainEvents: Stream.fromQueue(events),
      getThreadRecords: () =>
        Effect.succeed({
          runtimeRequests: [{ id: "request-1:waiting", status: "pending" }],
        } as never),
    };
    yield* Effect.gen(function* () {
      const drafts = yield* UserInputDrafts.UserInputDrafts;
      const note = (customAnswer: string, overrides: Partial<UserInputDraftSetInput> = {}) =>
        write({ questionId: "note", answer: { customAnswer }, sourceId: "pc", ...overrides });
      yield* UserInputDrafts.clearResolvedDrafts;
      yield* drafts.set(write());
      yield* drafts.set(note("typed on the PC"));
      const before = (yield* readSnapshot)[0]!;
      yield* TestClock.adjust(1_000);
      yield* Queue.offer(events, {
        type: "runtime-request.updated",
        threadId,
        payload: { id: "request-1", kind: "user_input", status: "cancelled" },
      } as unknown as OrchestrationV2DomainEvent);
      const [moved] = yield* drafts.changes.pipe(
        Stream.filter((snapshot) => !snapshot.drafts.some((d) => d.requestId === "request-1")),
        Stream.take(1),
        Stream.runCollect,
      );
      // Same writer and time, so no client takes the move for a new edit.
      assert.deepStrictEqual(moved?.drafts, [{ ...before, requestId: "request-1:waiting" }]);

      // A write that was still on its way to the old id follows when a client clears that id.
      yield* drafts.set(note("late", { requestId: "request-1" }));
      yield* TestClock.adjust(1_000);
      yield* drafts.set(
        write({ requestId: "request-1:waiting", answer: { selectedOptionValues: ["Wide"] } }),
      );
      yield* drafts.set(write({ requestId: "request-1", questionId: "third" }));
      yield* UserInputDrafts.clearFromClient(engine, { threadId, requestId: "request-1" });
      const [draft, ...others] = yield* readSnapshot;
      assert.deepStrictEqual(others, []);
      assert.strictEqual(draft?.requestId, "request-1:waiting");
      assert.strictEqual(draft?.questions.note?.answer.customAnswer, "late");
      assert.deepStrictEqual(draft?.questions.scope?.answer.selectedOptionValues, ["Wide"]);
      assert.deepStrictEqual(draft?.questions.third?.answer.selectedOptionValues, ["Narrow"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        UserInputDrafts.layer.pipe(Layer.merge(Layer.mock(Orchestrator.OrchestratorV2)(engine))),
      ),
    );
  }),
);

it.effect("a client's clear keeps the draft of a request that still waits", () =>
  Effect.gen(function* () {
    const drafts = yield* UserInputDrafts.UserInputDrafts;
    const threads = (pending: ReadonlyArray<string>) =>
      ({
        getThreadRecords: () =>
          Effect.succeed({ runtimeRequests: pending.map((id) => ({ id, status: "pending" })) }),
      }) as unknown as UserInputDrafts.PendingRequestReader;
    const unreadable = {
      getThreadRecords: () => Effect.fail("unreadable"),
    } as unknown as UserInputDrafts.PendingRequestReader;
    const clear = { threadId, requestId: "request-1" };
    const remaining = Effect.map(readSnapshot, (live) => live.map((draft) => draft.requestId));
    yield* drafts.set(write());
    // A client from before this rule asks for it as soon as another device types.
    yield* UserInputDrafts.clearFromClient(threads(["request-1"]), clear);
    assert.deepStrictEqual(yield* remaining, ["request-1"]);
    yield* UserInputDrafts.clearFromClient(unreadable, clear);
    assert.deepStrictEqual(yield* remaining, ["request-1"]);
    yield* UserInputDrafts.clearFromClient(threads(["request-2"]), clear);
    assert.deepStrictEqual(yield* remaining, []);
  }).pipe(Effect.provide(UserInputDrafts.layer)),
);

it.effect("an answer typed later wins over one that arrives later", () =>
  Effect.gen(function* () {
    const drafts = yield* UserInputDrafts.UserInputDrafts;
    yield* TestClock.adjust(60_000);
    const typed = (customAnswer: string, typedAt: number, sourceId = "phone") =>
      drafts.set({ ...write({ answer: { customAnswer }, sourceId }), typedAt });
    const shared = Effect.map(readSnapshot, ([draft]) => draft?.questions.scope);

    assert.deepStrictEqual(yield* typed("typed second, on the PC", 20_000, "pc"), {});
    const before = yield* shared;
    assert.deepStrictEqual(yield* typed("typed first, sent after a reconnect", 10_000), {
      refused: "superseded",
    });
    assert.deepStrictEqual(yield* typed("typed second, on the PC", 20_000, "pc"), {});
    assert.deepStrictEqual(yield* shared, before);

    // A clock that runs ahead must not shut out what is typed after it.
    assert.deepStrictEqual(yield* typed("clock ahead", 900_000), { typedAt: 60_000 });
    // Clients that do not say when they typed count from the arrival.
    yield* drafts.set(write({ answer: { customAnswer: "old client" }, sourceId: "old" }));
    assert.strictEqual((yield* shared)?.answer.customAnswer, "old client");
    yield* TestClock.adjust(1_000);
    assert.deepStrictEqual(yield* typed("typed last", 61_000), {});
    assert.strictEqual((yield* shared)?.answer.customAnswer, "typed last");
  }).pipe(Effect.provide(UserInputDrafts.layer)),
);

it.effect("a client's answer goes where the survey waits now, and nowhere once it closed", () =>
  Effect.gen(function* () {
    const threads = (...pending: ReadonlyArray<string>) =>
      ({
        getThreadRecords: () =>
          Effect.succeed({ runtimeRequests: pending.map((id) => ({ id, status: "pending" })) }),
      }) as unknown as UserInputDrafts.PendingRequestReader;
    const unreadable = {
      getThreadRecords: () => Effect.fail("unreadable"),
    } as unknown as UserInputDrafts.PendingRequestReader;
    const save = { ...write(), typedAt: 0 };
    const places = Effect.map(readSnapshot, (live) => live.map((draft) => draft.requestId));

    assert.deepStrictEqual(yield* UserInputDrafts.setFromClient(threads("other"), save), {
      refused: "closed",
    });
    assert.deepStrictEqual(yield* UserInputDrafts.setFromClient(unreadable, save), {
      refused: "unreadable",
    });
    yield* UserInputDrafts.setFromClient(threads("other"), write());
    assert.deepStrictEqual(yield* places, []);

    yield* UserInputDrafts.setFromClient(threads("request-1:waiting"), save);
    assert.deepStrictEqual(yield* places, ["request-1:waiting"]);

    // The survey closes while another answer is being saved: the clean-up comes second.
    const reading = yield* Deferred.make<void>();
    const answered = yield* Deferred.make<void>();
    const saving = yield* UserInputDrafts.setFromClient(
      {
        getThreadRecords: () =>
          Deferred.succeed(reading, undefined).pipe(
            Effect.andThen(Deferred.await(answered)),
            Effect.as({ runtimeRequests: [{ id: "request-2", status: "pending" }] }),
          ),
      } as unknown as UserInputDrafts.PendingRequestReader,
      { ...save, requestId: "request-2" },
    ).pipe(Effect.forkChild);
    yield* Deferred.await(reading);
    const clearing = yield* UserInputDrafts.clearFromClient(threads(), {
      threadId,
      requestId: "request-2",
    }).pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.succeed(answered, undefined);
    yield* Fiber.join(saving);
    yield* Fiber.join(clearing);
    assert.deepStrictEqual(yield* places, ["request-1:waiting"]);
  }).pipe(Effect.provide(UserInputDrafts.layer)),
);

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
