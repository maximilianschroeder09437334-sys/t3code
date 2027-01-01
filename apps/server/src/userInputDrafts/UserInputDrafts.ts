import { WAITING_SURVEY_ID_SUFFIX } from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import {
  compareUserInputDraftEdits,
  type UserInputDraft,
  type UserInputDraftClearInput,
  type UserInputDraftSaveResult,
  type UserInputDraftSetInput,
  type UserInputDraftsSnapshot,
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

/** `typedAt` is missing for clients that do not order their edits. */
export type UserInputDraftWrite = UserInputDraftSetInput & { readonly typedAt?: number };

const toIso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

/** The edit typed last wins per question, whichever arrives first. */
function applyUserInputDraftWrite(
  drafts: ReadonlyArray<UserInputDraft>,
  input: UserInputDraftWrite,
  nowMs: number,
): readonly [UserInputDraftSaveResult, ReadonlyArray<UserInputDraft>] {
  const existing = drafts.find((draft) => matchesRequest(draft, input));
  const stored = existing?.questions[input.questionId];
  // Without a typing time the arrival counts. A time in the future would shut out later edits.
  const at =
    input.typedAt === undefined
      ? Math.max(nowMs, stored ? Date.parse(stored.updatedAt) + 1 : 0)
      : Math.min(input.typedAt, nowMs);
  const entry = { answer: input.answer, updatedAt: toIso(at), sourceId: input.sourceId };
  const order = stored ? compareUserInputDraftEdits(entry, stored) : 1;
  if (order < 0) return [{ refused: "superseded" }, drafts];
  // The same edit again: its first reply was lost.
  if (order === 0) return [{}, drafts];
  const full: readonly [UserInputDraftSaveResult, ReadonlyArray<UserInputDraft>] = [
    { refused: "full" },
    drafts,
  ];
  const questionCount = Object.keys(existing?.questions ?? {}).length;
  if (!stored && questionCount >= USER_INPUT_DRAFT_MAX_QUESTIONS) return full;
  const next: UserInputDraft = {
    threadId: input.threadId,
    requestId: input.requestId,
    updatedAt: toIso(nowMs),
    questions: { ...existing?.questions, [input.questionId]: entry },
  };
  if (JSON.stringify(next).length > USER_INPUT_DRAFT_MAX_BYTES) return full;
  return [
    input.typedAt === undefined || at === input.typedAt ? {} : { typedAt: at },
    [...drafts.filter((draft) => !matchesRequest(draft, input)), next],
  ];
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
    if (!existing || compareUserInputDraftEdits(entry, existing) > 0) questions[questionId] = entry;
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
    readonly set: (input: UserInputDraftWrite) => Effect.Effect<UserInputDraftSaveResult>;
    /** Idempotent: every client that sees a request resolve clears it. */
    readonly clear: (input: UserInputDraftClearInput) => Effect.Effect<void>;
    /** Hands a request's drafts to the request that replaces it. */
    readonly move: (input: UserInputDraftClearInput, requestId: string) => Effect.Effect<void>;
    /**
     * Runs a read of which requests still wait together with the change that follows from it, so a
     * survey cannot close in between and get its draft back.
     */
    readonly exclusive: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** The current drafts first, then the full set after each change. */
    readonly changes: Stream.Stream<UserInputDraftsSnapshot>;
  }
>()("t3/userInputDrafts/UserInputDrafts") {}

// In memory on purpose: a draft only matters while a request is pending, and a server restart
// ends the provider turn that asked.
const make = Effect.gen(function* () {
  const ref = yield* SubscriptionRef.make<UserInputDraftsSnapshot>({ drafts: [] });
  const lock = yield* Semaphore.make(1);
  const modify = Effect.fn("UserInputDrafts.modify")(function* <A>(
    transform: (
      drafts: ReadonlyArray<UserInputDraft>,
      nowMs: number,
    ) => readonly [A, ReadonlyArray<UserInputDraft>],
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    return yield* SubscriptionRef.modify(ref, (snapshot) => {
      const [result, changed] = transform(snapshot.drafts, nowMs);
      const next = pruneUserInputDrafts(changed, nowMs);
      return [result, next === snapshot.drafts ? snapshot : { drafts: next }] as const;
    });
  });
  const update = (
    transform: (drafts: ReadonlyArray<UserInputDraft>) => ReadonlyArray<UserInputDraft>,
  ) => modify((drafts) => [undefined, transform(drafts)]);
  return UserInputDrafts.of({
    set: Effect.fn("UserInputDrafts.set")(function* (input) {
      return yield* modify((drafts, nowMs) => applyUserInputDraftWrite(drafts, input, nowMs));
    }),
    exclusive: lock.withPermit,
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

const readPendingOrNull = (
  threads: PendingRequestReader,
  threadId: UserInputDraftClearInput["threadId"],
) =>
  readPendingRequestIds(threads, threadId).pipe(
    Effect.catch((cause) =>
      Effect.as(Effect.logDebug("a survey draft's request is unreadable", { cause }), null),
    ),
  );

/**
 * A client's answer. A device that was offline can still hold one for a survey that closed
 * meanwhile, and one for a survey that became its waiting copy belongs there.
 */
export const setFromClient = Effect.fn("UserInputDrafts.setFromClient")(function* (
  threads: PendingRequestReader,
  input: UserInputDraftWrite,
) {
  const drafts = yield* UserInputDrafts;
  return yield* drafts.exclusive(
    Effect.gen(function* () {
      const pending = yield* readPendingOrNull(threads, input.threadId);
      // Only a client that orders its edits hears that it should try again.
      if (pending === null)
        return input.typedAt === undefined
          ? yield* drafts.set(input)
          : { refused: "unreadable" as const };
      const requestId = [`${input.requestId}${WAITING_SURVEY_ID_SUFFIX}`, input.requestId].find(
        (id) => pending.includes(id),
      );
      return requestId === undefined
        ? { refused: "closed" as const }
        : yield* drafts.set({ ...input, requestId });
    }),
  );
});

/**
 * A client's clear. Clients up to .64 also ask for requests they have not heard of yet, so a
 * request that still waits, or cannot be read, keeps its draft.
 */
export const clearFromClient = Effect.fn("UserInputDrafts.clearFromClient")(function* (
  threads: PendingRequestReader,
  input: UserInputDraftClearInput,
) {
  const drafts = yield* UserInputDrafts;
  yield* drafts.exclusive(
    Effect.gen(function* () {
      const pending = yield* readPendingOrNull(threads, input.threadId);
      if (pending !== null && !pending.includes(input.requestId)) yield* endDraft(input, pending);
    }),
  );
});

/**
 * The server clears a request's draft once the request stops pending (answered, declined, or
 * cancelled when its turn ends), so it does not wait on a client to clear it.
 */
export const clearResolvedDrafts = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const drafts = yield* UserInputDrafts;
  yield* forkParked(
    Stream.runForEach(engine.streamDomainEvents, (event) =>
      event.type === "runtime-request.updated" &&
      event.payload.kind === "user_input" &&
      event.payload.status !== "pending"
        ? readPendingRequestIds(engine, event.threadId).pipe(
            Effect.flatMap((pending) =>
              endDraft({ threadId: event.threadId, requestId: event.payload.id }, pending),
            ),
            drafts.exclusive,
            Effect.catch((cause) =>
              Effect.logDebug("keeping a survey draft, its request is unreadable", { cause }),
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
