import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { searchThreadList } from "@t3tools/client-runtime/state/thread-list";

/**
 * The threads Home shows for the thread list's environment and project filter and its search box:
 * the same scope and the same matches as the Chats list (title ranking with typo fallback, plus
 * threads whose messages match on the server). Without a query only the scope applies.
 */
export function filterHomeThreads(
  input: HomeThreadFilterInput,
): ReadonlyArray<EnvironmentThreadShell> {
  return filterHomeThreadsWithMatches(input).threads;
}

export interface HomeThreadFilterInput {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs:
    | ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly projectId: ProjectId }>
    | null
    | undefined;
  readonly searchQuery: string;
  readonly contentMatchKeys?: ReadonlySet<string>;
  readonly nowMs: number;
}

/**
 * `filterHomeThreads` plus the keys of threads listed only because their messages match: only
 * those rows show the matching message and open at it, as in the Chats list.
 */
export function filterHomeThreadsWithMatches(input: HomeThreadFilterInput): {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly contentOnlyKeys: ReadonlySet<string>;
} {
  const projectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)))
    : null;
  const scoped =
    input.environmentId === null && projectKeys === null
      ? input.threads
      : input.threads.filter(
          (thread) =>
            (input.environmentId === null || thread.environmentId === input.environmentId) &&
            (projectKeys === null ||
              projectKeys.has(scopedProjectKey(thread.environmentId, thread.projectId))),
        );
  const query = foldSearchQuery(input.searchQuery);
  if (query.length === 0) return { threads: scoped, contentOnlyKeys: new Set() };
  const titleMatches = new Set(searchThreadList(scoped, query, undefined, input.nowMs).results);
  const contentOnlyKeys = new Set<string>();
  const matching = scoped.filter((thread) => {
    if (titleMatches.has(thread)) return true;
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    if (input.contentMatchKeys?.has(key) !== true) return false;
    contentOnlyKeys.add(key);
    return true;
  });
  return { threads: matching, contentOnlyKeys };
}
