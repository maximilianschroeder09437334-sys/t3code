import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type EnvironmentId,
  type ThreadId,
  type UserInputQuestion,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../components/ui/Dialog";
import {
  convertPastedImagesToAttachments,
  pickComposerFiles,
  pickComposerMedia,
} from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";
import {
  appendComposerDraftAttachments,
  composerDraftsAtom,
  releaseUnusedComposerAttachmentFiles,
} from "./use-composer-drafts";
import {
  changeQuestionAttachmentPreparation,
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "./question-attachments";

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

export function pasteQuestionImages(
  target: QuestionAttachmentTarget,
  uris: ReadonlyArray<string>,
): void {
  const key = questionDraftKey(target);
  changeQuestionAttachmentPreparation(key, 1);
  void convertPastedImagesToAttachments({ uris })
    .then(async (result) => {
      if (
        target.scope.active &&
        (appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0
      ) {
        const problems = [
          ...(result.error ? [result.error] : []),
          ...(appendToQuestion(target, key, result.attachments) > 0
            ? ["Too many attachments."]
            : []),
        ];
        if (problems.length) Dialog.alert("Could not paste image", problems.join("\n\n"));
      } else await releaseUnusedComposerAttachmentFiles(result.attachments);
    })
    .catch((error) =>
      Dialog.alert("Could not paste image", error instanceof Error ? error.message : "Try again."),
    )
    .finally(() => changeQuestionAttachmentPreparation(key, -1));
}

export async function pickQuestionAttachments(
  target: QuestionAttachmentTarget,
  kind: "media" | "files",
  maxUploadBytes: number | undefined,
): Promise<void> {
  const key = questionDraftKey(target);
  changeQuestionAttachmentPreparation(key, 1);
  const picked = await settlePromise(async () => {
    const existingCount = appAtomRegistry.get(composerDraftsAtom)[key]?.attachments.length ?? 0;
    const result =
      kind === "files"
        ? await pickComposerFiles({ existingCount, maxBytes: maxUploadBytes })
        : await pickComposerMedia({ existingCount, maxVideoBytes: maxUploadBytes });
    const files = "files" in result ? result.files : result.attachments;
    // Resolution on another client clears the reservation while the picker is open.
    if (
      !target.scope.active ||
      (appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) === 0
    ) {
      await releaseUnusedComposerAttachmentFiles(files);
      return;
    }
    const rejected = appendToQuestion(target, key, files);
    if (result.error || rejected > 0)
      Dialog.alert("Could not attach file", result.error ?? "Too many attachments.");
  });
  changeQuestionAttachmentPreparation(key, -1);
  if (AsyncResult.isFailure(picked)) {
    const error = squashAtomCommandFailure(picked);
    Dialog.alert("Could not attach file", error instanceof Error ? error.message : "Try again.");
  }
}
