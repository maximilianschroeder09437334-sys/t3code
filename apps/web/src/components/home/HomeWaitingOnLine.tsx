import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ResolvedThreadWait } from "@t3tools/client-runtime/state/thread-wait";

import { liveWaitTargets, openWaitTargets, waitTargetOpenLabel } from "../WaitingOn.logic";
import { WaitingOnPopover, WaitTargetName, WaitTargetOpenButton } from "../WaitingOnPopover";
import { useGT, useMessages } from "gt-react";

/**
 * "Waiting on <kind> <first> [Open] +N"; +N lists every open target. With "Also running", a running
 * thread lists the targets it also has going.
 */
export function HomeWaitingOnLine(props: {
  thread: EnvironmentThreadShell;
  wait: ResolvedThreadWait;
  alsoRunning?: boolean;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const alsoRunning = props.alsoRunning === true;
  const label = alsoRunning ? gt`Also running` : gt`Waiting on`;
  const targets = alsoRunning ? liveWaitTargets(props.wait) : openWaitTargets(props.wait);
  const first = targets[0];
  if (first === undefined) return null;
  const waiter = { environmentId: props.thread.environmentId, threadId: props.thread.id };
  const more = targets.length - 1;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1 text-xs text-muted-foreground @max-[40rem]:basis-full">
      <span className="min-w-0 truncate @max-[40rem]:line-clamp-2 @max-[40rem]:whitespace-normal">
        {label} <WaitTargetName target={first} />
        {first.suffix === undefined ? null : (
          <span className={first.suffix === "needs you" ? "text-warning-foreground" : undefined}>
            {" "}
            · {first.suffix}
          </span>
        )}
      </span>
      <WaitTargetOpenButton
        waiter={waiter}
        target={first}
        label={waitTargetOpenLabel(first, resolveMessage)}
        className="shrink-0"
      />
      {more > 0 ? (
        <WaitingOnPopover
          waiter={waiter}
          wait={props.wait}
          targets={targets}
          label={label}
          align="start"
          trigger={
            <button
              type="button"
              aria-label={
                alsoRunning
                  ? gt`Show all ${{ targetsCount: targets.length }} things this also runs`
                  : gt`Show all ${{ targetsCount: targets.length }} things this is waiting on`
              }
              className="shrink-0 rounded-sm px-1 tabular-nums hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          +{more}
        </WaitingOnPopover>
      ) : null}
    </span>
  );
}
