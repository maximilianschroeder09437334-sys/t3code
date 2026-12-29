import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import type { UpstreamUpdateStatus } from "@t3tools/contracts/upstreamUpdates";

/** Wait after server start before the first automatic check, so startup work is not slowed. */
const AUTO_CHECK_STARTUP_DELAY = Duration.seconds(45);
/** While the automatic check is off, how often its setting is read again. */
const AUTO_CHECK_DISABLED_POLL = Duration.minutes(10);

export interface UpstreamStatusCacheDependencies {
  readonly check: () => Effect.Effect<UpstreamUpdateStatus>;
  /** Hours between automatic checks, read each round so a setting change applies live; 0 is off. */
  readonly autoCheckHours: Effect.Effect<number>;
  readonly startupDelay?: Duration.Input;
  readonly disabledPoll?: Duration.Input;
}

/**
 * Keeps the last status of any check, manual or automatic, so clients can read it without a fetch.
 * The automatic loop only fetches and counts; it never starts a merge.
 */
export const makeUpstreamStatusCache = Effect.fn("UpstreamStatusCache.make")(function* (
  deps: UpstreamStatusCacheDependencies,
) {
  const latest = yield* Ref.make<UpstreamUpdateStatus | null>(null);
  // A failure repeats every round, so it is logged only when its kind or reason changes.
  const lastFailure = yield* Ref.make<string | null>(null);

  const noteFailure = Effect.fn("UpstreamStatusCache.noteFailure")(function* (
    status: UpstreamUpdateStatus,
  ) {
    const key = status.state === "ok" ? null : `${status.state}:${status.message ?? ""}`;
    const previous = yield* Ref.getAndSet(lastFailure, key);
    if (key !== null && key !== previous) {
      yield* Effect.logWarning("Upstream update check did not complete", {
        state: status.state,
        message: status.message,
      });
    }
  });

  // Manual and automatic checks fetch the same checkout, so they run one at a time: two git fetches
  // at once clash on ref locks, and a slower, older check could overwrite a newer result.
  const checkLock = yield* Semaphore.make(1);
  const check = Effect.fn("UpstreamStatusCache.check")(function* () {
    return yield* checkLock.withPermits(1)(
      Effect.gen(function* () {
        const status = yield* deps.check();
        yield* Ref.set(latest, status);
        yield* noteFailure(status);
        return status;
      }),
    );
  });

  const roundDelay = Effect.fn("UpstreamStatusCache.round")(function* () {
    const hours = yield* deps.autoCheckHours;
    if (hours <= 0) return deps.disabledPoll ?? AUTO_CHECK_DISABLED_POLL;
    yield* check();
    return Duration.hours(hours);
  });

  const start = Effect.fn("UpstreamStatusCache.start")(function* (): Effect.fn.Return<
    void,
    never,
    Scope.Scope
  > {
    yield* Effect.sleep(deps.startupDelay ?? AUTO_CHECK_STARTUP_DELAY).pipe(
      Effect.andThen(
        roundDelay().pipe(
          Effect.catchDefect((cause) =>
            Effect.logWarning("Upstream update auto-check crashed", { cause }).pipe(
              Effect.as(AUTO_CHECK_DISABLED_POLL),
            ),
          ),
          Effect.flatMap(Effect.sleep),
          Effect.forever,
        ),
      ),
      Effect.forkScoped,
    );
  });

  return { check, cached: Ref.get(latest), start };
});

export type UpstreamStatusCache = Effect.Success<ReturnType<typeof makeUpstreamStatusCache>>;
