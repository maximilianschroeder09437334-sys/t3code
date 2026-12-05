import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { homeChainEntryLabel } from "./homeDashboard.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { resolveThreadPredecessors } from "./threadSupersession.ts";

/** Shown by a predecessors list that has no entries. */
export const NO_PREDECESSORS_LABEL = "No earlier threads";

export interface ThreadPredecessorEntry {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly finishing: boolean;
  readonly text: string;
}

/** The thread header's predecessors list: nearest first, text from the Home chain entry label. */
export function threadPredecessorEntries(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  active: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
): ReadonlyArray<ThreadPredecessorEntry> {
  return resolveThreadPredecessors(threads, active).map((previous) => ({
    environmentId: previous.environmentId,
    threadId: previous.id,
    ...homeChainEntryLabel(previous),
  }));
}

/**
 * What a plain click or tap on the thread title does. A thread with earlier threads lists them; one
 * without opens the options so the click is never dead. Right-click and long-press always open the
 * options.
 */
export function threadTitlePrimaryAction(predecessorCount: number): "predecessors" | "options" {
  return predecessorCount > 0 ? "predecessors" : "options";
}
