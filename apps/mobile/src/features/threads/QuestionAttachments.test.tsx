import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  thread: null as { environmentId: string; id: string } | null,
  configs: new Map<string, unknown>(),
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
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
vi.mock("../../components/ui/AppText", () => ({
  AppTextInput: (props: {
    multiline?: boolean;
    placeholder?: string;
    className?: string;
    onChangeText?: (text: string) => void;
  }) => (
    <textarea
      data-multiline={String(props.multiline)}
      placeholder={props.placeholder}
      className={props.className}
      onChange={(event) => props.onChangeText?.(event.target.value)}
    />
  ),
}));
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

import { QuestionAttachments } from "./QuestionAttachments";

function render(question: object) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <QuestionAttachments
        requestId="request-1"
        question={question as never}
        questions={[question as never]}
        disabled={false}
        value=""
        onChangeText={() => {}}
      />,
    ),
  );
  return {
    container,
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
