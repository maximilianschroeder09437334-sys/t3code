// oxlint-disable effecttsgo/global-date -- Fixed instants keep cycle assertions deterministic.
import type { UsageLimitHistoryEntry } from "@t3tools/contracts/usageLimitHistory";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { describe, expect, it } from "vite-plus/test";
import {
  deriveUsageCycles,
  usageForCycle,
  usageProviderOfDriver,
  type UsageCycle,
} from "./usageCycles.ts";
import type { DailyTotals } from "./usageMerge.ts";

const DAY = 86_400_000;
const WEEK0 = Date.parse("2026-11-02T10:00:00Z");

function entry(overrides: Partial<UsageLimitHistoryEntry>): UsageLimitHistoryEntry {
  return {
    recordedAt: new Date(WEEK0).toISOString(),
    provider: "claudeAgent",
    accountId: "a",
    windowId: "weekly",
    windowKind: "weekly",
    windowLabel: "Weekly",
    usedPercent: 10,
    resetsAt: new Date(WEEK0 + 7 * DAY).toISOString(),
    earlyReset: false,
    ...overrides,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

describe("deriveUsageCycles", () => {
  it("splits at a moved reset, keeps the plan and used percent per cycle, newest first", () => {
    const cycles = deriveUsageCycles(
      [
        entry({ recordedAt: iso(WEEK0 + DAY), usedPercent: 20, plan: "Pro" }),
        entry({ recordedAt: iso(WEEK0 + 3 * DAY), usedPercent: 55, plan: "Pro" }),
        entry({
          recordedAt: iso(WEEK0 + 7 * DAY + 60_000),
          usedPercent: 2,
          plan: "Max",
          resetsAt: iso(WEEK0 + 14 * DAY),
        }),
      ],
      WEEK0 + 8 * DAY,
    );
    expect(cycles).toHaveLength(2);
    const [open, closed] = cycles as [UsageCycle, UsageCycle];
    expect(closed).toMatchObject({
      startMs: WEEK0,
      endMs: WEEK0 + 7 * DAY,
      lowestLeftPercent: 45,
      plan: "Pro",
      planChanged: false,
      endedEarly: false,
      current: false,
    });
    expect(open).toMatchObject({
      startMs: WEEK0 + 7 * DAY,
      endMs: WEEK0 + 14 * DAY,
      plan: "Max",
      previousPlan: "Pro",
      planChanged: true,
      current: true,
    });
  });

  it("does not split on reset-time jitter or a plan change inside a cycle", () => {
    const cycles = deriveUsageCycles(
      [
        entry({ recordedAt: iso(WEEK0 + DAY), plan: "Pro" }),
        entry({
          recordedAt: iso(WEEK0 + 2 * DAY),
          resetsAt: iso(WEEK0 + 7 * DAY + 30_000),
          plan: "Max",
          usedPercent: 12,
        }),
      ],
      WEEK0 + 3 * DAY,
    );
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({ plan: "Max", previousPlan: "Pro", planChanged: true });
  });

  it("marks the cycle an early reset cut short and starts the next at the reset", () => {
    const resetAt = WEEK0 + 2 * DAY;
    const cycles = deriveUsageCycles(
      [
        entry({ recordedAt: iso(WEEK0 + DAY), usedPercent: 80 }),
        entry({
          recordedAt: iso(resetAt),
          usedPercent: 0,
          earlyReset: true,
          resetsAt: iso(resetAt + 7 * DAY),
        }),
      ],
      resetAt + DAY,
    );
    const [open, closed] = cycles as [UsageCycle, UsageCycle];
    expect(closed).toMatchObject({ endedEarly: true, endMs: resetAt, lowestLeftPercent: 20 });
    expect(open).toMatchObject({ startMs: resetAt, endedEarly: false, current: true });
  });

  it("starts a new cycle for a reading after the reset even when it has no reset time", () => {
    const cycles = deriveUsageCycles(
      [
        entry({ recordedAt: iso(WEEK0 + DAY), usedPercent: 40 }),
        entry({ recordedAt: iso(WEEK0 + 7 * DAY + 60_000), usedPercent: 3, resetsAt: undefined }),
      ],
      WEEK0 + 8 * DAY,
    );
    expect(cycles.map((cycle) => cycle.lowestLeftPercent)).toEqual([97, 60]);
  });

  it("treats a window whose reset passed with no newer reading as finished", () => {
    const [cycle] = deriveUsageCycles([entry({})], WEEK0 + 9 * DAY);
    expect(cycle).toMatchObject({ current: false, endMs: WEEK0 + 7 * DAY });
  });
});

describe("usageForCycle", () => {
  const cycle = (overrides: Partial<UsageCycle>): UsageCycle => ({
    key: "k",
    provider: "claudeAgent",
    accountId: "a",
    windowId: "weekly",
    windowKind: "weekly",
    startMs: Date.parse("2026-11-02T06:00:00Z"),
    endMs: Date.parse("2026-11-09T18:00:00Z"),
    current: false,
    lowestLeftPercent: 50,
    plan: undefined,
    previousPlan: undefined,
    planChanged: false,
    endedEarly: false,
    ...overrides,
  });
  const day = (value: string, tokens: number, cost: number): DailyTotals => ({
    day: value,
    costUsd: cost,
    totalTokens: tokens,
    byProvider: new Map<UsageProviderKind, { costUsd: number; totalTokens: number }>([
      ["claude", { costUsd: cost, totalTokens: tokens }],
    ]),
  });
  const coverage = { sinceDay: "2026-10-01", timeZone: "UTC" };
  const daily = Array.from({ length: 10 }, (_, index) =>
    day(`2026-11-${String(index + 2).padStart(2, "0")}`, 100, 1),
  );

  it("counts a boundary day for the cycle that holds its midday only", () => {
    // Starts 06:00 on the 2nd (owns the 2nd), ends 18:00 on the 9th (owns the 9th).
    expect(usageForCycle(cycle({}), "claude", daily, coverage)).toEqual({
      totalTokens: 800,
      costUsd: 8,
    });
    // Starts 18:00 on the 2nd (leaves the 2nd to the previous cycle), ends 06:00 on the 9th.
    expect(
      usageForCycle(
        cycle({
          startMs: Date.parse("2026-11-02T18:00:00Z"),
          endMs: Date.parse("2026-11-09T06:00:00Z"),
        }),
        "claude",
        daily,
        coverage,
      ),
    ).toEqual({ totalTokens: 600, costUsd: 6 });
  });

  it("gives no figure for a cycle shorter than a day", () => {
    const fiveHour = cycle({
      windowId: "five_hour",
      windowKind: "session",
      startMs: Date.parse("2026-11-03T10:00:00Z"),
      endMs: Date.parse("2026-11-03T15:00:00Z"),
    });
    expect(usageForCycle(fiveHour, "claude", daily, coverage)).toBeNull();
    const cutShort = cycle({ endMs: Date.parse("2026-11-02T20:00:00Z"), endedEarly: true });
    expect(usageForCycle(cutShort, "claude", daily, coverage)).toBeNull();
  });

  it("runs an open cycle to the latest day and gives no figure without totals", () => {
    expect(usageForCycle(cycle({ current: true }), "claude", daily, coverage)?.totalTokens).toBe(
      1000,
    );
    expect(usageForCycle(cycle({}), null, daily, coverage)).toBeNull();
    expect(
      usageForCycle(cycle({}), "claude", daily, { ...coverage, sinceDay: "2026-11-05" }),
    ).toBeNull();
  });
});

describe("usageProviderOfDriver", () => {
  it("maps drivers to usage providers", () => {
    expect(usageProviderOfDriver("claudeAgent")).toBe("claude");
    expect(usageProviderOfDriver("codex")).toBe("codex");
    expect(usageProviderOfDriver("unknown")).toBeNull();
  });
});
