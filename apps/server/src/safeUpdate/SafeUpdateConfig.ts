import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export interface SafeUpdateLimits {
  /** How long threads have to answer the ETA round. */
  readonly etaReplyMinutes: number;
  /** The aligned save point is never further out than this. */
  readonly alignedCapMinutes: number;
  /** After the save point, how long to wait for quiescence before cancelling. */
  readonly graceMinutes: number;
  /** After a continuation, how long a thread has to start a run. */
  readonly pickupMinutes: number;
  /** How long the watchdog has to report a verified rollback after launch. */
  readonly armTimeoutMinutes: number;
  /** The watchdog gives up when the server has not released it by then. */
  readonly goTimeoutMinutes: number;
  /** After release, how long until an unclosed T3 is reported. */
  readonly closeStallMinutes: number;
  /** After restart, how long to wait for the watchdog's verdict. */
  readonly verdictWaitMinutes: number;
  /** The watchdog's own health-check window for the new build. */
  readonly ackTimeoutSeconds: number;
  readonly pollSeconds: number;
}

export const defaults: SafeUpdateLimits = {
  etaReplyMinutes: 5,
  alignedCapMinutes: 90,
  graceMinutes: 15,
  pickupMinutes: 3,
  armTimeoutMinutes: 5,
  goTimeoutMinutes: 10,
  closeStallMinutes: 5,
  verdictWaitMinutes: 4,
  ackTimeoutSeconds: 180,
  pollSeconds: 5,
};

export class SafeUpdateConfig extends Context.Service<SafeUpdateConfig, SafeUpdateLimits>()(
  "t3/safeUpdate/SafeUpdateConfig",
) {}

const limit = (name: string, fallback: number) =>
  Config.Int(`T3CODE_SAFE_UPDATE_${name}`).pipe(Config.withDefault(fallback));

export const layer = Layer.effect(
  SafeUpdateConfig,
  Effect.gen(function* () {
    return SafeUpdateConfig.of(
      yield* Config.all({
        etaReplyMinutes: limit("ETA_REPLY_MINUTES", defaults.etaReplyMinutes),
        alignedCapMinutes: limit("ALIGNED_CAP_MINUTES", defaults.alignedCapMinutes),
        graceMinutes: limit("GRACE_MINUTES", defaults.graceMinutes),
        pickupMinutes: limit("PICKUP_MINUTES", defaults.pickupMinutes),
        armTimeoutMinutes: limit("ARM_TIMEOUT_MINUTES", defaults.armTimeoutMinutes),
        goTimeoutMinutes: limit("GO_TIMEOUT_MINUTES", defaults.goTimeoutMinutes),
        closeStallMinutes: limit("CLOSE_STALL_MINUTES", defaults.closeStallMinutes),
        verdictWaitMinutes: limit("VERDICT_WAIT_MINUTES", defaults.verdictWaitMinutes),
        ackTimeoutSeconds: limit("ACK_TIMEOUT_SECONDS", defaults.ackTimeoutSeconds),
        pollSeconds: limit("POLL_SECONDS", defaults.pollSeconds),
      }),
    );
  }),
);
