import { RegistryContext } from "@effect/atom-react";
import { USER_INPUT_NOTE_DEBOUNCE_MS } from "@t3tools/client-runtime/state/user-input-draft-sync";
import {
  userInputDraftKey,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserInputDraftsSnapshot } from "@t3tools/contracts/userInputDrafts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { appAtomRegistry } from "./atom-registry";
import {
  setUserInputDraftCustomAnswer,
  setUserInputDraftOption,
  userInputDraftsByRequestKeyAtom,
} from "./user-input-drafts";

vi.mock("../lib/uuid", () => ({ uuidv4: () => "this-device" }));
/** The connection's state and the server's answer stream, for the hook test at the end. */
const link = vi.hoisted(() => ({ phase: "connected", answers: null as unknown }));
vi.mock("../connection/runtime", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const answers = Atom.make(AsyncResult.initial()).pipe(Atom.keepAlive);
  link.answers = answers;
  return { connectionAtomRuntime: { atom: () => Atom.make((get) => get(answers)) } };
});
vi.mock("./entities", () => ({
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { userInputDraftSync: true } },
  }),
}));
vi.mock("./presentation", () => ({
  useEnvironmentConnection: () => ({ connection: { phase: link.phase } }),
}));

const {
  createMobileUserInputDraftSyncClient,
  useUserInputDraftAnswersKnown,
  useUserInputDraftSyncMount,
} = await import("./user-input-draft-sync");

const environmentId = "env-1" as EnvironmentId;
const threadId = "thread-1" as ThreadId;
const requestId = "request-1" as RuntimeRequestId;
const requestKey = userInputDraftKey(environmentId, threadId, requestId);
const target = { environmentId, threadId, requestId, questionId: "scope" };
const question = {
  id: "scope",
  header: "Scope",
  question: "How wide?",
  options: [{ label: "Narrow" }, { label: "Wide" }],
  multiSelect: false,
} as unknown as ThreadUserInputQuestion;

const phoneSnapshot = (answer: object): UserInputDraftsSnapshot => ({
  drafts: [
    {
      threadId,
      requestId,
      updatedAt: "2026-12-05T10:00:00.000Z",
      questions: {
        scope: { answer, sourceId: "desktop", updatedAt: "2026-12-05T10:00:00.000Z" },
      },
    },
  ],
});

function setup() {
  const pushed: unknown[] = [];
  const timers: Array<() => void> = [];
  const { sync } = createMobileUserInputDraftSyncClient({
    push: async (_target, answer) => void pushed.push(answer),
    schedule: (run) => {
      timers.push(run);
      return () => void timers.splice(timers.indexOf(run), 1);
    },
  });
  sync.setEnabled(environmentId, true);
  return { sync, pushed, timers };
}

const localDraft = () => appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[requestKey];

beforeEach(() => appAtomRegistry.set(userInputDraftsByRequestKeyAtom, {}));

it("shows the desktop's pick on the phone's shared draft atom", () => {
  const { sync } = setup();
  sync.receive(environmentId, phoneSnapshot({ selectedOptionValues: ["Wide"] }));
  expect(localDraft()?.scope).toEqual({ selectedOptionValues: ["Wide"] });
});

it("sends a pick made on the phone and then keeps its note out of the debounce", () => {
  const { sync, pushed, timers } = setup();
  setUserInputDraftOption(requestKey, question, "Narrow");
  sync.localEdit(target, localDraft()!.scope!, "option");
  expect(pushed).toEqual([{ customAnswer: "", selectedOptionValues: ["Narrow"] }]);

  setUserInputDraftCustomAnswer(requestKey, question, "also this");
  sync.localEdit(target, localDraft()!.scope!, "note");
  expect(pushed).toHaveLength(1);
  expect(timers).toHaveLength(1);
  expect(USER_INPUT_NOTE_DEBOUNCE_MS).toBe(300);
  timers[0]!();
  expect(pushed[1]).toEqual({ customAnswer: "also this", selectedOptionValues: ["Narrow"] });
});

it("keeps the note being typed on the phone when the desktop edits meanwhile", () => {
  const { sync } = setup();
  setUserInputDraftCustomAnswer(requestKey, question, "typing on phone");
  sync.setFocused(target, true);
  sync.receive(environmentId, phoneSnapshot({ customAnswer: "typed on desktop" }));
  expect(localDraft()?.scope?.customAnswer).toBe("typing on phone");
});

it("does not take answers from before a lost connection for the server's current ones", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let known: boolean | undefined;
  function Probe() {
    useUserInputDraftSyncMount(environmentId);
    const value = useUserInputDraftAnswersKnown(environmentId);
    useEffect(() => {
      known = value;
    });
    return null;
  }
  let root = createRoot(document.createElement("div"));
  const render = (phase: string) => {
    link.phase = phase;
    act(() =>
      root.render(
        createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe)),
      ),
    );
  };
  const arrive = (value: UserInputDraftsSnapshot = { drafts: [] }) => {
    const answers = link.answers as Atom.Writable<
      AsyncResult.AsyncResult<UserInputDraftsSnapshot, never>
    >;
    act(() => appAtomRegistry.set(answers, AsyncResult.success(value, { waiting: true })));
  };

  render("connected");
  expect(known).toBe(false);
  const first = phoneSnapshot({ customAnswer: "from desktop" });
  arrive(first);
  expect(known).toBe(true);
  expect(localDraft()?.scope?.customAnswer).toBe("from desktop");

  render("reconnecting");
  // Refresh can rewrap the last value without a new server emission.
  arrive(first);
  expect(known).toBe(false);
  // The server can legitimately repeat the same content on the new connection.
  arrive(phoneSnapshot({ customAnswer: "from desktop" }));
  expect(known).toBe(true);
  render("connected");
  render("reconnecting");
  expect(known).toBe(false);
  // Opening another screen meanwhile still shows the last answers received.
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  render("reconnecting");
  expect(known).toBe(false);

  render("connected");
  expect(known).toBe(false);
  // Opening a second card must not turn a cached snapshot into a new answer.
  const second = createRoot(document.createElement("div"));
  act(() =>
    second.render(
      createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe)),
    ),
  );
  expect(known).toBe(false);
  act(() => second.unmount());
  arrive();
  expect(known).toBe(true);

  // The answers can be there a moment before the connection shows as up.
  render("reconnecting");
  arrive();
  render("connected");
  expect(known).toBe(true);
  // Home and the thread can overlap. Closing either must leave the other ready.
  const home = createRoot(document.createElement("div"));
  act(() =>
    home.render(
      createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe)),
    ),
  );
  act(() => home.unmount());
  render("connected");
  expect(known).toBe(true);

  // No observer saw the disconnect. A cached value on remount is not a fresh emission.
  act(() => root.unmount());
  root = createRoot(document.createElement("div"));
  render("connected");
  expect(known).toBe(false);
  arrive();
  expect(known).toBe(true);
  act(() => root.unmount());
});
