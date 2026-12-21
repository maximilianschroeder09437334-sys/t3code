import {
  surveyRootRequestId,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { ComposerMediaSource } from "../../lib/composerImages";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";
import {
  pasteQuestionImages,
  pickQuestionAttachments,
  type QuestionAttachmentTarget,
} from "../../state/question-attachment-actions";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
import {
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import {
  derivePendingUserInputSurveyProgress,
  resolveSurveyTextSync,
} from "./pendingUserInputSurvey";
import type { ThreadComposerSurvey } from "./threadComposerSurvey";
import { useGT } from "gt-react-native";

interface SurveyUiState {
  readonly rootId: string;
  readonly hidden: boolean;
  readonly questionIndex: number;
}

/**
 * The thread screen's side of an open survey: which question is showing, whether it is tucked
 * away, and the wiring that makes the always-visible composer the open question's note.
 */
export function usePendingUserInputSurvey(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly pendingUserInput: PendingUserInput | null;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly canOperateThread: boolean;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly maxUploadBytes: number | undefined;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
}) {
  const gt = useGT();
  const { pendingUserInput } = input;
  // A waiting survey replaces its live request under a new id; one root keeps the user's place.
  const rootId = pendingUserInput ? surveyRootRequestId(pendingUserInput.requestId) : null;
  const [uiState, setUiState] = useState<SurveyUiState | null>(null);
  const ui: SurveyUiState | null =
    rootId === null
      ? null
      : uiState?.rootId === rootId
        ? uiState
        : { rootId, hidden: false, questionIndex: 0 };

  const progress = derivePendingUserInputSurveyProgress({
    questions: pendingUserInput?.questions ?? [],
    drafts: input.drafts,
    answers: input.answers,
    questionIndex: ui?.questionIndex ?? 0,
  });
  const question = progress.activeQuestion;
  const requestId = pendingUserInput?.requestId ?? null;
  const responding = requestId !== null && input.respondingUserInputId === requestId;
  const canRespond =
    pendingUserInput !== null && pendingUserInput.responseCapability !== "not_resumable";
  const questionDraftKey =
    ui !== null && !ui.hidden && question !== null && requestId !== null
      ? questionAttachmentDraftKey(input.environmentId, input.threadId, requestId, question.id)
      : null;
  const open = questionDraftKey !== null;

  const setHidden = (hidden: boolean) => {
    if (ui !== null) setUiState({ ...ui, hidden });
  };
  const moveTo = (questionIndex: number) => {
    if (ui !== null) setUiState({ ...ui, questionIndex });
  };
  const advance = () => {
    if (!canRespond || responding) return;
    if (progress.isLastQuestion) {
      if (progress.isComplete && input.canOperateThread) void input.onSubmit();
      return;
    }
    if (progress.canAdvance) moveTo(progress.questionIndex + 1);
  };
  const previous = () => moveTo(Math.max(0, progress.questionIndex - 1));

  // The composer's text and the question's note are one value, kept level from either side.
  const allowsNote = question?.allowCustomAnswer !== false;
  const draftText = useComposerDraft(allowsNote ? questionDraftKey : null).text;
  const customAnswer = question ? (input.drafts[question.id]?.customAnswer ?? "") : "";
  const synced = useRef<{ readonly key: string; readonly text: string } | null>(null);
  const writeCustomAnswer = useEffectEvent((text: string) => {
    if (requestId !== null && question) input.onChangeCustomAnswer(requestId, question.id, text);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the composer draft and the survey's answer draft level, which live in separate stores
  useEffect(() => {
    if (!allowsNote || questionDraftKey === null) {
      synced.current = null;
      return;
    }
    const last = synced.current?.key === questionDraftKey ? synced.current.text : null;
    const result = resolveSurveyTextSync({ synced: last, draftText, customAnswer });
    synced.current = { key: questionDraftKey, text: result.synced };
    if (result.writeDraftText !== undefined)
      setComposerDraftText(questionDraftKey, result.writeDraftText);
    if (result.writeCustomAnswer !== undefined) writeCustomAnswer(result.writeCustomAnswer);
  }, [allowsNote, questionDraftKey, draftText, customAnswer]);

  const scope = useRef({ active: true });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends picker and paste callbacks started for this survey when the screen goes away
  useEffect(() => {
    const current = scope.current;
    current.active = true;
    return () => {
      current.active = false;
    };
  }, []);
  const attachmentTarget = (): QuestionAttachmentTarget | null =>
    open && question && requestId !== null && pendingUserInput
      ? {
          environmentId: input.environmentId,
          threadId: input.threadId,
          requestId,
          question,
          questions: pendingUserInput.questions,
          scope: scope.current,
        }
      : null;

  const composerSurvey: ThreadComposerSurvey | null = open
    ? {
        actionLabel: progress.isLastQuestion ? gt`Submit` : gt`Next`,
        actionEnabled:
          canRespond &&
          !responding &&
          (progress.isLastQuestion
            ? progress.isComplete && input.canOperateThread
            : progress.canAdvance),
        onAction: advance,
        onPrevious: progress.questionIndex > 0 ? previous : null,
      }
    : null;

  return {
    surveyOpen: open,
    surveyHidden: ui?.hidden === true,
    progress,
    responding,
    setHidden,
    advance,
    composerSurvey,
    /** The composer edits this draft while the survey is open; null leaves it on the thread's. */
    questionDraftKey,
    placeholder:
      !open || question === null
        ? null
        : !allowsNote
          ? gt`Choose an option above`
          : question.options.length > 0
            ? gt`Type your own answer, or leave this blank to use the selected option`
            : gt`Type your answer`,
    // The composer's attachment actions, aimed at the open question's draft.
    onPickDraftMedia: async (source: ComposerMediaSource = "library") => {
      const target = attachmentTarget();
      if (target) await pickQuestionAttachments(target, source, input.maxUploadBytes);
    },
    onPickDraftFiles: async () => {
      const target = attachmentTarget();
      if (target) await pickQuestionAttachments(target, "files", input.maxUploadBytes);
    },
    onNativePasteImages: async (uris: ReadonlyArray<string>) => {
      const target = attachmentTarget();
      return target ? pasteQuestionImages(target, uris) : false;
    },
    // Typing, voice and short pastes in the composer edit the open question's note, not the thread's draft.
    onChangeDraftText: (text: string) => {
      if (questionDraftKey !== null) setComposerDraftText(questionDraftKey, text);
    },
    // A note is plain text, so a long paste stays in the field instead of becoming a file.
    onNativePasteText: async (paste: ComposerTextPaste) => {
      if (questionDraftKey === null) return false;
      setComposerDraftText(
        questionDraftKey,
        paste.value.slice(0, paste.selection.start) +
          paste.text +
          paste.value.slice(paste.selection.end),
      );
      return true;
    },
    onRemoveDraftImage: (attachmentId: string) => {
      if (questionDraftKey !== null) removeComposerDraftAttachment(questionDraftKey, attachmentId);
    },
  };
}
