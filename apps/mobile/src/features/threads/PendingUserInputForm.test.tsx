import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import {
  createUserInputDraftSync,
  type UserInputDraftSync,
} from "@t3tools/client-runtime/state/user-input-draft-sync";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { useSyncExternalStore } from "react";

import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";

const harness = vi.hoisted(() => ({
  color: "black",
  awaiting: false,
  sync: null as UserInputDraftSync | null,
  submit: vi.fn(),
  navigate: [] as Array<[string, object | undefined]>,
  openedUrls: [] as string[],
}));

type Children = { children?: ReactNode };
type Styled = Children & { className?: string };

vi.mock("uniwind", () => ({
  useResolveClassNames: () => ({ color: harness.color, fontSize: 16 }),
}));
vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 360, fontScale: 1 }),
  codegenNativeCommands: () => ({ setTextAndSelection }),
  // The mobile babel pipeline inlines Platform.OS from T3_MOBILE_TEST_PLATFORM.
  Platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios" },
  View: ({ children, className }: Styled) => <div className={className}>{children}</div>,
  ScrollView: ({ children }: Children) => <div data-scroll="true">{children}</div>,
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
vi.mock("../../components/ui/AppText", async () => ({
  AppTextInput: (await import("./questionNoteInput.testUtils")).AppTextInput,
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
vi.mock("expo-paste-input", () => ({
  TextInputWrapper: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../lib/useNativePaste", () => ({ useNativePaste: () => () => {} }));
vi.mock("./ComposerAttachmentButton", () => ({ ComposerAttachmentButton: () => null }));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({ selectedThread: null }),
}));
vi.mock("../../state/question-attachment-actions", () => ({}));
vi.mock("../../state/use-composer-drafts", async () => ({
  composerDraftsAtom: (await import("effect/reactivity")).Atom.make({}),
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
  useServerConfigs: () => new Map(),
  useLiveThreadLinkLabels: (markdown: string) => markdown,
}));
vi.mock("../../state/user-input-draft-sync", () => ({
  useUserInputDraftAnswersKnown: () => !harness.awaiting,
  userInputDraftSync: {
    setFocused: (...args: Parameters<UserInputDraftSync["setFocused"]>) =>
      harness.sync?.setFocused(...args),
    isAwaitingSharedNote: ({ questionId }: { questionId: string }) =>
      harness.awaiting && questionId === "q1",
  },
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentConnection: () => ({ connection: { phase: "connected" } }),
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

import { appAtomRegistry } from "../../state/atom-registry";
import {
  setUserInputDraftCustomAnswer,
  setUserInputDraftOption,
  userInputDraftsByRequestKeyAtom,
} from "../../state/user-input-drafts";
import { setTextAndSelection, typeNote } from "./questionNoteInput.testUtils";
import { PendingUserInputForm } from "./PendingUserInputForm";

const environmentId = "env-1" as EnvironmentId;
const threadId = "thread-1" as ThreadId;
const requestId = "request-1" as RuntimeRequestId;
const requestKey = userInputDraftKey(environmentId, threadId, requestId);

const questions = [
  {
    id: "q1",
    header: "Scope",
    question: "How wide?",
    multiSelect: false,
    options: [{ label: "Narrow" }, { label: "Wide" }],
  },
  {
    id: "q2",
    header: "Checks",
    question: "Which checks?",
    multiSelect: true,
    required: true,
    options: [{ label: "Lint" }, { label: "Tests" }],
  },
] as never as PendingUserInput["questions"];
const pendingUserInput = {
  requestId,
  responseCapability: "resumable",
  dismissible: false,
  questions,
} as unknown as PendingUserInput;

/** Home card or thread card: both are this form bound to the one shared draft store. */
function Surface({ inFlow, name }: { inFlow: boolean; name: string }) {
  const stored = useSyncExternalStore(
    (notify) => appAtomRegistry.subscribe(userInputDraftsByRequestKeyAtom, notify),
    () => appAtomRegistry.get(userInputDraftsByRequestKeyAtom),
  );
  const drafts = seedUserInputDraftAnswers(questions, stored[requestKey] ?? {});
  return (
    <section data-surface={name}>
      <PendingUserInputForm
        inFlow={inFlow}
        environmentId={environmentId}
        threadId={threadId}
        workspaceRoot={null}
        canOperateThread
        pendingUserInput={pendingUserInput}
        drafts={drafts}
        answers={buildPendingUserInputAnswers(questions, drafts)}
        respondingUserInputId={null}
        onSelectOption={(_id, question, value) =>
          setUserInputDraftOption(requestKey, question, value)
        }
        onChangeCustomAnswer={(_id, questionId, value) => {
          setUserInputDraftCustomAnswer(
            requestKey,
            questions.find((question) => question.id === questionId)!,
            value,
          );
          harness.sync?.localEdit(
            { environmentId, threadId, requestId, questionId },
            { customAnswer: value },
            "note",
          );
        }}
        onSubmit={async () => harness.submit(buildPendingUserInputAnswers(questions, drafts))}
        onDismiss={async () => {}}
      />
    </section>
  );
}

function mountBoth() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <>
        <Surface name="home" inFlow />
        <Surface name="thread" inFlow={false} />
      </>,
    ),
  );
  const surface = (name: string) => container.querySelector<HTMLElement>(`[data-surface=${name}]`)!;
  return {
    surface,
    option: (name: string, label: string) =>
      [...surface(name).querySelectorAll<HTMLElement>("[role=radio],[role=checkbox]")].find(
        (node) => node.textContent?.includes(label),
      )!,
    submit: (name: string) =>
      [...surface(name).querySelectorAll("button")].find(
        (button) => button.textContent === "Submit answers",
      )!,
    async press(node: HTMLElement) {
      await act(async () => node.click());
    },
    note: (name: string, index = 0) => surface(name).querySelectorAll("textarea")[index]!,
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

beforeEach(() => {
  harness.color = "black";
  harness.sync = null;
  harness.submit.mockClear();
  appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {});
});

it("Home displays the stored replacement before sending or continuing to type", async () => {
  setUserInputDraftCustomAnswer(requestKey, questions[0]!, "old");
  using screen = mountBoth();
  const field = screen.note("home");
  act(() => setUserInputDraftCustomAnswer(requestKey, questions[0]!, "new"));
  expect(field.value).toBe("new");
  harness.color = "white";
  act(() => setUserInputDraftOption(requestKey, questions[1]!, "Lint"));
  expect(field.value).toBe("new");
  await screen.press(screen.submit("home"));
  expect(harness.submit).toHaveBeenCalledWith({ q1: "new", q2: ["Lint"] });
  act(() => typeNote(field, field.value + "!"));
  expect(screen.note("thread").value).toBe("new!");
});

it("keeps focused typing until sync accepts a newer shared note on blur", async () => {
  const timers = new Set<() => void>();
  const sync = createUserInputDraftSync({
    sourceId: "phone",
    readLocal: ({ questionId }) =>
      appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey]?.[questionId],
    writeLocal: (_, answer) =>
      setUserInputDraftCustomAnswer(requestKey, questions[0]!, answer.customAnswer ?? ""),
    push: async () => {},
    clear: async () => {},
    schedule: (run) => {
      timers.add(run);
      return () => void timers.delete(run);
    },
    now: () => 1,
    toHostTime: (_, time) => time,
  });
  sync.setEnabled(environmentId, true);
  harness.sync = sync;
  using screen = mountBoth();
  const field = screen.note("home");
  const receive = (sourceId: string, customAnswer: string, updatedAt: string) => {
    sync.receive(environmentId, {
      drafts: [
        {
          threadId,
          requestId,
          updatedAt,
          questions: { q1: { answer: { customAnswer }, sourceId, updatedAt } },
        },
      ],
    });
  };
  act(() => void field.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
  act(() => typeNote(field, "phone note"));
  // Finish the debounce and acknowledge the edit, leaving only focus protecting the field.
  await act(async () => {
    for (const run of timers) run();
  });
  act(() => receive("phone", "phone note", "2026-12-05T10:00:00.000Z"));
  act(() => receive("desktop", "later", "2026-12-05T10:01:00.000Z"));
  expect(field.value).toBe("phone note");
  act(() => void field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(field.value).toBe("later");
});

it("Home waits for a restored note on any question but still allows picks", () => {
  vi.useFakeTimers();
  harness.awaiting = true;
  try {
    setUserInputDraftCustomAnswer(requestKey, questions[0]!, "restored");
    using screen = mountBoth();
    act(() => screen.option("home", "Lint").click());
    const send = screen.submit("home");
    expect(send.disabled).toBe(true);
    act(() => send.click());
    expect(harness.submit).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(5_000));
    expect(send.disabled).toBe(false);
    act(() => send.click());
    expect(harness.submit).toHaveBeenCalledOnce();
  } finally {
    harness.awaiting = false;
    vi.useRealTimers();
  }
});

it("the Home card lays its questions out in flow; the thread card scrolls them", () => {
  using screen = mountBoth();
  expect(screen.surface("home").querySelector("[data-scroll]")).toBeNull();
  expect(screen.surface("thread").querySelector("[data-scroll]")).not.toBeNull();
});

it("a tap on Home shows the selected colour on Home and in the thread", async () => {
  using screen = mountBoth();
  expect(screen.option("home", "Narrow").className).toContain("bg-input");

  await screen.press(screen.option("home", "Narrow"));

  for (const name of ["home", "thread"]) {
    expect(screen.option(name, "Narrow").getAttribute("aria-checked")).toBe("true");
    expect(screen.option(name, "Narrow").className).toContain("bg-primary");
    expect(screen.option(name, "Wide").className).toContain("bg-input");
  }
});

it("tapping the selected single-select option on Home again deselects it", async () => {
  using screen = mountBoth();
  await screen.press(screen.option("home", "Narrow"));
  await screen.press(screen.option("home", "Narrow"));
  expect(screen.option("home", "Narrow").getAttribute("aria-checked")).toBe("false");
  expect(screen.option("thread", "Narrow").getAttribute("aria-checked")).toBe("false");
});

it("Home submit stays grey until every question is answered, then turns primary in both places", async () => {
  using screen = mountBoth();
  expect(screen.submit("home").hasAttribute("disabled")).toBe(true);
  expect(screen.submit("home").getAttribute("data-tone")).toBe("neutral");

  await screen.press(screen.option("home", "Wide"));
  expect(screen.submit("home").getAttribute("data-tone")).toBe("neutral");
  expect(screen.surface("home").textContent).toContain("1 of 2 answered");

  await screen.press(screen.option("thread", "Lint"));
  for (const name of ["home", "thread"]) {
    expect(screen.submit(name).hasAttribute("disabled")).toBe(false);
    expect(screen.submit(name).getAttribute("data-tone")).toBe("primary");
  }
});

it("the note typed on Home is kept with the pick and shows in the thread", async () => {
  using screen = mountBoth();
  await screen.press(screen.option("home", "Narrow"));
  act(() => typeNote(screen.note("home"), "only the phone"));

  expect(screen.option("home", "Narrow").getAttribute("aria-checked")).toBe("true");
  expect(screen.note("thread").value).toBe("only the phone");
  expect(screen.option("thread", "Narrow").getAttribute("aria-checked")).toBe("true");
});
