import { expect, it } from "vite-plus/test";

import {
  derivePendingUserInputSurveyProgress,
  resolveSurveyTextSync,
} from "./pendingUserInputSurvey";

const questions = [
  { id: "q1", header: "A", question: "A?", options: [{ label: "One" }], multiSelect: false },
  { id: "q2", header: "B", question: "B?", options: [{ label: "Two" }], multiSelect: false },
] as never as Parameters<typeof derivePendingUserInputSurveyProgress>[0]["questions"];

it("tracks the open question, Next readiness and Submit readiness", () => {
  const first = derivePendingUserInputSurveyProgress({
    questions,
    drafts: {},
    answers: null,
    questionIndex: 0,
  });
  expect(first).toMatchObject({ questionIndex: 0, isLastQuestion: false, canAdvance: false });
  expect(first.isComplete).toBe(false);

  const answeredFirst = derivePendingUserInputSurveyProgress({
    questions,
    drafts: { q1: { selectedOptionValues: ["One"] } },
    answers: null,
    questionIndex: 0,
  });
  expect(answeredFirst.canAdvance).toBe(true);

  const last = derivePendingUserInputSurveyProgress({
    questions,
    drafts: {},
    answers: { q1: "One", q2: "Two" },
    questionIndex: 5,
  });
  expect(last).toMatchObject({ questionIndex: 1, isLastQuestion: true, isComplete: true });
  expect(last.activeQuestion?.id).toBe("q2");
});

it("has no active question for an empty survey", () => {
  const progress = derivePendingUserInputSurveyProgress({
    questions: [] as never as typeof questions,
    drafts: {},
    answers: null,
    questionIndex: 3,
  });
  expect(progress).toMatchObject({ questionIndex: 0, activeQuestion: null, isLastQuestion: true });
});

it("keeps the composer text and the question note level, typing first", () => {
  // First sync: an existing note wins over stale composer text, else the text becomes the note.
  expect(resolveSurveyTextSync({ synced: null, draftText: "", customAnswer: "note" })).toEqual({
    synced: "note",
    writeDraftText: "note",
  });
  expect(resolveSurveyTextSync({ synced: null, draftText: "stale", customAnswer: "" })).toEqual({
    synced: "",
    writeDraftText: "",
  });
  expect(
    resolveSurveyTextSync({ synced: null, draftText: "typed", customAnswer: undefined }),
  ).toEqual({
    synced: "typed",
    writeCustomAnswer: "typed",
  });
  expect(resolveSurveyTextSync({ synced: null, draftText: "same", customAnswer: "same" })).toEqual({
    synced: "same",
  });

  // Later: typing moves the note, a changed note moves the composer, nothing changed is quiet.
  expect(resolveSurveyTextSync({ synced: "a", draftText: "ab", customAnswer: "a" })).toEqual({
    synced: "ab",
    writeCustomAnswer: "ab",
  });
  expect(resolveSurveyTextSync({ synced: "a", draftText: "a", customAnswer: "b" })).toEqual({
    synced: "b",
    writeDraftText: "b",
  });
  expect(resolveSurveyTextSync({ synced: "a", draftText: "a", customAnswer: "a" })).toEqual({
    synced: "a",
  });
  expect(resolveSurveyTextSync({ synced: "a", draftText: "ab", customAnswer: "ab" })).toEqual({
    synced: "ab",
  });
});
