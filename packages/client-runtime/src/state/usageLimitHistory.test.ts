import {
  EnvironmentId,
  type UsageLimitHistory,
  type UsageLimitHistoryEntry,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { usageLimitHistoryGroups } from "./usageLimitHistory.ts";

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
    const groups = usageLimitHistoryGroups([
      part("env-a", "This PC", [
        entry("2026-12-04T10:00:00.000Z", "weekly", 30),
        entry("2026-12-03T10:00:00.000Z", "weekly", 5, { earlyReset: true }),
        entry("2026-12-04T12:00:00.000Z", "session", 10),
      ]),
    ]);
    expect(groups.map((group) => [group.title, group.entries.map((e) => e.usedPercent)])).toEqual([
      ["me@example.com · 5h", [10]],
      ["me@example.com · Weekly", [30, 5]],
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
