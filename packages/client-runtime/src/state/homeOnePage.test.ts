import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChecklistItem } from "@t3tools/contracts/checklist";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  deriveHomeSinceFeed,
  formatHomeContextTokens,
  groupHomeNeedsByPriority,
  homeContextLabel,
  homeContextTone,
  homeNeedsPriority,
  homeOnePageSection,
  homeStepProgress,
  homeWaitingOnSubagentTitle,
  isHomeAskMarkable,
  isHomeAskRead,
  isHomeFinishedUnseen,
  partitionHomeNeedsRead,
  resolveHomeOpenTarget,
} from "./homeOnePage.ts";
import { countHomeDashboardRows } from "./homeDashboard.ts";

const environmentId = EnvironmentId.make("home-one-page");
const thread = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    environmentId,
    projectId: ProjectId.make("project"),
    id: ThreadId.make(id),
    title: id,
    updatedAt: "2026-12-06T01:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    latestRun: null,
    homeFirstNextStep: null,
    pendingBackgroundTasks: [],
    pullRequests: [],
    ...overrides,
  }) as unknown as EnvironmentThreadShell;
const completedRun = (completedAt: string, status = "completed") => ({
  runId: "run",
  status,
  requestedAt: null,
  startedAt: null,
  completedAt,
  assistantMessageId: null,
});
const running = { status: "running" };
const idle = { status: "idle" };

describe("marking a blocked ask as read", () => {
  const blocked = (id: string, overrides: Record<string, unknown> = {}) =>
    thread(id, {
      homeFirstNextStep: "Maxi: check the fix",
      homeNeedsYou: true,
      homeAskKey: "run-1:abc",
      runtime: idle,
      ...overrides,
    });

  it("keeps the same survey read across a waiting copy, preserving the text and other scopes", () => {
    const read = (homeAskKey: string, homeAskReadKey: string) =>
      isHomeAskRead(blocked("t", { homeAskKey, homeAskReadKey, hasPendingUserInput: true }));
    expect(read("request-q:waiting:abc", "request-q:abc")).toBe(true);
    expect(read("request-q:abc", "request-q:waiting:abc")).toBe(true);
    expect(read("request-q:waiting:def", "request-q:abc")).toBe(false);
    expect(read("request-b:waiting:abc", "request-q:abc")).toBe(false);
    expect(read("run-q:waiting:abc", "run-q:abc")).toBe(false);
    expect(
      isHomeAskRead(
        blocked("t", {
          hasPendingApprovals: true,
          hasPendingUserInput: false,
          homeAskKey: "request-q:waiting:abc",
          homeAskReadKey: "request-q:abc",
        }),
      ),
    ).toBe(false);
  });

  it("is read only while the read key equals the current ask key", () => {
    expect(isHomeAskRead(blocked("t"))).toBe(false);
    expect(isHomeAskRead(blocked("t", { homeAskReadKey: "run-1:abc" }))).toBe(true);
    // The thread posted a new ask: the key changed, so the old read mark no longer applies.
    expect(
      isHomeAskRead(blocked("t", { homeAskReadKey: "run-1:abc", homeAskKey: "run-2:def" })),
    ).toBe(false);
    // Marked unread again.
    expect(isHomeAskRead(blocked("t", { homeAskReadKey: null }))).toBe(false);
  });

  it("offers every keyed ask: questions, approvals, guest requests, P2 and P3", () => {
    for (const overrides of [
      {},
      { hasPendingUserInput: true },
      { hasPendingApprovals: true },
      { pendingGuestMessageCount: 1 },
      { pendingSubagentRequest: "approval" },
      { runtime: running },
    ]) {
      const ask = blocked("t", { ...overrides, homeAskReadKey: "run-1:abc" });
      expect(isHomeAskMarkable(ask)).toBe(true);
      expect(isHomeAskRead(ask)).toBe(true);
    }
    // No ask key means the server derived none, so nothing can be read.
    expect(isHomeAskMarkable(blocked("t", { homeAskKey: null }))).toBe(false);
  });

  it("splits Needs you into unread and read rows, and the counts leave read asks out", () => {
    const rows = [
      { section: "needs" as const, projectKey: "p", thread: blocked("unread") },
      {
        section: "needs" as const,
        projectKey: "p",
        thread: blocked("read", { homeAskReadKey: "run-1:abc" }),
      },
      {
        section: "needs" as const,
        projectKey: "p",
        thread: thread("question", { hasPendingUserInput: true, homeAskReadKey: "run-1:abc" }),
      },
    ];
    const { unread, read } = partitionHomeNeedsRead(rows);
    expect(unread.map((row) => row.thread.id)).toEqual(["unread", "question"]);
    expect(read.map((row) => row.thread.id)).toEqual(["read"]);
    expect(countHomeDashboardRows(rows).needs).toBe(2);
  });

  it("groups markable asks under every priority", () => {
    const rows = [
      { thread: blocked("p2") },
      { thread: blocked("p1", { hasPendingUserInput: true }) },
      { thread: blocked("p3", { runtime: running }) },
    ];
    const groups = groupHomeNeedsByPriority(rows);
    expect(groups.map((group) => group.priority)).toEqual(["p1", "p2", "p3"]);
    expect(groups.every((group) => group.rows.every((row) => isHomeAskMarkable(row.thread)))).toBe(
      true,
    );
  });
});

describe("homeNeedsPriority", () => {
  it.each([
    ["approval", { hasPendingApprovals: true }, "p1"],
    ["question", { hasPendingUserInput: true }, "p1"],
    ["guest request", { pendingGuestMessageCount: 1 }, "p1"],
    ["subagent question", { pendingSubagentRequest: "user_input" }, "p1"],
    [
      "Maxi step 1, thread stopped",
      { homeFirstNextStep: "Maxi: check the fix", runtime: idle },
      "p2",
    ],
    ["Maxi step 1, no runtime", { homeFirstNextStep: "Maxi: check the fix" }, "p2"],
    [
      "Maxi step 1, thread still running",
      { homeFirstNextStep: "Maxi: check the fix", runtime: running },
      "p3",
    ],
    ["later Maxi step only", { homeFirstNextStep: "T3: build", homeNeedsYou: true }, "p3"],
  ] as const)("%s is %s", (_name, overrides, expected) => {
    expect(homeNeedsPriority(thread("t", overrides))).toBe(expected);
  });

  it("never treats nothing needed as a blocking step", () => {
    expect(
      homeNeedsPriority(thread("t", { homeFirstNextStep: "Maxi: nothing needed right now." })),
    ).toBe("p3");
  });

  it("groups P1 before P2 before P3 and drops empty groups", () => {
    const rows = [
      { thread: thread("late", { homeNeedsYou: true }) },
      { thread: thread("ask", { hasPendingUserInput: true }) },
      { thread: thread("late-2", { homeNeedsYou: true }) },
    ];
    const groups = groupHomeNeedsByPriority(rows);
    expect(groups.map((group) => group.priority)).toEqual(["p1", "p3"]);
    expect(groups[1]!.rows.map((row) => row.thread.id)).toEqual(["late", "late-2"]);
  });
});

describe("finished, not looked at", () => {
  it("is unseen until the thread is opened after it finished", () => {
    const base = { latestRun: completedRun("2026-12-06T02:00:00.000Z") };
    expect(isHomeFinishedUnseen(thread("a", base))).toBe(true);
    expect(
      isHomeFinishedUnseen(thread("a", { ...base, lastVisitedAt: "2026-12-06T01:59:00.000Z" })),
    ).toBe(true);
    expect(
      isHomeFinishedUnseen(thread("a", { ...base, lastVisitedAt: "2026-12-06T02:01:00.000Z" })),
    ).toBe(false);
  });

  it("lists done rows by whether they were opened, and running ones by their todo list", () => {
    const seen = thread("seen", {
      latestRun: completedRun("2026-12-06T02:00:00.000Z"),
      lastVisitedAt: "2026-12-06T03:00:00.000Z",
    });
    const unseen = thread("unseen", { latestRun: completedRun("2026-12-06T02:00:00.000Z") });
    const steps = [
      { text: "a", status: "completed" },
      { text: "b", status: "running" },
    ];
    expect(homeOnePageSection({ section: "done", thread: seen })).toBe("wrapped");
    expect(homeOnePageSection({ section: "done", thread: unseen })).toBe("finished");
    expect(homeOnePageSection({ section: "waiting", thread: unseen })).toBe("running");
    expect(homeOnePageSection({ section: "running", thread: thread("r") })).toBe("running");
    expect(
      homeOnePageSection({ section: "running", thread: thread("r", { homePlanSteps: steps }) }),
    ).toBe("progress");
    expect(
      homeOnePageSection({
        section: "running",
        thread: thread("r", { homePlanSteps: [{ text: "only", status: "running" }] }),
      }),
    ).toBe("running");
  });
});

describe("step progress and context", () => {
  it("points at the running step, else the first open one, else the last", () => {
    const of = (...statuses: Array<"pending" | "running" | "completed">) =>
      homeStepProgress(
        thread("t", { homePlanSteps: statuses.map((status, i) => ({ text: `s${i}`, status })) }),
      );
    expect(of("completed", "completed", "running", "pending")).toMatchObject({
      current: 3,
      total: 4,
    });
    expect(of("completed", "pending", "pending")).toMatchObject({ current: 2, total: 3 });
    expect(of("completed", "completed")).toMatchObject({ current: 2, total: 2 });
    expect(homeStepProgress(thread("t"))).toBeNull();
  });

  it("writes tokens as 82k and turns orange above 150k and red above 250k", () => {
    expect(formatHomeContextTokens(82_300)).toBe("82k");
    expect(formatHomeContextTokens(640)).toBe("640");
    expect(formatHomeContextTokens(1_240_000)).toBe("1.2M");
    expect([150_000, 150_001, 250_000, 250_001].map(homeContextTone)).toEqual([
      "normal",
      "warn",
      "warn",
      "critical",
    ]);
    expect(homeContextLabel(thread("t", { homeContextTokens: 164_000 }))).toEqual({
      text: "164k",
      tone: "warn",
    });
    expect(homeContextLabel(thread("t"))).toBeNull();
  });

  it("names the awaited subagent of a waiting thread", () => {
    const child = thread("child", { title: "Gradle release build" });
    const parent = thread("parent", {
      pendingBackgroundTasks: [{ kind: "subagent", awaited: true, childThreadId: child.id }],
    });
    expect(homeWaitingOnSubagentTitle(parent, [child, parent])).toBe("Gradle release build");
    expect(homeWaitingOnSubagentTitle(thread("x"), [child])).toBeNull();
  });
});

describe("resolveHomeOpenTarget", () => {
  const head = (id: string, successor: string | null, overrides: Record<string, unknown> = {}) =>
    thread(id, {
      supersededBy: successor === null ? null : { threadId: ThreadId.make(successor), at: "x" },
      ...overrides,
    });

  it("opens the thread itself when it was neither settled nor handed off", () => {
    const only = thread("only");
    expect(resolveHomeOpenTarget([only], only)).toBe(only);
  });

  it("opens the running successor of a handed-off thread, else the latest finished one", () => {
    const first = head("first", "second", { homeHandedOff: true });
    const second = head("second", "third", { latestRun: completedRun("2026-12-06T02:00:00.000Z") });
    const third = head("third", null, { latestRun: completedRun("2026-12-06T03:00:00.000Z") });
    expect(resolveHomeOpenTarget([first, second, third], first).id).toBe("third");
    const live = { ...second, runtime: running } as EnvironmentThreadShell;
    expect(resolveHomeOpenTarget([first, live, third], first).id).toBe("second");
  });

  it("follows a settled thread's chain and ignores archived or missing successors", () => {
    const settled = head("old", "next", { settledOverride: "settled" });
    const next = head("next", null, { archivedAt: "2026-12-06T00:00:00.000Z" });
    expect(resolveHomeOpenTarget([settled, next], settled)).toBe(settled);
    expect(resolveHomeOpenTarget([settled], settled)).toBe(settled);
  });

  it("stops at a cycle", () => {
    const a = head("a", "b", { homeHandedOff: true });
    const b = head("b", "a");
    expect(resolveHomeOpenTarget([a, b], a).id).toBe("b");
  });
});

describe("deriveHomeSinceFeed", () => {
  const now = "2026-12-06T04:00:00.000Z";
  const item = (id: number, overrides: Partial<ChecklistItem> = {}): ChecklistItem => ({
    id,
    parent: null,
    title: `item ${id}`,
    ws: "Home",
    project: null,
    status: "done",
    note: "",
    hidden: false,
    updated: Date.parse("2026-12-06T02:00:00.000Z") / 1000,
    ownerThreadId: null,
    ...overrides,
  });

  it("lists finished, failed, merged and checklist-done items after the mark, newest first", () => {
    const finished = thread("finished", { latestRun: completedRun("2026-12-06T02:30:00.000Z") });
    const failed = thread("failed", {
      latestRun: completedRun("2026-12-06T02:40:00.000Z", "failed"),
      runtime: { status: "failed", lastError: "signing timed out\nstack" },
    });
    const merged = thread("merged", {
      latestRun: completedRun("2026-12-06T01:50:00.000Z"),
      pullRequests: [
        {
          host: "github.com",
          repository: "a/b",
          number: 7,
          snapshot: { state: "merged", title: "fix: drafts", mergedAt: "2026-12-06T02:10:00.000Z" },
        },
      ],
    });
    const old = thread("old", { latestRun: completedRun("2026-12-06T00:30:00.000Z") });
    const feed = deriveHomeSinceFeed({
      threads: [finished, failed, merged, old],
      checklist: [{ environmentId, item: item(1, { ownerThreadId: "finished" }) }],
      seenAt: "2026-12-06T01:00:00.000Z",
      now,
    });
    expect(feed.map((entry) => [entry.kind, entry.title, entry.detail])).toEqual([
      ["failed", "failed", "failed: signing timed out"],
      ["finished", "finished", "replied"],
      ["merged", "fix: drafts", "merged"],
      ["checklist", "item 1", "checklist done"],
    ]);
    expect(feed[3]!.thread?.id).toBe("finished");
  });

  it("is empty right after mark seen and skips hidden items, running threads and settled-after ones", () => {
    const finished = thread("finished", { latestRun: completedRun("2026-12-06T02:30:00.000Z") });
    expect(deriveHomeSinceFeed({ threads: [finished], checklist: [], seenAt: now, now })).toEqual(
      [],
    );
    const settled = thread("settled", {
      latestRun: completedRun("2026-12-06T02:30:00.000Z"),
      settledOverride: "settled",
      settledAt: "2026-12-06T03:00:00.000Z",
    });
    const live = thread("live", {
      latestRun: completedRun("2026-12-06T02:30:00.000Z"),
      runtime: running,
    });
    expect(
      deriveHomeSinceFeed({
        threads: [settled, live],
        checklist: [{ environmentId, item: item(2, { hidden: true }) }],
        seenAt: "2026-12-06T01:00:00.000Z",
        now,
      }),
    ).toEqual([]);
  });

  it("lists a PR once when a handoff chain links it on every thread", () => {
    const pullRequests = [
      {
        host: "github.com",
        repository: "a/b",
        number: 7,
        snapshot: {
          state: "merged" as const,
          title: "fix: drafts",
          mergedAt: "2026-12-06T02:10:00.000Z",
        },
      },
    ];
    const chain = ["one", "two", "three"].map((id) =>
      thread(id, { latestRun: completedRun("2026-12-06T01:50:00.000Z"), pullRequests }),
    );
    const feed = deriveHomeSinceFeed({
      threads: chain,
      checklist: [],
      seenAt: "2026-12-06T01:00:00.000Z",
      now,
    });
    expect(feed.map((entry) => entry.key)).toEqual(["merged:a/b#7"]);
  });

  it("never reaches back further than a week without a mark", () => {
    const stale = thread("stale", { latestRun: completedRun("2026-11-20T02:30:00.000Z") });
    expect(deriveHomeSinceFeed({ threads: [stale], checklist: [], seenAt: null, now })).toEqual([]);
  });
});
