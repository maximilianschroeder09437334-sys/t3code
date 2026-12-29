import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  UsageLimitHistory,
  UsageLimitHistoryEntry,
} from "@t3tools/contracts/usageLimitHistory";
import { describe, expect, it } from "vite-plus/test";
import { usageCycleGroups, usageLimitHistoryGroups } from "./usageLimitHistory.ts";

const entry = (
  recordedAt: string,
  windowId: string,
  usedPercent: number,
  extra: Partial<UsageLimitHistoryEntry> = {},
): UsageLimitHistoryEntry => ({
  recordedAt,
  provider: "codex",
  accountId: "acc",
  accountLabel: "me@example.com",
  windowId,
  windowKind: windowId === "weekly" ? "weekly" : "session",
  windowLabel: windowId === "weekly" ? "Weekly" : "5h",
  usedPercent,
  earlyReset: false,
  ...extra,
});

const part = (id: string, label: string, entries: UsageLimitHistoryEntry[]) => ({
  environmentId: EnvironmentId.make(id),
  label,
  history: { readAt: "2026-12-05T00:00:00.000Z", entries } satisfies UsageLimitHistory,
});

describe("usageLimitHistoryGroups", () => {
  it("groups by account window, newest first, and orders groups by their latest change", () => {
    const parts = [
      part("env-a", "This PC", [
        entry("2026-12-04T10:00:00.000Z", "weekly", 30),
        entry("2026-12-03T10:00:00.000Z", "weekly", 5, { earlyReset: true }),
        entry("2026-12-04T12:00:00.000Z", "session", 10),
      ]),
    ];
    const titles = (groups: ReturnType<typeof usageLimitHistoryGroups>) =>
      groups.map((group) => [group.title, group.entries.map((e) => e.leftPercent)]);
    expect(titles(usageLimitHistoryGroups(parts))).toEqual([
      ["me@example.com · 5h", [90]],
      ["me@example.com · Weekly", [70, 95]],
    ]);
    // Without a running 5-hour limit the 5-hour window is left out.
    expect(titles(usageLimitHistoryGroups(parts, false))).toEqual([
      ["me@example.com · Weekly", [70, 95]],
    ]);
  });

  it("keeps environments apart and names them only when several report", () => {
    const groups = usageLimitHistoryGroups([
      part("env-a", "This PC", [entry("2026-12-04T10:00:00.000Z", "weekly", 30)]),
      part("env-b", "Laptop", [entry("2026-12-04T11:00:00.000Z", "weekly", 40)]),
    ]);
    expect(groups.map((group) => group.title)).toEqual([
      "me@example.com · Weekly · Laptop",
      "me@example.com · Weekly · This PC",
    ]);
  });
});

describe("usageCycleGroups", () => {
  it("attributes Claude totals only to the full week, even with one account", () => {
    const at = "2026-12-01T10:00:00.000Z";
    const weekly = { provider: "claudeAgent", windowKind: "weekly" } as const;
    const groups = usageCycleGroups(
      [
        part("env", "Local", [
          entry(at, "seven_day", 30, { ...weekly, windowLabel: "Weekly" }),
          entry(at, "seven_day_fable", 5, { ...weekly, windowLabel: "Fable" }),
          entry(at, "legacy", 5, { ...weekly, windowLabel: "Weekly · Fable" }),
        ]),
      ],
      Date.parse(at),
    );
    expect(groups.filter((group) => group.ownsProviderTotals).map((group) => group.title)).toEqual([
      "me@example.com · Weekly",
    ]);
  });

  it("derives each account window's cycles, tagged with the window kind", () => {
    const groups = usageCycleGroups(
      [
        part("env-a", "This PC", [
          entry("2026-12-01T10:00:00.000Z", "weekly", 30, { resetsAt: "2026-12-05T10:00:00.000Z" }),
          entry("2026-12-05T10:05:00.000Z", "weekly", 1, { resetsAt: "2026-12-12T10:00:00.000Z" }),
          entry("2026-12-05T11:00:00.000Z", "session", 10),
        ]),
      ],
      Date.parse("2026-12-06T00:00:00.000Z"),
    );
    expect(
      groups.map((group) => [group.kind, group.cycles.map((cycle) => cycle.lowestLeftPercent)]),
    ).toEqual([
      ["session", [90]],
      ["weekly", [99, 70]],
    ]);
    expect(groups.every((group) => group.ownsProviderTotals)).toBe(true);
  });

  it("does not give provider totals to one of several accounts or environments", () => {
    const groups = usageCycleGroups(
      [
        part("env-a", "This PC", [
          entry("2026-12-01T10:00:00.000Z", "weekly", 30),
          entry("2026-12-01T10:00:00.000Z", "weekly", 5, { accountId: "other" }),
        ]),
        part("env-b", "Laptop", [
          entry("2026-12-01T10:00:00.000Z", "weekly", 8, { provider: "claudeAgent" }),
        ]),
      ],
      Date.parse("2026-12-06T00:00:00.000Z"),
    );
    expect(groups.map((group) => [group.provider, group.ownsProviderTotals]).sort()).toEqual([
      ["claudeAgent", true],
      ["codex", false],
      ["codex", false],
    ]);
  });
});
