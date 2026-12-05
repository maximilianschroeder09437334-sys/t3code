/**
 * Home's project pills are multi-select. The selection is the set of chosen project keys; none
 * chosen means no project filter, so a fresh Home lists everything. The "All" pill selects every
 * project, and tapping it again clears the selection.
 */
export type ProjectSelection = ReadonlyArray<string>;

/** Drops chosen keys that are no longer listed (a removed project must not filter everything out). */
export function normalizeProjectSelection(
  selection: ProjectSelection,
  availableKeys: ReadonlyArray<string>,
): ProjectSelection {
  const available = new Set(availableKeys);
  const kept = selection.filter((key) => available.has(key));
  return kept.length === selection.length ? selection : kept;
}

export function toggleProjectSelection(selection: ProjectSelection, key: string): ProjectSelection {
  return selection.includes(key) ? selection.filter((entry) => entry !== key) : [...selection, key];
}

/** Every listed project is chosen: the "All" pill glows. */
export function isEveryProjectSelected(
  selection: ProjectSelection,
  availableKeys: ReadonlyArray<string>,
): boolean {
  return availableKeys.length > 0 && availableKeys.every((key) => selection.includes(key));
}

/** The "All" pill: selects every project, or clears the selection when all are already chosen. */
export function toggleAllProjects(
  selection: ProjectSelection,
  availableKeys: ReadonlyArray<string>,
): ProjectSelection {
  return isEveryProjectSelected(selection, availableKeys) ? [] : [...availableKeys];
}

/** Whether a row of this project is listed. Empty selection lists every project. */
export function projectSelectionIncludes(selection: ProjectSelection, key: string): boolean {
  return selection.length === 0 || selection.includes(key);
}
