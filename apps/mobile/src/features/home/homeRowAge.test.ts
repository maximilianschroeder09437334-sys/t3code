import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import {
  homeAgeLabel,
  homeRecentLabel,
  homeRowTimestamp,
  sortHomeRowsByRecency,
} from "./homeRowAge";

const NOW = new Date(2026, 11, 5, 15, 0, 0).toISOString();
const at = (hours: number, minutes = 0, day = 5) =>
  new Date(2026, 11, day, hours, minutes, 0).toISOString();

function thread(overrides: Partial<EnvironmentThreadShell>): EnvironmentThreadShell {
  return { ...makeThreadShellFixture({}), updatedAt: at(1), ...overrides };
}

const run = (input: { startedAt?: string; completedAt?: string }) =>
  ({
    requestedAt: input.startedAt ?? at(1),
    startedAt: input.startedAt ?? null,
    completedAt: input.completedAt ?? null,
  }) as never;

describe("homeAgeLabel", () => {
  it("counts an ended turn from its completion: a reply until wrapped up", () => {
    const t = thread({ latestRun: run({ completedAt: at(14, 55) }) });
    expect(homeAgeLabel(t, "done", NOW)).toBe("replied 5 min ago");
    expect(homeAgeLabel(t, "wrapped", NOW)).toBe("done 5 min ago");
  });

  it("counts a running thread from its start", () => {
    const t = thread({ latestRun: run({ startedAt: at(12, 0) }) });
    expect(homeAgeLabel(t, "running", NOW)).toBe("running 3 h");
  });

  it("labels waiting rows and uses days and weeks for old ones", () => {
    expect(homeAgeLabel(thread({ updatedAt: at(14, 0) }), "waiting", NOW)).toBe("waiting 1 h");
    expect(homeAgeLabel(thread({ updatedAt: at(15, 0, 4) }), "done", NOW)).toBe(
      "replied 1 day ago",
    );
    expect(
      homeAgeLabel(
        thread({ updatedAt: new Date(2026, 10, 21, 15, 0, 0).toISOString() }),
        "done",
        NOW,
      ),
    ).toBe("replied 2 weeks ago");
  });
});

describe("homeRecentLabel", () => {
  it("keeps the replied and waiting labels", () => {
    const t = thread({ latestRun: run({ completedAt: at(14, 30) }) });
    expect(homeRecentLabel(t, "done", NOW)).toBe("replied 30 min ago");
  });

  it("shows when a run started instead of how long it has run", () => {
    expect(
      homeRecentLabel(thread({ latestRun: run({ startedAt: at(14, 5) }) }), "running", NOW),
    ).toBe("running since 14:05");
    const yesterday = thread({ latestRun: run({ startedAt: at(9, 7, 4) }) });
    expect(homeRecentLabel(yesterday, "running", NOW)).toMatch(
      /^running since [A-Z][a-z]{2} 09:07$/,
    );
  });
});

describe("sortHomeRowsByRecency", () => {
  it("lists the newest moment first across sections and keeps ties in order", () => {
    const rows = [
      {
        section: "done" as const,
        thread: thread({ id: "a" as never, latestRun: run({ completedAt: at(10) }) }),
      },
      {
        section: "running" as const,
        thread: thread({ id: "b" as never, latestRun: run({ startedAt: at(14) }) }),
      },
      {
        section: "done" as const,
        thread: thread({ id: "c" as never, latestRun: run({ completedAt: at(12) }) }),
      },
      {
        section: "wrapped" as const,
        thread: thread({ id: "d" as never, latestRun: run({ completedAt: at(12) }) }),
      },
    ];
    expect(sortHomeRowsByRecency(rows).map((row) => row.thread.id)).toEqual(["b", "c", "d", "a"]);
    expect(homeRowTimestamp(rows[1]!.thread, "running")).toBe(at(14));
  });
});
