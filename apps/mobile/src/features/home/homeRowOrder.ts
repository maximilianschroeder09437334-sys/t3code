import type { HomeDashboardSection } from "@t3tools/client-runtime/state/homeDashboard";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { sortHomeRowsByRecency, type HomeLayout } from "./homeRowAge";

/** The sections Home's grouped layout lists, top to bottom. */
export const HOME_SECTION_ORDER = ["needs", "waiting", "done", "wrapped", "running"] as const;

interface HomeOrderRow {
  readonly thread: EnvironmentThreadShell;
  readonly section: HomeDashboardSection;
  readonly projectKey: string;
}

/** One group per project, in the order the rows first name it. */
export function groupHomeRowsByProject<T extends { readonly projectKey: string }>(
  rows: ReadonlyArray<T>,
): ReadonlyArray<{ readonly key: string; readonly rows: ReadonlyArray<T> }> {
  return [...new Set(rows.map((row) => row.projectKey))].map((key) => ({
    key,
    rows: rows.filter((row) => row.projectKey === key),
  }));
}

/**
 * The rows below the Pinned section in the order Home draws them: by time in the "recent"
 * layout, else by section and then project. Keyboard jumps count rows in this order.
 */
export function orderHomeRows<T extends HomeOrderRow>(
  rows: ReadonlyArray<T>,
  layout: HomeLayout,
): ReadonlyArray<T> {
  if (layout === "recent") return sortHomeRowsByRecency(rows);
  return HOME_SECTION_ORDER.flatMap((section) =>
    groupHomeRowsByProject(rows.filter((row) => row.section === section)).flatMap(
      (group) => group.rows,
    ),
  );
}

/** Every thread Home draws, top to bottom: the pinned rows first, then the rest. */
export function homeVisibleThreads<T extends HomeOrderRow>(input: {
  readonly pinned: ReadonlyArray<T>;
  readonly rest: ReadonlyArray<T>;
  readonly layout: HomeLayout;
}): ReadonlyArray<EnvironmentThreadShell> {
  return [...input.pinned, ...orderHomeRows(input.rest, input.layout)].map((row) => row.thread);
}
