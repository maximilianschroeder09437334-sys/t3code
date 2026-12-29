import * as DateTime from "effect/DateTime";
import type { SafeUpdateFailure, SafeUpdateStatus } from "@t3tools/contracts/server";
import type { SafeUpdateReadyApk, SafeUpdateReadyBuild } from "@t3tools/contracts/safeUpdate";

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

/**
 * Phases where T3 is closed or closing this second: the amber "T3 is updating, back ~7:05 PM"
 * notice. Holding and saving only announce that it closes soon (blue).
 */
const RESTART_WINDOW_PHASES: ReadonlySet<SafeUpdateStatus["phase"]> = new Set(["installing"]);

export interface SafeUpdateBannerModel {
  /**
   * `restarting` is the warning shown in the restart window, while T3 is, or is about to be,
   * closed. `waiting`: the update is ready and only waits for `waitingFor`; nothing is held.
   */
  readonly kind: "updating" | "waiting" | "restarting";
  readonly targetVersion: string;
  readonly waitingFor: ReadonlyArray<{ readonly title: string; readonly reason: string }>;
  /** The running threads asked before anything is held; empty once T3 closes. */
  readonly threads: ReadonlyArray<SafeUpdateThreadModel>;
  readonly steps: ReadonlyArray<{
    readonly step: SafeUpdateStep;
    readonly state: SafeUpdateStepState;
  }>;
  readonly minutesLeft: number | null;
  /** The build people compare: `.38` for `0.1.9-nightly.20261205.38`. */
  readonly versionLabel: string;
  /** When T3 is expected back (epoch ms); null when the server did not say. Kept while it is closed. */
  readonly backAt: number | null;
}

export interface SafeUpdateThreadModel {
  readonly title: string;
  readonly ready: boolean;
  /** When it said it reaches its save point (epoch ms); null until it answered. */
  readonly readyAt: number | null;
}

/** What one thread told the update: at a save point, not answered, or when it will be. */
export type SafeUpdateThreadEta =
  | { readonly kind: "ready" }
  | { readonly kind: "unanswered" }
  /** `minutes` is null once the time it gave has passed. */
  | { readonly kind: "at"; readonly clock: string; readonly minutes: number | null };

export function safeUpdateThreadEta(
  thread: SafeUpdateThreadModel,
  nowMs: number,
): SafeUpdateThreadEta {
  if (thread.ready) return { kind: "ready" };
  if (thread.readyAt === null) return { kind: "unanswered" };
  return {
    kind: "at",
    clock: safeUpdateClockLabel(thread.readyAt),
    minutes: safeUpdateMinutesLeft((thread.readyAt - nowMs) / 1000),
  };
}

/** This device's clock as "7:05 PM", for the banner, the toast and the desktop dialog. */
export function safeUpdateClockLabel(epochMs: number): string {
  const parts = DateTime.toParts(
    DateTime.makeZonedUnsafe(epochMs, { timeZone: DateTime.zoneMakeLocal() }),
  );
  const minute = String(parts.minute).padStart(2, "0");
  return `${parts.hour % 12 || 12}:${minute} ${parts.hour < 12 ? "AM" : "PM"}`;
}

/** `M:SS` until `backAt`, never negative; null when the server gave no time. */
export function safeUpdateCountdownLabel(backAt: number | null, nowMs: number): string | null {
  if (backAt === null) return null;
  const seconds = Math.max(0, Math.round((backAt - nowMs) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function parseTime(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function statusBackAt(status: SafeUpdateStatus): number | null {
  return parseTime(status.backAt);
}

/**
 * How long a lost server still counts as the update's restart: install, restart and the new
 * version's check with room to spare. Past it the real "unavailable" warning shows again.
 */
export const SAFE_UPDATE_RESTART_NOTICE_LIMIT_MS = 10 * 60_000;

/**
 * What the update banner shows. Disconnected in a closing phase is the restart (amber notice);
 * disconnected earlier is not the update's doing, so no banner. A connected `restarting` is the
 * new version checking itself, so it stays the calm banner.
 */
export function safeUpdateBannerModel(
  status: SafeUpdateStatus | null | undefined,
  connected: boolean,
): SafeUpdateBannerModel | null {
  if (status === null || status === undefined) return null;
  if (!connected && !CLOSING_PHASES.has(status.phase)) return null;
  const lost = !connected;
  const waitingFor = status.waitingFor ?? [];
  const kind =
    lost || RESTART_WINDOW_PHASES.has(status.phase)
      ? "restarting"
      : waitingFor.length > 0
        ? "waiting"
        : "updating";
  const current = lost ? "restarting" : STEP_OF_PHASE[status.phase];
  const currentIndex = SAFE_UPDATE_STEPS.indexOf(current);
  return {
    kind,
    targetVersion: status.targetVersion,
    waitingFor,
    threads: lost
      ? []
      : (status.threads ?? []).map((thread) => ({
          title: thread.title,
          ready: thread.ready,
          readyAt: parseTime(thread.readyAt),
        })),
    steps: SAFE_UPDATE_STEPS.map((step, index) => ({
      step,
      state: index < currentIndex ? "done" : index === currentIndex ? "now" : "todo",
    })),
    minutesLeft: connected ? safeUpdateMinutesLeft(status.etaSeconds) : null,
    versionLabel: updateVersionLabel(status.targetVersion),
    backAt: statusBackAt(status),
  };
}

/** `Title (reason), Other (reason)`: the threads a postponed update waits for. */
export function safeUpdateWaitingLabel(waitingFor: SafeUpdateBannerModel["waitingFor"]): string {
  return waitingFor.map((thread) => `${thread.title} (${thread.reason})`).join(", ");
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
): {
  readonly minutes: number | null;
  /** `.38`: the update the message waits for. */
  readonly versionLabel: string;
  /** When T3 is expected back (epoch ms); null when unknown. */
  readonly backAt: number | null;
} | null {
  if (status === null || status === undefined) return null;
  if (!runs.some((run) => isRunHeldForSafeUpdate(status, run))) return null;
  return {
    minutes: safeUpdateMinutesLeft(status.etaSeconds),
    versionLabel: updateVersionLabel(status.targetVersion),
    backAt: statusBackAt(status),
  };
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
 * device last saw. The first sighting only records. While an update is still in flight nothing is
 * decided or recorded (`remember` null): the new version may still roll back, and the old one must
 * then not count as new. Persist a non-null `remember` and show at most once.
 */
export function decideUpdateInstalledToast(input: {
  readonly lastSeenVersion: string | null;
  readonly serverVersion: string;
  readonly updateInFlight?: boolean;
}): { readonly show: boolean; readonly remember: string | null } {
  if (input.updateInFlight === true) return { show: false, remember: null };
  return {
    show: input.lastSeenVersion !== null && input.lastSeenVersion !== input.serverVersion,
    remember: input.serverVersion,
  };
}

/**
 * How an update this device watched ended when its version did not stay. Only the server's report
 * decides: the old version alone also means a cancelled update, or a reconnect while one runs.
 * `watched` is the last `watch`: the target this device still waits to hear about.
 */
export function decideUpdateFailedNotice(input: {
  readonly watched: string | null;
  /** Null when no update is in flight. */
  readonly inFlightTarget: string | null;
  readonly serverVersion: string;
  readonly failure: SafeUpdateFailure | undefined;
}): {
  readonly notice: "cancelled" | "rolled_back" | null;
  readonly runningVersion: string;
  readonly watch: string | null;
} {
  const { watched, inFlightTarget, serverVersion, failure } = input;
  const installed = watched === serverVersion;
  const reported =
    inFlightTarget === null && watched !== null && !installed && failure?.targetVersion === watched;
  return {
    notice: !reported ? null : failure.cancelled === true ? "cancelled" : "rolled_back",
    runningVersion: updateVersionLabel(serverVersion),
    watch: inFlightTarget ?? (reported || installed ? null : watched),
  };
}

export type ReadyUpdateModel =
  | { readonly state: "hidden" }
  | {
      /** `updating`: an update is already running, so nothing can be started. */
      readonly state: "ready" | "updating";
      readonly version: string;
      readonly builtAt: string;
      /** The caller may start it; Settings and the banner hide the button otherwise. */
      readonly canInstall: boolean;
      /** Names this build for a dismissal, so a newer build shows again. */
      readonly key: string;
    };

/** What Settings and the banner show of the ready build on one server. */
export function readyUpdateModel(input: {
  readonly build: SafeUpdateReadyBuild | null | undefined;
  readonly serverVersion: string | null | undefined;
  readonly safeUpdate: SafeUpdateStatus | null | undefined;
  readonly canInstall: boolean;
}): ReadyUpdateModel {
  const { build } = input;
  if (build === null || build === undefined || build.version === input.serverVersion)
    return { state: "hidden" };
  const updating = input.safeUpdate !== null && input.safeUpdate !== undefined;
  return {
    state: updating ? "updating" : "ready",
    version: build.version,
    builtAt: build.builtAt,
    canInstall: input.canInstall && !updating,
    key: `${build.version}@${build.builtAt}`,
  };
}

/** The banner shows until it is dismissed, and again for a newer build; Settings always shows. */
export function readyUpdateBannerVisible(
  model: ReadyUpdateModel,
  dismissedKey: string | null,
): boolean {
  return model.state === "ready" && model.canInstall && model.key !== dismissedKey;
}

/** The build the running Android app was made from; null when the build embedded none. */
export interface InstalledApkBuild {
  readonly buildId: string;
  /** When the app was built, when known; an offer built before it is never newer. */
  readonly builtAt: string | null;
  /** The build's own name, such as "i62", when the build embedded one. */
  readonly buildLabel?: string | undefined;
}

export type ReadyApkModel =
  | { readonly state: "hidden" }
  | {
      readonly state: "ready";
      readonly buildId: string;
      /** What the update is called: the build label, else the version name. */
      readonly label: string;
      readonly sizeBytes: number;
      readonly builtAt: string;
      /** Names this build for a dismissal, so a newer build shows again. */
      readonly key: string;
    };

/**
 * Whether the PC offers an Android build other than the one this app runs. Every build shares one
 * version code, so the git commit it came from is the identity; an offer built before the running
 * app is a stale one, not an update.
 */
export function readyApkModel(input: {
  readonly offer: SafeUpdateReadyApk | null | undefined;
  readonly installed: InstalledApkBuild | null;
}): ReadyApkModel {
  const { offer, installed } = input;
  if (offer === null || offer === undefined || installed === null) return { state: "hidden" };
  if (offer.buildId === installed.buildId) return { state: "hidden" };
  if (installed.builtAt !== null && Date.parse(offer.builtAt) <= Date.parse(installed.builtAt))
    return { state: "hidden" };
  return {
    state: "ready",
    buildId: offer.buildId,
    label: offer.buildLabel ?? offer.versionName,
    sizeBytes: offer.sizeBytes,
    builtAt: offer.builtAt,
    key: offer.buildId,
  };
}

/** Ignore taps and vertical scrolls through the chat or the list of waiting threads. */
export function isUpdateSwipe(dx: number, dy: number, touches: number): boolean {
  return touches === 1 && Math.abs(dx) >= 48 && Math.abs(dx) > 2 * Math.abs(dy);
}

/** Keep the choice across queue changes, but never hide a restart or another server's notice. */
export function updateNoticeKey(
  environmentId: string | null | undefined,
  model: SafeUpdateBannerModel | null,
): string | null {
  return !environmentId || !model || model.kind === "restarting"
    ? null
    : JSON.stringify([environmentId, model.targetVersion]);
}
