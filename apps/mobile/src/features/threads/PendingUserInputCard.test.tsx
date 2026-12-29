import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";

import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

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
    accessibilityLabel,
    accessibilityState,
    disabled,
  }: Styled & {
    onPress?: () => void;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: { checked?: boolean };
    disabled?: boolean;
  }) => (
    <div
      className={className}
      role={accessibilityRole}
      aria-label={accessibilityLabel}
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
      ScrollView: ({ children }: Children) => <div>{children}</div>,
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
  Button: (props: { label: string; onPress: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("./QuestionAttachments", () => ({ QuestionAttachments: () => null }));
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
vi.mock("../../state/presentation", () => ({}));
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

import { PendingUserInputCard, type PendingUserInputCardProps } from "./PendingUserInputCard";

afterEach(() => {
  vi.useRealTimers();
});

const surveyQuestions = [
  {
    id: "q1",
    header: "Export folder",
    question: "Where should it go?",
    multiSelect: false,
    options: [
      { label: "Desktop", description: "On the desktop" },
      { label: "Downloads", description: "Downloads" },
    ],
  },
  {
    id: "q2",
    header: "Checks",
    question: "Which checks?",
    multiSelect: true,
    options: [{ label: "Lint" }, { label: "Tests" }],
  },
];

function pendingUserInput(
  questions: ReadonlyArray<object>,
  overrides: Partial<PendingUserInput> = {},
) {
  return {
    requestId: "request-1" as RuntimeRequestId,
    responseCapability: "resumable",
    dismissible: true,
    questions,
    ...overrides,
  } as unknown as PendingUserInput;
}

function mount(
  props: Partial<PendingUserInputCardProps> & {
    readonly questions?: ReadonlyArray<object>;
    readonly pending?: Partial<PendingUserInput>;
  } = {},
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.navigate = [];
  harness.openedUrls = [];
  const { questions = surveyQuestions, pending, ...rest } = props;
  const callbacks = {
    onSelectOption: vi.fn(),
    flushAndCheckEmpty: vi.fn(async () => true),
    onAdvance: vi.fn(),
    onDismiss: vi.fn(),
    onHiddenChange: vi.fn(),
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (updates: Partial<PendingUserInputCardProps>) =>
    act(() =>
      root.render(
        <PendingUserInputCard
          environmentId={"env-1" as EnvironmentId}
          threadId={"thread-1" as ThreadId}
          workspaceRoot="/repo"
          pendingUserInput={pendingUserInput(questions, pending)}
          drafts={{} as Record<string, PendingUserInputDraftAnswer>}
          questionIndex={0}
          hidden={false}
          responding={false}
          bodyHeightStyle={undefined}
          {...callbacks}
          {...rest}
          {...updates}
        />,
      ),
    );
  render({});
  return {
    render,
    container,
    callbacks,
    text: () => container.textContent ?? "",
    byLabel: (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`),
    option: (label: string) =>
      [...container.querySelectorAll<HTMLElement>("[role=radio],[role=checkbox]")].find((node) =>
        node.textContent?.includes(label),
      )!,
    async press(node: HTMLElement) {
      await act(async () => node.click());
    },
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
  using screen = mount({
    questions: [
      {
        id: "question-1",
        header: "Review",
        question: "Should I update [probe.md](docs/probe.md:12)?",
        options: [],
        allowCustomAnswer: false,
      },
    ],
  });

  await screen.pressLink("probe.md");

  expect(harness.openedUrls).toEqual([]);
  expect(harness.navigate).toEqual([
    [
      "ThreadFile",
      { environmentId: "env-1", threadId: "thread-1", path: ["docs", "probe.md"], line: "12" },
    ],
  ]);
});

it("shows the header and question progress, and marks the picked option", () => {
  using screen = mount({
    drafts: { q1: { selectedOptionValues: ["Desktop"], customAnswer: "" } },
  });

  expect(screen.text()).toContain("Export folder");
  expect(screen.text()).toContain("1/2");
  expect(screen.option("Desktop").getAttribute("role")).toBe("radio");
  expect(screen.option("Desktop").getAttribute("aria-checked")).toBe("true");
  expect(screen.option("Downloads").getAttribute("aria-checked")).toBe("false");
});

it("offers the close X only on an open, dismissible survey, and one press closes it", async () => {
  using open = mount();
  const close = open.byLabel("Close survey without answering")!;
  await open.press(close);
  expect(open.callbacks.onDismiss).toHaveBeenCalledTimes(1);

  using locked = mount({ pending: { dismissible: false } });
  expect(locked.byLabel("Close survey without answering")).toBeNull();
});

it("tucks into a bar without an X and opens again on press", async () => {
  using screen = mount({ hidden: true });

  expect(screen.text()).toContain("Survey waiting");
  // The bar has no measured width here, so it counts as a phone: the question stays out of it.
  expect(screen.text()).not.toContain("Where should it go?");
  expect(screen.text()).toContain("Open");
  expect(screen.byLabel("Close survey without answering")).toBeNull();
  expect(screen.container.querySelector("[role=radio]")).toBeNull();

  await screen.press(screen.byLabel("Show the question and its options")!);
  expect(screen.callbacks.onHiddenChange).toHaveBeenCalledWith(false);
});

it("hides through the chevron row", async () => {
  using screen = mount();
  await screen.press(screen.byLabel("Hide the question and its options")!);
  expect(screen.callbacks.onHiddenChange).toHaveBeenCalledWith(true);
});

it("moves on 200ms after a single-select pick", async () => {
  vi.useFakeTimers();
  using screen = mount();

  await screen.press(screen.option("Desktop"));
  expect(screen.callbacks.onSelectOption).toHaveBeenCalledTimes(1);
  expect(screen.callbacks.onAdvance).not.toHaveBeenCalled();

  screen.render({ drafts: { q1: { selectedOptionValues: ["Desktop"] } } });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(screen.callbacks.onAdvance).toHaveBeenCalledTimes(1);
});

it("cancels the last question's automatic submit when typing starts during the delay", async () => {
  vi.useFakeTimers();
  using screen = mount({ questions: surveyQuestions.slice(0, 1) });
  await screen.press(screen.option("Desktop"));
  act(() => vi.advanceTimersByTime(100));
  screen.render({ drafts: { q1: { selectedOptionValues: ["Desktop"], customAnswer: "W" } } });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(screen.callbacks.onAdvance).not.toHaveBeenCalled();
});

it("waits for native input and stays put if the editor is not empty or a pick changes", async () => {
  vi.useFakeTimers();
  using screen = mount();
  screen.callbacks.flushAndCheckEmpty.mockResolvedValueOnce(false);
  await screen.press(screen.option("Desktop"));
  screen.render({ drafts: { q1: { selectedOptionValues: ["Desktop"] } } });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(screen.callbacks.onAdvance).not.toHaveBeenCalled();

  const pending = Promise.withResolvers<boolean>();
  screen.callbacks.flushAndCheckEmpty.mockReturnValueOnce(pending.promise);
  await screen.press(screen.option("Downloads"));
  screen.render({ drafts: { q1: { selectedOptionValues: ["Downloads"] } } });
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(screen.callbacks.onAdvance).not.toHaveBeenCalled();
  await screen.press(screen.option("Downloads"));
  screen.render({ drafts: {} });
  await act(async () => pending.resolve(true));
  expect(screen.callbacks.onAdvance).not.toHaveBeenCalled();
});

it("stays on the question after a multi-select pick, a note, or a deselect", async () => {
  vi.useFakeTimers();
  using multi = mount({ questionIndex: 1 });
  await multi.press(multi.option("Lint"));
  act(() => vi.advanceTimersByTime(500));
  expect(multi.callbacks.onAdvance).not.toHaveBeenCalled();

  using noted = mount({ drafts: { q1: { selectedOptionValues: [], customAnswer: "my note" } } });
  await noted.press(noted.option("Desktop"));
  act(() => vi.advanceTimersByTime(500));
  expect(noted.callbacks.onAdvance).not.toHaveBeenCalled();

  using picked = mount({
    drafts: { q1: { selectedOptionValues: ["Desktop"], customAnswer: "" } },
  });
  await picked.press(picked.option("Desktop"));
  act(() => vi.advanceTimersByTime(500));
  expect(picked.callbacks.onAdvance).not.toHaveBeenCalled();
});

it("does not take picks while an answer is being sent", async () => {
  using screen = mount({ responding: true });
  await screen.press(screen.option("Desktop"));
  expect(screen.callbacks.onSelectOption).not.toHaveBeenCalled();
});
