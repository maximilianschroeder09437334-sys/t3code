import {
  buildPendingUserInputAnswers,
  resolvePendingUserInputAnswer,
  setPendingUserInputCustomAnswer,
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
import {
  userInputDraftSync,
  useUserInputDraftAnswersKnown,
} from "../../state/user-input-draft-sync";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
import {
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
  useComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import {
  derivePendingUserInputSurveyProgress,
  resolveSurveyTextSync,
} from "./pendingUserInputSurvey";
import type { ThreadComposerSurvey } from "./threadComposerSurvey";
import { useGT } from "gt-react-native";

/** Allow five seconds online, bounded by one connection attempt plus those five seconds. */
const HELD_TEXT_SEND_DELAY_MS = 5_000;
const HELD_TEXT_MAX_WAIT_MS = 20_000;

function useSurveyWait(root: string | null, connected: boolean) {
  const [expired, setExpired] = useState<string | null>(null);
  // The hard limit belongs to the survey. Neither navigation nor connection changes move it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounds the wait for a server snapshot
  useEffect(() => {
    if (root === null) return;
    const timer = setTimeout(() => setExpired(root), HELD_TEXT_MAX_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setExpired(null);
    };
  }, [root]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a connected server gets a shorter grace period
  useEffect(() => {
    if (root === null || !connected) return;
    const timer = setTimeout(() => setExpired(root), HELD_TEXT_SEND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [root, connected]);
  return root !== null && root !== expired;
}

interface SyncedNote {
  readonly key: string;
  readonly text: string;
  /** Text from an earlier app run, not an answer until the server's own note is known. */
  readonly held: boolean;
  /** Drafts saved on disk had merged in; before that, changed text can come from there. */
  readonly loaded: boolean;
}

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
  readonly connected: boolean;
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

  const moveTo = (questionIndex: number) => {
    if (ui !== null) setUiState({ ...ui, questionIndex });
  };

  // The composer's text and the question's note are one value, kept level from either side.
  const allowsNote = question?.allowCustomAnswer !== false;
  const [editorFocused, onEditorFocusChange] = useState(false);
  const questionId = open && allowsNote ? question?.id : undefined;
  const { environmentId, threadId, connected } = input;
  // The keyboard may stay open across questions. Move the sync guard with the field.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the active editor to the shared draft focus guard
  useEffect(() => {
    if (!editorFocused || requestId === null || questionId === undefined) return;
    const target = { environmentId, threadId, requestId, questionId };
    userInputDraftSync.setFocused(target, true);
    return () => userInputDraftSync.setFocused(target, false);
  }, [editorFocused, environmentId, threadId, requestId, questionId]);
  const draftText = useComposerDraft(questionDraftKey).text;
  const draftsLoaded = useComposerDraftsLoaded();
  const answersKnown = useUserInputDraftAnswersKnown(environmentId);
  const customAnswer = question ? input.drafts[question.id]?.customAnswer : undefined;
  const synced = useRef<SyncedNote | null>(null);
  const writeCustomAnswer = (text: string) => {
    if (requestId !== null && question) input.onChangeCustomAnswer(requestId, question.id, text);
  };
  const syncCustomAnswer = useEffectEvent(writeCustomAnswer);
  // Not a dependency below: a waiting copy's new id must not count as a change of the note.
  const takeSharedNote = useEffectEvent(() =>
    requestId !== null && questionId !== undefined
      ? userInputDraftSync.takeSharedNote({ environmentId, threadId, requestId, questionId })
      : undefined,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the composer draft and the survey's answer draft level, which live in separate stores
  useEffect(() => {
    if (!allowsNote || questionDraftKey === null) {
      synced.current = null;
      // Text left by an app version that let the user type here can be neither edited nor sent.
      if (questionDraftKey !== null && draftText !== "") setComposerDraftText(questionDraftKey, "");
      return;
    }
    let last = synced.current?.key === questionDraftKey ? synced.current : null;
    if (last && !last.loaded && draftsLoaded && draftText !== last.text) last = null;
    const remember = (text: string, held = false) => {
      synced.current = { key: questionDraftKey, text, held, loaded: draftsLoaded };
    };
    if (last?.held) {
      const typed = draftText !== last.text;
      // Picking an option before the server is heard writes an empty note over the one on screen.
      const picked = !answersKnown && customAnswer === "" && draftText !== "";
      if (typed || picked) {
        remember(draftText);
        syncCustomAnswer(draftText);
        return;
      }
    }
    const unsynced = last === null || last.held;
    // Held text is not typing, so the server's note replaces it also while the field is focused.
    const note = customAnswer ?? (unsynced && answersKnown ? takeSharedNote() : undefined);
    if (unsynced && note === undefined && (!answersKnown || !draftsLoaded)) {
      remember(draftText, true);
      return;
    }
    const result = resolveSurveyTextSync({
      synced: last === null || last.held ? null : last.text,
      draftText,
      customAnswer: note,
    });
    remember(result.synced);
    if (result.writeDraftText !== undefined)
      setComposerDraftText(questionDraftKey, result.writeDraftText);
    if (result.writeCustomAnswer !== undefined) syncCustomAnswer(result.writeCustomAnswer);
  }, [allowsNote, questionDraftKey, draftText, customAnswer, draftsLoaded, answersKnown]);

  const withNote = (
    target: PendingUserInput["questions"][number],
    text: string,
  ): PendingUserInputDraftAnswer => {
    const draft = input.drafts[target.id];
    return {
      ...setPendingUserInputCustomAnswer(target, draft, text),
      attachmentCount: draft?.attachmentCount ?? 0,
      attachmentsBlocked: draft?.attachmentsBlocked ?? false,
    };
  };
  // Next leaves restored text in the shared answer store, marked as yielding to the server.
  // Count those questions too, even after Back or a switch to the waiting copy.
  const heldDraft =
    open && allowsNote && question && !answersKnown && customAnswer === undefined && draftText
      ? withNote(question, draftText)
      : null;
  const hasRestoredNote =
    !answersKnown &&
    pendingUserInput !== null &&
    (heldDraft !== null ||
      pendingUserInput.questions.some(({ id }) =>
        userInputDraftSync.isAwaitingSharedNote({
          environmentId,
          threadId,
          requestId: pendingUserInput.requestId,
          questionId: id,
        }),
      ));
  const waiting = useSurveyWait(
    hasRestoredNote ? JSON.stringify([environmentId, threadId, rootId]) : null,
    connected,
  );
  const canAct = (draft: PendingUserInputDraftAnswer | undefined) => {
    if (!canRespond || responding || !question || !pendingUserInput) return false;
    if (!progress.isLastQuestion) return resolvePendingUserInputAnswer(question, draft) !== null;
    if (!input.canOperateThread || waiting) return false;
    return draft === input.drafts[question.id]
      ? progress.isComplete
      : buildPendingUserInputAnswers(pendingUserInput.questions, {
          ...input.drafts,
          [question.id]: draft ?? {},
        }) !== null;
  };

  /**
   * The open question's answer with text typed since the last render, which the effect above has
   * not copied yet. Null once the survey has moved on from the question this render shows.
   * Moving on (`confirmed`) also takes held text, since the user sees it as the answer.
   */
  const takeOverDraftText = (
    confirmed = false,
  ): { readonly draft?: PendingUserInputDraftAnswer } | null => {
    const last = synced.current;
    if ((last?.key ?? null) !== (allowsNote ? questionDraftKey : null)) return null;
    if (question === null) return {};
    const draft = input.drafts[question.id];
    if (last === null) return { draft };
    const text = getComposerDraftSnapshot(last.key).text;
    // Unmoved text may be older than the answer: picking an option can replace a note.
    const unmoved = text === last.text;
    if (unmoved && !(confirmed && last.held && text !== "")) return { draft };
    synced.current = { ...last, text, held: false };
    writeCustomAnswer(text);
    if (unmoved && !answersKnown && requestId !== null)
      userInputDraftSync.yieldToShared({
        environmentId,
        threadId,
        requestId,
        questionId: question.id,
      });
    return { draft: withNote(question, text) };
  };
  const setHidden = (hidden: boolean) => {
    if (ui === null || (hidden && takeOverDraftText() === null)) return;
    setUiState({ ...ui, hidden });
  };
  const previous = () => {
    if (takeOverDraftText(true) !== null) moveTo(Math.max(0, progress.questionIndex - 1));
  };
  const advance = () => {
    if (!canRespond || responding) return;
    const current = takeOverDraftText(!progress.isLastQuestion || !waiting);
    if (current === null || !canAct(current.draft)) return;
    if (progress.isLastQuestion) {
      void input.onSubmit();
      return;
    }
    moveTo(progress.questionIndex + 1);
  };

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
    open && allowsNote && question && requestId !== null && pendingUserInput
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
        allowsNote,
        actionLabel: progress.isLastQuestion ? gt`Submit` : gt`Next`,
        actionEnabled: canAct(heldDraft ?? (question ? input.drafts[question.id] : undefined)),
        onAction: advance,
        onPrevious: progress.questionIndex > 0 ? previous : null,
      }
    : null;

  return {
    surveyOpen: open,
    onEditorFocusChange,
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
      if (allowsNote && questionDraftKey !== null) setComposerDraftText(questionDraftKey, text);
    },
    // A note is plain text, so a long paste stays in the field instead of becoming a file.
    onNativePasteText: async (paste: ComposerTextPaste) => {
      if (!allowsNote || questionDraftKey === null) return false;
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
