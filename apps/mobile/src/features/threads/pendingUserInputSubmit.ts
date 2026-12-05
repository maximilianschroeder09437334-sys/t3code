import {
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";

export interface PendingUserInputSubmitState {
  readonly answeredCount: number;
  readonly questionCount: number;
  readonly allAnswered: boolean;
  /** True only when a tap would really send; the button is neutral grey otherwise. */
  readonly submitEnabled: boolean;
}

/** The one rule for "is this survey ready to send", shared by the thread card and the Home card. */
export function derivePendingUserInputSubmitState(input: {
  readonly questions: ReadonlyArray<PendingUserInputQuestion>;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  /** `buildPendingUserInputAnswers` result: null until every required question is answered. */
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly canOperateThread: boolean;
  readonly responseDisabled: boolean;
}): PendingUserInputSubmitState {
  const answeredCount = input.questions.filter(
    (question) => resolvePendingUserInputAnswer(question, input.drafts[question.id]) !== null,
  ).length;
  const allAnswered = input.answers !== null;
  return {
    answeredCount,
    questionCount: input.questions.length,
    allAnswered,
    submitEnabled: allAnswered && input.canOperateThread && !input.responseDisabled,
  };
}
