import { describe, expect, it } from "vite-plus/test";

import {
  formatHistoryDateTime,
  formatHistoryTimeLabel,
  formatPredecessorTimeLabel,
  formatSnoozeTimes,
  formatThreadHistoryLabel,
  sortThreadsByHistory,
  type ThreadHistoryTimeInput,
} from "./threadHistoryTime.ts";

const now = "2026-12-15T14:00:00.000Z";
const zone = "Europe/Berlin";

function shell(
  id: string,
  fields: Partial<ThreadHistoryTimeInput> = {},
): ThreadHistoryTimeInput & { id: string } {
  return {
    id,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    latestUserMessageAt: null,
    latestRun: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...fields,
  } as ThreadHistoryTimeInput & { id: string };
}

const run = (completedAt: string | null, startedAt = "2026-12-10T08:00:00.000Z") =>
  ({
    runId: "r",
    status: completedAt ? "completed" : "running",
    requestedAt: startedAt,
    startedAt,
    completedAt,
    assistantMessageId: null,
  }) as never;

describe("threadHistoryTime", () => {
  it("keeps last message and settlement ages independent from the handoff and later updates", () => {
    const predecessor = {
      history: { kind: "handedOff", at: "2026-12-15T12:30:00Z" },
      latestConversationMessageAt: "2026-12-15T12:45:00Z",
      settledAt: "2026-12-15T13:50:00Z",
    } as const;
    expect(formatPredecessorTimeLabel(predecessor, now, zone).split("\n")).toEqual([
      "Handed off Today 1:30 PM",
      "Last message Today 1:45 PM (1h ago)",
      "Settled Today 2:50 PM (10m ago)",
    ]);
    expect(formatPredecessorTimeLabel(predecessor, "2026-12-15T14:01:00Z", zone)).toContain(
      "11m ago",
    );
    const legacy = shell("old", { latestUserMessageAt: now, latestRun: run(now) });
    expect(formatPredecessorTimeLabel(legacy, now, zone)).toContain("Last message unknown");
    expect(
      formatPredecessorTimeLabel({ ...legacy, latestConversationMessageAt: now }, now, zone),
    ).toContain("just now");
    expect(
      formatPredecessorTimeLabel(
        { ...predecessor, latestConversationMessageAt: "invalid", settledAt: null },
        now,
        zone,
      ),
    ).toBe("Handed off Today 1:30 PM\nLast message unknown");
  });

  it("formats 12-hour dates relative to now", () => {
    expect(formatHistoryDateTime("2026-12-15T13:36:00.000Z", now, zone)).toBe("Today 2:36 PM");
    expect(formatHistoryDateTime("2026-12-14T08:05:00.000Z", now, zone)).toBe("Yesterday 9:05 AM");
    expect(formatHistoryDateTime("2026-12-16T07:00:00.000Z", now, zone)).toBe("Tomorrow 8:00 AM");
    expect(formatHistoryDateTime("2026-11-28T13:36:00.000Z", now, zone)).toBe("Nov 28, 2:36 PM");
    expect(formatHistoryDateTime("2025-11-28T13:36:00.000Z", now, zone)).toBe(
      "Nov 28, 2025, 2:36 PM",
    );
    expect(
      formatHistoryDateTime("2026-03-29T10:00:00.000Z", "2026-03-29T22:15:00.000Z", zone),
    ).toBe("Yesterday 12:00 PM");
    expect(
      formatHistoryDateTime("2026-10-26T07:00:00.000Z", "2026-10-24T22:15:00.000Z", zone),
    ).toBe("Tomorrow 8:00 AM");
  });

  it("labels an already resolved history time", () => {
    const at = "2026-12-15T13:36:00.000Z";
    expect(formatHistoryTimeLabel({ kind: "handedOff", at }, now, zone)).toBe(
      "Handed off Today 2:36 PM",
    );
    expect(formatHistoryTimeLabel({ kind: "finished", at }, now, zone)).toBe(
      "Finished Today 2:36 PM",
    );
    expect(formatHistoryTimeLabel({ kind: "lastActive", at }, now, zone)).toBe(
      "Last active Today 2:36 PM",
    );
    expect(formatHistoryTimeLabel({ kind: "lastActive", at: null }, now, zone)).toBeNull();
  });

  it("uses the handoff time, not a later settle or metadata touch", () => {
    const handed = shell("a", {
      supersededBy: { threadId: "b", at: "2026-12-15T10:00:00.000Z" } as never,
      settledAt: "2026-12-15T13:00:00.000Z",
      updatedAt: "2026-12-15T13:30:00.000Z",
    });
    expect(formatThreadHistoryLabel(handed, now, zone)).toBe("Handed off Today 11:00 AM");
    const settled = shell("c", {
      settledAt: "2026-12-15T13:00:00.000Z",
      latestRun: run("2026-12-15T09:00:00.000Z"),
    });
    expect(formatThreadHistoryLabel(settled, now, zone)).toBe("Finished Today 10:00 AM");
  });

  it("sorts unfinished first, then newest finish, ties by last activity", () => {
    const open = shell("open", { latestRun: run(null, "2026-12-01T00:00:00.000Z") });
    const old = shell("old", {
      supersededBy: { threadId: "x", at: "2026-11-01T00:00:00.000Z" } as never,
    });
    const recent = shell("recent", {
      supersededBy: { threadId: "x", at: "2026-12-14T00:00:00.000Z" } as never,
    });
    const tieA = shell("tieA", {
      supersededBy: { threadId: "x", at: "2026-12-13T00:00:00.000Z" } as never,
      updatedAt: "2026-12-13T01:00:00.000Z",
    });
    const tieB = shell("tieB", {
      supersededBy: { threadId: "x", at: "2026-12-13T00:00:00.000Z" } as never,
      updatedAt: "2026-12-13T05:00:00.000Z",
    });
    expect(sortThreadsByHistory([old, tieA, recent, open, tieB]).map((t) => t.id)).toEqual([
      "open",
      "recent",
      "tieB",
      "tieA",
      "old",
    ]);
  });

  it("shows last activity and wake separately for snoozed threads, also without a wake time", () => {
    const snoozed = shell("s", {
      latestUserMessageAt: "2026-12-15T12:10:00.000Z",
      snoozedUntil: "2026-12-16T07:00:00.000Z",
    });
    expect(formatSnoozeTimes(snoozed, now, zone)).toEqual({
      lastActive: "Last active Today 1:10 PM",
      wakes: "Wakes Tomorrow 8:00 AM",
    });
    expect(
      formatSnoozeTimes(shell("i", { latestUserMessageAt: "2026-12-15T12:10:00.000Z" }), now, zone)
        .wakes,
    ).toBe("Wakes: no time set");
    expect(
      formatSnoozeTimes(
        shell("forever", {
          latestUserMessageAt: "2026-12-15T12:10:00.000Z",
          snoozedUntil: "9999-12-31T23:59:59.000Z",
        }),
        now,
        zone,
      ),
    ).toEqual({ lastActive: "Last active Today 1:10 PM", wakes: "Snoozed indefinitely" });
  });
});
