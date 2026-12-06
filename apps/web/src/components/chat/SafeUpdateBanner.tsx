import type { SafeUpdateStatus } from "@t3tools/contracts";
import {
  safeUpdateBannerModel,
  safeUpdateClockLabel,
  safeUpdateCountdownLabel,
  safeUpdateWaitingLabel,
  type SafeUpdateBannerModel,
  type SafeUpdateStep,
} from "@t3tools/client-runtime/state/safe-update";
import { useGT } from "gt-react";
import { InfoIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** `M:SS` until T3 is back, ticking each second; empty when the server gave no time. */
function SafeUpdateCountdown(props: { readonly backAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-second timer keeps the countdown in step with the clock while mounted
  useEffect(() => {
    if (props.backAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [props.backAt]);
  return <span data-safe-update-countdown>{safeUpdateCountdownLabel(props.backAt, now)}</span>;
}

function SafeUpdateSteps(props: {
  readonly model: SafeUpdateBannerModel;
  readonly stepLabels: Readonly<Record<SafeUpdateStep, string>>;
  readonly minutesLabel: string | null;
  /** The countdown replaces the minutes while T3 is closed (restarting). */
  readonly countdownLabel: string | null;
}) {
  const { model } = props;
  const doneCount = model.steps.filter((entry) => entry.state === "done").length;
  const restarting = model.kind === "restarting";
  return (
    <div className="flex flex-col gap-1.5" data-safe-update-steps>
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted-foreground">
        {model.steps.map((entry, index) => (
          <li
            key={entry.step}
            data-step-state={entry.state}
            aria-current={entry.state === "now" ? "step" : undefined}
            className={cn(
              "inline-flex items-center gap-1",
              entry.state === "done" && "text-success-foreground",
              entry.state === "now" && "font-medium text-foreground",
            )}
          >
            {index > 0 ? <span className="opacity-40">›</span> : null}
            <span
              className={cn(
                "size-1.5 rounded-full bg-muted-foreground/50",
                entry.state === "done" && "bg-success opacity-100",
                entry.state === "now" &&
                  (restarting ? "bg-warning" : "bg-info") +
                    " motion-safe:animate-pulse motion-reduce:animate-none",
              )}
            />
            {props.stepLabels[entry.step]}
          </li>
        ))}
        {model.kind === "restarting" && model.backAt !== null ? (
          <li className="ms-auto whitespace-nowrap tabular-nums">
            <SafeUpdateCountdown backAt={model.backAt} /> {props.countdownLabel}
          </li>
        ) : props.minutesLabel === null ? null : (
          <li className="ms-auto whitespace-nowrap tabular-nums">{props.minutesLabel}</li>
        )}
      </ol>
      <div
        className={cn(
          "h-0.5 overflow-hidden rounded-full",
          restarting ? "bg-warning/20" : "bg-info/20",
        )}
        aria-hidden
      >
        <div
          className={cn("h-full", restarting ? "bg-warning" : "bg-info")}
          style={{ width: `${((doneCount + 0.5) / model.steps.length) * 100}%` }}
        />
      </div>
    </div>
  );
}

/**
 * The composer notice for a safe update running on this thread's server: blue while it updates,
 * amber once T3 closes or restarts (also when the connection drops, which then is the restart).
 */
export function useSafeUpdateBannerItem(
  serverConfig: { readonly safeUpdate?: SafeUpdateStatus | undefined } | null,
  connected: boolean,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const model = safeUpdateBannerModel(serverConfig?.safeUpdate, connected);
  if (model === null) return null;
  const stepLabels: Record<SafeUpdateStep, string> = {
    checking: gt("Checking"),
    saving: gt("Saving"),
    installing: gt("Installing"),
    restarting: gt("Restarting"),
  };
  const minutesLabel =
    model.minutesLeft === null ? null : gt("~{minutes} min left", { minutes: model.minutesLeft });
  const restarting = model.kind === "restarting";
  const backLabel = model.backAt === null ? null : safeUpdateClockLabel(model.backAt);
  if (model.kind === "waiting")
    return {
      id: "safe-update",
      variant: "info",
      group: "environment",
      icon: <InfoIcon />,
      title: gt("Update ready, waiting for: {threads}", {
        threads: safeUpdateWaitingLabel(model.waitingFor),
      }),
      description: gt("Nothing is held. T3 updates as soon as they finish."),
    };
  return {
    id: "safe-update",
    variant: restarting ? "warning" : "info",
    group: "environment",
    icon: restarting ? <RefreshCwIcon /> : <InfoIcon />,
    title: restarting
      ? backLabel === null
        ? gt("T3 is updating, back in about 1 min")
        : gt("T3 is updating, back ~{time}", { time: backLabel })
      : model.minutesLeft === null
        ? gt("T3 closes soon, update to {version}", { version: model.versionLabel })
        : gt("T3 closes in about {minutes} min, update to {version}", {
            minutes: model.minutesLeft,
            version: model.versionLabel,
          }),
    description: restarting
      ? gt("Don't reopen it. It reopens by itself.")
      : backLabel === null
        ? gt("It reopens by itself.")
        : gt("It reopens by itself at ~{time}", { time: backLabel }),
    children: (
      <SafeUpdateSteps
        model={model}
        stepLabels={stepLabels}
        minutesLabel={minutesLabel}
        countdownLabel={gt("left")}
      />
    ),
  };
}
