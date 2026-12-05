import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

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

export const UserInputDraftClearInput = Schema.Struct({
  threadId: ThreadId,
  requestId: RequestId,
});
export type UserInputDraftClearInput = typeof UserInputDraftClearInput.Type;
