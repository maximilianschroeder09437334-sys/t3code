import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

export interface SafeUpdateLimits {
  /** How long threads have to answer the ETA round. */
  readonly etaReplyMinutes: number;
  /** The aligned save point is never further out than this. */
  readonly alignedCapMinutes: number;
  /** After a continuation, how long a thread has to start a run. */
  readonly pickupMinutes: number;
  /**
   * After the handoff, how long the watchdog may still take to report a verified rollback. It is
   * launched at queue time, so it usually armed during the wait; this covers a preflight that is
   * still running when every thread was idle early.
   */
  readonly armTimeoutMinutes: number;
  /**
   * If threads are still busy at the save point, the update waits (nothing is held) this long for
   * them to finish, then is cancelled.
   */
  readonly postponeWindowMinutes: number;
  /**
   * New runs are held only once the watchdog is armed. From then, if the update has not been
   * released to the watchdog within this many minutes (threads not at a safe point, rollback no
   * longer proven), the hold ends and the update is cancelled or failed; nothing is installed.
   */
  readonly holdCapMinutes: number;
  /**
   * Margin on top of the longest wait before release (ETA round, cap, arming, hold): the
   * watchdog gives up when the server has not released it by then.
   */
  readonly goTimeoutMinutes: number;
  /**
   * After release (or the watchdog's last status), how long a still-running T3 waits before it
   * calls the update off, releases held runs and alerts the issuer. Must exceed the watchdog's
   * own close wait (about 75 s).
   */
  readonly closeStallMinutes: number;
  /** After restart, how long to wait for the watchdog's verdict. */
  readonly verdictWaitMinutes: number;
  /** The watchdog's own health-check window for the new build. */
  readonly ackTimeoutSeconds: number;
  readonly pollSeconds: number;
  /** What clients show as the time left once new runs are held: the whole install, restart included. */
  readonly installEstimateMinutes: number;
  /** What clients show as the time left while T3 installs and restarts. */
  readonly restartEstimateSeconds: number;
  /**
   * The install logic the embedded launcher runs. It lives outside the app install dir (the
   * t3-safe-update skill) so it survives the install; without it no update is queued.
   */
  readonly watchdogScript: Option.Option<string>;
  /** Verified installers kept as rollbacks (`<version>.exe` + `.sha256`); default `<baseDir>/safe-update/installers`. */
  readonly installerStoreDir: Option.Option<string>;
  /** Run by the watchdog on a database copy while threads work; `none` skips it explicitly, unset refuses. */
  readonly preflightScript: Option.Option<string>;
  /** Folder holding `ready-update.json`, the build the Install update button offers; `none` hides it. */
  readonly readyUpdateDir: Option.Option<string>;
}

export const defaults: SafeUpdateLimits = {
  etaReplyMinutes: 5,
  alignedCapMinutes: 90,
  pickupMinutes: 3,
  armTimeoutMinutes: 20,
  postponeWindowMinutes: 360,
  holdCapMinutes: 5,
  goTimeoutMinutes: 10,
  closeStallMinutes: 5,
  verdictWaitMinutes: 4,
  ackTimeoutSeconds: 180,
  pollSeconds: 5,
  installEstimateMinutes: 2,
  restartEstimateSeconds: 60,
  watchdogScript: Option.none(),
  installerStoreDir: Option.none(),
  preflightScript: Option.none(),
  readyUpdateDir: Option.none(),
};

export class SafeUpdateConfig extends Context.Service<SafeUpdateConfig, SafeUpdateLimits>()(
  "t3/safeUpdate/SafeUpdateConfig",
) {}

const limit = (name: string, fallback: number) =>
  Config.Int(`T3CODE_SAFE_UPDATE_${name}`).pipe(Config.withDefault(fallback));
const setting = (name: string) =>
  Config.String(`T3CODE_SAFE_UPDATE_${name}`).pipe(
    Config.option,
    Config.map(Option.filter((value) => value.trim() !== "")),
  );

export const layer = Layer.effect(
  SafeUpdateConfig,
  Effect.gen(function* () {
    return SafeUpdateConfig.of(
      yield* Config.all({
        etaReplyMinutes: limit("ETA_REPLY_MINUTES", defaults.etaReplyMinutes),
        alignedCapMinutes: limit("ALIGNED_CAP_MINUTES", defaults.alignedCapMinutes),
        pickupMinutes: limit("PICKUP_MINUTES", defaults.pickupMinutes),
        armTimeoutMinutes: limit("ARM_TIMEOUT_MINUTES", defaults.armTimeoutMinutes),
        postponeWindowMinutes: limit("POSTPONE_WINDOW_MINUTES", defaults.postponeWindowMinutes),
        holdCapMinutes: limit("HOLD_CAP_MINUTES", defaults.holdCapMinutes),
        goTimeoutMinutes: limit("GO_TIMEOUT_MINUTES", defaults.goTimeoutMinutes),
        closeStallMinutes: limit("CLOSE_STALL_MINUTES", defaults.closeStallMinutes),
        verdictWaitMinutes: limit("VERDICT_WAIT_MINUTES", defaults.verdictWaitMinutes),
        ackTimeoutSeconds: limit("ACK_TIMEOUT_SECONDS", defaults.ackTimeoutSeconds),
        pollSeconds: limit("POLL_SECONDS", defaults.pollSeconds),
        installEstimateMinutes: limit("INSTALL_ESTIMATE_MINUTES", defaults.installEstimateMinutes),
        restartEstimateSeconds: limit("RESTART_ESTIMATE_SECONDS", defaults.restartEstimateSeconds),
        watchdogScript: setting("WATCHDOG_SCRIPT"),
        installerStoreDir: setting("INSTALLER_STORE"),
        preflightScript: setting("PREFLIGHT_SCRIPT"),
        readyUpdateDir: setting("READY_DIR"),
      }),
    );
  }),
);
