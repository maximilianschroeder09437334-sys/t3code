import type { HomeDashboardSection } from "@t3tools/client-runtime/state/homeDashboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

/** How Home lists its rows: grouped by section and project, or one list of the newest first. */
export type HomeLayout = "grouped" | "recent";

export const DEFAULT_HOME_LAYOUT: HomeLayout = "grouped";

/** The moment a Home row's age counts from: when it started asking, started running or finished. */
export function homeRowTimestamp(
  thread: EnvironmentThreadShell,
  section: HomeDashboardSection,
): string {
  return section === "needs"
    ? (thread.pendingUserInputAt ?? thread.latestRun?.completedAt ?? thread.updatedAt)
    : section === "running"
      ? (thread.latestRun?.startedAt ?? thread.latestRun?.requestedAt ?? thread.updatedAt)
      : (thread.latestRun?.completedAt ?? thread.updatedAt);
}

function formatAge(from: string, now: string): string {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(now);
  const minutes =
    Number.isFinite(fromMs) && Number.isFinite(toMs)
      ? Math.max(0, Math.floor((toMs - fromMs) / 60_000))
      : 0;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(minutes / 1440);
  const weeks = Math.floor(days / 7);
  return minutes < 60
    ? `${minutes} min`
    : hours < 24
      ? `${hours} h`
      : days < 7
        ? `${days} ${days === 1 ? "day" : "days"}`
        : `${weeks} ${weeks === 1 ? "week" : "weeks"}`;
}

/** The grouped list's label: "waiting 5 min", "running 5 min", "replied 5 min ago" ("done" only once wrapped up). */
export function homeAgeLabel(
  thread: EnvironmentThreadShell,
  section: HomeDashboardSection,
  now: string,
): string {
  const age = formatAge(homeRowTimestamp(thread, section), now);
  return section === "needs" || section === "waiting"
    ? `waiting ${age}`
    : section === "running"
      ? `running ${age}`
      : section === "wrapped"
        ? `done ${age} ago`
        : `replied ${age} ago`;
}

function clockTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** When a run started, in the viewer's time zone: "14:05", "Mon 14:05" within a week, else "3 Dec". */
function formatStartedAt(startedAt: string, now: string): string {
  const started = new Date(startedAt);
  const current = new Date(now);
  if (Number.isNaN(started.getTime()) || Number.isNaN(current.getTime())) return "?";
  const sameDay = started.toDateString() === current.toDateString();
  if (sameDay) return clockTime(started);
  const ageMs = current.getTime() - started.getTime();
  if (ageMs < 6 * 24 * 60 * 60_000) return `${WEEKDAYS[started.getDay()]} ${clockTime(started)}`;
  return `${started.getDate()} ${MONTHS[started.getMonth()]}`;
}

/** The time-sorted list's label: "replied 5 min ago", "running since 14:05", "waiting 5 min". */
export function homeRecentLabel(
  thread: EnvironmentThreadShell,
  section: HomeDashboardSection,
  now: string,
): string {
  return section === "running"
    ? `running since ${formatStartedAt(homeRowTimestamp(thread, section), now)}`
    : homeAgeLabel(thread, section, now);
}

/** Rows newest first by the moment their label counts from; ties keep their order. */
export function sortHomeRowsByRecency<
  T extends { readonly thread: EnvironmentThreadShell; readonly section: HomeDashboardSection },
>(rows: ReadonlyArray<T>): ReadonlyArray<T> {
  const timeOf = (row: T) => {
    const ms = Date.parse(homeRowTimestamp(row.thread, row.section));
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  };
  return rows
    .map((row, index) => ({ row, index, time: timeOf(row) }))
    .sort((a, b) => (a.time === b.time ? a.index - b.index : b.time - a.time))
    .map(({ row }) => row);
}
