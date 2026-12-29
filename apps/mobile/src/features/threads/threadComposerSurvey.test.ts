import { expect, it, vi } from "vite-plus/test";

import { runSurveyAction } from "./threadComposerSurvey";

function tap(input: { readonly flushed: boolean; readonly pastePending?: boolean }) {
  const steps: string[] = [];
  const onAction = vi.fn(() => void steps.push("action"));
  return runSurveyAction({
    survey: {
      allowsNote: true,
      actionLabel: "Submit",
      actionEnabled: true,
      onAction,
      onPrevious: null,
    },
    flush: async () => {
      steps.push("flush");
      return input.flushed;
    },
    isBlocked: () => input.pastePending === true,
  }).then(() => steps);
}

it("moves the survey on after the editor handed over its last input", async () => {
  expect(await tap({ flushed: true })).toEqual(["flush", "action"]);
});

it("stays on the question when the editor could not hand over its last input", async () => {
  expect(await tap({ flushed: false })).toEqual(["flush"]);
});

it("stays on the question while a paste is still being added", async () => {
  expect(await tap({ flushed: true, pastePending: true })).toEqual(["flush"]);
});

it("flushes Previous without sending and stays put if the editor is busy", async () => {
  const onAction = vi.fn();
  const onPrevious = vi.fn();
  const goBack = (flushed: boolean) =>
    runSurveyAction({
      survey: {
        allowsNote: false,
        actionLabel: "Next",
        actionEnabled: false,
        onAction,
        onPrevious,
      },
      previous: true,
      flush: async () => flushed,
      isBlocked: () => false,
    });
  await goBack(false);
  expect(onPrevious).not.toHaveBeenCalled();
  await goBack(true);
  expect(onPrevious).toHaveBeenCalledTimes(1);
  expect(onAction).not.toHaveBeenCalled();
});
