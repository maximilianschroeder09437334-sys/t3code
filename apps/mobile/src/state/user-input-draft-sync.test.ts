import { USER_INPUT_NOTE_DEBOUNCE_MS } from "@t3tools/client-runtime/state/user-input-draft-sync";
import {
  userInputDraftKey,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserInputDraftsSnapshot } from "@t3tools/contracts/userInputDrafts";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { appAtomRegistry } from "./atom-registry";
import {
  setUserInputDraftCustomAnswer,
  setUserInputDraftOption,
  userInputDraftsByRequestKeyAtom,
} from "./user-input-drafts";

vi.mock("../lib/uuid", () => ({ uuidv4: () => "this-device" }));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("./entities", () => ({ useEnvironmentServerConfig: () => null }));

const { createMobileUserInputDraftSyncClient } = await import("./user-input-draft-sync");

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
