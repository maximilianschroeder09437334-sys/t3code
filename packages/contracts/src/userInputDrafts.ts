import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const MAX_ID_LENGTH = 512;
const MAX_CUSTOM_ANSWER_LENGTH = 16_384;
const MAX_SELECTED_OPTIONS = 64;
const MAX_OPTION_VALUE_LENGTH = 1_024;

/** Mirrors the client's answer draft minus attachments, which stay on the device that picked them. */
export const UserInputDraftAnswer = Schema.Struct({
  selectedOptionValues: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(MAX_OPTION_VALUE_LENGTH))).check(
      Schema.isMaxLength(MAX_SELECTED_OPTIONS),
    ),
  ),
  customAnswer: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(MAX_CUSTOM_ANSWER_LENGTH)),
  ),
});
export type UserInputDraftAnswer = typeof UserInputDraftAnswer.Type;

const RequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_ID_LENGTH));
const QuestionId = TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_ID_LENGTH));
/** Names the client session that wrote an answer, so it can skip the echo of its own write. */
export const UserInputDraftSourceId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));
export type UserInputDraftSourceId = typeof UserInputDraftSourceId.Type;

export const UserInputDraftQuestion = Schema.Struct({
  answer: UserInputDraftAnswer,
  updatedAt: IsoDateTime,
  sourceId: UserInputDraftSourceId,
});
export type UserInputDraftQuestion = typeof UserInputDraftQuestion.Type;

/**
 * Above 0 when `a` is the later edit. `updatedAt` is when it was typed, or for clients without
 * `userInputDraftOrdering` when it arrived, and together with `sourceId` it names one edit.
 */
export const compareUserInputDraftEdits = (
  a: Pick<UserInputDraftQuestion, "updatedAt" | "sourceId">,
  b: Pick<UserInputDraftQuestion, "updatedAt" | "sourceId">,
): number =>
  Date.parse(a.updatedAt) - Date.parse(b.updatedAt) ||
  (a.sourceId === b.sourceId ? 0 : a.sourceId > b.sourceId ? 1 : -1);

/** One pending request's shared answer draft. The newest write per question wins. */
export const UserInputDraft = Schema.Struct({
  threadId: ThreadId,
  requestId: RequestId,
  updatedAt: IsoDateTime,
  questions: Schema.Record(Schema.String, UserInputDraftQuestion),
});
export type UserInputDraft = typeof UserInputDraft.Type;

export const UserInputDraftsSnapshot = Schema.Struct({
  drafts: Schema.Array(UserInputDraft),
});
export type UserInputDraftsSnapshot = typeof UserInputDraftsSnapshot.Type;

export const UserInputDraftSetInput = Schema.Struct({
  threadId: ThreadId,
  requestId: RequestId,
  questionId: QuestionId,
  answer: UserInputDraftAnswer,
  sourceId: UserInputDraftSourceId,
});
export type UserInputDraftSetInput = typeof UserInputDraftSetInput.Type;

/** A set that names when the answer was typed. Sending one again is harmless. */
export const UserInputDraftSaveInput = Schema.Struct({
  ...UserInputDraftSetInput.fields,
  /** Epoch ms on the environment's clock. */
  typedAt: NonNegativeInt,
});
export type UserInputDraftSaveInput = typeof UserInputDraftSaveInput.Type;

/** Empty once the answer is the shared one. */
export const UserInputDraftSaveResult = Schema.Struct({
  /**
   * `superseded`: a later edit is stored. `closed`: the survey no longer waits. `full`: the
   * survey's answers together are over the limit. `unreadable`: unknown whether it still waits.
   */
  refused: Schema.optionalKey(Schema.Literals(["superseded", "closed", "full", "unreadable"])),
  /** The time it was stored under, when the client's lay in the future. */
  typedAt: Schema.optionalKey(NonNegativeInt),
});
export type UserInputDraftSaveResult = typeof UserInputDraftSaveResult.Type;

export const UserInputDraftClearInput = Schema.Struct({
  threadId: ThreadId,
  requestId: RequestId,
});
export type UserInputDraftClearInput = typeof UserInputDraftClearInput.Type;
