import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import { expect, it } from "vite-plus/test";

import { derivePendingUserInputSubmitState } from "./pendingUserInputSubmit";

const single: PendingUserInputQuestion = {
  id: "scope",
  options: [{ label: "Narrow" }, { label: "Wide" }],
  multiSelect: false,
};
const multi: PendingUserInputQuestion = {
  id: "checks",
  options: [{ label: "Lint" }, { label: "Tests" }],
  multiSelect: true,
  // An optional multi-select left empty already answers "none of these".
  required: true,
};
const questions = [single, multi];

function submitState(
  drafts: Record<string, PendingUserInputDraftAnswer>,
  overrides: { canOperateThread?: boolean; responseDisabled?: boolean } = {},
) {
  return derivePendingUserInputSubmitState({
    questions,
    drafts,
    answers: buildPendingUserInputAnswers(questions, drafts),
    canOperateThread: overrides.canOperateThread ?? true,
    responseDisabled: overrides.responseDisabled ?? false,
  });
}

it("keeps submit off until every question is answered", () => {
  expect(submitState({})).toMatchObject({ answeredCount: 0, allAnswered: false });
  expect(submitState({}).submitEnabled).toBe(false);

  const half = { scope: togglePendingUserInputOptionSelection(single, undefined, "Narrow") };
  expect(submitState(half)).toMatchObject({
    answeredCount: 1,
    questionCount: 2,
    allAnswered: false,
    submitEnabled: false,
  });

  const full = {
    ...half,
    checks: togglePendingUserInputOptionSelection(multi, undefined, "Lint"),
  };
  expect(submitState(full)).toMatchObject({ answeredCount: 2, allAnswered: true });
  expect(submitState(full).submitEnabled).toBe(true);
});

it("counts a note alone as an answer", () => {
  const drafts = {
    scope: setPendingUserInputCustomAnswer(single, undefined, "something else"),
    checks: setPendingUserInputCustomAnswer(multi, undefined, "all of them"),
  };
  expect(submitState(drafts).submitEnabled).toBe(true);
});

it("stays off when the thread cannot take answers or a response is in flight", () => {
  const full = {
    scope: togglePendingUserInputOptionSelection(single, undefined, "Wide"),
    checks: togglePendingUserInputOptionSelection(multi, undefined, "Tests"),
  };
  expect(submitState(full, { canOperateThread: false })).toMatchObject({
    allAnswered: true,
    submitEnabled: false,
  });
  expect(submitState(full, { responseDisabled: true }).submitEnabled).toBe(false);
});

it("tapping the selected single-select option again clears it, and the note is kept", () => {
  let draft = togglePendingUserInputOptionSelection(single, undefined, "Narrow");
  expect(isPendingUserInputOptionSelected(single, draft, "Narrow")).toBe(true);
  draft = setPendingUserInputCustomAnswer(single, draft, "but only the mobile app");
  draft = togglePendingUserInputOptionSelection(single, draft, "Narrow");
  expect(isPendingUserInputOptionSelected(single, draft, "Narrow")).toBe(false);
  expect(draft.customAnswer).toBe("but only the mobile app");

  draft = togglePendingUserInputOptionSelection(single, draft, "Wide");
  expect(isPendingUserInputOptionSelected(single, draft, "Wide")).toBe(true);
  expect(draft.customAnswer).toBe("but only the mobile app");
});
