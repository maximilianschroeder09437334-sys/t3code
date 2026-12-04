import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { rankThreadsBySearch } from "../threads/threadListV2";

/**
 * The threads Home shows for the thread list's environment and project filter and its search box:
 * the same scope and the same matches as the Chats list (title ranking with typo fallback, plus
 * threads whose messages match on the server). Without a query only the scope applies.
 */
export function filterHomeThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs:
    | ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly projectId: ProjectId }>
    | null
    | undefined;
  readonly searchQuery: string;
  readonly contentMatchKeys?: ReadonlySet<string>;
  readonly nowMs: number;
}): ReadonlyArray<EnvironmentThreadShell> {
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
  if (query.length === 0) return scoped;
  const titleMatches = new Set(rankThreadsBySearch(scoped, query, input.nowMs));
  return scoped.filter(
    (thread) =>
      titleMatches.has(thread) ||
      input.contentMatchKeys?.has(
        threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id }),
      ) === true,
  );
}
