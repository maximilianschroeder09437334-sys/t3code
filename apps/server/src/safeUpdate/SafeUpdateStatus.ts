import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { SafeUpdateStatus } from "@t3tools/contracts/server";
import type { SafeUpdateLimits } from "./SafeUpdateConfig.ts";
import type { SafeUpdateIntent, WatchdogStatus } from "./SafeUpdateIntent.ts";

const MINUTE = 60_000;

const toMillis = (value: string | undefined) =>
  value === undefined ? undefined : DateTime.toEpochMillis(DateTime.makeUnsafe(value));

/** Whole minutes, rounded up, so clients see one change a minute instead of one per poll. */
const wholeMinutes = (millis: number) => Math.ceil(Math.max(0, millis) / MINUTE) * 60;

/**
 * What clients show for the update in flight. `null` once nothing is installed or held any more:
 * finished, cancelled, or already continuing its paused threads.
 */
export function safeUpdateStatusOf(input: {
  readonly intent: SafeUpdateIntent;
  readonly watchdog: Option.Option<WatchdogStatus>;
  readonly nowMs: number;
  readonly limits: Pick<
    SafeUpdateLimits,
    "alignedCapMinutes" | "holdCapMinutes" | "installEstimateMinutes" | "restartEstimateSeconds"
  >;
}): SafeUpdateStatus | null {
  const { intent, limits, nowMs } = input;
  const install = limits.installEstimateMinutes * MINUTE;
  const restart = limits.restartEstimateSeconds * 1000;
  const holdUntil = toMillis(intent.holdUntil);
  const holdingSince =
    holdUntil === undefined
      ? {}
      : {
          holdingSince: DateTime.formatIso(
            DateTime.makeUnsafe(holdUntil - limits.holdCapMinutes * MINUTE),
          ),
        };
  const status = (
    phase: SafeUpdateStatus["phase"],
    etaMillis: number | null,
    held: boolean,
  ): SafeUpdateStatus => ({
    phase,
    targetVersion: intent.targetVersion,
    etaSeconds: etaMillis === null ? null : wholeMinutes(etaMillis),
    // The whole minute T3 is back, so the value changes once a minute like the ETA does.
    ...(etaMillis === null
      ? {}
      : {
          backAt: DateTime.formatIso(
            DateTime.makeUnsafe(Math.ceil((nowMs + Math.max(0, etaMillis)) / MINUTE) * MINUTE),
          ),
        }),
    ...(held ? holdingSince : {}),
  });

  const asked = intent.threads.filter((thread) => thread.phase === "involved");
  const readyAtOf = (thread: SafeUpdateIntent["threads"][number]) =>
    thread.eta === undefined
      ? undefined
      : (toMillis(thread.eta.reportedAt) ?? nowMs) + thread.eta.minutes * MINUTE;
  const threads =
    asked.length === 0
      ? {}
      : {
          threads: asked.map((thread) => {
            const readyAt = readyAtOf(thread);
            return {
              title: thread.title,
              ready: thread.eta?.ready ?? false,
              ...(readyAt === undefined
                ? {}
                : { readyAt: DateTime.formatIso(DateTime.makeUnsafe(readyAt)) }),
            };
          }),
        };

  switch (intent.phase) {
    case "queued":
      return { ...status("preparing", null, false), ...threads };
    case "collecting_eta": {
      // The save point the collection will settle on: the latest answer, not before the reply
      // deadline while someone has not answered, capped like the aligned wait.
      const answers = asked.flatMap((thread) => {
        const readyAt = readyAtOf(thread);
        return readyAt === undefined ? [] : [readyAt];
      });
      const deadline = toMillis(intent.etaDeadline);
      const unanswered = asked.length > answers.length;
      if (answers.length === 0 && (deadline === undefined || !unanswered))
        return { ...status("preparing", null, false), ...threads };
      const savePoint = Math.min(
        Math.max(nowMs, ...answers, unanswered && deadline !== undefined ? deadline : nowMs),
        nowMs + limits.alignedCapMinutes * MINUTE,
      );
      return { ...status("preparing", savePoint - nowMs + install, false), ...threads };
    }
    case "postponed":
      // Nothing is held: people keep sending while the update waits for these threads.
      return {
        ...status("preparing", null, false),
        waitingFor: (intent.waiting ?? []).map(({ title, reason }) => ({ title, reason })),
        ...threads,
      };
    case "aligned_wait": {
      const targetAt = toMillis(intent.targetAt);
      return {
        ...status(
          "preparing",
          targetAt === undefined ? null : Math.max(0, targetAt - nowMs) + install,
          false,
        ),
        ...threads,
      };
    }
    case "quiescing":
      return status("holding", install, true);
    case "handed_to_watchdog": {
      const watchdog = intent.watchdog;
      // The new server verifying the install: the restart is done, the verdict is pending.
      if (watchdog?.verdictWaitFrom !== undefined) return status("restarting", 0, true);
      if (watchdog?.goAt === undefined) return status("holding", install, true);
      const phase = Option.match(input.watchdog, {
        onNone: () => undefined,
        onSome: (value) => (value.id === intent.id ? value.phase : undefined),
      });
      if (phase === "installing") return status("installing", restart, true);
      if (phase === "health_check" || phase === "launched" || phase === "done")
        return status("restarting", restart, true);
      return status("saving", install, true);
    }
    case "resuming":
    case "done":
    case "rolled_back":
    case "failed":
    case "cancelled":
      return null;
  }
}
