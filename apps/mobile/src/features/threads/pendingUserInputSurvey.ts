import {
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";

export interface PendingUserInputSurveyProgress<Q extends PendingUserInputQuestion> {
  readonly questionIndex: number;
  readonly activeQuestion: Q | null;
  readonly isLastQuestion: boolean;
  /** The open question has an answer, so Next may move on. */
  readonly canAdvance: boolean;
  /** Every required question has an answer, so Submit may send. */
  readonly isComplete: boolean;
}

/** The web composer's question progress (`derivePendingUserInputProgress`), for the mobile survey. */
export function derivePendingUserInputSurveyProgress<Q extends PendingUserInputQuestion>(input: {
  readonly questions: ReadonlyArray<Q>;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  /** `buildPendingUserInputAnswers` result: null until every required question is answered. */
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly questionIndex: number;
}): PendingUserInputSurveyProgress<Q> {
  const { questions } = input;
  const questionIndex =
    questions.length === 0 ? 0 : Math.max(0, Math.min(input.questionIndex, questions.length - 1));
  const activeQuestion = questions[questionIndex] ?? null;
  return {
    questionIndex,
    activeQuestion,
    isLastQuestion: questions.length === 0 || questionIndex >= questions.length - 1,
    canAdvance:
      activeQuestion !== null &&
      resolvePendingUserInputAnswer(activeQuestion, input.drafts[activeQuestion.id]) !== null,
    isComplete: input.answers !== null,
  };
}

export interface SurveyTextSync {
  /** The text both sides agreed on last time; null before the first sync of a question. */
  readonly synced: string | null;
  /** The composer's draft text for the open question. */
  readonly draftText: string;
  /** An empty string explicitly clears the note. Only an absent note can recover local text. */
  readonly customAnswer: string | undefined;
}

export interface SurveyTextSyncResult {
  readonly synced: string;
  /** Set when the composer's draft text must change to match. */
  readonly writeDraftText?: string;
  /** Set when the answer draft's note must change to match. */
  readonly writeCustomAnswer?: string;
}

/**
 * The composer's text is the open question's note. Typing, voice and paste change the draft text;
 * picking an option over a suggested answer or another client's edit changes the note. Whichever
 * moved since the last sync wins, typing first; the first sync of a question lets an existing
 * note win over stale draft text.
 */
export function resolveSurveyTextSync(input: SurveyTextSync): SurveyTextSyncResult {
  const { synced, draftText, customAnswer = "" } = input;
  if (synced === null) {
    if (draftText === customAnswer) return { synced: customAnswer };
    return input.customAnswer !== undefined
      ? { synced: customAnswer, writeDraftText: customAnswer }
      : { synced: draftText, writeCustomAnswer: draftText };
  }
  if (draftText !== synced) {
    return draftText === customAnswer
      ? { synced: draftText }
      : { synced: draftText, writeCustomAnswer: draftText };
  }
  if (customAnswer !== synced) return { synced: customAnswer, writeDraftText: customAnswer };
  return { synced };
}
