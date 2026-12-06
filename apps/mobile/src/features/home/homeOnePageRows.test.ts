import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveHomeOnePage,
  deriveHomeOnePageWithPins,
  homeCardAccessibilityActions,
  homeCardActionsVariant,
  homeFeedAgeLabel,
  homeStepSegments,
} from "./homeOnePageRows";

function thread(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId: "env-1",
    id: "thread-1",
    title: "Thread",
    lastVisitedAt: null,
    latestRun: null,
    updatedAt: "2026-12-06T00:00:00.000Z",
    pendingBackgroundTasks: [],
    ...overrides,
  } as unknown as EnvironmentThreadShell;
}

function row(
  section: "needs" | "waiting" | "done" | "wrapped" | "running",
  overrides: Partial<EnvironmentThreadShell> = {},
  projectKey = "p1",
) {
  return { section, thread: thread(overrides), projectKey };
}

const steps = (...statuses: ReadonlyArray<"pending" | "running" | "completed">) =>
  statuses.map((status, index) => ({ text: `Step ${index + 1}`, status }));

describe("deriveHomeOnePage", () => {
  it("puts rows in the one-page blocks and groups needs by priority", () => {
    const rows = [
      row("needs", { hasPendingUserInput: true, id: "ask" } as never),
      row("needs", { id: "later" } as never),
      row("done", { id: "unseen" } as never),
      row("done", { id: "seen", lastVisitedAt: "2026-12-06T01:00:00.000Z" } as never),
      row("running", { id: "plain" } as never),
      row("running", { id: "feature", homePlanSteps: steps("completed", "running") } as never),
      row("waiting", { id: "waits" } as never),
    ];
    const page = deriveHomeOnePage(rows);
    expect(page.needs.map((group) => [group.priority, group.rows.length])).toEqual([
      ["p1", 1],
      ["p3", 1],
    ]);
    expect(page.blocks.map((block) => [block.section, block.count])).toEqual([
      ["finished", 1],
      ["progress", 1],
      ["running", 2],
      ["wrapped", 1],
    ]);
  });

  it("groups a block by project in first-seen order", () => {
    const page = deriveHomeOnePage([
      row("running", { id: "a" } as never, "p2"),
      row("running", { id: "b" } as never, "p1"),
      row("running", { id: "c" } as never, "p2"),
    ]);
    expect(page.blocks[0]?.projects.map((project) => [project.key, project.rows.length])).toEqual([
      ["p2", 2],
      ["p1", 1],
    ]);
  });
});

describe("homeStepSegments", () => {
  it("marks done, the current step and pending ones, with numbered names", () => {
    expect(
      homeStepSegments(thread({ homePlanSteps: steps("completed", "running", "pending") })).map(
        (segment) => [segment.state, segment.label],
      ),
    ).toEqual([
      ["done", "1. Step 1"],
      ["now", "2. Step 2"],
      ["pending", "3. Step 3"],
    ]);
  });

  it("keeps keys unique when step names repeat and has no bar below two steps", () => {
    const repeated = homeStepSegments(
      thread({
        homePlanSteps: [
          { text: "Test", status: "completed" },
          { text: "Test", status: "pending" },
        ],
      }),
    );
    expect(new Set(repeated.map((segment) => segment.key)).size).toBe(2);
    expect(homeStepSegments(thread({ homePlanSteps: steps("pending") }))).toEqual([]);
  });
});

describe("homeCardActionsVariant", () => {
  it("offers no Settle on a live question and Open only on running cards", () => {
    expect(homeCardActionsVariant("needs", thread({ hasPendingApprovals: true }))).toBe("ask");
    expect(homeCardActionsVariant("finished", thread())).toBe("settle");
    expect(homeCardActionsVariant("wrapped", thread())).toBe("settle");
    expect(homeCardActionsVariant("progress", thread())).toBe("open");
    expect(homeCardActionsVariant("needs", thread())).toBe("open");
  });
});

describe("deriveHomeOnePageWithPins", () => {
  it("lists a pinned thread only in the Pinned group, in the shown order", () => {
    const rows = [
      row("needs", { id: "ask", hasPendingUserInput: true } as never),
      row("done", { id: "pin-a", pinnedAt: "2026-12-06T01:00:00.000Z" } as never),
      row("running", { id: "pin-b", pinnedAt: "2026-12-06T02:00:00.000Z" } as never),
    ];
    const page = deriveHomeOnePageWithPins(rows, ["env-1:pin-b", "env-1:pin-a"]);
    expect(page.pinned.map((pinned) => pinned.thread.id)).toEqual(["pin-b", "pin-a"]);
    expect(page.needs.flatMap((group) => group.rows.map((r) => r.thread.id))).toEqual(["ask"]);
    expect(page.blocks).toEqual([]);
  });
});

describe("homeCardAccessibilityActions", () => {
  const snooze = [
    { id: "snooze:1h", title: "In 1 hour" },
    { id: "snooze:custom", title: "Custom…" },
    { title: "no id" },
  ];

  it("offers Settle and Snooze by variant; Open is the default activation", () => {
    expect(homeCardAccessibilityActions("settle", snooze)).toEqual([
      { name: "settle", label: "Settle" },
      { name: "snooze:1h", label: "Snooze until In 1 hour" },
      { name: "snooze:custom", label: "Snooze until Custom…" },
    ]);
    expect(homeCardAccessibilityActions("ask", snooze).map((action) => action.name)).toEqual([
      "snooze:1h",
      "snooze:custom",
    ]);
    expect(homeCardAccessibilityActions("open", snooze)).toEqual([]);
  });
});

describe("homeFeedAgeLabel", () => {
  it("counts minutes, hours and days", () => {
    const now = Date.parse("2026-12-06T12:00:00.000Z");
    expect(homeFeedAgeLabel(now, now - 20_000)).toBe("now");
    expect(homeFeedAgeLabel(now, now - 12 * 60_000)).toBe("12 m ago");
    expect(homeFeedAgeLabel(now, now - 3 * 3_600_000)).toBe("3 h ago");
    expect(homeFeedAgeLabel(now, now - 2 * 86_400_000)).toBe("2 d ago");
  });
});
