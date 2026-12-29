import {
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "./atom-registry";

/**
 * Answer drafts for pending user-input requests, keyed by `userInputDraftKey(environmentId,
 * threadId, requestId)`. The Home card and the thread screen both read and write this one atom,
 * so picks and notes typed in either show up in the other until the request is answered or
 * dismissed.
 */
export const userInputDraftsByRequestKeyAtom = Atom.make<
  Record<string, Record<string, PendingUserInputDraftAnswer>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:user-input-drafts"));

const EMPTY_REQUEST_DRAFT: Record<string, PendingUserInputDraftAnswer> = {};

/**
 * One request's draft. Writes replace only the edited request's entry, so a Home card reading its
 * own key does not re-render while another card's note is typed.
 */
export const userInputDraftAtom = Atom.family((requestKey: string) =>
  Atom.make(
    (get): Record<string, PendingUserInputDraftAnswer> =>
      get(userInputDraftsByRequestKeyAtom)[requestKey] ?? EMPTY_REQUEST_DRAFT,
  ),
);

// Writes start from the suggested answer the user was looking at.
function seededDraft(
  drafts: Record<string, PendingUserInputDraftAnswer> | undefined,
  question: ThreadUserInputQuestion,
): PendingUserInputDraftAnswer | undefined {
  return seedUserInputDraftAnswers([question], drafts ?? {})[question.id];
}

export function readUserInputDraftCustomAnswer(
  requestKey: string,
  question: ThreadUserInputQuestion,
): string {
  const drafts = appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey];
  return seededDraft(drafts, question)?.customAnswer ?? "";
}

export function setUserInputDraftOption(
  requestKey: string,
  question: ThreadUserInputQuestion,
  value: string,
): void {
  const current = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {
    ...current,
    [requestKey]: {
      ...current[requestKey],
      [question.id]: togglePendingUserInputOptionSelection(
        question,
        seededDraft(current[requestKey], question),
        value,
      ),
    },
  });
}

export function setUserInputDraftCustomAnswer(
  requestKey: string,
  question: ThreadUserInputQuestion,
  customAnswer: string,
): void {
  const current = appAtomRegistry.get(userInputDraftsByRequestKeyAtom);
  appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {
    ...current,
    [requestKey]: {
      ...current[requestKey],
      [question.id]: setPendingUserInputCustomAnswer(
        question,
        seededDraft(current[requestKey], question),
        customAnswer,
      ),
    },
  });
}
