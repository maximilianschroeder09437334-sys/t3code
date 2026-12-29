import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { parseThreadKey, threadKey } from "./entities.ts";
import { homeChainEntryLabel } from "./homeDashboard.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  resolveThreadHistoryTime,
  sortThreadsByHistory,
  type ThreadHistoryTime,
} from "./threadHistoryTime.ts";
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
  readonly latestConversationMessageAt: string | null;
  readonly settledAt: string | null;
  readonly history: ThreadHistoryTime;
}

/** The thread header's predecessors list: nearest first, text from the Home chain entry label. */
export function threadPredecessorEntries(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  active: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
): ReadonlyArray<ThreadPredecessorEntry> {
  // D578: newest finish (handoff) first, not walk order.
  return sortThreadsByHistory(resolveThreadPredecessors(threads, active)).map((previous) => ({
    environmentId: previous.environmentId,
    threadId: previous.id,
    title: previous.title,
    ...homeChainEntryLabel(previous),
    history: resolveThreadHistoryTime(previous),
    latestConversationMessageAt: previous.latestConversationMessageAt ?? null,
    settledAt: previous.settledAt ?? null,
  }));
}

/** Above this many earlier threads the pickers get a title filter, so an old one is easy to find. */
export const PREDECESSOR_FILTER_MIN = 8;

/** Case-insensitive title match; an empty query keeps every entry. */
export function filterPredecessorEntries(
  entries: ReadonlyArray<ThreadPredecessorEntry>,
  query: string,
): ReadonlyArray<ThreadPredecessorEntry> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return entries;
  return entries.filter((entry) => entry.title.toLowerCase().includes(needle));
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
        entry.text === right[index]?.text &&
        entry.latestConversationMessageAt === right[index]?.latestConversationMessageAt &&
        entry.settledAt === right[index]?.settledAt &&
        entry.history.kind === right[index]?.history.kind &&
        entry.history.at === right[index]?.history.at,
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
