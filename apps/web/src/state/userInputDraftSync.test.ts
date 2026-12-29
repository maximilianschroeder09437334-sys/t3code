import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserInputDraftsSnapshot } from "@t3tools/contracts/userInputDrafts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { usePendingUserInputAnswers } from "../questionAttachments";
import { createWebUserInputDraftSyncClient, unsentEditStorage } from "./userInputDraftSync";

const environmentId = "env-1" as EnvironmentId;
const threadId = "thread-1" as ThreadId;
const requestId = "request-1";
const requestKey = userInputDraftKey(environmentId, threadId, requestId);
const target = { environmentId, threadId, requestId, questionId: "scope" };

const remoteSnapshot = (answer: object): UserInputDraftsSnapshot => ({
  drafts: [
    {
      threadId,
      requestId,
      updatedAt: "2026-12-05T10:00:00.000Z",
      questions: {
        scope: { answer, sourceId: "phone", updatedAt: "2026-12-05T10:00:00.000Z" },
      },
    },
  ],
});

function setup() {
  const pushed: unknown[] = [];
  const { sync } = createWebUserInputDraftSyncClient({
    push: async (_target, answer) => void pushed.push(answer),
    schedule: () => () => {},
  });
  sync.setEnabled(environmentId, true);
  return { sync, pushed };
}

beforeEach(() => usePendingUserInputAnswers.setState({}, true));

it("shows the phone's pick and note in the composer's answer store", () => {
  const { sync } = setup();
  sync.receive(
    environmentId,
    remoteSnapshot({ selectedOptionValues: ["Wide"], customAnswer: "from phone" }),
  );
  expect(usePendingUserInputAnswers.getState()[requestKey]?.scope).toEqual({
    selectedOptionValues: ["Wide"],
    customAnswer: "from phone",
  });
});

it("keeps the answer being typed when the phone edits the same question", () => {
  const { sync } = setup();
  usePendingUserInputAnswers.setState({ [requestKey]: { scope: { customAnswer: "typing" } } });
  sync.setFocused(target, true);
  sync.receive(environmentId, remoteSnapshot({ customAnswer: "from phone" }));
  expect(usePendingUserInputAnswers.getState()[requestKey]?.scope?.customAnswer).toBe("typing");
  sync.setFocused(target, false);
  expect(usePendingUserInputAnswers.getState()[requestKey]?.scope?.customAnswer).toBe("from phone");
});

it("sends an option tap made here", () => {
  const { sync, pushed } = setup();
  sync.localEdit(target, { selectedOptionValues: ["Narrow"] }, "option");
  expect(pushed).toEqual([{ selectedOptionValues: ["Narrow"] }]);
});

afterEach(() => vi.unstubAllGlobals());

it.each([
  { place: "a browser tab", expected: "session" },
  { place: "an installed app", displayMode: true, expected: "local" },
  { place: "an iPhone home screen app", iosStandalone: true, expected: "local" },
  { place: "the desktop app", desktopBridge: {}, expected: "local" },
])("keeps unsent edits in $expected storage in $place", (client) => {
  vi.stubGlobal("window", {
    localStorage: "local",
    sessionStorage: "session",
    matchMedia: () => ({ matches: client.displayMode === true }),
    desktopBridge: client.desktopBridge,
  });
  vi.stubGlobal("navigator", client.iosStandalone ? { standalone: true } : {});
  expect(unsentEditStorage()).toBe(client.expected);
});
