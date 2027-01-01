import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  UserInputDraftAnswer,
  UserInputDraftsSnapshot,
} from "@t3tools/contracts/userInputDrafts";
import { act, useEffect } from "react";
import { RegistryContext } from "@effect/atom-react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { type PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  createUserInputDraftSync,
  type UserInputDraftSync,
} from "@t3tools/client-runtime/state/user-input-draft-sync";
import type { PendingUserInput } from "@t3tools/client-runtime/work-log/thread-feed";
import { usePendingUserInputSurvey } from "./use-pending-user-input-survey";

const setFocused = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({
  sent: [] as unknown[],
  connected: true,
  answersKnown: true,
  sharedNote: undefined as string | undefined,
  /** The real sync rules, for the tests that need more than one fixed note. */
  sync: null as UserInputDraftSync | null,
}));
vi.mock("../../state/user-input-draft-sync", () => ({
  useUserInputDraftSyncMount: () => {},
  userInputDraftSync: {
    localEdit: (...args: Parameters<UserInputDraftSync["localEdit"]>) =>
      server.sync?.localEdit(...args),
    setFocused: (...args: Parameters<UserInputDraftSync["setFocused"]>) => {
      setFocused(...args);
      server.sync?.setFocused(...args);
    },
    takeSharedNote: (target: Parameters<UserInputDraftSync["takeSharedNote"]>[0]) =>
      server.sync ? server.sync.takeSharedNote(target) : server.sharedNote,
    yieldToShared: (target: Parameters<UserInputDraftSync["yieldToShared"]>[0]) =>
      server.sync?.yieldToShared(target),
    isAwaitingSharedNote: (target: Parameters<UserInputDraftSync["isAwaitingSharedNote"]>[0]) =>
      server.sync?.isAwaitingSharedNote(target) ?? false,
  },
  useUserInputDraftAnswersKnown: () => server.answersKnown,
}));

const store = vi.hoisted(() => {
  const texts = new Map<string, string>();
  const disk = { loaded: true };
  const listeners = new Set<() => void>();
  return {
    texts,
    disk,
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
  const { Atom } = await import("effect/reactivity");
  const empty = Atom.make({});
  return {
    composerDraftsAtom: empty,
    questionAttachmentDraftsAtom: () => empty,
    setComposerDraftText: store.write,
    getComposerDraftSnapshot: (key: string) => ({
      text: store.texts.get(key) ?? "",
      attachments: [],
    }),
    removeComposerDraftAttachment: () => {},
    useComposerDraftsLoaded: () => useSyncExternalStore(store.subscribe, () => store.disk.loaded),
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

vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));
vi.mock("../../state/question-attachment-preparation", () => ({}));
vi.mock("../../state/composer-attachment-uploads", async () => ({
  composerAttachmentUploadsAtom: (await import("effect/reactivity")).Atom.make({}),
  composerAttachmentsStillUploading: () => false,
  composerAttachmentUploadBlockReason: () => null,
}));
vi.mock("../../state/threads", () => ({ threadEnvironment: {} }));
vi.mock("../../state/use-thread-detail", () => ({}));
vi.mock("../../state/use-thread-selection", () => ({}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => (command: { input: { answers: unknown } }) => {
    server.sent.push(command.input.answers);
    // Keep the response in flight. These tests stop at the transport boundary.
    return new Promise(() => {});
  },
}));

import { useThreadUserInput } from "../../state/use-selected-thread-requests";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { appAtomRegistry } from "../../state/atom-registry";
import { userInputDraftsByRequestKeyAtom } from "../../state/user-input-drafts";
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

/** The app's answer store, which the survey, the sync and the submit all read. */
const requestKey = userInputDraftKey(environmentId, threadId, "request-1");
const answerStore = {
  get drafts() {
    return appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey]!;
  },
  write: (next: Record<string, PendingUserInputDraftAnswer>) => {
    appAtomRegistry.set(userInputDraftsByRequestKeyAtom, { [requestKey]: next });
  },
};

// A screen left mounted would answer the next test's edits: they share the drafts.
const roots: Root[] = [];
afterEach(() => act(() => roots.splice(0).forEach((root) => root.unmount())));

function mount(
  questionIds: ReadonlyArray<string> = ["q1"],
  saved: Record<string, string> = {},
  questions: PendingUserInput["questions"] = questionIds.map(question),
  composerText = "",
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  store.texts.clear();
  for (const id of questionIds) {
    if (composerText !== "")
      store.texts.set(
        questionAttachmentDraftKey(environmentId, threadId, "request-1", id),
        composerText,
      );
  }
  answerStore.write(
    Object.fromEntries(Object.entries(saved).map(([id, customAnswer]) => [id, { customAnswer }])),
  );
  const onChangeCustomAnswer = vi.fn();
  const onSubmit = vi.fn();
  server.sent = [];
  let latest!: ReturnType<typeof usePendingUserInputSurvey>;
  function Probe(props: { readonly requestId: string }) {
    const pendingUserInput = survey(props.requestId, questions);
    const requests = useThreadUserInput({ environmentId, id: threadId }, [pendingUserInput]);
    const result = usePendingUserInputSurvey({
      environmentId,
      threadId,
      pendingUserInput,
      drafts: requests.activePendingUserInputDrafts,
      answers: requests.activePendingUserInputAnswers,
      canOperateThread: true,
      connected: server.connected,
      respondingUserInputId: requests.respondingUserInputId,
      maxUploadBytes: undefined,
      onChangeCustomAnswer: (...args) => {
        onChangeCustomAnswer(...args);
        if (server.sync) requests.onChangeUserInputCustomAnswer(...args);
      },
      onSubmit: () => {
        onSubmit();
        return requests.onSubmitUserInput();
      },
    });
    useEffect(() => {
      latest = result;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  const render = (requestId: string) =>
    act(() =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <Probe requestId={requestId} />
        </RegistryContext.Provider>,
      ),
    );
  render("request-1");
  return {
    render,
    /** The answer store changed: another client's edit, or this device's own write. */
    setDrafts: (next: Record<string, PendingUserInputDraftAnswer>) =>
      act(() => answerStore.write(next)),
    onChangeCustomAnswer,
    onSubmit,
    sent: server.sent,
    survey: () => latest,
    unmount: () => act(() => root.unmount()),
  };
}

/** Links the survey to the real sync rules. `flush` ends the pause after typing. */
function shareAnswers() {
  const pushed: unknown[] = [];
  const timers = new Set<() => void>();
  const sync = createUserInputDraftSync({
    sourceId: "phone",
    readLocal: (target) => answerStore.drafts[target.questionId],
    writeLocal: (target, answer) =>
      answerStore.write({ ...answerStore.drafts, [target.questionId]: answer }),
    push: async (_target, answer) => void pushed.push(answer),
    save: async () => ({}),
    clear: async () => {},
    schedule: (run) => {
      timers.add(run);
      return () => void timers.delete(run);
    },
    now: () => Date.parse("2026-12-05T11:00:00.000Z"),
    toHostTime: (_environmentId, clientMs) => clientMs,
  });
  sync.setEnabled(environmentId, true);
  server.sync = sync;
  const flush = () => {
    for (const run of timers) {
      timers.delete(run);
      run();
    }
  };
  return { sync, pushed, flush };
}

/** The server's shared answers with one the PC wrote an hour before the phone was opened. */
const sharedByPc = (answer: UserInputDraftAnswer): UserInputDraftsSnapshot => {
  const updatedAt = "2026-12-05T10:00:00.000Z";
  return {
    drafts: [
      {
        threadId,
        requestId: "request-1",
        updatedAt,
        questions: { q1: { answer, sourceId: "pc", updatedAt } },
      },
    ],
  };
};

beforeEach(() => {
  server.connected = true;
  server.answersKnown = true;
  server.sharedNote = undefined;
  server.sync = null;
  store.disk.loaded = true;
});

describe("composer text saved before the app restarted", () => {
  const restart = (saved: Record<string, string> = {}) => mount(["q1"], saved, undefined, "old");
  const text = () => [...store.texts.values()][0];

  it("waits for the server's answers, then gives way to a cleared note", () => {
    server.answersKnown = false;
    const { render, onChangeCustomAnswer } = restart();
    expect(text()).toBe("old");
    expect(onChangeCustomAnswer).not.toHaveBeenCalled();

    // A cleared note equals no local answer, so the sync has nothing to write into the answers.
    server.answersKnown = true;
    server.sharedNote = "";
    render("request-1");
    expect(text()).toBe("");
    expect(onChangeCustomAnswer).not.toHaveBeenCalled();
  });

  it.each(["old", "new"])(
    "takes the server's note %j as the answer although the field is focused",
    (note) => {
      server.answersKnown = false;
      const { sync, pushed } = shareAnswers();
      const { render, survey: current } = restart();
      act(() => current().onEditorFocusChange(true));
      expect(current().composerSurvey?.actionEnabled).toBe(false);

      sync.receive(
        environmentId,
        sharedByPc({ customAnswer: note, selectedOptionValues: ["One"] }),
      );
      server.answersKnown = true;
      render("request-1");
      expect(text()).toBe(note);
      // The PC's pick comes along, and nothing goes back up.
      expect(answerStore.drafts.q1).toEqual({ customAnswer: note, selectedOptionValues: ["One"] });
      expect(current().composerSurvey?.actionEnabled).toBe(true);
      expect(pushed).toEqual([]);
    },
  );

  it("becomes the note once the server has none", () => {
    server.answersKnown = false;
    const { render, onChangeCustomAnswer } = restart();
    server.answersKnown = true;
    render("request-1");
    expect(text()).toBe("old");
    expect(onChangeCustomAnswer.mock.calls).toEqual([["request-1", "q1", "old"]]);
  });

  it("stays through hiding and reopening while the server is never heard", () => {
    server.answersKnown = false;
    const { survey: current, onChangeCustomAnswer } = restart();
    act(() => current().setHidden(true));
    act(() => current().setHidden(false));
    expect(text()).toBe("old");
    expect(onChangeCustomAnswer).not.toHaveBeenCalled();
  });

  it.each(["older", ""])("counts typing %j as an edit without waiting", (typed) => {
    server.answersKnown = false;
    const { survey: current, onChangeCustomAnswer } = restart();
    act(() => current().onChangeDraftText(typed));
    expect(text()).toBe(typed);
    expect(onChangeCustomAnswer.mock.calls).toEqual([["request-1", "q1", typed]]);
  });

  it("stays as the note when an option is picked without waiting", () => {
    server.answersKnown = false;
    const { setDrafts, onChangeCustomAnswer } = restart();
    setDrafts({ q1: { customAnswer: "", selectedOptionValues: ["One"] } });
    expect(text()).toBe("old");
    expect(onChangeCustomAnswer.mock.calls).toEqual([["request-1", "q1", "old"]]);
  });

  it("goes along when the user moves on without waiting", () => {
    server.answersKnown = false;
    const { survey: current, onChangeCustomAnswer } = mount(
      ["q1", "q2"],
      {},
      [{ ...question("q1"), required: false } as never, question("q2")],
      "old",
    );
    act(() => current().composerSurvey!.onAction());
    expect(onChangeCustomAnswer).toHaveBeenCalledWith("request-1", "q1", "old");
  });

  it.each<{ name: string; shared: UserInputDraftsSnapshot; answer: string; sent: unknown[] }>([
    {
      name: "gives way to the server's note",
      shared: sharedByPc({ customAnswer: "new" }),
      answer: "new",
      sent: [],
    },
    {
      name: "gives way to a cleared note",
      shared: sharedByPc({ customAnswer: "" }),
      answer: "",
      sent: [],
    },
    {
      name: "is shared when the server has none",
      shared: { drafts: [] },
      answer: "old",
      sent: [{ customAnswer: "old" }],
    },
  ])("lets Next go on while the server is not heard, then $name", (row) => {
    server.answersKnown = false;
    const { sync, pushed, flush } = shareAnswers();
    const { survey: current } = mount(["q1", "q2"], {}, undefined, "old");
    expect(current().composerSurvey?.actionEnabled).toBe(true);
    act(() => current().composerSurvey!.onAction());
    expect(current().progress.questionIndex).toBe(1);
    expect(answerStore.drafts.q1).toEqual({ customAnswer: "old" });
    flush();
    expect(pushed).toEqual([]);

    act(() => sync.receive(environmentId, row.shared));
    expect(answerStore.drafts.q1?.customAnswer).toBe(row.answer);
    expect(pushed).toEqual(row.sent);
  });

  it.each([
    { ...question("q1"), required: false },
    { ...question("q1"), multiSelect: true, options: [{ label: "One", description: "" }] },
  ])(
    "includes restored text even when an empty answer is valid (multiSelect=$multiSelect)",
    (q) => {
      vi.useFakeTimers();
      try {
        server.answersKnown = false;
        shareAnswers();
        const { survey: current, sent } = mount(["q1"], {}, [q], "old");
        act(() => current().advance());
        expect(sent).toEqual([]);
        expect(current().composerSurvey?.actionEnabled).toBe(false);
        act(() => vi.advanceTimersByTime(5_000));
        expect(current().composerSurvey?.actionEnabled).toBe(true);
        act(() => current().advance());
        expect(sent).toEqual([{ q1: "old" }]);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([false, true])("waits for the first note after Next (go back=%s)", (back) => {
    server.answersKnown = false;
    const { sync } = shareAnswers();
    const { survey: current, sent, render } = mount(["q1", "q2"], {}, undefined, "old");
    act(() => current().advance());
    act(() => current().onChangeDraftText("fresh"));
    if (back) {
      act(() => current().composerSurvey!.onPrevious!());
      act(() => current().advance());
    }
    render("request-1:waiting");
    act(() => current().advance());
    expect(sent).toEqual([]);
    expect(current().composerSurvey?.actionEnabled).toBe(false);
    act(() => sync.receive(environmentId, sharedByPc({ customAnswer: "new" })));
    server.answersKnown = true;
    render("request-1:waiting");
    act(() => current().advance());
    expect(sent).toEqual([{ q1: "new", q2: "fresh" }]);
  });

  it("sends a replacement typed in the same tap while waiting", () => {
    server.answersKnown = false;
    shareAnswers();
    const { survey: current, sent } = restart();
    const tapped = current();
    act(() => {
      tapped.onChangeDraftText("replacement");
      tapped.advance();
    });
    expect(sent).toEqual([{ q1: "replacement" }]);
  });

  it("still waits for an earlier question when typing and tapping Send together", () => {
    server.answersKnown = false;
    shareAnswers();
    const { survey: current, sent } = mount(["q1", "q2"], {}, undefined, "old");
    act(() => current().advance());
    const tapped = current();
    act(() => {
      tapped.onChangeDraftText("replacement");
      tapped.advance();
    });
    expect(sent).toEqual([]);
    expect(answerStore.drafts.q2?.customAnswer).toBe("replacement");
  });

  it("releases Send when the user replaces the last restored note after Back", () => {
    server.answersKnown = false;
    shareAnswers();
    const { survey: current, sent } = mount(["q1", "q2"], {}, undefined, "old");
    act(() => current().advance());
    act(() => current().onChangeDraftText("second"));
    act(() => current().composerSurvey!.onPrevious!());
    act(() => current().onChangeDraftText("first"));
    act(() => current().advance());
    expect(current().composerSurvey?.actionEnabled).toBe(true);
    act(() => current().advance());
    expect(sent).toEqual([{ q1: "first", q2: "second" }]);
  });

  it("counts time spent on the first question toward the final wait", () => {
    vi.useFakeTimers();
    try {
      server.answersKnown = false;
      shareAnswers();
      const { survey: current, sent } = mount(["q1", "q2"], {}, undefined, "old");
      act(() => vi.advanceTimersByTime(4_000));
      act(() => current().advance());
      act(() => vi.advanceTimersByTime(1_000));
      act(() => current().advance());
      expect(sent).toEqual([{ q1: "old", q2: "old" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a total deadline through short connections, Next and a waiting copy", () => {
    vi.useFakeTimers();
    try {
      server.answersKnown = false;
      server.connected = false;
      shareAnswers();
      const { survey: current, sent, render } = mount(["q1", "q2"], {}, undefined, "old");
      act(() => vi.advanceTimersByTime(10_000));
      act(() => current().advance());
      server.connected = true;
      render("request-1:waiting");
      act(() => vi.advanceTimersByTime(4_000));
      server.connected = false;
      render("request-1:waiting");
      act(() => vi.advanceTimersByTime(5_999));
      expect(current().composerSurvey?.actionEnabled).toBe(false);
      act(() => vi.advanceTimersByTime(1));
      server.connected = true;
      render("request-1:waiting");
      act(() => current().advance());
      expect(sent).toEqual([{ q1: "old", q2: "old" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets Send go on once the server has not been heard for a while", () => {
    vi.useFakeTimers();
    try {
      server.answersKnown = false;
      shareAnswers();
      const { survey: current, onSubmit } = restart();
      // The server's note may arrive any moment, and a sent answer cannot be taken back.
      expect(current().composerSurvey?.actionEnabled).toBe(false);
      act(() => current().composerSurvey!.onAction());
      expect(onSubmit).not.toHaveBeenCalled();
      expect(answerStore.drafts).toEqual({});

      act(() => vi.advanceTimersByTime(5_000));
      expect(current().composerSurvey?.actionEnabled).toBe(true);
      act(() => current().composerSurvey!.onAction());
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(answerStore.drafts.q1).toEqual({ customAnswer: "old" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts the wait before Send from the connection, with a limit while there is none", () => {
    vi.useFakeTimers();
    try {
      server.answersKnown = false;
      server.connected = false;
      const { render, survey: current } = restart();
      const canSend = () => current().composerSurvey?.actionEnabled;
      const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
      const connect = (connected: boolean) => {
        server.connected = connected;
        render("request-1");
      };
      // A slow start: the time spent connecting does not count.
      wait(6_000);
      expect(canSend()).toBe(false);
      connect(true);
      wait(4_999);
      expect(canSend()).toBe(false);
      wait(1);
      expect(canSend()).toBe(true);

      // The survey already finished waiting. A reconnect cannot lock Send again.
      connect(false);
      expect(canSend()).toBe(true);
      connect(true);
      expect(canSend()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])("keeps the original deadline while hidden (connected=%s)", (connected) => {
    vi.useFakeTimers();
    try {
      server.answersKnown = false;
      server.connected = connected;
      const { survey: current } = restart();
      act(() => vi.advanceTimersByTime((connected ? 5_000 : 20_000) - 1));
      act(() => current().setHidden(true));
      act(() => vi.advanceTimersByTime(1));
      act(() => current().setHidden(false));
      expect(current().composerSurvey?.actionEnabled).toBe(true);
      act(() => current().setHidden(true));
      act(() => current().setHidden(false));
      expect(current().composerSurvey?.actionEnabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts the wait before Send from when the text shows, not from opening the screen", () => {
    vi.useFakeTimers();
    try {
      server.answersKnown = false;
      const { survey: current } = mount();
      const key = current().questionDraftKey!;
      act(() => current().setHidden(true));
      act(() => vi.advanceTimersByTime(6_000));
      act(() => store.write(key, "old"));
      act(() => current().setHidden(false));
      expect(current().composerSurvey?.actionEnabled).toBe(false);
      act(() => vi.advanceTimersByTime(5_000));
      expect(current().composerSurvey?.actionEnabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<{ name: string; saved: Record<string, string>; sharedNote: string; expected: string }>([
    { name: "no known note", saved: {}, sharedNote: "", expected: "" },
    { name: "a known note", saved: { q1: "new" }, sharedNote: "new", expected: "new" },
  ])("is not taken for typing when it loads from disk after $name", (row) => {
    store.disk.loaded = false;
    server.sharedNote = row.sharedNote;
    const { survey: current, onChangeCustomAnswer } = mount(["q1"], row.saved);
    store.disk.loaded = true;
    act(() => store.write(current().questionDraftKey!, "old"));
    expect(text()).toBe(row.expected);
    expect(onChangeCustomAnswer).not.toHaveBeenCalled();
  });
});

it("saves the first typed text even when another device wrote a note meanwhile", () => {
  const { survey: current, onChangeCustomAnswer } = mount();
  server.sharedNote = "from the PC";
  act(() => current().onChangeDraftText("Ada"));
  expect(onChangeCustomAnswer.mock.calls).toEqual([["request-1", "q1", "Ada"]]);
});

it("drops text left on a choice-only question, which nobody could delete or send", () => {
  const { survey: current, onChangeCustomAnswer } = mount(
    ["q1"],
    {},
    [{ ...question("q1"), allowCustomAnswer: false, options: [{ label: "Ada", description: "" }] }],
    "left over",
  );
  expect(store.texts.get(current().questionDraftKey!)).toBe("");
  expect(onChangeCustomAnswer).not.toHaveBeenCalled();
});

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
