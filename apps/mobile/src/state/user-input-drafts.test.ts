import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, expect, it } from "vite-plus/test";
import { appAtomRegistry } from "./atom-registry";
import {
  readUserInputDraftCustomAnswer,
  setUserInputDraftCustomAnswer,
  setUserInputDraftOption,
  userInputDraftAtom,
  userInputDraftsByRequestKeyAtom,
} from "./user-input-drafts";

const environmentId = "env-1" as EnvironmentId;
const threadId = "thread-1" as ThreadId;
const requestId = "request-1" as RuntimeRequestId;
const requestKey = userInputDraftKey(environmentId, threadId, requestId);

const single = {
  id: "scope",
  header: "Scope",
  question: "How wide?",
  options: [{ label: "Narrow" }, { label: "Wide" }],
  multiSelect: false,
} as unknown as ThreadUserInputQuestion;
const multi = {
  id: "checks",
  header: "Checks",
  question: "Which?",
  options: [{ label: "Lint" }, { label: "Tests" }],
  multiSelect: true,
} as unknown as ThreadUserInputQuestion;
const questions = [single, multi];

/** What a surface (Home card or thread card) reads for one request. */
function draftsSeenBySurface(key: string) {
  return seedUserInputDraftAnswers(
    questions,
    appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[key] ?? {},
  );
}

beforeEach(() => appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {}));

it("reads the current suggestion until an option replaces it, separately per question", () => {
  const first = { ...single, initialAnswer: "first" };
  const second = { ...single, id: "another", initialAnswer: "second" };
  expect(readUserInputDraftCustomAnswer(requestKey, first)).toBe("first");
  setUserInputDraftOption(requestKey, first, "Wide");
  expect(readUserInputDraftCustomAnswer(requestKey, first)).toBe("");
  expect(readUserInputDraftCustomAnswer(requestKey, second)).toBe("second");
  setUserInputDraftCustomAnswer(requestKey, second, "edited");
  expect(readUserInputDraftCustomAnswer(requestKey, second)).toBe("edited");
  setUserInputDraftOption(requestKey, second, "Narrow");
  expect(readUserInputDraftCustomAnswer(requestKey, second)).toBe("");
});

it("picks and notes made on one surface show up on the other", () => {
  // Home card taps an option and types a note.
  setUserInputDraftOption(requestKey, single, "Wide");
  setUserInputDraftCustomAnswer(requestKey, single, "mobile only");
  setUserInputDraftOption(requestKey, multi, "Lint");

  // The thread card, opened afterwards, reads the same key.
  const threadView = draftsSeenBySurface(userInputDraftKey(environmentId, threadId, requestId));
  expect(isPendingUserInputOptionSelected(single, threadView.scope, "Wide")).toBe(true);
  expect(threadView.scope?.customAnswer).toBe("mobile only");
  expect(isPendingUserInputOptionSelected(multi, threadView.checks, "Lint")).toBe(true);

  // And the other way round: a thread tap shows on Home.
  setUserInputDraftOption(requestKey, multi, "Tests");
  const homeView = draftsSeenBySurface(requestKey);
  expect(isPendingUserInputOptionSelected(multi, homeView.checks, "Tests")).toBe(true);
  expect(buildPendingUserInputAnswers(questions, homeView)).not.toBeNull();
});

it("tapping the selected single-select option again deselects it and keeps the note", () => {
  setUserInputDraftOption(requestKey, single, "Narrow");
  setUserInputDraftCustomAnswer(requestKey, single, "keep me");
  setUserInputDraftOption(requestKey, single, "Narrow");

  const view = draftsSeenBySurface(requestKey);
  expect(isPendingUserInputOptionSelected(single, view.scope, "Narrow")).toBe(false);
  expect(view.scope?.customAnswer).toBe("keep me");
});

it("keeps drafts of different requests and threads apart", () => {
  const otherKey = userInputDraftKey(environmentId, "thread-2" as ThreadId, requestId);
  setUserInputDraftOption(requestKey, single, "Narrow");
  setUserInputDraftOption(otherKey, single, "Wide");

  expect(
    isPendingUserInputOptionSelected(single, draftsSeenBySurface(requestKey).scope, "Narrow"),
  ).toBe(true);
  expect(
    isPendingUserInputOptionSelected(single, draftsSeenBySurface(otherKey).scope, "Narrow"),
  ).toBe(false);
});

it("keeps one request's draft unchanged while another request's draft is edited", () => {
  const otherKey = userInputDraftKey(environmentId, threadId, "request-2" as RuntimeRequestId);
  setUserInputDraftOption(requestKey, single, "Narrow");
  const before = appAtomRegistry.get(userInputDraftAtom(requestKey));

  setUserInputDraftCustomAnswer(otherKey, single, "typed in another card");

  expect(appAtomRegistry.get(userInputDraftAtom(requestKey))).toBe(before);
  expect(appAtomRegistry.get(userInputDraftAtom(otherKey))).not.toBe(before);
  expect(appAtomRegistry.get(userInputDraftAtom(""))).toEqual({});
});
