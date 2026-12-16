import { expect, it } from "vite-plus/test";

import type { ThreadListStatus } from "./state/threadStatus.ts";

import {
  formatNextCheckLabel,
  nextCheckByThread,
  statusShowsNextCheck,
  type NextCheckTaskFields,
} from "./scheduledTaskNextCheck.ts";

const NOW = Date.parse("2026-12-16T09:00:00.000Z");

function task(overrides: Partial<NextCheckTaskFields>): NextCheckTaskFields {
  return {
    threadId: "thread-a" as NextCheckTaskFields["threadId"],
    enabled: true,
    nextRunAt: "2026-12-16T10:05:00.000Z",
    ...overrides,
  } as NextCheckTaskFields;
}

it("takes the earliest future run among enabled tasks bound to each thread", () => {
  const checks = nextCheckByThread(
    [
      task({ nextRunAt: "2026-12-16T12:00:00.000Z" }),
      task({ nextRunAt: "2026-12-16T10:05:00.000Z" }),
      task({
        threadId: "thread-b" as NextCheckTaskFields["threadId"],
        nextRunAt: "2026-12-17T08:00:00.000Z",
      }),
    ],
    NOW,
  );
  expect([...checks]).toEqual([
    ["thread-a", "2026-12-16T10:05:00.000Z"],
    ["thread-b", "2026-12-17T08:00:00.000Z"],
  ]);
});

it("skips tasks that will not run: paused, archived, blocked, unbound, unscheduled or past", () => {
  const checks = nextCheckByThread(
    [
      task({ enabled: false, nextRunAt: "2026-12-16T09:30:00.000Z" }),
      task({ archived: true, nextRunAt: "2026-12-16T09:31:00.000Z" }),
      task({ blockedByPolicy: "webhooks off", nextRunAt: "2026-12-16T09:32:00.000Z" }),
      task({ threadId: null, nextRunAt: "2026-12-16T09:33:00.000Z" }),
      task({ nextRunAt: null }),
      task({ nextRunAt: "2026-12-16T08:59:00.000Z" }),
      task({ nextRunAt: "not a date" }),
      task({ nextRunAt: "2026-12-16T11:00:00.000Z" }),
    ],
    NOW,
  );
  expect([...checks]).toEqual([["thread-a", "2026-12-16T11:00:00.000Z"]]);
  expect(nextCheckByThread([task({ enabled: false })], NOW).size).toBe(0);
});

it("writes today's check as a 12-hour time and later days with the day", () => {
  const now = "2026-12-16T09:00:00.000Z";
  const zone = { timeZone: "Europe/Berlin" };
  expect(formatNextCheckLabel("2026-12-16T10:05:00.000Z", now, zone)).toBe("Next check 11:05 AM");
  expect(formatNextCheckLabel("2026-12-17T08:00:00.000Z", now, zone)).toBe(
    "Next check Tomorrow 9:00 AM",
  );
  expect(formatNextCheckLabel("2026-12-19T13:30:00.000Z", now, zone)).toBe(
    "Next check Sat 2:30 PM",
  );
  expect(formatNextCheckLabel("2027-01-04T08:00:00.000Z", now, zone)).toBe(
    "Next check Jan 4, 2027, 9:00 AM",
  );
  expect(formatNextCheckLabel("bad", now, zone)).toBeNull();
});

it("keeps AM and PM for the locale setting and follows an explicit 24-hour choice", () => {
  const now = "2026-12-16T09:00:00.000Z";
  expect(
    formatNextCheckLabel("2026-12-16T14:05:00.000Z", now, {
      timeZone: "Europe/Berlin",
      timestampFormat: "locale",
    }),
  ).toBe("Next check 3:05 PM");
  expect(
    formatNextCheckLabel("2026-12-16T14:05:00.000Z", now, {
      timeZone: "Europe/Berlin",
      timestampFormat: "24-hour",
    }),
  ).toBe("Next check 15:05");
  expect(
    formatNextCheckLabel("2026-12-16T22:30:00.000Z", now, {
      timeZone: "Europe/Berlin",
      timestampFormat: "24-hour",
    }),
  ).toBe("Next check 23:30");
  expect(
    formatNextCheckLabel("2026-12-16T23:05:00.000Z", now, {
      timeZone: "Europe/Berlin",
      timestampFormat: "24-hour",
    }),
  ).toBe("Next check Tomorrow 00:05");
});

it("shows the next check only on idle rows, never on running rows or rows that need someone", () => {
  const all: ReadonlyArray<ThreadListStatus> = [
    "connecting",
    "reconnecting",
    "offline",
    "approval",
    "input",
    "request",
    "preparing",
    "working",
    "waiting",
    "failed",
    "limited",
    "ready",
  ];
  expect(all.filter(statusShowsNextCheck)).toEqual(["failed", "limited", "ready"]);
});
