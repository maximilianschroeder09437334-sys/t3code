import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { parseThreadKey, threadKey } from "./entities.ts";

import { homeChainEntryLabel } from "./homeDashboard.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { resolveThreadPredecessors } from "./threadSupersession.ts";

/** Shown by a predecessors list that has no entries. */
export const NO_PREDECESSORS_LABEL = "No earlier threads";

export interface ThreadPredecessorEntry {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly finishing: boolean;
  readonly title: string;
  /** English. Headers translate at render with `homeChainEntryText`. */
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
    title: previous.title,
    ...homeChainEntryLabel(previous),
  }));
}

const EMPTY_ENTRIES: ReadonlyArray<ThreadPredecessorEntry> = [];

function sameEntries(
  left: ReadonlyArray<ThreadPredecessorEntry>,
  right: ReadonlyArray<ThreadPredecessorEntry>,
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (entry, index) =>
        entry.environmentId === right[index]?.environmentId &&
        entry.threadId === right[index]?.threadId &&
        entry.finishing === right[index]?.finishing &&
        entry.text === right[index]?.text,
    )
  );
}

/**
 * Per-thread predecessors atoms over a thread shells atom. Each keeps its previous array while the
 * entries are unchanged, so a header re-renders only when its own chain changes.
 */
export function makeThreadPredecessorsAtom(
  threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>,
) {
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    let previous = EMPTY_ENTRIES;
    return Atom.make((get) => {
      const next = threadPredecessorEntries(get(threadShellsAtom), ref);
      if (!sameEntries(previous, next)) previous = next.length === 0 ? EMPTY_ENTRIES : next;
      return previous;
    }).pipe(Atom.withLabel(`thread-predecessors:${key}`));
  });
  return (ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  }): Atom.Atom<ReadonlyArray<ThreadPredecessorEntry>> => family(threadKey(ref));
}

/**
 * What a plain click or tap on the thread title does. A thread with earlier threads lists them; one
 * without opens the options so the click is never dead. Right-click and long-press always open the
 * options.
 */
export function threadTitlePrimaryAction(predecessorCount: number): "predecessors" | "options" {
  return predecessorCount > 0 ? "predecessors" : "options";
}
