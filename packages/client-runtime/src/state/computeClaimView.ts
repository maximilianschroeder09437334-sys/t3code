import type { ComputeClaimSnapshot } from "@t3tools/contracts";

import type { ComputeClaimEnvironmentSnapshot } from "./computeClaim.ts";

/** "25 min", "1 h 5 min", "less than 1 min": how long a claim still runs. Past its ETA reads as overdue. */
export function formatClaimTimeLeft(etaAtMs: number, nowMs: number): string {
  const minutes = Math.ceil((etaAtMs - nowMs) / 60_000);
  if (minutes <= 0) return "overdue";
  if (minutes < 2) return "less than 1 min";
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

const CLOCK_FORMAT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** 12-hour clock with AM or PM, in the viewer's own zone. */
export function formatClaimClock(epochMs: number): string {
  return CLOCK_FORMAT.format(epochMs);
}

export interface ComputeClaimIndicator {
  readonly environmentId: ComputeClaimEnvironmentSnapshot["environmentId"];
  readonly snapshot: ComputeClaimSnapshot;
}

/**
 * The environment whose claim the header indicator shows: the first with a running claim, else
 * the first with a gaming window or a Stop hold. Null hides the indicator.
 */
export function pickComputeClaimIndicator(
  environments: ReadonlyArray<ComputeClaimEnvironmentSnapshot>,
): ComputeClaimIndicator | null {
  const active = environments.flatMap(({ environmentId, snapshot }) =>
    snapshot !== null && snapshot.state === "ok" ? [{ environmentId, snapshot }] : [],
  );
  return (
    active.find(({ snapshot }) => snapshot.claim !== null) ??
    active.find(({ snapshot }) => snapshot.gaming.enabled || snapshot.stopRequest !== null) ??
    null
  );
}
