import type { SafeUpdateStatus } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/** A run as the queue knows it: its request time is a DateTime in projections, a string on the wire. */
export interface HeldRunTiming {
  readonly queueHeld?: boolean | undefined;
  readonly requestedAt: string | DateTime.DateTime;
}

export type SafeUpdateStep = "checking" | "saving" | "installing" | "restarting";
export type SafeUpdateStepState = "done" | "now" | "todo";

const SAFE_UPDATE_STEPS: ReadonlyArray<SafeUpdateStep> = [
  "checking",
  "saving",
  "installing",
  "restarting",
];

const STEP_OF_PHASE: Record<SafeUpdateStatus["phase"], SafeUpdateStep> = {
  preparing: "checking",
  // New runs are held once the rollback is proven, which is the saved step.
  holding: "saving",
  saving: "saving",
  installing: "installing",
  restarting: "restarting",
};

/** Phases after which the server closes: a client that loses it then sees an expected restart. */
const CLOSING_PHASES: ReadonlySet<SafeUpdateStatus["phase"]> = new Set([
  "saving",
  "installing",
  "restarting",
]);

/** Whole minutes left, at least 1 while there is time left; null when unknown or nothing is left. */
export function safeUpdateMinutesLeft(etaSeconds: number | null): number | null {
  if (etaSeconds === null || etaSeconds <= 0) return null;
  return Math.max(1, Math.ceil(etaSeconds / 60));
}

export interface SafeUpdateBannerModel {
  /** `restarting` is the warning shown while T3 is, or is about to be, closed. */
  readonly kind: "updating" | "restarting";
  readonly targetVersion: string;
  readonly steps: ReadonlyArray<{
    readonly step: SafeUpdateStep;
    readonly state: SafeUpdateStepState;
  }>;
  readonly minutesLeft: number | null;
}

/**
 * What the update banner shows. `connected` false means the server is gone: during an update that
 * is the restart, so the last phase it reported decides, and a closing phase shows the restart
 * notice. A new connection delivers a fresh status (or none) and clears it.
 */
export function safeUpdateBannerModel(
  status: SafeUpdateStatus | null | undefined,
  connected: boolean,
): SafeUpdateBannerModel | null {
  if (status === null || status === undefined) return null;
  const restarting =
    status.phase === "restarting" || (!connected && CLOSING_PHASES.has(status.phase));
  const current = restarting ? "restarting" : STEP_OF_PHASE[status.phase];
  const currentIndex = SAFE_UPDATE_STEPS.indexOf(current);
  return {
    kind: restarting ? "restarting" : "updating",
    targetVersion: status.targetVersion,
    steps: SAFE_UPDATE_STEPS.map((step, index) => ({
      step,
      state: index < currentIndex ? "done" : index === currentIndex ? "now" : "todo",
    })),
    minutesLeft: connected ? safeUpdateMinutesLeft(status.etaSeconds) : null,
  };
}

/**
 * Whether a held run waits for the safe update, not for an idle hold or a stop. Only runs queued
 * since the update began holding new runs qualify; an older held run was held for another reason.
 */
export function isRunHeldForSafeUpdate(
  status: SafeUpdateStatus | null | undefined,
  run: HeldRunTiming,
): boolean {
  if (status === null || status === undefined || status.phase === "preparing") return false;
  if (run.queueHeld !== true) return false;
  if (status.holdingSince === undefined) return true;
  const since = Date.parse(status.holdingSince);
  const requested =
    typeof run.requestedAt === "string"
      ? Date.parse(run.requestedAt)
      : DateTime.toEpochMillis(run.requestedAt);
  return Number.isNaN(since) || Number.isNaN(requested) || requested >= since;
}

/**
 * The line under a thread's Held pill when its held runs wait for the update: how long, or null
 * for the pill alone. `minutes` is null when the time left is unknown.
 */
export function safeUpdateHeldNote(
  status: SafeUpdateStatus | null | undefined,
  runs: ReadonlyArray<HeldRunTiming>,
): { readonly minutes: number | null } | null {
  if (status === null || status === undefined) return null;
  if (!runs.some((run) => isRunHeldForSafeUpdate(status, run))) return null;
  return { minutes: safeUpdateMinutesLeft(status.etaSeconds) };
}

/**
 * `.35` for `0.1.9-nightly.20261205.35`: the build number people compare. A version without
 * dotted pre-release parts shows whole.
 */
export function updateVersionLabel(version: string): string {
  const prerelease = version.split("-").slice(1).join("-");
  const build = prerelease.split(".").at(-1);
  return prerelease.includes(".") && build !== undefined && build !== "" ? `.${build}` : version;
}

/**
 * Whether to tell the user an update arrived: the server runs another version than the one this
 * device last saw. The first sighting only records. Persist `remember` and show at most once.
 */
export function decideUpdateInstalledToast(input: {
  readonly lastSeenVersion: string | null;
  readonly serverVersion: string;
}): { readonly show: boolean; readonly remember: string } {
  return {
    show: input.lastSeenVersion !== null && input.lastSeenVersion !== input.serverVersion,
    remember: input.serverVersion,
  };
}
