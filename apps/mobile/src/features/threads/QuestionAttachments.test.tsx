import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  thread: null as { environmentId: string; id: string } | null,
  configs: new Map<string, unknown>(),
  color: "black",
  fontScale: 1,
  width: 360,
}));

type Children = { children?: ReactNode };

vi.mock("uniwind", () => ({
  useResolveClassNames: () => ({ color: harness.color, fontSize: 16 }),
}));
vi.mock("react-native", async () => ({
  Platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios" },
  useWindowDimensions: () => ({ width: harness.width, fontScale: harness.fontScale }),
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

import { holdNoteChange, setTextAndSelection, typeNote } from "./questionNoteInput.testUtils";
import { QuestionAttachments } from "./QuestionAttachments";

function render(question: { id: string; allowCustomAnswer?: boolean }, initial = "") {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  let stored = initial;
  let current = question;
  const onChangeText = vi.fn((text: string) => {
    stored = text;
  });
  const update = (value: string, next = current) =>
    act(() =>
      root.render(
        <QuestionAttachments
          key={next.id}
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
    outside(value: string, next = current) {
      stored = value;
      current = next;
      update(value, next);
    },
    rebuild(change: "theme" | "scale" | "resize", echo = stored) {
      if (change === "theme") harness.color = harness.color === "black" ? "white" : "black";
      if (change === "scale") harness.fontScale = harness.fontScale === 1 ? 1.5 : 1;
      if (change === "resize") harness.width = harness.width === 360 ? 720 : 360;
      update(echo);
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

const changes = ["theme", "scale", "resize"] as const;
it.each(
  changes.flatMap((change) => ["", "saved", "suggestion"].map((initial) => ({ change, initial }))),
)(
  'keeps replacements and clears through a $change change after opening with "$initial"',
  ({ change, initial }) => {
    const question =
      initial === "suggestion" ? { ...optionQuestion, initialAnswer: initial } : optionQuestion;
    using screen = render(question, initial);
    const field = screen.container.querySelector("textarea")!;
    screen.rebuild(change);
    expect(field.value).toBe(initial);
    screen.outside("from PC");
    screen.rebuild(change);
    expect(field.value).toBe("from PC");
    screen.outside("");
    screen.rebuild(change);
    expect(field.value).toBe("");
    expect(screen.onChangeText).not.toHaveBeenCalled();
  },
);

it.each(changes)(
  "preserves the latest edit and caret during a %s change with a late echo",
  (change) => {
    setTextAndSelection.mockClear();
    using screen = render(optionQuestion, "saved");
    const field = screen.container.querySelector("textarea")!;
    act(() => {
      typeNote(field, "teh word");
      typeNote(field, "the word");
      typeNote(field, "the dictated word");
    });
    screen.update("the dictated word");
    expect(field.dataset.base).toBe("saved");
    field.setSelectionRange(4, 4);
    screen.rebuild(change, "teh word");
    expect(field.value).toBe("the dictated word");
    expect(field.selectionStart).toBe(4);
    expect(setTextAndSelection).not.toHaveBeenCalled();
    screen.outside("outside");
    screen.rebuild(change);
    expect(field.value).toBe("outside");
    act(() => typeNote(field, field.value + "!"));
    expect(screen.onChangeText).toHaveBeenLastCalledWith("outside!");
  },
);

it.each(["replacement", "theme", "scale"] as const)(
  "keeps native edits still in flight during a %s change",
  (change) => {
    using screen = render(optionQuestion, "old");
    const field = screen.container.querySelector("textarea")!;
    const deliver = holdNoteChange(field, "old!");
    const deliverNext = holdNoteChange(field, "old!!");
    if (change === "replacement") screen.outside("from PC");
    else screen.rebuild(change);
    expect(field.value).toBe("old!!");
    act(deliver);
    expect(field.value).toBe("old!!");
    act(deliverNext);
    screen.update("old!!");
    expect(field.value).toBe("old!!");
    expect(screen.onChangeText).toHaveBeenLastCalledWith("old!!");
    const base = field.dataset.base;
    act(() => typeNote(field, "typing again"));
    screen.update("typing again");
    expect(field.dataset.base).toBe(base);
  },
);

it("gives layout the whole PC note and keeps it when the attachment button appears", () => {
  harness.thread = { environmentId: "env-1", id: "thread-1" };
  harness.configs.clear();
  using screen = render(optionQuestion, "short");
  const field = screen.container.querySelector("textarea")!;
  const long = "a longer line\n".repeat(12);
  screen.outside(long);
  harness.configs.set("env-1", { environment: { capabilities: {} } });
  screen.update(long);
  expect(field.value).toBe(long);
  expect(field.dataset.base).toBe(long);
  expect(field.selectionStart).toBe(long.length);
});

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
  screen.rebuild("theme");
  expect(text()).toBe("second");
  screen.outside("", next);
  screen.rebuild("scale");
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
