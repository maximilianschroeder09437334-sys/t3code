import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import {
  formatNextCheckLabel,
  nextCheckByThread,
} from "@t3tools/client-runtime/scheduled-task-next-check";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useMessages } from "gt-react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { serverEnvironment } from "../../state/server";

type TasksByEnvironment = ReadonlyArray<readonly [EnvironmentId, ReadonlyArray<ScheduledTask>]>;

// One live task list per environment for the whole list, never one per row. Keyed by the joined
// environment ids so the same set reuses one atom.
const tasksByEnvironmentAtom = Atom.family((environmentKey: string) =>
  Atom.make((get): TasksByEnvironment => {
    const lists: Array<readonly [EnvironmentId, ReadonlyArray<ScheduledTask>]> = [];
    for (const id of environmentKey.split("\n")) {
      if (id === "") continue;
      const environmentId = id as EnvironmentId;
      const result = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      const data = AsyncResult.getOrElse(result, () => null);
      if (data !== null) lists.push([environmentId, data.tasks]);
    }
    return lists;
  }).pipe(Atom.withEquality<TasksByEnvironment>(Equal.equals)),
);

/**
 * "Next check 11:05 AM" per thread row key (D589): the earliest future run of the enabled
 * scheduled tasks bound to each thread. Rows without one are absent.
 */
export function useThreadNextChecks(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyMap<string, string> {
  const environmentKey = [...environmentIds].sort().join("\n");
  const lists = useAtomValue(tasksByEnvironmentAtom(environmentKey));
  const resolve = useMessages();
  const nowMs = useNowMinuteMs();
  const now = new Date(nowMs).toISOString();
  const labels = new Map<string, string>();
  for (const [environmentId, tasks] of lists) {
    for (const [threadId, nextRunAt] of nextCheckByThread(tasks, nowMs)) {
      const label = formatNextCheckLabel(nextRunAt, now, {}, resolve);
      if (label !== null) labels.set(scopedThreadKey(environmentId, threadId as ThreadId), label);
    }
  }
  return labels;
}
