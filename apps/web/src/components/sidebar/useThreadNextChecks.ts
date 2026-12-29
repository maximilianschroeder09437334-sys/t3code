import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  formatNextCheckLabel,
  nextCheckByThread,
} from "@t3tools/client-runtime/scheduled-task-next-check";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import type { MessageResolver } from "~/i18n/messages";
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
export function useThreadNextChecks(input: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  /** Minute tick, ISO. */
  readonly now: string;
  readonly timestampFormat: TimestampFormat;
  readonly resolve: MessageResolver;
}): ReadonlyMap<string, string> {
  const environmentKey = [...input.environmentIds].sort().join("\n");
  const lists = useAtomValue(tasksByEnvironmentAtom(environmentKey));
  const { now, timestampFormat, resolve } = input;
  const labels = new Map<string, string>();
  const nowMs = Date.parse(now);
  for (const [environmentId, tasks] of lists) {
    for (const [threadId, nextRunAt] of nextCheckByThread(tasks, nowMs)) {
      const label = formatNextCheckLabel(nextRunAt, now, { timestampFormat }, resolve);
      if (label === null) continue;
      labels.set(scopedThreadKey(scopeThreadRef(environmentId, threadId as ThreadId)), label);
    }
  }
  return labels;
}
