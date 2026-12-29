import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ReactNode, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import type { ChatComposerHandle } from "./ChatComposer";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { useChatShortcuts } from "./useChatShortcuts";

import "~/index.css";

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

function Panel(props: { onToggleOption: (questionId: string, optionValue: string) => boolean }) {
  const [hidden, setHidden] = useState(false);
  return (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[prompt]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{}}
      questionIndex={0}
      onToggleOption={props.onToggleOption}
      onAdvance={vi.fn()}
      onDismiss={vi.fn()}
      hidden={hidden}
      onHiddenChange={setHidden}
    />
  );
}

const panel = (onToggleOption: (questionId: string, optionValue: string) => boolean) => (
  <Panel onToggleOption={onToggleOption} />
);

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
])(
  "digit shortcut with focus in $focus toggles an option: $toggles",
  async ({ control, toggles }) => {
    const onToggleOption = vi.fn(() => true);
    await using screen = await render(
      <>
        {control}
        {panel(onToggleOption)}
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
  const onToggleOption = vi.fn(() => true);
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

it.each([
  { action: "typing a note", note: "Wait", hidden: false, advances: 0 },
  { action: "hiding the survey", note: "", hidden: true, advances: 0 },
  { action: "leaving the selection alone", note: "", hidden: false, advances: 1 },
])("respects $action during single-select auto-advance", async ({ note, hidden, advances }) => {
  using _timers = fakeTimers();
  const onAdvance = vi.fn();
  const card = (selected: boolean) => (
    <ComposerPendingUserInputPanel
      pendingUserInputs={[singleSelectPrompt]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={
        selected ? { question: { selectedOptionValues: ["Incremental"], customAnswer: note } } : {}
      }
      questionIndex={0}
      onToggleOption={() => true}
      onAdvance={onAdvance}
      onDismiss={vi.fn()}
      hidden={selected && hidden}
      onHiddenChange={vi.fn()}
    />
  );
  await using screen = await render(card(false));
  await screen.getByRole("button", { name: /Incremental/ }).click();
  await screen.rerender(card(true));
  await act(() => vi.advanceTimersByTime(400));
  expect(onAdvance).toHaveBeenCalledTimes(advances);
});

it("keeps the selection while typing a note without rereading the draft for every option", async () => {
  let reads = 0;
  const selected = ["Incremental"];
  const withNote = (count: number, customAnswer: string) => {
    const question = prompt.questions[0]!;
    const options = [
      ...question.options,
      ...Array.from({ length: count }, (_, i) => ({ label: `Extra ${i}`, description: "" })),
    ];
    return (
      <ComposerPendingUserInputPanel
        pendingUserInputs={[{ ...prompt, questions: [{ ...question, options }] }]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{
          question: {
            customAnswer,
            get selectedOptionValues() {
              reads += 1;
              return selected;
            },
          },
        }}
        questionIndex={0}
        onToggleOption={() => true}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
        hidden={false}
        onHiddenChange={vi.fn()}
      />
    );
  };
  await using screen = await render(withNote(1, ""));
  reads = 0;
  await screen.rerender(withNote(1, "a"));
  const shortListReads = reads;
  reads = 0;
  await screen.rerender(withNote(25, "ab"));
  expect(reads).toBeLessThanOrEqual(shortListReads);
  await expect
    .element(screen.getByRole("button", { name: /Incremental/ }))
    .toHaveAttribute("aria-pressed", "true");
});

it.each([
  { start: "a space", key: " ", advances: 0 },
  { start: "a line break", key: "Enter", advances: 0 },
  { start: "a letter still being composed", key: "Process", advances: 0 },
  { start: "only a modifier", key: "Alt", advances: 1 },
])("after picking with Alt+1, $start in the answer box advances $advances times", async (row) => {
  using _timers = fakeTimers();
  const onAdvance = vi.fn();
  await using screen = await render(
    <>
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      <ComposerPendingUserInputPanel
        pendingUserInputs={[singleSelectPrompt]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={() => true}
        onAdvance={onAdvance}
        onDismiss={vi.fn()}
        hidden={false}
        onHiddenChange={vi.fn()}
      />
    </>,
  );
  const answer = screen.getByLabelText("Answer").element();
  const press = (init: KeyboardEventInit) =>
    act(() =>
      answer.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
      ),
    );
  await press({ key: "1", code: "Digit1", altKey: true });
  // Holding the shortcut repeats it; that is not typing.
  await press({ key: "1", code: "Digit1", altKey: true, repeat: true });
  await press({ key: row.key });
  await act(() => vi.advanceTimersByTime(400));
  expect(onAdvance).toHaveBeenCalledTimes(row.advances);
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
    onToggleOption={() => true}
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

it("picks an option with Alt+1 from the answer box while keeping bare digits typing", async () => {
  await page.viewport(1000, 600);
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <>
      <button type="button" aria-label="Outside" />
      <div contentEditable data-testid="composer-editor" role="textbox" aria-label="Answer" />
      {panel(onToggleOption)}
    </>,
  );
  const optionButton = screen.getByRole("button", { name: /Incremental/ });
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();

  screen.getByLabelText("Answer").element().focus();
  await expect.element(optionButton.getByText(/^(?:⌥|Alt\+)1$/)).toBeVisible();

  await userEvent.keyboard("{Alt>}1{/Alt}");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("");

  await userEvent.keyboard("{Meta>}1{/Meta}{Alt>}{Shift>}1{/Shift}{/Alt}1");
  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(screen.getByLabelText("Answer").element().textContent).toBe("1");

  screen.getByLabelText("Outside").element().focus();
  await expect.element(optionButton.getByText(/^1$/)).toBeVisible();
});

it.each<{ focus: string; html: string; nested?: boolean; typed: string; toggles: boolean }>([
  {
    focus: "a file editor",
    html: '<div data-focus contenteditable="true"></div>',
    typed: "1",
    toggles: false,
  },
])(
  "digit shortcut with focus in $focus inside a shadow root toggles an option: $toggles",
  async ({ html, nested, typed, toggles }) => {
    const onToggleOption = vi.fn(() => true);
    await using screen = await render(
      <>
        <div data-testid="shadow-host" />
        {panel(onToggleOption)}
      </>,
    );
    await expect.element(screen.getByText("Incremental")).toBeVisible();
    let root = screen.getByTestId("shadow-host").element().attachShadow({ mode: "open" });
    if (nested)
      root = root.appendChild(document.createElement("div")).attachShadow({ mode: "open" });
    root.innerHTML = html;
    const focused = root.querySelector<HTMLElement>("[data-focus]")!;
    focused.focus();

    await userEvent.keyboard("1");

    expect(onToggleOption.mock.calls).toEqual(toggles ? [["question", "Incremental"]] : []);
    expect("value" in focused ? focused.value : focused.textContent).toBe(typed);
  },
);

function PanelWithChatShortcuts({
  composerKeys,
  onToggleOption,
}: {
  composerKeys: string[];
  onToggleOption: (questionId: string, optionValue: string) => boolean;
}) {
  useChatShortcuts({
    enabled: true,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
      modelPickerOpen: false,
    }),
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          composerKeys.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  return (
    <>
      <div tabIndex={0} aria-label="Timeline">
        Timeline
      </div>
      {panel(onToggleOption)}
    </>
  );
}

it("lets active option digits answer the question before type-to-focus types into the composer", async () => {
  const composerKeys: string[] = [];
  const onToggleOption = vi.fn(() => true);
  await using screen = await render(
    <PanelWithChatShortcuts composerKeys={composerKeys} onToggleOption={onToggleOption} />,
  );
  await expect.element(screen.getByText("Incremental")).toBeVisible();

  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("12a");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a"]);

  await userEvent.click(screen.getByTitle("Hide the question and its options"));
  await userEvent.click(screen.getByLabelText("Timeline"));
  await userEvent.keyboard("1");

  expect(onToggleOption.mock.calls).toEqual([["question", "Incremental"]]);
  expect(composerKeys).toEqual(["2", "a", "1"]);
});

it("shows the next question from the top after the previous one was scrolled", async () => {
  const tallQuestion = (index: number) => ({
    id: `tall-${index}`,
    header: `Topic ${index + 1}`,
    question: `Question ${index + 1} text`,
    options: Array.from({ length: 12 }, (_, option) => ({
      label: `Option ${index + 1}.${option + 1}`,
      description: "A description long enough to make the card taller than its scroll area.",
    })),
    multiSelect: false,
  });
  const tallPrompt: PendingUserInput = { ...prompt, questions: [tallQuestion(0), tallQuestion(1)] };
  const tallPanel = (questionIndex: number) => (
    <div style={{ height: 400 }}>
      <ComposerPendingUserInputPanel
        hidden={false}
        onHiddenChange={() => {}}
        pendingUserInputs={[tallPrompt]}
        cwd={undefined}
        threadRef={threadRef}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={questionIndex}
        onToggleOption={vi.fn(() => true)}
        onAdvance={vi.fn()}
        onDismiss={vi.fn()}
      />
    </div>
  );
  await using screen = await render(tallPanel(0));
  await expect.element(screen.getByText("Question 1 text")).toBeVisible();
  const viewport = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight);
  viewport.scrollTop = viewport.scrollHeight;
  expect(viewport.scrollTop).toBeGreaterThan(0);

  await screen.rerender(tallPanel(1));
  await expect.element(screen.getByText("Question 2 text")).toBeInTheDocument();

  const current = document.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  expect(current.scrollTop).toBe(0);
});
