import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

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

function survey(requestId: string) {
  return {
    requestId: requestId as RuntimeRequestId,
    responseCapability: "message",
    dismissible: true,
    questions: [
      { id: "q1", header: "Name", question: "Your name?", multiSelect: false, options: [] },
    ],
  } as unknown as PendingUserInput;
}

function mount() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  store.texts.clear();
  const onChangeCustomAnswer = vi.fn();
  let latest!: ReturnType<typeof usePendingUserInputSurvey>;
  function Probe(props: { readonly requestId: string }) {
    const result = usePendingUserInputSurvey({
      environmentId,
      threadId,
      pendingUserInput: survey(props.requestId),
      drafts: {},
      answers: null,
      canOperateThread: true,
      respondingUserInputId: null,
      maxUploadBytes: undefined,
      onChangeCustomAnswer,
      onSubmit: async () => undefined,
    });
    useEffect(() => {
      latest = result;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (requestId: string) => act(() => root.render(<Probe requestId={requestId} />));
  render("request-1");
  return { render, onChangeCustomAnswer, survey: () => latest };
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
