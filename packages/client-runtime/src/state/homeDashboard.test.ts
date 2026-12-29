import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { threadKey } from "./entities.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import {
  countHomeDashboardRows,
  deriveHomeDashboardRows,
  deriveHomeParkedThreads,
  formatHomeParkedTime,
  HOME_SETTLED_PAGE_SIZE,
  filterHomeDashboardRows,
  homeChainEntryLabel,
  homeChainToggleLabel,
  homeCountSegments,
  homeSettledTotal,
} from "./homeDashboard.ts";

const rows = [
  { id: "need-a", section: "needs", projectKey: "a" },
  { id: "done-a", section: "done", projectKey: "a" },
  { id: "run-b", section: "running", projectKey: "b" },
] as const;
const environmentId = EnvironmentId.make("home-test");
const projectId = ProjectId.make("project-home");
const project = {
  environmentId,
  id: projectId,
  title: "Home project",
  archivedAt: null,
} as EnvironmentProject;
const thread = (id: string, overrides: Record<string, unknown> = {}) =>
  ({
    environmentId,
    projectId,
    id: ThreadId.make(id),
    title: id,
    updatedAt: "2026-11-21T10:00:00.000Z",
    latestUserMessageAt: null,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    blockedOnThreadWait: false,
    homeFirstNextStep: null,
    pendingBackgroundTasks: [],
    lineage: {
      rootThreadId: ThreadId.make(id),
      parentThreadId: null,
      relationshipToParent: null,
      sideChat: false,
    },
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

describe("Home dashboard helpers", () => {
  it("counts each section and naturally leaves empty sections at zero", () => {
    expect(countHomeDashboardRows(rows)).toEqual({
      needs: 1,
      waiting: 0,
      done: 1,
      wrapped: 0,
      running: 1,
    });
    expect(countHomeDashboardRows([])).toEqual({
      needs: 0,
      waiting: 0,
      done: 0,
      wrapped: 0,
      running: 0,
    });
  });

  it("counts a reply already read as wrapped up, not new", () => {
    const finished = { completedAt: "2026-12-06T01:00:00.000Z" };
    const unread = { lastVisitedAt: null, latestRun: finished, updatedAt: finished.completedAt };
    const read = { ...unread, lastVisitedAt: "2026-12-06T02:00:00.000Z" };
    expect(
      countHomeDashboardRows([
        { section: "done", projectKey: "p", thread: unread as never },
        { section: "done", projectKey: "p", thread: read as never },
      ]),
    ).toEqual({ needs: 0, waiting: 0, done: 1, wrapped: 1, running: 0 });
  });

  it("hides zero counts from the pinned Home row", () => {
    expect(homeCountSegments({ needs: 0, waiting: 0, done: 14, wrapped: 0, running: 1 })).toEqual([
      { section: "done", text: "14 new" },
      { section: "running", text: "1 running" },
    ]);
    expect(homeCountSegments({ needs: 0, waiting: 0, done: 0, wrapped: 0, running: 0 })).toEqual(
      [],
    );
  });

  it("filters by section and project together", () => {
    expect(filterHomeDashboardRows(rows, "needs", "a").map((row) => row.id)).toEqual(["need-a"]);
    expect(filterHomeDashboardRows(rows, "all", "b").map((row) => row.id)).toEqual(["run-b"]);
    expect(filterHomeDashboardRows(rows, "done", "all").map((row) => row.id)).toEqual(["done-a"]);
  });

  it("derives only top-level, active and unsnoozed rows with shared status grouping", () => {
    const active = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [
        thread("need", { hasPendingUserInput: true }),
        thread("running", { runtime: { status: "running" } }),
        thread("settled", { settledOverride: "settled" }),
        thread("snoozed", { snoozedUntil: "2026-11-22T00:00:00.000Z" }),
        thread("subagent", {
          lineage: {
            rootThreadId: ThreadId.make("subagent"),
            parentThreadId: ThreadId.make("parent"),
            relationshipToParent: "subagent",
          },
        }),
      ],
    });
    expect(active.map((row) => [row.thread.id, row.section, row.projectName])).toEqual([
      ["need", "needs", "Home project"],
      ["running", "running", "Home project"],
    ]);
  });

  it("recounts waits when only a waiter changed since the saved snapshot", () => {
    const target = thread("target", { homeWaitingCount: 0 });
    const waiting = thread("waiting", {
      homeDashboardSection: "waiting",
      homeWaitingOn: { title: target.title, environmentId, threadId: target.id },
    });
    const count = (threads: ReadonlyArray<EnvironmentThreadShell>) =>
      deriveHomeDashboardRows({
        projects: [project],
        now: "2026-11-21T12:00:00.000Z",
        threads,
      }).find((row) => row.thread.id === target.id)?.waitingCount;
    expect(count([target, waiting])).toBe(1);
    expect(count([{ ...target, homeWaitingCount: 1 }])).toBe(0);
  });

  it("counts a remote waiter only for the target environment despite a saved zero", () => {
    const remote = EnvironmentId.make("remote");
    const target = thread("target", { homeWaitingCount: 0 });
    const rows = deriveHomeDashboardRows({
      projects: [project, { ...project, environmentId: remote }],
      now: "2026-11-21T12:00:00.000Z",
      threads: [
        target,
        { ...target, environmentId: remote },
        thread("waiting", {
          environmentId: remote,
          homeDashboardSection: "waiting",
          homeWaitingOn: { title: target.title, environmentId, threadId: target.id },
        }),
      ],
    });
    const targets = rows.filter((row) => row.thread.id === target.id);
    expect(targets.map(({ thread, waitingCount }) => [thread.environmentId, waitingCount])).toEqual(
      expect.arrayContaining([
        [environmentId, 1],
        [remote, 0],
      ]),
    );
  });

  it("groups completed Maxi actions and report waits, and links waiting counts to the target", () => {
    const needs = thread("needs", { homeFirstNextStep: "Maxi: Review this result" });
    const waiting = thread("waiting", {
      homeFirstNextStep:
        "T3: WAIT on [Review this result](https://app.t3.codes/threads/home-test/needs)",
    });
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [needs, waiting],
    });
    expect(rows.map((row) => row.section)).toEqual(["needs", "waiting"]);
    expect(rows[0]).toMatchObject({ waitingCount: 1 });
    expect(rows[1]).toMatchObject({
      waitingOn: { title: "Review this result", environmentId: "home-test", threadId: "needs" },
      waitingThread: needs,
      waitingOnNeedsYou: true,
    });
  });

  it.each([
    // The server flags a later Maxi step through the section; the first step is T3's.
    [
      "a server-flagged step-2 ask",
      { homeFirstNextStep: "T3: push", homeDashboardSection: "needs" as const },
      true,
    ],
    ["a nothing-needed report", { homeFirstNextStep: "Maxi: nothing needed right now." }, false],
  ])("flags a waited-on target only when its section needs Maxi: %s", (_name, target, needsYou) => {
    const waitedOn = thread("target", target);
    const waiting = thread("waiting", {
      homeFirstNextStep: "T3: WAIT on [Target](https://app.t3.codes/threads/home-test/target)",
    });
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [waitedOn, waiting],
    });
    expect(rows.find((row) => row.thread.id === waiting.id)).toMatchObject({
      section: "waiting",
      waitingThread: waitedOn,
      waitingOnNeedsYou: needsYou,
    });
  });

  it.each([
    ["a nothing-needed report", {}, "wrapped"],
    ["a T3 first step", { homeFirstNextStep: "T3: push the branch" }, "done"],
    ["a Maxi ask", { homeFirstNextStep: "Maxi: do X" }, "needs"],
    [
      "a pending subagent",
      {
        pendingBackgroundTasks: [{ kind: "subagent", awaited: false, childThreadId: "child" }],
      },
      "done",
    ],
    ["a superseded thread", { supersededBy: { threadId: "gone", at: "x" } }, "done"],
    ["an old shell without the field", { homeFirstNextStep: undefined }, "done"],
  ])("wraps up a done thread only with nothing left: %s", (_name, overrides, section) => {
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [
        thread("done", { homeFirstNextStep: "Maxi: nothing needed right now.", ...overrides }),
      ],
    });
    expect(rows[0]?.section).toBe(section);
  });

  it("counts wrapped-up rows apart from new replies", () => {
    const counts = countHomeDashboardRows([
      { section: "wrapped", projectKey: "a" },
      { section: "done", projectKey: "a" },
    ]);
    expect(counts).toMatchObject({ done: 1, wrapped: 1 });
    expect(homeCountSegments(counts).map((segment) => segment.text)).toEqual([
      "1 new",
      "1 wrapped up",
    ]);
  });

  const superseded = (successor: string) => ({
    supersededBy: { threadId: ThreadId.make(successor), at: "2026-11-21T11:00:00.000Z" },
  });

  it("folds a running superseded thread under its successor and leaves it uncounted", () => {
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [
        thread("p", { runtime: { status: "running" }, ...superseded("s") }),
        thread("s", { runtime: { status: "running" } }),
      ],
    });
    expect(rows.map((row) => row.thread.id)).toEqual(["s"]);
    expect(rows[0]?.predecessors.map((p) => [p.id, p.runtime?.status])).toEqual([["p", "running"]]);
    expect(countHomeDashboardRows(rows)).toMatchObject({ running: 1 });
  });

  it("puts a chain of supersessions under the newest thread, deduped with settled ones", () => {
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [
        thread("ws: p0", {
          settledOverride: "settled",
          updatedAt: "2026-11-21T08:00:00.000Z",
          ...superseded("ws: p1"),
        }),
        thread("ws: p1", { updatedAt: "2026-11-21T09:00:00.000Z", ...superseded("ws: s") }),
        thread("ws: s", { updatedAt: "2026-11-21T10:00:00.000Z" }),
      ],
    });
    expect(rows.map((row) => row.thread.id)).toEqual(["ws: s"]);
    expect(rows[0]?.predecessors.map((p) => p.id)).toEqual(["ws: p1", "ws: p0"]);
  });

  it.each([
    ["missing", []],
    ["archived", [thread("s", { archivedAt: "2026-11-21T11:00:00.000Z" })]],
    ["deleted", [thread("s", { deletedAt: "2026-11-21T11:00:00.000Z" })]],
  ])("shows a superseded thread normally when its successor is %s", (_name, others) => {
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [thread("p", superseded("s")), ...others],
    });
    expect(rows.map((row) => row.thread.id)).toEqual(["p"]);
  });

  it.each([
    ["settled", { settledOverride: "settled" }],
    ["snoozed", { snoozedUntil: "2026-11-22T00:00:00.000Z" }],
  ])(
    "keeps a chain as one row: the %s head lists in its own section with the predecessor nested",
    (kind, s) => {
      const threads = [thread("p", superseded("s")), thread("s", s)];
      const now = "2026-11-21T12:00:00.000Z";
      expect(deriveHomeDashboardRows({ projects: [project], now, threads })).toEqual([]);
      const parked = deriveHomeParkedThreads({ threads, now });
      const listed = kind === "settled" ? parked.settled : parked.snoozed;
      expect(listed.map((t) => t.id)).toEqual(["s"]);
      expect([...parked.settled, ...parked.snoozed].some((t) => t.id === "p")).toBe(false);
      expect(
        parked.predecessorsByKey.get(`${environmentId}:s`)?.map((previous) => previous.id),
      ).toEqual(["p"]);
    },
  );

  it("counts a chain once whatever its members' own state, and never lists settled members", () => {
    const now = "2026-11-21T12:00:00.000Z";
    const threads = [
      thread("ws: p0", {
        settledOverride: "settled",
        updatedAt: "2026-11-20T08:00:00.000Z",
        ...superseded("ws: p1"),
      }),
      thread("ws: p1", {
        updatedAt: "2026-11-20T09:00:00.000Z",
        snoozedUntil: "2026-11-22T00:00:00.000Z",
        ...superseded("ws: s"),
      }),
      thread("ws: s", { settledOverride: "settled", settledAt: "2026-11-20T00:00:00.000Z" }),
    ];
    const parked = deriveHomeParkedThreads({ threads, now });
    expect(parked.settled.map((t) => t.id)).toEqual(["ws: s"]);
    expect(parked.snoozed).toEqual([]);
    expect(parked.predecessorsByKey.get(`${environmentId}:ws: s`)?.map((t) => t.id)).toEqual([
      "ws: p1",
      "ws: p0",
    ]);
    expect(deriveHomeDashboardRows({ projects: [project], now, threads })).toEqual([]);
  });

  it("gives an unsettled predecessor (supersededBy null again) a normal row", () => {
    const rows = deriveHomeDashboardRows({
      projects: [project],
      now: "2026-11-21T12:00:00.000Z",
      threads: [thread("p", { supersededBy: null }), thread("s")],
    });
    expect(rows.map((row) => row.thread.id).sort()).toEqual(["p", "s"]);
    expect(rows.every((row) => row.predecessors.length === 0)).toBe(true);
  });
});

describe("homeSettledTotal", () => {
  it("adds the server's unloaded count until every older page has been read", () => {
    expect(homeSettledTotal({ listed: 5, unloaded: 30, exhausted: false })).toBe(35);
    expect(homeSettledTotal({ listed: 5, unloaded: 3, exhausted: true })).toBe(5);
  });
});

describe("deriveHomeParkedThreads", () => {
  const now = "2026-11-21T12:00:00.000Z";
  const subagent = {
    rootThreadId: ThreadId.make("parent"),
    parentThreadId: ThreadId.make("parent"),
    relationshipToParent: "subagent",
    sideChat: false,
  };

  it("orders snoozed by soonest wake and settled by newest settledAt", () => {
    const parked = deriveHomeParkedThreads({
      now,
      threads: [
        thread("late", { snoozedUntil: "2026-11-23T00:00:00.000Z" }),
        thread("soon", { snoozedUntil: "2026-11-22T00:00:00.000Z" }),
        thread("old", { settledOverride: "settled", settledAt: "2026-11-01T00:00:00.000Z" }),
        thread("new", { settledOverride: "settled", settledAt: "2026-11-20T00:00:00.000Z" }),
        thread("live"),
      ],
    });
    expect(parked.snoozed.map((item) => item.id)).toEqual(["soon", "late"]);
    expect(parked.settled.map((item) => item.id)).toEqual(["new", "old"]);
  });

  it("leaves out archived, deleted, subagent and delegated threads, and woken snoozes", () => {
    const delegated = thread("delegated", { settledOverride: "settled" });
    const parked = deriveHomeParkedThreads({
      now,
      delegatedUnderParent: new Set([threadKey({ environmentId, threadId: delegated.id })]),
      threads: [
        thread("archived", { settledOverride: "settled", archivedAt: "2026-11-02T00:00:00.000Z" }),
        thread("deleted", { snoozedUntil: "2026-11-22T00:00:00.000Z", deletedAt: now }),
        thread("sub", { settledOverride: "settled", lineage: subagent }),
        delegated,
        thread("woken", { snoozedUntil: "2026-11-21T08:00:00.000Z" }),
      ],
    });
    expect(parked.snoozed).toEqual([]);
    expect(parked.settled).toEqual([]);
  });

  it("leaves a thread with a live successor out of both lists: its head carries it", () => {
    const parked = deriveHomeParkedThreads({
      now,
      threads: [
        thread("first", { supersededBy: { threadId: ThreadId.make("second") } }),
        thread("second"),
        thread("orphan", { supersededBy: { threadId: ThreadId.make("missing") } }),
        thread("gone", { supersededBy: { threadId: ThreadId.make("removed") } }),
        thread("removed", { archivedAt: "2026-11-02T00:00:00.000Z" }),
      ],
    });
    expect(parked.settled).toEqual([]);
    expect(parked.snoozed).toEqual([]);
  });

  it("lists a thread that is both snoozed and settled as snoozed only", () => {
    const parked = deriveHomeParkedThreads({
      now,
      threads: [
        thread("both", { settledOverride: "settled", snoozedUntil: "2026-11-22T00:00:00.000Z" }),
      ],
    });
    expect(parked.snoozed.map((item) => item.id)).toEqual(["both"]);
    expect(parked.settled).toEqual([]);
  });

  it("returns every settled thread so callers page by HOME_SETTLED_PAGE_SIZE", () => {
    const threads = Array.from({ length: HOME_SETTLED_PAGE_SIZE + 5 }, (_, index) =>
      thread(`s${index}`, {
        settledOverride: "settled",
        settledAt: `2026-11-01T00:${String(index).padStart(2, "0")}:00.000Z`,
      }),
    );
    const { settled } = deriveHomeParkedThreads({ now, threads });
    expect(settled).toHaveLength(HOME_SETTLED_PAGE_SIZE + 5);
    expect(settled[0]?.id).toBe(`s${HOME_SETTLED_PAGE_SIZE + 4}`);
  });
});

describe("formatHomeParkedTime", () => {
  const now = "2026-11-21T12:00:00.000Z";
  it("labels a snooze by clock today and weekday + clock later", () => {
    const label = (snoozedUntil: string) =>
      formatHomeParkedTime({ snoozedUntil, settledAt: null }, "snoozed", now, "UTC");
    expect(label("2026-11-21T15:30:00.000Z")).toBe("until 15:30");
    expect(label("2026-11-23T09:05:00.000Z")).toBe("until Mon 09:05");
  });

  it("labels settled threads by age", () => {
    const label = (settledAt: string | null) =>
      formatHomeParkedTime({ snoozedUntil: null, settledAt }, "settled", now);
    expect(label("2026-11-21T11:15:00.000Z")).toBe("settled 45m ago");
    expect(label("2026-11-21T07:00:00.000Z")).toBe("settled 5h ago");
    expect(label("2026-11-11T12:00:00.000Z")).toBe("settled 10d ago");
    expect(label(null)).toBe("settled");
  });
});

describe("Home chain labels", () => {
  it("counts the row's thread together with its predecessors, and hides without a chain", () => {
    expect(homeChainToggleLabel({ predecessors: [] })).toBeNull();
    expect(homeChainToggleLabel({ predecessors: [thread("old-a"), thread("old-b")] })).toBe(
      "3 threads",
    );
  });

  it("marks a superseded thread that still runs as finishing, any other as settled", () => {
    const supersededBy = { threadId: ThreadId.make("next"), at: "2026-11-21T10:00:00.000Z" };
    const running = { status: "running", activeRunId: "run-1" };
    expect(homeChainEntryLabel(thread("old", { supersededBy, runtime: running }))).toEqual({
      finishing: true,
      text: "old · finishing",
    });
    expect(homeChainEntryLabel(thread("old", { supersededBy, runtime: null }))).toEqual({
      finishing: false,
      text: "old · settled by successor",
    });
    expect(homeChainEntryLabel(thread("same-stream", { runtime: running })).finishing).toBe(false);
  });
});
