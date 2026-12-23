import { canRespondToApproval } from "@t3tools/client-runtime/state/thread-requests";
import * as Dialog from "../components/ui/Dialog";
import { useMessages, msg } from "gt-react-native";

import { useEnvironmentServerConfig } from "./entities";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
  questionAttachmentPreparationAtom,
} from "./question-attachments";
import {
  appendUnsentQuestionAttachments,
  moveQuestionAttachmentsToThread,
  resolveQuestionImagePreparations,
} from "./question-attachment-preparation";
import { scopedThreadKey } from "../lib/scopedEntities";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  questionAttachmentDraftsAtom,
  setComposerDraftText,
} from "./use-composer-drafts";
import {
  composerAttachmentUploadsAtom,
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
} from "./composer-attachment-uploads";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";

import {
  type EnvironmentId,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  type PendingThreadRequests,
  type ThreadUserInputQuestion,
  appendUnsentAnswers,
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  questionAnswerModel,
  resolvedQuestionDraftKeys,
  seedUserInputDraftAnswers,
  unsentCustomAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";

import { environmentThreadDetails, threadEnvironment } from "./threads";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import {
  setUserInputDraftCustomAnswer,
  setUserInputDraftOption,
  userInputDraftAtom,
  userInputDraftsByRequestKeyAtom,
} from "./user-input-drafts";
import { appAtomRegistry } from "./atom-registry";
import { userInputDraftSync, useUserInputDraftSyncMount } from "./user-input-draft-sync";
import { useSelectedThreadPendingRequests } from "./use-thread-detail";
import { useThreadSelection } from "./use-thread-selection";
import { useAtomCommand } from "./use-atom-command";
import { readEnvironmentScope } from "./session";

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };

/** Drops a thread's answer and attachment drafts for every request outside `pendingRequestIds`. */
function pruneResolvedRequestDrafts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  pendingRequestIds: ReadonlyArray<RuntimeRequestId>,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId> = [],
): void {
  const drafts = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  const prunedDrafts = pruneResolvedUserInputDrafts(
    drafts,
    environmentId,
    threadId,
    pendingRequestIds,
  );
  if (prunedDrafts !== drafts) appAtomRegistry.set(userInputDraftsByRequestKeyAtom, prunedDrafts);

  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const attachmentDrafts = appAtomRegistry.get(questionAttachmentDraftsAtom(prefix));
  const counts = { ...appAtomRegistry.get(questionAttachmentPreparationAtom) };
  let changed = false;
  const resolved = resolvedQuestionDraftKeys(
    new Set([...Object.keys(attachmentDrafts), ...Object.keys(counts)]),
    prefix,
    pendingRequestIds,
  );
  const discard = new Set(resolvedQuestionDraftKeys(resolved, prefix, unansweredRequestIds));
  const threadKey = scopedThreadKey(environmentId, threadId);
  for (const key of resolved) {
    resolveQuestionImagePreparations(key, discard.has(key) ? null : threadKey);
    if (attachmentDrafts[key]) clearComposerDraft(key);
    if (key in counts) {
      delete counts[key];
      changed = true;
    }
  }
  if (changed) appAtomRegistry.set(questionAttachmentPreparationAtom, counts);
}

/**
 * Stop cancels an open question and a provider timeout expires it; neither sent
 * its typed answers or attachments, so they move to the thread's own draft before pruning.
 */
function returnUnsentAnswersToThreadDraft(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  unansweredRequestIds: ReadonlyArray<RuntimeRequestId>,
): void {
  if (unansweredRequestIds.length === 0) return;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const unsentAnswers = unsentCustomAnswers(
    appAtomRegistry.get(userInputDraftsByRequestKeyAtom),
    environmentId,
    threadId,
    unansweredRequestIds,
  );
  if (unsentAnswers.length > 0) {
    setComposerDraftText(
      threadKey,
      appendUnsentAnswers(getComposerDraftSnapshot(threadKey).text, unsentAnswers),
    );
  }

  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const drafts = appAtomRegistry.get(questionAttachmentDraftsAtom(prefix));
  const otherRequestKeys = new Set(
    resolvedQuestionDraftKeys(Object.keys(drafts), prefix, unansweredRequestIds),
  );
  const attachments = Object.entries(drafts).flatMap(([key, draft]) =>
    otherRequestKeys.has(key) ? [] : draft.attachments,
  );
  appendUnsentQuestionAttachments(threadKey, attachments);
}

// Resolution can come from anywhere: another device, an interrupt, the turn
// ending, or a reload over drafts for requests that resolved meanwhile.
onThreadRequestsResolved((event) => {
  const { environmentId, threadId, pendingRequestIds, unansweredRequestIds } = event;
  returnUnsentAnswersToThreadDraft(environmentId, threadId, unansweredRequestIds);
  pruneResolvedRequestDrafts(environmentId, threadId, pendingRequestIds, unansweredRequestIds);
  userInputDraftSync.requestsResolved(
    environmentId,
    threadId,
    pendingRequestIds,
    event.resolvedRequestIds,
  );
});

/**
 * Drops `answeredRequestId`'s drafts as soon as the server accepts the
 * response, before the projection push that resolves it lands.
 */
function collectAnsweredRequestDrafts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  answeredRequestId: RuntimeRequestId,
) {
  const current = appAtomRegistry.get(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  // Missing detail is not resolution.
  if (current === null) return;
  pruneResolvedRequestDrafts(
    environmentId,
    threadId,
    [...current.approvals, ...current.userInputs]
      .map((request) => request.requestId)
      .filter((requestId) => requestId !== answeredRequestId),
  );
}

/** Sends the answer the user just changed to the environment's other clients. */
function shareUserInputDraft(
  thread: ThreadUserInputOwner,
  requestId: RuntimeRequestId,
  requestKey: string,
  questionId: string,
  kind: "option" | "note",
): void {
  const answer = appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey]?.[questionId];
  if (!answer) return;
  userInputDraftSync.localEdit(
    { environmentId: thread.environmentId, threadId: thread.id, requestId, questionId },
    answer,
    kind,
  );
}

type ThreadUserInputOwner = {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly modelSelection?: import("@t3tools/contracts").ModelSelection | undefined;
};

/**
 * Answer state and actions for one thread's pending user input. The thread screen passes its
 * selected thread; the Home card passes the thread it sits on. Both read the same drafts, so the
 * two surfaces never keep separate copies of the rules or of what the user has picked.
 */
export function useThreadUserInput(
  selectedThreadShell: ThreadUserInputOwner | null,
  activePendingUserInputs: PendingThreadRequests["userInputs"],
) {
  const m = useMessages();
  const respondToUserInput = useAtomCommand(
    threadEnvironment.respondToUserInput,
    "thread user input response",
  );
  const dismissUserInput = useAtomCommand(
    threadEnvironment.dismissUserInput,
    "thread user input dismissal",
  );
  useUserInputDraftSyncMount(selectedThreadShell?.environmentId ?? null);
  const userInputResponsesInFlight = useRef(new Set<string>());
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const activePendingUserInput = activePendingUserInputs[0] ?? null;
  // Only this request's draft: typing in another card's note must not re-render this one.
  const activeRequestDraft = useAtomValue(
    userInputDraftAtom(
      activePendingUserInput && selectedThreadShell
        ? userInputDraftKey(
            selectedThreadShell.environmentId,
            selectedThreadShell.id,
            activePendingUserInput.requestId,
          )
        : "",
    ),
  );
  const questionServerConfig = useEnvironmentServerConfig(
    activePendingUserInput ? (selectedThreadShell?.environmentId ?? null) : null,
  );
  const attachmentDrafts = useAtomValue(
    questionAttachmentDraftsAtom(
      selectedThreadShell
        ? questionAttachmentDraftPrefix(selectedThreadShell.environmentId, selectedThreadShell.id)
        : "",
    ),
  );
  const preparationCounts = useAtomValue(questionAttachmentPreparationAtom);
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  // Suggested answers are shown until the user edits them; only edits are stored.
  const activePendingUserInputAnswerDrafts =
    activePendingUserInput && selectedThreadShell
      ? seedUserInputDraftAnswers(activePendingUserInput.questions, activeRequestDraft)
      : {};
  const activePendingUserInputDrafts =
    activePendingUserInput && selectedThreadShell
      ? Object.fromEntries(
          activePendingUserInput.questions.map((question) => {
            const key = questionAttachmentDraftKey(
              selectedThreadShell.environmentId,
              selectedThreadShell.id,
              activePendingUserInput.requestId,
              question.id,
            );
            const attachments = attachmentDrafts[key]?.attachments ?? [];
            const uploadInput = {
              environmentId: selectedThreadShell.environmentId,
              attachments,
              serverConfig: questionServerConfig,
              states: uploadStates,
            };
            return [
              question.id,
              {
                ...activePendingUserInputAnswerDrafts[question.id],
                attachmentCount: attachments.length,
                attachmentsBlocked:
                  (attachments.length > 0 && questionServerConfig === null) ||
                  (preparationCounts[key] ?? 0) > 0 ||
                  composerAttachmentsStillUploading(uploadInput) ||
                  composerAttachmentUploadBlockReason(
                    {
                      ...uploadInput,
                      connected: true,
                    },
                    m,
                  ) !== null,
              },
            ];
          }),
        )
      : {};
  const activePendingUserInputAnswers = activePendingUserInput
    ? buildPendingUserInputAnswers(activePendingUserInput.questions, activePendingUserInputDrafts)
    : null;

  const onSelectUserInputOption = (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => {
    if (!selectedThreadShell) {
      return;
    }

    const requestKey = userInputDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      requestId,
    );
    // Only a suggested answer is replaced by the option; a note and its images go with it.
    // A replaced answer can be attachments alone, so they move to the thread's own draft,
    // and the option is not taken while they cannot: still being prepared, or no room.
    if (question.allowCustomAnswer !== false && question.initialAnswer !== undefined) {
      const key = questionAttachmentDraftKey(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        requestId,
        question.id,
      );
      if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0) {
        Dialog.alert(m(msg("Attachments are not ready")));
        return;
      }
      if (
        !moveQuestionAttachmentsToThread(
          key,
          scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id),
        )
      ) {
        Dialog.alert(m(msg("Too many attachments")));
        return;
      }
    }
    setUserInputDraftOption(requestKey, question, value);
    shareUserInputDraft(selectedThreadShell, requestId, requestKey, question.id, "option");
  };

  const onChangeUserInputCustomAnswer = (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => {
    const question = activePendingUserInputs
      .find((request) => request.requestId === requestId)
      ?.questions.find((entry) => entry.id === questionId);
    if (!selectedThreadShell || !question) {
      return;
    }

    const requestKey = userInputDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      requestId,
    );
    setUserInputDraftCustomAnswer(requestKey, question, customAnswer);
    shareUserInputDraft(selectedThreadShell, requestId, requestKey, question.id, "note");
  };

  const onSubmitUserInput = async () => {
    if (
      !selectedThreadShell ||
      !activePendingUserInput ||
      activePendingUserInput.responseCapability === "not_resumable" ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    const responseKey = questionAttachmentDraftKey(
      selectedThreadShell.environmentId,
      selectedThreadShell.id,
      activePendingUserInput.requestId,
      "",
    );
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    const attachmentsByQuestionId = new Map<
      string,
      import("@t3tools/contracts").UserInputAttachments[string]
    >();
    for (const question of activePendingUserInput.questions) {
      const key = questionAttachmentDraftKey(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        activePendingUserInput.requestId,
        question.id,
      );
      if ((appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0) return;
      const attachments = appAtomRegistry.get(composerDraftsAtom)[key]?.attachments ?? [];
      if (attachments.length === 0) continue;
      if (
        attachments.some(
          (attachment) =>
            !attachment.uploadedAttachmentId ||
            attachment.uploadEnvironmentId !== selectedThreadShell.environmentId,
        )
      ) {
        Dialog.alert(
          m(msg("Attachments are not ready")),
          m(msg("Wait for uploads to finish, or retry failed uploads.")),
        );
        return;
      }
      attachmentsByQuestionId.set(
        question.id,
        attachments.map((attachment) => ({
          type: attachment.type,
          id: attachment.uploadedAttachmentId!,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
        })),
      );
    }
    // The tap can carry text this render has not shown yet, so the answers come from the store.
    const answerDrafts = seedUserInputDraftAnswers(
      activePendingUserInput.questions,
      appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[
        userInputDraftKey(
          selectedThreadShell.environmentId,
          selectedThreadShell.id,
          activePendingUserInput.requestId,
        )
      ] ?? {},
    );
    const answers = buildPendingUserInputAnswers(
      activePendingUserInput.questions,
      Object.fromEntries(
        activePendingUserInput.questions.map((question) => [
          question.id,
          {
            ...answerDrafts[question.id],
            attachmentCount: attachmentsByQuestionId.get(question.id)?.length ?? 0,
            attachmentsBlocked:
              activePendingUserInputDrafts[question.id]?.attachmentsBlocked ?? false,
          },
        ]),
      ),
    );
    if (answers === null) return;
    const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    const pick = appAtomRegistry.get(composerDraftsAtom)[threadKey]?.modelSelection;
    userInputResponsesInFlight.current.add(responseKey);
    setRespondingUserInputId(activePendingUserInput.requestId);
    const result = await respondToUserInput({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId: activePendingUserInput.requestId,
        answers,
        ...questionAnswerModel(activePendingUserInput, selectedThreadShell.modelSelection, pick),
        ...(attachmentsByQuestionId.size > 0
          ? { attachmentsByQuestionId: Object.fromEntries(attachmentsByQuestionId) }
          : {}),
      },
    });
    userInputResponsesInFlight.current.delete(responseKey);
    setRespondingUserInputId((current) =>
      current === activePendingUserInput.requestId ? null : current,
    );
    if (result._tag === "Success") {
      collectAnsweredRequestDrafts(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        activePendingUserInput.requestId,
      );
    }
    return result;
  };

  const onDismissUserInput = async () => {
    if (
      !selectedThreadShell ||
      !activePendingUserInput ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }

    setRespondingUserInputId(activePendingUserInput.requestId);
    const result = await dismissUserInput({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId: activePendingUserInput.requestId,
      },
    });
    setRespondingUserInputId((current) =>
      current === activePendingUserInput.requestId ? null : current,
    );
    if (result._tag === "Success") {
      collectAnsweredRequestDrafts(
        selectedThreadShell.environmentId,
        selectedThreadShell.id,
        activePendingUserInput.requestId,
      );
    }
    return result;
  };

  return {
    activePendingUserInput,
    activePendingUserInputDrafts,
    activePendingUserInputAnswers,
    respondingUserInputId,
    onSelectUserInputOption,
    onChangeUserInputCustomAnswer,
    onSubmitUserInput,
    onDismissUserInput,
  };
}

export function useSelectedThreadRequests() {
  const respondToApproval = useAtomCommand(
    threadEnvironment.respondToApproval,
    "thread approval response",
  );
  const { selectedThread: selectedThreadShell } = useThreadSelection();
  const pendingRequests = useSelectedThreadPendingRequests();
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);

  const activePendingApprovals = pendingRequests?.approvals ?? EMPTY_PENDING_REQUESTS.approvals;
  const activePendingApproval = activePendingApprovals[0] ?? null;
  const userInput = useThreadUserInput(
    selectedThreadShell,
    pendingRequests?.userInputs ?? EMPTY_PENDING_REQUESTS.userInputs,
  );

  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (
      !selectedThreadShell ||
      !readEnvironmentScope(selectedThreadShell.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    const approval = activePendingApprovals.find((item) => item.requestId === requestId);
    if (!canRespondToApproval(approval, decision)) return;

    setRespondingApprovalId(requestId);
    const result = await respondToApproval({
      environmentId: selectedThreadShell.environmentId,
      input: {
        threadId: selectedThreadShell.id,
        requestId,
        decision,
        ...(approval?.handoffReview
          ? { handoffGeneration: approval.handoffReview.generation }
          : {}),
        ...(feedback === undefined ? {} : { feedback }),
      },
    });
    setRespondingApprovalId((current) => (current === requestId ? null : current));
    return result;
  };

  return {
    activePendingApproval,
    activePendingApprovals,
    ...userInput,
    respondingApprovalId,
    onRespondToApproval,
  };
}
