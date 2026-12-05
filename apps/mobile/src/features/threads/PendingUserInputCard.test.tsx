import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { useState } from "react";

import type { PendingUserInput } from "../../lib/threadActivity";

const harness = vi.hoisted(() => ({
  navigate: [] as Array<[string, object | undefined]>,
  openedUrls: [] as string[],
}));

type Children = { children?: ReactNode };
type Styled = Children & { className?: string };

vi.mock("react-native", () => ({
  // The mobile babel pipeline inlines Platform.OS from T3_MOBILE_TEST_PLATFORM.
  Platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios" },
  View: ({ children, className }: Styled) => <div className={className}>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    className,
    accessibilityRole,
    accessibilityState,
    disabled,
  }: Styled & {
    onPress?: () => void;
    accessibilityRole?: string;
    accessibilityState?: { checked?: boolean };
    disabled?: boolean;
  }) => (
    <div
      className={className}
      role={accessibilityRole}
      aria-checked={accessibilityState?.checked}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onPress}
    >
      {children}
    </div>
  ),
}));
vi.mock("react-native-reanimated", () => {
  const animation = { duration: () => ({ easing: () => ({}) }) };
  return {
    default: {
      View: ({ children, className }: Styled) => <div className={className}>{children}</div>,
    },
    Easing: { out: () => () => 0, cubic: () => 0 },
    FadeInUp: animation,
    FadeOutDown: animation,
    useAnimatedStyle: () => ({}),
    useSharedValue: (value: number) => ({ value, set: () => {} }),
  };
});
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; tone?: string; disabled?: boolean; onPress: () => void }) => (
    <button type="button" data-tone={props.tone} disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("./QuestionAttachments", () => ({
  QuestionAttachments: (props: {
    question: { id: string };
    value: string;
    onChangeText: (value: string) => void;
  }) => (
    <textarea
      data-note={props.question.id}
      value={props.value}
      onChange={(event) => props.onChangeText(event.target.value)}
    />
  ),
}));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string; onLinkPress?: (href: string) => void }) => (
    <p>
      {[...props.markdown.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map(([, label, href]) => (
        <button key={href} type="button" onClick={() => props.onLinkPress?.(href!)}>
          {label}
        </button>
      ))}
    </p>
  ),
}));
vi.mock("../../state/entities", () => ({
  useLiveThreadLinkLabels: (markdown: string) => markdown,
}));
vi.mock("../../state/user-input-draft-sync", () => ({
  userInputDraftSync: { setFocused: () => {} },
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => async (url: string) => {
    harness.openedUrls.push(url);
    return true;
  },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: (name: string, params?: object) => harness.navigate.push([name, params]),
  }),
}));

import { PendingUserInputCard } from "./PendingUserInputCard";

function setup(questionMarkdown: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.navigate = [];
  harness.openedUrls = [];

  const pendingUserInput = {
    requestId: "request-1" as RuntimeRequestId,
    responseCapability: "resumable",
    questions: [
      {
        id: "question-1",
        header: "Review",
        question: questionMarkdown,
        options: [],
        allowCustomAnswer: false,
      },
    ],
  } as unknown as PendingUserInput;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <PendingUserInputCard
        environmentId={"env-1" as EnvironmentId}
        threadId={"thread-1" as ThreadId}
        workspaceRoot="/repo"
        canOperateThread
        pendingUserInput={pendingUserInput}
        maxHeight={{ value: 600 } as never}
        cardProgress={{ value: 1, set: () => {} } as never}
        cardCoverage={{ value: 0, set: () => {} } as never}
        collapsed={false}
        onToggleCollapsed={() => {}}
        drafts={{}}
        answers={null}
        respondingUserInputId={null}
        onSelectOption={() => {}}
        onChangeCustomAnswer={() => {}}
        onSubmit={async () => {}}
        onDismiss={async () => {}}
      />,
    ),
  );
  return {
    async pressLink(label: string) {
      const link = [...container.querySelectorAll("button")].find(
        (button) => button.textContent === label,
      );
      if (!link) throw new Error(`No link labelled ${label}`);
      await act(async () => link.click());
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("opens a workspace file link in a question in the thread's file viewer", async () => {
  using screen = setup("Should I update [probe.md](docs/probe.md:12)?");

  await screen.pressLink("probe.md");

  expect(harness.openedUrls).toEqual([]);
  expect(harness.navigate).toEqual([
    [
      "ThreadFile",
      { environmentId: "env-1", threadId: "thread-1", path: ["docs", "probe.md"], line: "12" },
    ],
  ]);
});

const claudeQuestions = [
  { id: "q1", header: "Scope", question: "How wide?", multiSelect: false },
  { id: "q2", header: "Checks", question: "Which checks?", multiSelect: true },
  { id: "q3", header: "Tone", question: "Which tone?", multiSelect: false },
  { id: "q4", header: "Docs", question: "Update docs?", multiSelect: false },
].map((question, index) => ({
  ...question,
  options: Array.from({ length: 2 + (index % 3) }, (_, option) => ({
    label: `${question.id} option ${option + 1}`,
    description: `Detail ${option + 1}`,
  })),
}));

function ClaudeSurvey({ canOperateThread = true }: { canOperateThread?: boolean }) {
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const questions = claudeQuestions as never as PendingUserInput["questions"];
  const answers = buildPendingUserInputAnswers(questions, drafts);
  return (
    <PendingUserInputCard
      environmentId={"env-1" as EnvironmentId}
      threadId={"thread-1" as ThreadId}
      workspaceRoot="/repo"
      canOperateThread={canOperateThread}
      pendingUserInput={
        {
          requestId: "request-1" as RuntimeRequestId,
          responseCapability: "resumable",
          dismissible: false,
          questions,
        } as unknown as PendingUserInput
      }
      maxHeight={{ value: 600 } as never}
      cardProgress={{ value: 1, set: () => {} } as never}
      cardCoverage={{ value: 0, set: () => {} } as never}
      collapsed={false}
      onToggleCollapsed={() => {}}
      drafts={drafts}
      answers={answers}
      respondingUserInputId={null}
      onSelectOption={(_requestId, question, value) =>
        setDrafts((current) => ({
          ...current,
          [question.id]: togglePendingUserInputOptionSelection(
            question,
            current[question.id],
            value,
          ),
        }))
      }
      onChangeCustomAnswer={(_requestId, questionId, value) =>
        setDrafts((current) => ({
          ...current,
          [questionId]: setPendingUserInputCustomAnswer(
            questions.find((question) => question.id === questionId)!,
            current[questionId],
            value,
          ),
        }))
      }
      onSubmit={async () => {}}
      onDismiss={async () => {}}
    />
  );
}

function mountSurvey(props: { canOperateThread?: boolean } = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<ClaudeSurvey {...props} />));
  const option = (label: string) =>
    [...container.querySelectorAll<HTMLElement>("[role=radio],[role=checkbox]")].find((node) =>
      node.textContent?.includes(label),
    )!;
  const submit = () =>
    [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Submit answers",
    )!;
  return {
    container,
    option,
    submit,
    async press(node: HTMLElement) {
      await act(async () => node.click());
    },
    async type(questionId: string, text: string) {
      const field = container.querySelector<HTMLTextAreaElement>(`[data-note=${questionId}]`)!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        )!.set!;
        setter.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("pressing an option selects it and shows the selected styling", async () => {
  using screen = mountSurvey();
  const first = screen.option("q1 option 1");
  expect(first.getAttribute("aria-checked")).toBe("false");
  expect(first.className).toContain("bg-input");

  await screen.press(first);

  const selected = screen.option("q1 option 1");
  expect(selected.getAttribute("aria-checked")).toBe("true");
  expect(selected.className).toContain("bg-primary");
  expect(screen.option("q1 option 2").getAttribute("aria-checked")).toBe("false");
  expect(screen.option("q2 option 1").getAttribute("role")).toBe("checkbox");
  expect(selected.getAttribute("role")).toBe("radio");
});

it("renders a note field for every question", () => {
  using screen = mountSurvey();
  for (const question of claudeQuestions) {
    expect(screen.container.querySelector(`[data-note=${question.id}]`)).not.toBeNull();
  }
});

it("keeps Submit disabled until every question has an option or a note", async () => {
  using screen = mountSurvey();
  expect(screen.submit().hasAttribute("disabled")).toBe(true);
  expect(screen.submit().getAttribute("data-tone")).toBe("neutral");
  expect(screen.container.textContent).toContain("0 of 4 answered");

  await screen.press(screen.option("q1 option 1"));
  await screen.press(screen.option("q2 option 2"));
  await screen.press(screen.option("q3 option 1"));
  expect(screen.submit().hasAttribute("disabled")).toBe(true);
  expect(screen.container.textContent).toContain("3 of 4 answered");

  await screen.type("q4", "just a note");
  expect(screen.submit().hasAttribute("disabled")).toBe(false);
  expect(screen.submit().getAttribute("data-tone")).toBe("primary");
  expect(screen.container.textContent).not.toContain("answered.");
});

it("keeps Submit grey when every question is answered but the thread cannot take answers", async () => {
  using screen = mountSurvey({ canOperateThread: false });
  await screen.press(screen.option("q1 option 1"));
  await screen.press(screen.option("q2 option 2"));
  await screen.press(screen.option("q3 option 1"));
  await screen.type("q4", "just a note");
  expect(screen.submit().hasAttribute("disabled")).toBe(true);
  expect(screen.submit().getAttribute("data-tone")).toBe("neutral");
});

const androidRun = process.env.T3_MOBILE_TEST_PLATFORM === "android";

it.runIf(androidRun)("lays the Android card out in flow so every part of it can be touched", () => {
  using screen = mountSurvey();
  const classes = [...screen.container.querySelectorAll("div")].map((node) => node.className);
  expect(classes.some((value) => value.split(" ").includes("absolute"))).toBe(false);
});

it.runIf(!androidRun)("keeps the iOS card in its animated overlay", () => {
  using screen = mountSurvey();
  const classes = [...screen.container.querySelectorAll("div")].map((node) => node.className);
  expect(classes.some((value) => value.split(" ").includes("absolute"))).toBe(true);
});
