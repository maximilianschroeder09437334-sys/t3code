import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { mSource, msg, type M } from "gt-i18n";

type ArchiveFields = Pick<ScheduledTask, "schedule" | "nextRunAt" | "lastRunAt" | "archived">;

/** A one-time task that already ran: it has nothing left to run. */
export function isFinishedOnceTask(
  task: Pick<ScheduledTask, "schedule" | "nextRunAt" | "lastRunAt">,
) {
  return task.schedule.type === "once" && task.nextRunAt === null && task.lastRunAt !== null;
}

/** Archived by hand with the menu item. Servers before archiving never send the flag. */
export function isManuallyArchivedTask(task: Pick<ScheduledTask, "archived">) {
  return task.archived === true;
}

/** Shown in the Archive section: archived by hand, or a one-time task that already ran. */
export function isArchivedTask(task: ArchiveFields) {
  return isManuallyArchivedTask(task) || isFinishedOnceTask(task);
}

/**
 * Menu wording. Archiving stops a task that would still run, so the item says so. Finished
 * one-time tasks are archived already and have no item.
 */
export function scheduledTaskArchiveAction(
  task: ArchiveFields & Pick<ScheduledTask, "enabled">,
  resolve: M = mSource,
): { readonly archived: boolean; readonly label: string } | null {
  if (isManuallyArchivedTask(task)) return { archived: false, label: resolve(msg("Unarchive")) };
  if (isFinishedOnceTask(task)) return null;
  return {
    archived: true,
    label: task.enabled ? resolve(msg("Archive (stops it)")) : resolve(msg("Archive")),
  };
}

type SplitFields = ArchiveFields & Pick<ScheduledTask, "enabled" | "lastRunStatus" | "updatedAt">;

export interface ScheduledTaskGroups<T extends SplitFields> {
  /** Tasks that will still run first (soonest next run), then listeners, then paused ones. */
  readonly upcoming: readonly T[];
  /** Newest first. */
  readonly archive: readonly T[];
  /** Archived tasks whose last run failed, so a failure is not hidden by the fold. */
  readonly archiveFailed: number;
}

function upcomingRank(task: Pick<ScheduledTask, "enabled" | "nextRunAt">) {
  if (!task.enabled) return 2;
  return task.nextRunAt === null ? 1 : 0;
}

export function groupScheduledTasks<T extends SplitFields>(
  tasks: readonly T[],
): ScheduledTaskGroups<T> {
  const upcoming: T[] = [];
  const archive: T[] = [];
  for (const task of tasks) (isArchivedTask(task) ? archive : upcoming).push(task);
  upcoming.sort((a, b) => {
    const rank = upcomingRank(a) - upcomingRank(b);
    if (rank !== 0) return rank;
    if (a.nextRunAt !== null && b.nextRunAt !== null && a.nextRunAt !== b.nextRunAt) {
      return Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt);
    }
    return 0; // Stable sort keeps the server's order (newest created first) for ties.
  });
  const lastActivity = (task: T) => Date.parse(task.lastRunAt ?? task.updatedAt);
  archive.sort((a, b) => lastActivity(b) - lastActivity(a));
  return {
    upcoming,
    archive,
    archiveFailed: archive.filter((task) => task.lastRunStatus === "failed").length,
  };
}
