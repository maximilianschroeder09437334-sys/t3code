import { WAITING_SURVEY_ID_SUFFIX } from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type {
  UserInputDraft,
  UserInputDraftClearInput,
  UserInputDraftSetInput,
  UserInputDraftsSnapshot,
} from "@t3tools/contracts/userInputDrafts";
import { forkParked } from "../serverActivation.ts";

/** Drafts for requests nobody answers or clears (a closed client) are dropped after this long. */
export const USER_INPUT_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
/** Bounds memory when clients never clear; the least recently written drafts go first. */
export const USER_INPUT_DRAFT_MAX_COUNT = 256;
/** A survey has a handful of questions; this stops one draft from growing without bound. */
export const USER_INPUT_DRAFT_MAX_QUESTIONS = 32;
/** Every write is broadcast as the full snapshot, so each draft stays small (all drafts: ~16 MB). */
export const USER_INPUT_DRAFT_MAX_BYTES = 64 * 1024;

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
  const questionCount = Object.keys(existing?.questions ?? {}).length;
  if (
    existing &&
    !(input.questionId in existing.questions) &&
    questionCount >= USER_INPUT_DRAFT_MAX_QUESTIONS
  ) {
    return drafts;
  }
  const next: UserInputDraft = {
    threadId: input.threadId,
    requestId: input.requestId,
    updatedAt: now,
    questions: {
      ...existing?.questions,
      [input.questionId]: { answer: input.answer, updatedAt: now, sourceId: input.sourceId },
    },
  };
  // Oversized writes are dropped: the writer keeps its local draft, others just don't see it.
  if (JSON.stringify(next).length > USER_INPUT_DRAFT_MAX_BYTES) return drafts;
  return [...drafts.filter((draft) => !matchesRequest(draft, input)), next];
}

function clearUserInputDraft(
  drafts: ReadonlyArray<UserInputDraft>,
  input: UserInputDraftClearInput,
): ReadonlyArray<UserInputDraft> {
  const remaining = drafts.filter((draft) => !matchesRequest(draft, input));
  return remaining.length === drafts.length ? drafts : remaining;
}

/** Puts a request's answers under another id. Per question the newest one stays. */
function moveUserInputDraft(
  drafts: ReadonlyArray<UserInputDraft>,
  input: UserInputDraftClearInput,
  requestId: string,
): ReadonlyArray<UserInputDraft> {
  const from = drafts.find((draft) => matchesRequest(draft, input));
  if (!from) return drafts;
  const target = { threadId: input.threadId, requestId };
  const to = drafts.find((draft) => matchesRequest(draft, target));
  const questions = { ...to?.questions };
  for (const [questionId, entry] of Object.entries(from.questions)) {
    const existing = questions[questionId];
    if (!existing || entry.updatedAt > existing.updatedAt) questions[questionId] = entry;
  }
  return [
    ...drafts.filter((draft) => draft !== from && draft !== to),
    {
      ...target,
      updatedAt: to && to.updatedAt > from.updatedAt ? to.updatedAt : from.updatedAt,
      questions,
    },
  ];
}

export class UserInputDrafts extends Context.Service<
  UserInputDrafts,
  {
    readonly set: (input: UserInputDraftSetInput) => Effect.Effect<void>;
    /** Idempotent: every client that sees a request resolve clears it. */
    readonly clear: (input: UserInputDraftClearInput) => Effect.Effect<void>;
    /** Hands a request's drafts to the request that replaces it. */
    readonly move: (input: UserInputDraftClearInput, requestId: string) => Effect.Effect<void>;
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
    move: Effect.fn("UserInputDrafts.move")(function* (input, requestId) {
      yield* update((drafts) => moveUserInputDraft(drafts, input, requestId));
    }),
    // An unchanged clear keeps the same snapshot, so subscribers are not woken for it. Expired
    // drafts are dropped before a new subscriber gets its first snapshot.
    changes: Stream.unwrap(
      update((drafts) => drafts).pipe(Effect.as(SubscriptionRef.changes(ref).pipe(Stream.changes))),
    ),
  });
});

export const layer = Layer.effect(UserInputDrafts, make);

export type PendingRequestReader = Pick<Orchestrator.OrchestratorV2["Service"], "getThreadRecords">;

const readPendingRequestIds = (
  threads: PendingRequestReader,
  threadId: UserInputDraftClearInput["threadId"],
): Effect.Effect<ReadonlyArray<string>, Orchestrator.OrchestratorV2Error> =>
  threads
    .getThreadRecords(threadId, ["runtimeRequests"], { runtimeRequestStatuses: ["pending"] })
    .pipe(Effect.map(({ runtimeRequests }) => runtimeRequests.map((request) => request.id)));

/** Drops an ended request's draft, or moves it when the survey stays open as its waiting copy. */
const endDraft = Effect.fn("UserInputDrafts.endDraft")(function* (
  input: UserInputDraftClearInput,
  pendingRequestIds: ReadonlyArray<string>,
) {
  const drafts = yield* UserInputDrafts;
  const waitingId = `${input.requestId}${WAITING_SURVEY_ID_SUFFIX}`;
  yield* pendingRequestIds.includes(waitingId)
    ? drafts.move(input, waitingId)
    : drafts.clear(input);
});

/**
 * A client's clear. Clients up to .64 also ask for requests they have not heard of yet, so a
 * request that still waits, or cannot be read, keeps its draft.
 */
export const clearFromClient = Effect.fn("UserInputDrafts.clearFromClient")(function* (
  threads: PendingRequestReader,
  input: UserInputDraftClearInput,
) {
  const pending = yield* readPendingRequestIds(threads, input.threadId).pipe(
    Effect.catch((cause) =>
      Effect.as(
        Effect.logDebug("keeping a survey draft, its request is unreadable", { cause }),
        null,
      ),
    ),
  );
  if (pending !== null && !pending.includes(input.requestId)) yield* endDraft(input, pending);
});

/**
 * The server clears a request's draft once the request stops pending (answered, declined, or
 * cancelled when its turn ends), so it does not wait on a client to clear it.
 */
export const clearResolvedDrafts = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) =>
      event.type === "runtime-request.updated" &&
      event.payload.kind === "user_input" &&
      event.payload.status !== "pending"
        ? readPendingRequestIds(engine, event.threadId).pipe(
            Effect.catch((cause) =>
              Effect.as(
                Effect.logDebug("dropping a survey draft, its thread is unreadable", { cause }),
                [],
              ),
            ),
            Effect.flatMap((pending) =>
              endDraft({ threadId: event.threadId, requestId: event.payload.id }, pending),
            ),
          )
        : Effect.void,
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("clearing resolved survey drafts stopped", { cause }),
      ),
    ),
  );
});
