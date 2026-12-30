import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { WAITING_SURVEY_ID_SUFFIX } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadDetails } from "../../state/threads";
import { makeThreadFixture } from "../../test-fixtures";
import { HomeView } from "./HomeView";

import "../../index.css";

// Set VITE_T3_PROOF_DIR (a folder inside the repo, which Vite may write to) to also save a PNG.
const PROOF_DIR: string | undefined = import.meta.env.VITE_T3_PROOF_DIR;

const state = vi.hoisted(() => ({
  threads: [] as ReadonlyArray<unknown>,
  projects: [] as ReadonlyArray<unknown>,
}));
vi.mock("../ChatView", () => ({ default: () => null }));
// One environment whose shared checklist has a to-do and a recently finished item.
vi.mock("../../state/checklist", () => ({
  useChecklistSnapshots: () => [
    {
      environmentId: "environment-test",
      snapshot: {
        state: "ok",
        items: [
          checklistItem(1, { title: "Write the guide", ws: "Docs-stream", status: "todo" }),
          checklistItem(2, {
            title: "Ship the header",
            ws: "Docs-stream",
            status: "done",
            updated: Date.parse("2026-11-27T11:00:00.000Z") / 1000,
          }),
        ],
      },
    },
  ],
  setChecklistItemHidden: () => Promise.resolve(),
}));
// The real resolver over the test shells, with every environment connected.
vi.mock("../../state/threadWaits", async () => {
  const { resolveThreadWaits, threadWaitKey } =
    await import("@t3tools/client-runtime/state/thread-wait");
  const waits = () =>
    resolveThreadWaits({ threads: state.threads as never, environmentReady: () => true });
  return {
    useThreadWaits: waits,
    useThreadWait: (environmentId: never, threadId: never) =>
      waits().get(threadWaitKey(environmentId, threadId)),
  };
});
// Synchronous stubs: spreading the real state modules from an async factory hits their import
// cycles. Exports Home does not read only need to exist for the module graph to link.
vi.mock("../../state/entities", () => ({
  ...Object.fromEntries(
    [
      "useThreadRefs",
      "useEnvironmentThreadRefs",
      "useProjects",
      "useServerConfigs",
      "useThreadShells",
      "useAnyEnvironmentHiding",
      "useHiddenThreadKeys",
      "useVisibleThreadShells",
      "useAllEnvironmentShellsBootstrapped",
      "useAllEnvironmentProjectSnapshotsReady",
      "useDelegatedUnderParent",
      "useThreadShellsForProjectRefs",
      "useProject",
      "useThreadShell",
      "useQuietThreadShell",
      "useQuietThreadShells",
      "useChildThreadInputs",
      "useThreadProjection",
      "useQuietThreadProjection",
      "useThreadLastVisitedAt",
      "useThreadUpdatedAt",
      "useThreadStatus",
      "useThreadHistory",
      "resolveThreadDetailRef",
      "useThreadVisibleTurnItems",
      "useTimelineVisibleTurnItems",
      "useAssistantMessageText",
      "useQuietThreadVisibleTurnItems",
      "useThreadCheckpointSummaries",
      "readProject",
      "subscribeProject",
      "readProjects",
      "waitForProject",
      "waitForProjectRemoval",
      "readThreadTurnItems",
      "readThreadShell",
      "waitForThreadShell",
      "useEnvironmentSupportsServerBrowser",
      "readEnvironmentSupportsServerBrowser",
      "readEnvironmentServerConfigLoaded",
      "readEnvironmentSupportsAutoSettleOptOut",
      "readEnvironmentThreadRefs",
      "readThreadShells",
      "readDelegatedUnderParent",
      "selectThreadRelationshipShells",
      "useThreadRelationshipShells",
      "readEnvironmentSupportsThreadNotifications",
      "readResponseSubagents",
    ].map((name) => [name, () => undefined]),
  ),
  useProjects: () => state.projects,
  readProjects: () => state.projects,
  useVisibleThreadShells: () => state.threads,
  useThreadShells: () => state.threads,
  readThreadShells: () => state.threads,
  useQuietThreadShells: () => [],
  useDelegatedUnderParent: () => new Set(),
}));
vi.mock("../../state/environments", () => ({
  useEnvironmentProviders: () => new Map(),
  useEnvironments: () => ({ environments: [] }),
  useEnvironment: () => null,
  usePrimaryEnvironment: () => null,
  usePrimaryEnvironmentId: () => null,
  readEnvironment: () => null,
  useConnectedEnvironmentIds: () => [],
  useEnvironmentHttpBaseUrl: () => null,
  useEnvironmentIdentities: () => new Map(),
  useEnvironmentMachines: () => new Map(),
  usePullRequestsSupported: () => true,
  useRelayEnvironmentDiscovery: () => null,
}));
vi.mock("../../hooks/useThreadActions", () => ({
  ...Object.fromEntries(
    [
      "ThreadArchiveBlockedError",
      "ThreadSettlementUnsupportedError",
      "ThreadSnoozeUnsupportedError",
      "ThreadSnoozeBlockedError",
      "ThreadAutoSettleOptOutUnsupportedError",
      "ThreadPinningUnsupportedError",
      "ThreadPinReorderUnsupportedError",
      "ThreadActiveReorderUnsupportedError",
    ].map((name) => [name, class extends Error {}]),
  ),
  navigateAfterThreadDeletion: () => undefined,
  useAcknowledgeThreadWoke: () => () => undefined,
  canTurnThreadIntoProject: () => false,
  useThreadActions: () => ({ settleThread: () => Promise.resolve() }),
}));
vi.mock("../../hooks/useScratchProject", () => ({
  createScratchProjectActions: () => ({}),
  useScratchProject: () => ({ scratchEnvironmentId: () => null, openScratchProject: () => {} }),
}));
vi.mock("../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-11-27T12:00" }));
vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => () => Promise.resolve({ _tag: "Success" }),
}));

const environmentId = EnvironmentId.make("environment-test");
const checklistItem = (id: number, extra: Record<string, unknown>) => ({
  id,
  parent: null,
  title: `item ${id}`,
  ws: "A",
  project: "T3 Code",
  status: "todo",
  note: "",
  hidden: false,
  updated: 1,
  ownerThreadId: null,
  ...extra,
});
const waitStep = (title: string, threadId: string) =>
  `T3: WAIT on [${title}](https://app.t3.codes/threads/${environmentId}/${threadId})`;
const shell = (id: string, title: string, overrides: Record<string, unknown>) =>
  makeThreadFixture({
    id: ThreadId.make(id),
    title,
    runtime: null,
    updatedAt: "2026-11-27T11:30:00.000Z",
    ...overrides,
  } as never);

function setup() {
  state.projects = [
    {
      environmentId,
      id: ProjectId.make("project-test"),
      title: "T3 Code",
      displayName: "T3 Code",
      workspaceRoot: "/repo",
      archivedAt: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-27T11:00:00.000Z",
    },
  ];
  state.threads = [
    // The server flagged step 2; the stored first step is T3's.
    shell("release", "Release: review the Home layout", {
      homeFirstNextStep: "T3: push the branch",
      homeAskText: "approve the Home layout",
      homeNeedsYou: true,
      homeDashboardSection: "needs",
    }),
    shell("pipeline", "Pipeline: gate run", {
      homeFirstNextStep: waitStep("Release: review the Home layout", "release"),
      homeDashboardSection: "waiting",
    }),
    shell("docs", "Docs: guide pass", {
      homeFirstNextStep: "Maxi: nothing needed right now.",
      homeDashboardSection: "done",
    }),
    shell("mobile", "Mobile: build", {
      homeFirstNextStep: waitStep("Docs: guide pass", "docs"),
      homeDashboardSection: "waiting",
    }),
    // Servers with wait fields: the waiter's line takes the target's waitPhase.
    shell("ci", "CI: needs a decision", {
      homeDashboardSection: "needs",
      waitPhase: "needs",
      waitingOn: [],
    }),
    shell("deploy", "Deploy: rollout", {
      homeDashboardSection: "waiting",
      waitPhase: "waiting",
      waitingOn: [waitTarget("ci", "the CI decision")],
    }),
    shell("lint", "Lint: still running", {
      homeDashboardSection: "running",
      waitPhase: "working",
      waitingOn: [],
      homePlanSteps: [
        { text: "Collect rules", status: "completed" },
        { text: "Fix findings", status: "running" },
        { text: "Re-run CI", status: "pending" },
      ],
      homeContextTokens: 182_000,
    }),
    shell("bench", "Bench: compare", {
      homeDashboardSection: "waiting",
      waitPhase: "waiting",
      waitingOn: [waitTarget("lint", "the lint run")],
    }),
  ];
}

const waitTarget = (threadId: string, title: string) => ({
  source: "thread_wait",
  environmentId: null,
  threadId: ThreadId.make(threadId),
  title,
});
const lineText = (name: string, screen: { getByText: (text: string) => { element(): Element } }) =>
  screen.getByText(name).element().closest(".truncate")?.textContent ?? "";

it("lists Maxi's ask and marks only waits whose target needs Maxi", async () => {
  setup();
  await page.viewport(1280, 800);
  await using screen = await render(<HomeView />);

  await expect.element(screen.getByText("approve the Home layout")).toBeVisible();
  const needsTarget = screen.getByRole("link", { name: "Release: review the Home layout" });
  await expect.element(needsTarget).toHaveAttribute("href", "/environment-test/release");
  expect(needsTarget.element().parentElement?.textContent).toContain("needs you");

  const quietTarget = screen.getByRole("link", { name: "Docs: guide pass" });
  await expect.element(quietTarget).toHaveAttribute("href", "/environment-test/docs");
  expect(quietTarget.element().parentElement?.textContent).not.toContain("needs you");

  await expect.element(screen.getByText("the CI decision")).toBeVisible();
  expect(lineText("the CI decision", screen)).toMatch(/^Waiting on .*needs you/u);
  expect(lineText("the lint run", screen)).toMatch(/^Waiting on /u);
  expect(lineText("the lint run", screen)).not.toContain("needs you");

  await expect.element(screen.getByText("P3 · When you have time")).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: /Features in progress/u }))
    .toBeVisible();
  await expect.element(screen.getByText("182k")).toHaveClass("text-warning-foreground");

  if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/3.1-home-needs-you-1280x800.png` });
});

it("shows a step name on hover and colours done, current and pending steps", async () => {
  setup();
  await page.viewport(1280, 800);
  await using screen = await render(<HomeView />);

  const done = screen.getByRole("listitem", { name: "Step 1: Collect rules" });
  await expect.element(done).toHaveAttribute("data-step-state", "done");
  await expect
    .element(screen.getByRole("listitem", { name: "Step 2: Fix findings" }))
    .toHaveAttribute("data-step-state", "now");
  await expect
    .element(screen.getByRole("listitem", { name: "Step 3: Re-run CI" }))
    .toHaveAttribute("data-step-state", "pending");
  await screen.getByRole("listitem", { name: "Step 3: Re-run CI" }).hover();
  await expect.element(page.getByText("3. Re-run CI")).toBeVisible();
});

it("regroups the checklist popover by workstream", async () => {
  localStorage.clear();
  setup();
  await page.viewport(1280, 800);
  await using screen = await render(<HomeView />);

  await screen.getByRole("button", { name: /^Checklist/u }).click();
  await expect.element(page.getByText("Nothing is running or waiting on you.")).toBeVisible();
  await page.getByRole("button", { name: "By workstream" }).click();
  await expect.element(page.getByRole("button", { name: /Docs-stream/u })).toBeVisible();
});

function setupPhoneCards() {
  setup();
  state.threads = [
    ...state.threads,
    // Running, and also running a target: its row has a wait-target Open and the card's own Open.
    shell("pack", "Pack: build the nightly", {
      homeDashboardSection: "running",
      waitPhase: "working",
      waitingOn: [waitTarget("shard", "the unit shards")],
    }),
    shell("shard", "Shard: unit tests", { homeDashboardSection: "running", waitPhase: "working" }),
  ];
}

const cardOf = (element: Element) => element.closest<HTMLElement>("[data-home-item]")!;
const rectOf = (element: Element) => element.getBoundingClientRect();
const buttonsIn = (root: Element) => [...root.querySelectorAll<HTMLElement>("button")];
const openButtons = (root: Element) =>
  buttonsIn(root).filter((button) => button.textContent?.trim() === "Open");
const screenshotCard = async (element: HTMLElement, file: string) => {
  if (PROOF_DIR) await page.elementLocator(element).screenshot({ path: `${PROOF_DIR}/${file}` });
};

it.each([
  ["phone", 390, 844],
  ["desktop", 1440, 900],
])("lays out the Home cards for %s", async (name, width, height) => {
  const phone = width < 640;
  setupPhoneCards();
  await page.viewport(width, height);
  await using screen = await render(<HomeView />);

  // Ask card: the question keeps the card's width; Open, Settle, Snooze go in one row below it on a phone
  // and stay in one line at the right on a desktop.
  const ask = cardOf(await screen.getByText("approve the Home layout").element());
  const question = screen.getByText("approve the Home layout").element();
  const actions = ask.querySelector<HTMLElement>("[data-home-actions]")!;
  const askButtons = buttonsIn(actions);
  expect(askButtons.map((button) => button.textContent?.trim())).toEqual([
    "Open",
    "Settle",
    "Snooze",
  ]);
  const askBox = rectOf(ask);
  const questionBox = rectOf(question);
  const actionsBox = rectOf(actions);
  expect(new Set(askButtons.map((button) => Math.round(rectOf(button).top))).size).toBe(1);
  if (phone) {
    expect(askBox.width).toBeLessThan(390);
    // Text spans the card's inner width, actions sit on their own row beneath it.
    expect(questionBox.width).toBeGreaterThan(askBox.width - 40);
    expect(actionsBox.top).toBeGreaterThanOrEqual(questionBox.bottom - 1);
    expect(actionsBox.width).toBeGreaterThan(askBox.width - 40);
    for (const button of askButtons) expect(rectOf(button).height).toBeGreaterThanOrEqual(24);
  } else {
    // One line: the group is to the right of the text, vertically alongside it.
    expect(actionsBox.left).toBeGreaterThan(questionBox.right);
    expect(actionsBox.top).toBeLessThan(questionBox.bottom);
    expect(actionsBox.right).toBeLessThanOrEqual(askBox.right);
  }
  await screenshotCard(ask, `ask-card-${name}.png`);

  // Settle card (done): Open, Settle, Snooze together in one row.
  const doneCard = cardOf(screen.getByRole("button", { name: "Settle" }).first().element());
  const doneActions = doneCard.querySelector<HTMLElement>("[data-home-actions]")!;
  const doneButtons = buttonsIn(doneActions);
  expect(doneButtons.map((button) => button.textContent?.trim())).toEqual([
    "Open",
    "Settle",
    "Snooze",
  ]);
  expect(new Set(doneButtons.map((button) => Math.round(rectOf(button).top))).size).toBe(1);
  if (phone) {
    expect(rectOf(doneActions).width).toBeGreaterThan(rectOf(doneCard).width - 60);
  }
  await screenshotCard(doneCard, `settle-card-${name}.png`);

  // Running card that also runs a target: one plain Open (the card's own); the target's reads
  // "Open thread" and still names the target for assistive tech.
  const running = cardOf(screen.getByText("Pack: build the nightly").element());
  expect(openButtons(running)).toHaveLength(1);
  const targetButton = buttonsIn(running).find((button) => button.textContent === "Open thread")!;
  expect(targetButton).toBeDefined();
  expect(targetButton.getAttribute("aria-label")).toBe("Open thread the unit shards");
  if (phone) {
    // The waited-on line gets the card's width, so the target's name is not cut to "thread…".
    const line = screen.getByText("Also running", { exact: false }).first().element();
    expect(rectOf(line.closest("span.flex")!).width).toBeGreaterThan(rectOf(running).width - 60);
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    expect(rectOf(running).right).toBeLessThanOrEqual(390);
  }
  await screenshotCard(running, `running-card-${name}.png`);

  // Header: Home, the Checklist pill and the three icon buttons all fit; phone taps are 40px.
  const header = screen.container.querySelector<HTMLElement>("header")!;
  expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth);
  const headerButtons = buttonsIn(header);
  expect(headerButtons.map((button) => button.getAttribute("aria-label"))).toEqual([
    "Checklist, 1 open",
    "Pull requests",
    "Usage",
    "Settings",
  ]);
  for (const button of headerButtons) {
    const box = rectOf(button);
    expect(box.right).toBeLessThanOrEqual(width);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.height).toBeGreaterThanOrEqual(phone ? 40 : 28);
    if (button.getAttribute("aria-label") !== "Checklist, 1 open") {
      expect(box.width).toBeGreaterThanOrEqual(phone ? 40 : 28);
    }
  }
  const title = screen.getByText("Home", { exact: true }).first().element();
  expect(rectOf(title).right).toBeLessThan(rectOf(headerButtons[0]!).left);
  await screenshotCard(header, `header-${name}.png`);

  if (PROOF_DIR) await page.screenshot({ path: `${PROOF_DIR}/home-cards-${name}.png` });
});

const approvalRequest = (
  id: string,
  detail: string,
): PendingThreadRequests["approvals"][number] => ({
  requestId: RuntimeRequestId.make(id),
  requestKind: "command",
  createdAt: "2026-11-27T11:00:00.000Z",
  detail,
  responseCapability: "live",
});
const questionRequest = (
  id: string,
  text: string,
): PendingThreadRequests["userInputs"][number] => ({
  requestId: RuntimeRequestId.make(id),
  createdAt: "2026-11-27T11:00:00.000Z",
  // Same question id in every request: a typed answer must not carry over.
  questions: [
    { id: "question", header: "Question", question: text, options: [], multiSelect: false },
  ],
  responseCapability: "live",
  dismissible: false,
});

/** Home with one ask card whose open requests the test sets. */
async function renderAskCard(initial: PendingThreadRequests, guest = false) {
  setup();
  state.threads = state.threads.slice(0, 1);
  if (guest)
    state.threads = [
      {
        ...(state.threads[0] as object),
        homeAskKey: "guest-1:abc",
        homeAskText: "Guest is waiting",
      },
    ];
  await page.viewport(1280, 800);
  const requests = Atom.make<PendingThreadRequests | null>(initial);
  const spy = vi.spyOn(environmentThreadDetails, "pendingRequestsAtom").mockReturnValue(requests);
  const screen = await render(
    <AppAtomRegistryProvider>
      <HomeView />
    </AppAtomRegistryProvider>,
  );
  return {
    screen,
    setRequests: (next: PendingThreadRequests) => act(() => appAtomRegistry.set(requests, next)),
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      spy.mockRestore();
    },
  };
}

it("restores a guest on the mounted card after the approval clears", async () => {
  const approval = approvalRequest("a", "Allow command");
  await using card = await renderAskCard({ approvals: [approval], userInputs: [] }, true);
  const { screen } = card;

  await screen.getByRole("button", { name: "Reject" }).click();
  await screen.getByRole("textbox", { name: "Rejection reason (optional)" }).fill("too risky");
  await screen.getByRole("button", { name: "Send rejection" }).click();
  // Still first until the thread takes the answer.
  await expect.element(screen.getByText("Sent to thread")).toBeVisible();
  await card.setRequests({ approvals: [], userInputs: [] });
  await expect.element(screen.getByText("Guest is waiting")).toBeVisible();
  await expect.element(screen.getByText("Sent to thread")).not.toBeInTheDocument();
});

it("shows the next approval once the first one is answered", async () => {
  const first = approvalRequest("approval-1", "Run the first command");
  const second = approvalRequest("approval-2", "Run the second command");
  await using card = await renderAskCard({ approvals: [first, second], userInputs: [] });
  const { screen } = card;

  await screen.getByRole("button", { name: "Reject" }).click();
  await screen.getByRole("textbox", { name: "Rejection reason (optional)" }).fill("too risky");
  await screen.getByRole("button", { name: "Send rejection" }).click();
  // Still first until the thread takes the answer.
  await expect.element(screen.getByText("Sent to thread")).toBeVisible();

  await card.setRequests({ approvals: [second], userInputs: [] });
  await expect
    .element(screen.getByRole("heading", { name: "Run the second command" }))
    .toBeVisible();
  await expect.element(screen.getByText("Sent to thread")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("textbox", { name: "Rejection reason (optional)" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Approve" }).click();
  await expect.element(screen.getByText("Sent to thread")).toBeVisible();

  // The note stays when nothing is open any more.
  await card.setRequests({ approvals: [], userInputs: [] });
  await expect.element(screen.getByText("Sent to thread")).toBeVisible();
});

it("shows a question that follows an answered approval, without an earlier typed answer", async () => {
  const approval = approvalRequest("approval-1", "Run the command");
  const firstQuestion = questionRequest("question-1", "Which name?");
  const secondQuestion = questionRequest("question-2", "Which colour?");
  await using card = await renderAskCard({
    approvals: [approval],
    userInputs: [firstQuestion, secondQuestion],
  });
  const { screen } = card;

  await screen.getByRole("button", { name: "Approve" }).click();
  await expect.element(screen.getByText("Sent to thread")).toBeVisible();

  await card.setRequests({ approvals: [], userInputs: [firstQuestion, secondQuestion] });
  await expect.element(screen.getByText("Which name?")).toBeVisible();
  await screen.getByRole("button", { name: "Other…" }).click();
  const answer = screen.getByRole("textbox", { name: "Other answer for Which name?" });
  await answer.fill("Ada");

  // An approval that arrives meanwhile goes first; the half-typed answer survives it.
  await card.setRequests({
    approvals: [approvalRequest("approval-2", "Run another command")],
    userInputs: [firstQuestion, secondQuestion],
  });
  await screen.getByRole("button", { name: "Approve" }).click();
  await card.setRequests({ approvals: [], userInputs: [firstQuestion, secondQuestion] });
  await expect.element(answer).toHaveValue("Ada");
  await screen.getByRole("button", { name: "Send answer" }).click();
  await expect.element(screen.getByText("Sent to thread")).toBeVisible();

  await card.setRequests({ approvals: [], userInputs: [secondQuestion] });
  await expect.element(screen.getByText("Which colour?")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).not.toBeInTheDocument();
});

it("keeps a half-written answer when a normal message turns its survey into a waiting one", async () => {
  const survey = (id: string) => ({
    ...questionRequest(id, "Which name?"),
    questions: [
      {
        id: "colour",
        header: "Colour",
        question: "Which colour?",
        options: [
          { label: "Red", description: "" },
          { label: "Blue", description: "" },
        ],
        multiSelect: false,
      },
      { id: "name", header: "Name", question: "Which name?", options: [], multiSelect: false },
    ],
  });
  await using card = await renderAskCard({ approvals: [], userInputs: [survey("survey-1")] });
  const { screen } = card;
  const blue = screen.getByRole("button", { name: "Blue" });
  const name = screen.getByRole("textbox", { name: "Other answer for Which name?" });

  await blue.click();
  await screen.getByRole("button", { name: "Other…" }).last().click();
  await name.fill("Ada");

  // The server keeps the same open survey under its waiting id.
  await card.setRequests({
    approvals: [],
    userInputs: [survey(`survey-1${WAITING_SURVEY_ID_SUFFIX}`)],
  });
  await expect.element(name).toHaveValue("Ada");
  await expect.element(blue).toHaveAttribute("aria-pressed", "true");

  // A new survey starts empty, also with the same question ids.
  await card.setRequests({ approvals: [], userInputs: [survey("survey-2")] });
  await expect.element(name).not.toBeInTheDocument();
  await expect.element(blue).toHaveAttribute("aria-pressed", "false");
});

// Last: Mark seen is stored in localStorage and would empty the feed for any later test.
it("empties Since you last checked on Mark seen without touching threads", async () => {
  localStorage.clear();
  setup();
  await page.viewport(1280, 800);
  await using screen = await render(<HomeView />);

  await expect.element(screen.getByRole("button", { name: /Ship the header/u })).toBeVisible();
  await screen.getByRole("button", { name: "Mark seen" }).click();
  await expect.element(screen.getByText(/Nothing new since/u)).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: /Needs you/u })).toBeVisible();
});
