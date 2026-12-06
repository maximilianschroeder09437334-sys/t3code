import { expect, it } from "vite-plus/test";

import {
  groupScheduledTasks,
  isArchivedTask,
  scheduledTaskArchiveAction,
} from "./scheduledTaskArchive.ts";

type Task = Parameters<typeof groupScheduledTasks>[0][number] & { readonly name: string };

function task(name: string, overrides: Partial<Task>): Task {
  return {
    name,
    enabled: true,
    schedule: { type: "interval", everyMs: 3_600_000 },
    nextRunAt: "2026-12-07T10:00:00.000Z",
    lastRunAt: null,
    lastRunStatus: "never",
    updatedAt: "2026-12-06T09:00:00.000Z",
    ...overrides,
  };
}

const once = { type: "once", runAt: "2026-12-05T10:00:00+00:00" } as const;

it("keeps tasks that will still run on top and moves finished one-time tasks to the archive", () => {
  const groups = groupScheduledTasks([
    task("finished", {
      schedule: once,
      nextRunAt: null,
      lastRunAt: "2026-12-05T10:00:00.000Z",
      lastRunStatus: "succeeded",
    }),
    task("later", { nextRunAt: "2026-12-09T10:00:00.000Z" }),
    task("soon", { nextRunAt: "2026-12-07T10:00:00.000Z" }),
    task("listener", { schedule: { type: "webhook", signature: null }, nextRunAt: null }),
    task("paused", { enabled: false, nextRunAt: null, lastRunAt: "2026-12-01T10:00:00.000Z" }),
    task("future once", { schedule: once, nextRunAt: "2026-12-08T10:00:00.000Z" }),
    task("never ran once", { schedule: once, enabled: false, nextRunAt: null }),
  ]);
  expect(groups.upcoming.map((entry) => (entry as Task).name)).toEqual([
    "soon",
    "future once",
    "later",
    "listener",
    "paused",
    "never ran once",
  ]);
  expect(groups.archive.map((entry) => (entry as Task).name)).toEqual(["finished"]);
});

it("puts hand-archived tasks in the archive whatever their schedule, newest activity first", () => {
  const groups = groupScheduledTasks([
    task("old", {
      archived: true,
      enabled: false,
      nextRunAt: null,
      updatedAt: "2026-12-01T00:00:00.000Z",
    }),
    task("recent", {
      archived: true,
      enabled: false,
      nextRunAt: null,
      lastRunAt: "2026-12-05T00:00:00.000Z",
    }),
    task("live", {}),
  ]);
  expect(groups.upcoming.map((entry) => (entry as Task).name)).toEqual(["live"]);
  expect(groups.archive.map((entry) => (entry as Task).name)).toEqual(["recent", "old"]);
});

it("counts failed archived tasks so a failure stays visible", () => {
  const failed = task("failed", {
    schedule: once,
    nextRunAt: null,
    lastRunAt: "2026-12-05T10:00:00.000Z",
    lastRunStatus: "failed",
  });
  expect(groupScheduledTasks([failed, task("ok", {})]).archiveFailed).toBe(1);
  expect(groupScheduledTasks([task("ok", {})]).archiveFailed).toBe(0);
});

it("treats servers without the archive flag as having no hand-archived tasks", () => {
  expect(isArchivedTask(task("legacy", {}))).toBe(false);
  expect(isArchivedTask(task("flagged", { archived: true }))).toBe(true);
});

it("words the menu item by what archiving does", () => {
  expect(scheduledTaskArchiveAction(task("running", {}))).toEqual({
    archived: true,
    label: "Archive (stops it)",
  });
  expect(scheduledTaskArchiveAction(task("paused", { enabled: false }))).toEqual({
    archived: true,
    label: "Archive",
  });
  expect(scheduledTaskArchiveAction(task("kept", { archived: true, enabled: false }))).toEqual({
    archived: false,
    label: "Unarchive",
  });
  expect(
    scheduledTaskArchiveAction(
      task("finished", { schedule: once, nextRunAt: null, lastRunAt: "2026-12-05T10:00:00.000Z" }),
    ),
  ).toBeNull();
});
