import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMemo } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { usePendingThreadOrder } from "../../state/thread-order";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { getThreadListV2OrderedSection } from "../threads/threadListV2";
import { computeThreadMoveAvailability, type ThreadMoveAvailability } from "../threads/threadOrder";

/** What Home's Pinned section needs to offer Move up / Move down and to show a move at once. */
export interface HomePinReorder {
  /** Pinned thread keys in the order the Chats list shows them, a pending move applied. */
  readonly shownOrder: ReadonlyArray<string>;
  readonly availability: ReadonlyMap<string, ThreadMoveAvailability>;
  /** Environments whose server can store a new pin order. */
  readonly supportedEnvironmentIds: ReadonlySet<EnvironmentId>;
}

/**
 * Plans moves against every pinned thread the client holds, not just the ones Home shows, so a
 * filter or search never changes what a move does (as in the Chats list).
 */
export function useHomePinReorder(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  now: string,
): HomePinReorder {
  const { pinReorderEnvironmentIds, settlementEnvironmentIds, snoozeEnvironmentIds } = useAtomValue(
    threadListEnvironmentsAtom,
  );
  const pendingOrder = usePendingThreadOrder();
  const queuedThreadKeys = useQueuedThreadKeys();
  return useMemo(() => {
    const ordered = getThreadListV2OrderedSection({
      threads,
      section: "pinned",
      pendingOrder,
      now,
      settlementEnvironmentIds,
      snoozeEnvironmentIds,
      queuedThreadKeys,
    });
    return {
      shownOrder: ordered.map((thread) => scopedThreadKey(thread.environmentId, thread.id)),
      availability: computeThreadMoveAvailability({
        allThreads: threads,
        section: "pinned",
        pendingOrder,
        reorderableEnvironmentIds: pinReorderEnvironmentIds,
        ordered,
      }),
      supportedEnvironmentIds: pinReorderEnvironmentIds,
    };
  }, [
    now,
    pendingOrder,
    pinReorderEnvironmentIds,
    queuedThreadKeys,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    threads,
  ]);
}
