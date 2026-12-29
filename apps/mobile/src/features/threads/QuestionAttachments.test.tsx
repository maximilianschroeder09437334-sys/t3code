import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  thread: null as { environmentId: string; id: string } | null,
  configs: new Map<string, unknown>(),
}));

type Children = { children?: ReactNode };

vi.mock("react-native", async () => ({
  codegenNativeCommands: () => ({ setTextAndSelection }),
  View: ({ children, className }: Children & { className?: string }) => (
    <div className={className}>{children}</div>
  ),
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  settlePromise: async () => ({}),
  squashAtomCommandFailure: () => new Error("failed"),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({}) }));
vi.mock("expo-paste-input", () => ({
  TextInputWrapper: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => import("./questionNoteInput.testUtils"));
vi.mock("../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("../../lib/useNativePaste", () => ({ useNativePaste: () => () => {} }));
vi.mock("../../lib/composerImages", () => ({
  convertPastedImagesToAttachments: async () => ({ attachments: [] }),
  pickComposerFiles: async () => ({ files: [] }),
  pickComposerMedia: async () => ({ attachments: [] }),
}));
vi.mock("./ComposerAttachmentButton", () => ({
  ComposerAttachmentButton: () => <button type="button" aria-label="Add attachment" />,
}));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({ selectedThread: harness.thread }),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => {} }) }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => harness.configs }));
vi.mock("../../state/preferences", () => ({ loadResizeImageAttachments: async () => false }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: () => ({}) },
}));
vi.mock("../../state/use-composer-drafts", () => ({
  appendComposerDraftAttachments: () => 0,
  composerDraftsAtom: {},
  removeComposerDraftAttachment: () => {},
  releaseUnusedComposerAttachmentFiles: async () => {},
}));
vi.mock("../../state/question-attachments", () => ({
  changeQuestionAttachmentPreparation: () => {},
  questionAttachmentDraftKey: () => "draft-key",
  questionAttachmentPreparationAtom: {},
}));

import { setTextAndSelection, typeNote } from "./questionNoteInput.testUtils";
import { QuestionAttachments } from "./QuestionAttachments";

function render(question: object, initial = "") {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  let stored = initial;
  const onChangeText = vi.fn((text: string) => {
    stored = text;
  });
  const update = (value: string, next = question) =>
    act(() =>
      root.render(
        <QuestionAttachments
          requestId="request-1"
          question={next as never}
          questions={[next as never]}
          disabled={false}
          value={value}
          readCurrentValue={() => stored}
          onChangeText={onChangeText}
        />,
      ),
    );
  update(initial);
  return {
    container,
    onChangeText,
    update,
    outside(value: string, next = question) {
      stored = value;
      update(value, next);
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

const optionQuestion = {
  id: "q1",
  header: "Scope",
  question: "How wide?",
  options: [{ label: "A" }, { label: "B" }],
};

it("shows a replacement and a clear from outside without reporting either as typing", () => {
  using screen = render(optionQuestion, "old");
  const field = screen.container.querySelector("textarea")!;
  expect(field.value).toBe("old");
  screen.outside("new");
  expect(field.value).toBe("new");
  screen.outside("");
  expect(field.value).toBe("");
  expect(screen.onChangeText).not.toHaveBeenCalled();
});

it("never writes typing back, even for delayed and skipped renders", () => {
  setTextAndSelection.mockClear();
  using screen = render(optionQuestion);
  const field = screen.container.querySelector("textarea")!;
  act(() => {
    typeNote(field, "a");
    typeNote(field, "ab");
  });
  screen.update("a");
  expect(field.value).toBe("ab");
  screen.update("ab");
  screen.update("a");
  expect(field.value).toBe("ab");
  expect(setTextAndSelection).not.toHaveBeenCalled();
  // An external edit can legitimately equal an earlier keystroke.
  screen.outside("a");
  expect(field.value).toBe("a");
  expect(setTextAndSelection).toHaveBeenCalledOnce();
  expect(screen.onChangeText).toHaveBeenCalledTimes(2);
});

it("clears a suggestion on a pick and accepts the next question's suggestion", () => {
  const first = { ...optionQuestion, initialAnswer: "first" };
  const next = { ...optionQuestion, id: "q2", initialAnswer: "second" };
  using screen = render(first, first.initialAnswer);
  const text = () => screen.container.querySelector("textarea")!.value;
  screen.outside("");
  expect(text()).toBe("");
  screen.outside("second", next);
  expect(text()).toBe("second");
  screen.outside("", next);
  expect(text()).toBe("");
});

it("always shows a multi-line note field with the optional-note placeholder", () => {
  harness.thread = { environmentId: "env-1", id: "thread-1" };
  harness.configs = new Map([["env-1", { environment: { capabilities: {} } }]]);
  using screen = render(optionQuestion);

  const field = screen.container.querySelector("textarea")!;
  expect(field.getAttribute("data-multiline")).toBe("true");
  expect(field.getAttribute("placeholder")).toBe("Add a note (optional)");
  // The attach button sits inside the same composer-styled row as the field.
  const row = field.parentElement!.parentElement!.parentElement!;
  expect(row.className).toContain("bg-composer-surface");
  expect(row.querySelector("[aria-label='Add attachment']")).not.toBeNull();
});

it("still shows the note field, without an attach button, when attachments are unavailable", () => {
  harness.thread = null;
  using screen = render(optionQuestion);

  expect(screen.container.querySelector("textarea")).not.toBeNull();
  expect(screen.container.querySelector("[aria-label='Add attachment']")).toBeNull();
});

it("renders nothing for a provider that only accepts the offered options", () => {
  harness.thread = { environmentId: "env-1", id: "thread-1" };
  using screen = render({ ...optionQuestion, allowCustomAnswer: false });
  expect(screen.container.querySelector("textarea")).toBeNull();
});
