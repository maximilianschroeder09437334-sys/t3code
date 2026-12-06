import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import { Select, SelectTrigger } from "../ui/select";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const prompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("question-shortcuts"),
  createdAt: "2026-10-31T00:00:00.000Z",
  dismissible: false,
  responseCapability: "live",
  questions: [
    {
      id: "question",
      header: "Rollout",
      question: "How should this ship?",
      options: [{ label: "Incremental", description: "One module at a time" }],
      multiSelect: true,
    },
  ],
};

it.each<{ focus: string; control: ReactNode; toggles: boolean }>([
  { focus: "a page button", control: <button type="button" aria-label="Focused" />, toggles: true },
  {
    focus: "a dialog",
    control: (
      <div role="dialog">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a popup",
    control: (
      <div data-slot="menu-popup">
        <button type="button" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a menu",
    control: (
      <div role="menu">
        <button type="button" role="menuitem" aria-label="Focused" />
      </div>
    ),
    toggles: false,
  },
  {
    focus: "a select",
    control: (
      <select aria-label="Focused">
        <option>One</option>
      </select>
    ),
    toggles: false,
  },
  {
    focus: "a closed select menu",
    control: (
      <Select>
        <SelectTrigger aria-label="Focused" />
      </Select>
    ),
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn();
    await using screen = await render(
      <>
        {control}
        <ComposerPendingUserInputPanel
          pendingUserInputs={[prompt]}
          cwd={undefined}
          threadRef={threadRef}
          respondingRequestIds={[]}
          answers={{}}
          questionIndex={0}
          onToggleOption={onToggleOption}
          onAdvance={vi.fn()}
          onDismiss={vi.fn()}
          hidden={false}
          onHiddenChange={vi.fn()}
        />
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    screen.getByLabelText("Focused").element().focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
  },
);

const singleSelectPrompt: PendingUserInput = {
  ...prompt,
  requestId: RuntimeRequestId.make("question-deselect"),
  questions: [{ ...prompt.questions[0]!, multiSelect: false }],
};

it("pressing the selected single-select option again toggles it off without advancing", async () => {
  using _timers = fakeTimers();
  const onToggleOption = vi.fn();
  const onAdvance = vi.fn();
  await using screen = await render(
    <ComposerPendingUserInputPanel
      pendingUserInputs={[singleSelectPrompt]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{ question: { selectedOptionValues: ["Incremental"] } }}
      questionIndex={0}
      onToggleOption={onToggleOption}
      onAdvance={onAdvance}
      onDismiss={vi.fn()}
      hidden={false}
      onHiddenChange={vi.fn()}
    />,
  );
  await expect.element(screen.getByRole("button", { name: /Incremental/ })).toBeVisible();

  await screen.getByRole("button", { name: /Incremental/ }).click();
  await act(() => vi.advanceTimersByTime(400));

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(onAdvance).not.toHaveBeenCalled();
});

const surveyPanel = (overrides: {
  hidden: boolean;
  onHiddenChange?: (hidden: boolean) => void;
  onDismiss?: (requestId: RuntimeRequestId) => void;
}) => (
  <ComposerPendingUserInputPanel
    pendingUserInputs={[{ ...prompt, dismissible: true }]}
    cwd={undefined}
    threadRef={threadRef}
    respondingRequestIds={[]}
    answers={{}}
    questionIndex={0}
    onToggleOption={vi.fn()}
    onAdvance={vi.fn()}
    onDismiss={overrides.onDismiss ?? vi.fn()}
    hidden={overrides.hidden}
    onHiddenChange={overrides.onHiddenChange ?? vi.fn()}
  />
);

it("closes an open survey with one click on the X", async () => {
  const onDismiss = vi.fn();
  const onHiddenChange = vi.fn();
  await using screen = await render(surveyPanel({ hidden: false, onDismiss, onHiddenChange }));
  await screen.getByRole("button", { name: "Close survey without answering" }).click();
  expect(onDismiss.mock.calls).toEqual([[prompt.requestId]]);
  expect(onHiddenChange).not.toHaveBeenCalled();
});

it("tucks the hidden survey into a slim bar with no X that opens it again", async () => {
  const onHiddenChange = vi.fn();
  await using screen = await render(surveyPanel({ hidden: true, onHiddenChange }));
  await expect.element(screen.getByText("Survey waiting")).toBeVisible();
  await expect.element(screen.getByText("How should this ship?")).toBeVisible();
  expect(screen.getByRole("button", { name: "Close survey without answering" }).elements()).toEqual(
    [],
  );
  await screen.getByTitle("Show the question and its options").click();
  expect(onHiddenChange.mock.calls).toEqual([[false]]);
});
