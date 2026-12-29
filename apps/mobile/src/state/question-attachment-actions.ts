import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Dialog from "../components/ui/Dialog";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserInputQuestion } from "@t3tools/contracts/providerRuntime";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import { convertPastedImagesToAttachments, type ComposerMediaSource } from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";
import { loadResizeImageAttachments } from "./preferences";
import {
  pickQuestionAttachments as pickIntoQuestionDraft,
  startQuestionImagePreparation,
} from "./question-attachment-preparation";
import { appendComposerDraftAttachments, composerDraftsAtom } from "./use-composer-drafts";
import { questionAttachmentDraftKey } from "./question-attachments";

/** One question's attachment draft, as the survey card and its note field both reach it. */
export interface QuestionAttachmentTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly question: UserInputQuestion;
  readonly questions: ReadonlyArray<UserInputQuestion>;
  /** Picker and paste callbacks check this; it ends when the owner goes away. */
  readonly scope: { readonly active: boolean };
}

function appendToQuestion(
  target: QuestionAttachmentTarget,
  key: string,
  attachments: Parameters<typeof appendComposerDraftAttachments>[1],
) {
  const current = appAtomRegistry.get(composerDraftsAtom);
  const otherCount = target.questions.reduce((count, question) => {
    const other = questionAttachmentDraftKey(
      target.environmentId,
      target.threadId,
      target.requestId,
      question.id,
    );
    return other === key ? count : count + (current[other]?.attachments.length ?? 0);
  }, 0);
  return appendComposerDraftAttachments(key, attachments, {
    maxAttachments: Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - otherCount),
  });
}

export function questionDraftKey(target: QuestionAttachmentTarget): string {
  return questionAttachmentDraftKey(
    target.environmentId,
    target.threadId,
    target.requestId,
    target.question.id,
  );
}

function draftScope(target: QuestionAttachmentTarget, key: string) {
  return {
    isActive: () => target.scope.active,
    append: (attachments: Parameters<typeof appendComposerDraftAttachments>[1]) =>
      appendToQuestion(target, key, attachments),
  };
}

export function pasteQuestionImages(
  target: QuestionAttachmentTarget,
  uris: ReadonlyArray<string>,
): Promise<boolean> {
  const key = questionDraftKey(target);
  const preparation = startQuestionImagePreparation(key);
  return loadResizeImageAttachments()
    .then((resizeImages) => convertPastedImagesToAttachments({ uris, resizeImages }))
    .then((result) => preparation.complete(result, draftScope(target, key)))
    .then(({ error, rejected }) => {
      const problems = [
        ...(error ? [error] : []),
        ...(rejected > 0 ? [m(msg("Too many attachments."))] : []),
      ];
      if (problems.length) Dialog.alert(m(msg("Could not paste image")), problems.join("\n\n"));
      return problems.length === 0;
    })
    .catch((error) => {
      Dialog.alert(
        m(msg("Could not paste image")),
        errorDisplayMessage(error, m) ?? m(msg("Try again.")),
      );
      return false;
    })
    .finally(preparation.finish);
}

export async function pickQuestionAttachments(
  target: QuestionAttachmentTarget,
  kind: ComposerMediaSource | "files",
  maxUploadBytes: number | undefined,
): Promise<void> {
  const key = questionDraftKey(target);
  const picked = await settlePromise(async () => {
    const result = await pickIntoQuestionDraft({
      key,
      kind,
      maxUploadBytes,
      resizeImages: await loadResizeImageAttachments(),
      ...draftScope(target, key),
    });
    if (result.error || result.rejected > 0)
      Dialog.alert(
        m(msg("Could not attach file")),
        result.error ?? m(msg("Too many attachments.")),
      );
  });
  if (AsyncResult.isFailure(picked)) {
    const error = squashAtomCommandFailure(picked);
    Dialog.alert(
      m(msg("Could not attach file")),
      errorDisplayMessage(error, m) ?? m(msg("Try again.")),
    );
  }
}
