import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";

// Outlasts the launcher's own waits (its lock, then a model load); only the turn stops waiting.
const ACQUIRE_WAIT_MINUTES = 45;
// The launcher's documented exit for "no slot, machine busy, or yielding to another job".
const EXIT_NO_CAPACITY = 2;
// How often a turn that found no free slot asks again, inside the same wait.
const DEFAULT_NO_CAPACITY_RETRY_SECONDS = 30;
const MAX_REASON_LENGTH = 600;

/**
 * Runs `acquire --owner= --thread= --task= --ttl-min=` and `release --thread=` for OpenCode models
 * whose provider id is listed in settings. The command owns every resource rule; T3 follows its
 * answer and repeats `acquire` (idempotent per thread and task) to renew or restart a dead server.
 */
export interface LocalModelLauncher {
  readonly serves: (openCodeProviderId: string) => boolean;
  /** Also cancels the thread's release that is still waiting out its grace period. */
  readonly acquire: (input: {
    readonly owner: string;
    readonly threadId: string;
    readonly task: string;
    /** Stop ends the wait, not the launcher; the caller then sees no failure and checks its own turn. */
    readonly signal: AbortSignal;
  }) => Effect.Effect<OrchestrationV2ProviderFailure | null>;
  /**
   * Runs `release` after the grace period unless the thread acquires again first, so back-to-back
   * turns keep their slot. Returns without waiting.
   */
  readonly release: (threadId: string) => Effect.Effect<void>;
  readonly maxRestartsPerTurn: number;
  /**
   * Whether the server answers its health URL, checked every `interval`. `url` is the configured
   * one; when it is empty the caller uses `<provider baseURL>/models` from OpenCode's config, and
   * skips the check if the provider has none. Undefined turns the check off.
   */
  readonly liveness:
    | {
        readonly interval: Duration.Duration;
        readonly url: string | undefined;
        readonly alive: (url: string) => Effect.Effect<boolean>;
        readonly failedChecksBeforeRestart: number;
      }
    | undefined;
}

const untilAborted = (signal: AbortSignal) =>
  Effect.callback<null>((resume) => {
    if (signal.aborted) return resume(Effect.succeed(null));
    const onAbort = () => resume(Effect.succeed(null));
    signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", onAbort));
  });

const lastLines = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length > MAX_REASON_LENGTH
    ? `…${trimmed.slice(trimmed.length - MAX_REASON_LENGTH)}`
    : trimmed;
};

const answers = (url: string, timeout: Duration.Duration) =>
  HttpClient.get(url).pipe(
    Effect.map((response) => response.status >= 200 && response.status < 300),
    Effect.timeoutOption(timeout),
    Effect.map(Option.getOrElse(() => false)),
    Effect.orElseSucceed(() => false),
    Effect.provide(FetchHttpClient.layer),
  );

export const makeLocalModelLauncher = Effect.fn("LocalModelLauncher.make")(function* (input: {
  readonly command: ReadonlyArray<string>;
  readonly providers: ReadonlyArray<string>;
  readonly leaseMinutes: number;
  readonly releaseGraceSeconds: number;
  readonly healthUrl: string;
  readonly healthCheckSeconds: number;
  readonly failedChecksBeforeRestart: number;
  readonly maxRestartsPerTurn: number;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  /** Tests replace the HTTP check. */
  readonly checkHealth?: (url: string, timeout: Duration.Duration) => Effect.Effect<boolean>;
  /** Pause before asking again when every slot is busy. */
  readonly noCapacityRetrySeconds?: number;
}) {
  const [executable, ...prefix] = input.command;
  if (executable === undefined || input.providers.length === 0) return undefined;
  const scope = yield* Effect.scope;
  const providers = new Set(input.providers);
  // Last queued run per thread. A killed run skips the launcher's lock cleanup on Windows, so runs
  // finish in the launcher's scope, and one thread's acquire and release never overlap.
  const pending = new Map<string, Deferred.Deferred<void>>();
  const run = (args: ReadonlyArray<string>) =>
    spawnAndCollect(executable, ChildProcess.make(executable, [...prefix, ...args])).pipe(
      Effect.scoped,
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, input.spawner),
    );
  const enqueue = <A>(threadId: string, work: Effect.Effect<A>) =>
    Effect.suspend(() => {
      const done = Deferred.makeUnsafe<void>();
      const previous = pending.get(threadId);
      pending.set(threadId, done);
      return (previous === undefined ? work : Effect.andThen(Deferred.await(previous), work)).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (pending.get(threadId) === done) pending.delete(threadId);
          }).pipe(Effect.andThen(Deferred.succeed(done, undefined))),
        ),
        Effect.forkIn(scope),
      );
    }).pipe(Effect.uninterruptible);

  const acquireFailure = (result: {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  }) => {
    if (result.code === 0) return null;
    const reason = lastLines(result.stdout) || lastLines(result.stderr);
    return result.code === EXIT_NO_CAPACITY
      ? makeProviderFailure({
          message: `Local model not started: waiting for compute. ${reason || "No model slot is free or the machine is busy."} Send your message again once the machine is free.`,
          code: "waiting_for_compute",
          class: "provider_error",
          retryable: true,
        })
      : makeProviderFailure({
          message:
            `Model server offline: its launcher failed (exit ${result.code}). ${reason}`.trim(),
          code: "endpoint_unavailable",
          class: "transport_error",
          retryable: false,
        });
  };
  const stillStarting = makeProviderFailure({
    message: `Local model not started: its launcher is still waiting for compute or loading the model after ${ACQUIRE_WAIT_MINUTES} minutes. Send your message again once it is ready.`,
    code: "waiting_for_compute",
    class: "provider_error",
    retryable: true,
  });

  const runRelease = (threadId: string) =>
    run(["release", `--thread=${threadId}`]).pipe(
      Effect.flatMap((result) =>
        result.code === 0
          ? Effect.void
          : Effect.logWarning("The local model launcher did not release a lease.", {
              code: result.code,
              stderr: lastLines(result.stderr),
            }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not release a local model lease.", { cause }),
      ),
    );
  // Releases waiting out their grace period; a newer release or an acquire replaces the token.
  const scheduledReleases = new Map<string, symbol>();
  type Lease = { readonly owner: string; readonly threadId: string; readonly task: string };
  // Held leases renew at half their TTL, so a turn, subagent, or question that outlasts the TTL
  // keeps its slot. The token ends a renewal loop once its lease is released. Declared before the
  // finalizer below so a failed setup can still close the scope cleanly.
  const renewals = new Map<string, { readonly token: symbol; lease: Lease }>();
  // A lease left behind outlives T3 for its whole TTL, so shutdown releases what is still waiting.
  yield* Effect.addFinalizer(() =>
    Effect.forEach(Array.from(scheduledReleases.keys()), runRelease, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          scheduledReleases.clear();
          renewals.clear();
        }),
      ),
    ),
  );
  const healthUrl = input.healthUrl.trim();
  const healthCheckInterval = Duration.seconds(input.healthCheckSeconds);
  const checkHealth = input.checkHealth ?? answers;

  const runAcquire = ({ owner, threadId, task }: Lease) =>
    enqueue(
      threadId,
      run([
        "acquire",
        `--owner=${owner}`,
        `--thread=${threadId}`,
        `--task=${task}`,
        `--ttl-min=${input.leaseMinutes}`,
      ]).pipe(
        Effect.map(acquireFailure),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not run the local model launcher.", { cause }).pipe(
            Effect.as(
              makeProviderFailure({
                message: `Model server offline: T3 could not run its launcher (${executable}). Check the OpenCode local model launcher setting.`,
                code: "endpoint_unavailable",
                class: "transport_error",
                retryable: false,
              }),
            ),
          ),
        ),
      ),
    );
  // A busy machine (every slot taken, often by this thread's own subagents or a successor's
  // predecessor) is waited out instead of failing the turn: a failed turn also blocks the queued
  // subagent results behind it. The caller's timeout and Stop end the wait.
  const noCapacityRetry = Duration.seconds(
    input.noCapacityRetrySeconds ?? DEFAULT_NO_CAPACITY_RETRY_SECONDS,
  );
  const acquireWhenFree = (lease: Lease): Effect.Effect<OrchestrationV2ProviderFailure | null> =>
    runAcquire(lease).pipe(
      Effect.flatMap(Fiber.join),
      Effect.filterOrElse(
        (failure) => failure?.code !== "waiting_for_compute",
        () =>
          Effect.sleep(noCapacityRetry).pipe(
            Effect.andThen(Effect.suspend(() => acquireWhenFree(lease))),
          ),
      ),
    );
  const renewEvery = Duration.minutes(input.leaseMinutes / 2);
  const keepRenewing = (lease: Lease) =>
    Effect.suspend(() => {
      const held = renewals.get(lease.threadId);
      if (held !== undefined) {
        held.lease = lease;
        return Effect.void;
      }
      const token = Symbol(lease.threadId);
      renewals.set(lease.threadId, { token, lease });
      const renew: Effect.Effect<void> = Effect.sleep(renewEvery).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            const current = renewals.get(lease.threadId);
            if (current?.token !== token) return Effect.void;
            return runAcquire(current.lease).pipe(
              Effect.flatMap(Fiber.join),
              Effect.flatMap((failure) =>
                failure === null
                  ? Effect.void
                  : Effect.logWarning("Could not renew a local model lease.", {
                      reason: failure.message,
                    }),
              ),
              Effect.andThen(renew),
            );
          }),
        ),
      );
      return renew.pipe(Effect.forkIn(scope), Effect.asVoid);
    });

  return {
    serves: (openCodeProviderId: string) => providers.has(openCodeProviderId),
    maxRestartsPerTurn: input.maxRestartsPerTurn,
    liveness: {
      interval: healthCheckInterval,
      url: healthUrl === "" ? undefined : healthUrl,
      alive: (url) => checkHealth(url, healthCheckInterval),
      failedChecksBeforeRestart: input.failedChecksBeforeRestart,
    },
    acquire: ({ signal, ...lease }) =>
      Effect.sync(() => scheduledReleases.delete(lease.threadId)).pipe(
        Effect.andThen(
          acquireWhenFree(lease).pipe(
            Effect.timeoutOption(Duration.minutes(ACQUIRE_WAIT_MINUTES)),
            Effect.map(Option.getOrElse(() => stillStarting)),
            Effect.raceFirst(untilAborted(signal)),
          ),
        ),
        Effect.tap((failure) => (failure === null ? keepRenewing(lease) : Effect.void)),
      ),
    release: (threadId) =>
      Effect.suspend(() => {
        const token = Symbol(threadId);
        scheduledReleases.set(threadId, token);
        return Effect.sleep(Duration.seconds(input.releaseGraceSeconds)).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              if (scheduledReleases.get(threadId) !== token) return Effect.void;
              scheduledReleases.delete(threadId);
              renewals.delete(threadId);
              return enqueue(threadId, runRelease(threadId)).pipe(Effect.asVoid);
            }).pipe(Effect.uninterruptible),
          ),
          Effect.forkIn(scope),
          Effect.asVoid,
        );
      }),
  } satisfies LocalModelLauncher;
});
