import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

const setFocused = vi.hoisted(() => vi.fn());
vi.mock("../../state/user-input-draft-sync", () => ({
  userInputDraftSync: { setFocused },
}));

const store = vi.hoisted(() => {
  const texts = new Map<string, string>();
  const listeners = new Set<() => void>();
  return {
    texts,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write: (key: string, text: string) => {
      texts.set(key, text);
      for (const listener of listeners) listener();
    },
  };
});

vi.mock("../../state/use-composer-drafts", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    setComposerDraftText: store.write,
    getComposerDraftSnapshot: (key: string) => ({
      text: store.texts.get(key) ?? "",
      attachments: [],
    }),
    removeComposerDraftAttachment: () => {},
    useComposerDraft: (key: string | null) => ({
      text: useSyncExternalStore(store.subscribe, () =>
        key === null ? "" : (store.texts.get(key) ?? ""),
      ),
      attachments: [],
    }),
  };
});
vi.mock("../../state/question-attachment-actions", () => ({
  pasteQuestionImages: () => {},
  pickQuestionAttachments: async () => {},
}));

import { usePendingUserInputSurvey } from "./use-pending-user-input-survey";

const environmentId = "env-1" as EnvironmentId;
const threadId = "thread-1" as ThreadId;

const question = (id: string) => ({
  id,
  header: "Name",
  question: "Your name?",
  multiSelect: false,
  options: [],
});

function survey(requestId: string, questions: PendingUserInput["questions"]) {
  return {
    requestId: requestId as RuntimeRequestId,
    responseCapability: "message",
    dismissible: true,
    questions,
  } as unknown as PendingUserInput;
}

function mount(
  questionIds: ReadonlyArray<string> = ["q1"],
  saved: Record<string, string> = {},
  questions: PendingUserInput["questions"] = questionIds.map(question),
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  store.texts.clear();
  const onChangeCustomAnswer = vi.fn();
  const onSubmit = vi.fn(async () => undefined);
  const drafts = Object.fromEntries(
    Object.entries(saved).map(([id, customAnswer]) => [id, { customAnswer }]),
  );
  let latest!: ReturnType<typeof usePendingUserInputSurvey>;
  function Probe(props: { readonly requestId: string }) {
    const result = usePendingUserInputSurvey({
      environmentId,
      threadId,
      pendingUserInput: survey(props.requestId, questions),
      drafts,
      answers: questionIds.every((id) => id in saved) ? saved : null,
      canOperateThread: true,
      respondingUserInputId: null,
      maxUploadBytes: undefined,
      onChangeCustomAnswer,
      onSubmit,
    });
    useEffect(() => {
      latest = result;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (requestId: string) => act(() => root.render(<Probe requestId={requestId} />));
  render("request-1");
  return {
    render,
    onChangeCustomAnswer,
    onSubmit,
    survey: () => latest,
    unmount: () => act(() => root.unmount()),
  };
}

it("writes typing into the open question's draft, not the thread's message draft", () => {
  const { survey: current, onChangeCustomAnswer } = mount();
  const key = current().questionDraftKey;
  expect(key).not.toBeNull();

  act(() => current().onChangeDraftText("Ada"));

  expect(store.texts.get(key!)).toBe("Ada");
  expect([...store.texts.keys()]).toEqual([key]);
  expect(onChangeCustomAnswer).toHaveBeenLastCalledWith("request-1", "q1", "Ada");
});

it("rejects typing and paste that a choice-only answer would discard", async () => {
  const { survey: current, onChangeCustomAnswer } = mount(["q1"], {}, [
    {
      ...question("q1"),
      allowCustomAnswer: false,
      options: [{ label: "Ada", description: "Use Ada" }],
    },
  ]);
  const key = current().questionDraftKey!;
  act(() => current().onChangeDraftText("Grace"));
  expect(store.texts.has(key)).toBe(false);
  expect(current().composerSurvey?.allowsNote).toBe(false);
  await act(async () => {
    expect(
      await current().onNativePasteText({
        eventCount: 1,
        value: "",
        text: "Grace",
        selection: { start: 0, end: 0 },
      }),
    ).toBe(false);
  });
  expect(store.texts.has(key)).toBe(false);
  expect(onChangeCustomAnswer).not.toHaveBeenCalled();
});

it("keeps the question's draft when a normal message swaps the survey for its waiting copy", () => {
  const { render, survey: current } = mount();
  const key = current().questionDraftKey;
  act(() => current().onChangeDraftText("Ada"));

  render("request-1:waiting");

  expect(current().surveyOpen).toBe(true);
  expect(current().questionDraftKey).toBe(key);
  expect(store.texts.get(key!)).toBe("Ada");
});

it("shows a survey hint while open and none once the survey is hidden", () => {
  const { survey: current } = mount();
  expect(current().placeholder).toBe("Type your answer");

  act(() => current().setHidden(true));

  expect(current().surveyOpen).toBe(false);
  expect(current().placeholder).toBeNull();
});

it("keeps the editor's last letters when hiding the question before the next render", () => {
  const { survey: current, onChangeCustomAnswer } = mount(["q1"], { q1: "Ada" });
  const open = current();
  act(() => {
    open.onChangeDraftText("Ada Lovelace");
    open.setHidden(true);
  });
  expect(current().surveyOpen).toBe(false);
  expect(onChangeCustomAnswer).toHaveBeenLastCalledWith("request-1", "q1", "Ada Lovelace");
});

it("submits the text the editor handed over with the tap", () => {
  const { survey: current, onChangeCustomAnswer, onSubmit } = mount(["q1"], { q1: "Ada" });
  // The tap keeps the survey of the render it happened in.
  const tapped = current();

  act(() => {
    tapped.onChangeDraftText("Ada Lovelace");
    tapped.composerSurvey!.onAction();
    expect(onChangeCustomAnswer).toHaveBeenLastCalledWith("request-1", "q1", "Ada Lovelace");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

it("judges Next by the text the editor handed over with the tap", () => {
  const { survey: current } = mount(["q1", "q2"], { q1: "Ada" });
  const emptied = current();
  act(() => {
    emptied.onChangeDraftText("");
    emptied.composerSurvey!.onAction();
  });
  expect(current().progress.questionIndex).toBe(0);

  const edited = current();
  act(() => {
    edited.onChangeDraftText("Grace");
    edited.composerSurvey!.onAction();
  });
  expect(current().progress.questionIndex).toBe(1);
});

it("ignores a tap that finishes after the survey moved to another question", () => {
  const { survey: current, onChangeCustomAnswer } = mount(["q1", "q2", "q3"], {
    q1: "Ada",
    q2: "Grace",
  });
  const first = current();
  act(() => first.composerSurvey!.onAction());
  act(() => current().composerSurvey!.onAction());
  expect(current().progress.questionIndex).toBe(2);
  onChangeCustomAnswer.mockClear();

  act(() => first.composerSurvey!.onAction());

  expect(current().progress.questionIndex).toBe(2);
  expect(onChangeCustomAnswer).not.toHaveBeenCalled();
});

it("keeps the editor's last letters when going back, even before the next render", () => {
  const { survey: current, onChangeCustomAnswer } = mount(["q1", "q2"], { q1: "Ada", q2: "Gra" });
  act(() => current().composerSurvey!.onAction());
  const second = current();
  act(() => {
    second.onChangeDraftText("Grace");
    second.composerSurvey!.onPrevious!();
  });
  expect(current().progress.questionIndex).toBe(0);
  expect(onChangeCustomAnswer).toHaveBeenLastCalledWith("request-1", "q2", "Grace");
});

it("protects only the focused question from incoming edits and releases it on unmount", () => {
  const { survey: current, unmount } = mount(["q1", "q2"], { q1: "Ada" });
  setFocused.mockClear();
  const first = { environmentId, threadId, requestId: "request-1", questionId: "q1" };
  const second = { ...first, questionId: "q2" };
  act(() => current().onEditorFocusChange(true));
  act(() => current().composerSurvey!.onAction());
  act(() => current().setHidden(true));
  act(() => current().setHidden(false));
  unmount();
  expect(setFocused.mock.calls).toEqual([
    [first, true],
    [first, false],
    [second, true],
    [second, false],
    [second, true],
    [second, false],
  ]);
});
