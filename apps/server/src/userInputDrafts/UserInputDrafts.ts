import type {
  UserInputDraft,
  UserInputDraftClearInput,
  UserInputDraftSetInput,
  UserInputDraftsSnapshot,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

/** Drafts for requests nobody answers or clears (a closed client) are dropped after this long. */
export const USER_INPUT_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
/** Bounds memory when clients never clear; the least recently written drafts go first. */
export const USER_INPUT_DRAFT_MAX_COUNT = 256;

const matchesRequest = (draft: UserInputDraft, input: UserInputDraftClearInput) =>
  draft.threadId === input.threadId && draft.requestId === input.requestId;

/** Drops expired drafts, then the oldest beyond the cap. Returns `drafts` itself when none go. */
export function pruneUserInputDrafts(
  drafts: ReadonlyArray<UserInputDraft>,
  nowMs: number,
): ReadonlyArray<UserInputDraft> {
  const live = drafts.filter(
    (draft) => nowMs - Date.parse(draft.updatedAt) < USER_INPUT_DRAFT_TTL_MS,
  );
  const capped =
    live.length > USER_INPUT_DRAFT_MAX_COUNT
      ? [...live]
          .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
          .slice(0, USER_INPUT_DRAFT_MAX_COUNT)
      : live;
  return capped.length === drafts.length ? drafts : capped;
}

/** Last write wins per question: the incoming answer replaces that question's stored one. */
function applyUserInputDraftWrite(
  drafts: ReadonlyArray<UserInputDraft>,
  input: UserInputDraftSetInput,
  now: string,
): ReadonlyArray<UserInputDraft> {
  const existing = drafts.find((draft) => matchesRequest(draft, input));
  const next: UserInputDraft = {
    threadId: input.threadId,
    requestId: input.requestId,
    updatedAt: now,
    questions: {
      ...existing?.questions,
      [input.questionId]: { answer: input.answer, updatedAt: now, sourceId: input.sourceId },
    },
  };
  return [...drafts.filter((draft) => !matchesRequest(draft, input)), next];
}

function clearUserInputDraft(
  drafts: ReadonlyArray<UserInputDraft>,
  input: UserInputDraftClearInput,
): ReadonlyArray<UserInputDraft> {
  const remaining = drafts.filter((draft) => !matchesRequest(draft, input));
  return remaining.length === drafts.length ? drafts : remaining;
}

export class UserInputDrafts extends Context.Service<
  UserInputDrafts,
  {
    readonly set: (input: UserInputDraftSetInput) => Effect.Effect<void>;
    /** Idempotent: every client that sees a request resolve clears it. */
    readonly clear: (input: UserInputDraftClearInput) => Effect.Effect<void>;
    /** The current drafts first, then the full set after each change. */
    readonly changes: Stream.Stream<UserInputDraftsSnapshot>;
  }
>()("t3/userInputDrafts/UserInputDrafts") {}

// In memory on purpose: a draft only matters while a request is pending, and a server restart
// ends the provider turn that asked.
const make = Effect.gen(function* () {
  const ref = yield* SubscriptionRef.make<UserInputDraftsSnapshot>({ drafts: [] });
  const update = Effect.fn("UserInputDrafts.update")(function* (
    transform: (
      drafts: ReadonlyArray<UserInputDraft>,
      now: string,
    ) => ReadonlyArray<UserInputDraft>,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    yield* SubscriptionRef.update(ref, (snapshot) => {
      const next = pruneUserInputDrafts(transform(snapshot.drafts, now), nowMs);
      return next === snapshot.drafts ? snapshot : { drafts: next };
    });
  });
  return UserInputDrafts.of({
    set: Effect.fn("UserInputDrafts.set")(function* (input) {
      yield* update((drafts, now) => applyUserInputDraftWrite(drafts, input, now));
    }),
    clear: Effect.fn("UserInputDrafts.clear")(function* (input) {
      yield* update((drafts) => clearUserInputDraft(drafts, input));
    }),
    // An unchanged clear keeps the same snapshot, so subscribers are not woken for it.
    changes: SubscriptionRef.changes(ref).pipe(Stream.changes),
  });
});

export const layer = Layer.effect(UserInputDrafts, make);
