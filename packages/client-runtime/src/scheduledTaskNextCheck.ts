import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { mSource, msg, type M } from "gt-i18n";
import {
  formatHistoryClockTime,
  formatHistoryDateTime,
  isSameHistoryDay,
} from "./state/threadHistoryTime.ts";
import type { ThreadListStatus } from "./state/threadStatus.ts";

/**
 * Idle rows show their next scheduled check (D589) beside whatever status they have (New reply,
 * Failed, Woke). Running rows and rows that need someone keep their line as it is.
 */
export function statusShowsNextCheck(status: ThreadListStatus): boolean {
  return status === "ready" || status === "failed" || status === "limited";
}

export type NextCheckTaskFields = Pick<
  ScheduledTask,
  "threadId" | "enabled" | "archived" | "nextRunAt" | "blockedByPolicy"
>;

/**
 * Each thread's next scheduled check (D589): the earliest future run among the enabled tasks bound
 * to it. Paused, archived and policy-blocked tasks never run, so they never count; neither does a
 * run time that already passed.
 */
export function nextCheckByThread(
  tasks: ReadonlyArray<NextCheckTaskFields>,
  nowMs: number,
): ReadonlyMap<string, string> {
  const earliest = new Map<string, { readonly iso: string; readonly ms: number }>();
  for (const task of tasks) {
    if (task.threadId === null || !task.enabled || task.archived === true) continue;
    if (task.blockedByPolicy !== undefined || task.nextRunAt === null) continue;
    const ms = Date.parse(task.nextRunAt);
    if (!Number.isFinite(ms) || ms <= nowMs) continue;
    const current = earliest.get(task.threadId);
    if (current === undefined || ms < current.ms) {
      earliest.set(task.threadId, { iso: task.nextRunAt, ms });
    }
  }
  return new Map([...earliest].map(([threadId, next]) => [threadId, next.iso]));
}

/**
 * "Next check 11:05 AM" today, else with the day history rows use: "Next check Tomorrow 9:00 AM",
 * "Next check Mon 9:00 AM", "Next check Dec 18, 9:00 AM". 12-hour with AM or PM (D467) unless the
 * timestamp setting asks for 24-hour.
 */
export function formatNextCheckLabel(
  nextRunAt: string,
  now: string,
  options: { readonly timestampFormat?: TimestampFormat; readonly timeZone?: string } = {},
  resolve: M = mSource,
): string | null {
  const ms = Date.parse(nextRunAt);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(ms)) return null;
  const hour12 = options.timestampFormat !== "24-hour";
  const when =
    Number.isFinite(nowMs) && isSameHistoryDay(ms, nowMs, options.timeZone)
      ? formatHistoryClockTime(nextRunAt, options.timeZone, { hour12 })
      : formatHistoryDateTime(nextRunAt, now, options.timeZone, resolve, { hour12 });
  return resolve(
    msg({ context: "when a thread's scheduled task runs next" })`Next check ${{ when }}`,
  );
}
