import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// Outlasts the launcher's own waits (its lock, then a model load); only the turn stops waiting.
const ACQUIRE_WAIT_MINUTES = 45;
// The launcher's documented exit for "no slot, machine busy, or yielding to another job".
const EXIT_NO_CAPACITY = 2;
const MAX_REASON_LENGTH = 600;

/**
 * Starts and leases a local model server for OpenCode models whose provider id is listed in
 * settings. The command gets `acquire --owner= --thread= --task= --ttl-min=` and
 * `release --thread=`; it owns every resource rule (compute claims, slots, idle shutdown), and T3
 * only follows its answer.
 */
export interface LocalModelLauncher {
  readonly serves: (openCodeProviderId: string) => boolean;
  readonly acquire: (input: {
    readonly owner: string;
    readonly threadId: string;
    readonly task: string;
    /** Stop ends the wait, not the launcher; the caller then sees no failure and checks its own turn. */
    readonly signal: AbortSignal;
  }) => Effect.Effect<OrchestrationV2ProviderFailure | null>;
  /** Queues `release` behind the thread's pending acquire and returns without waiting for it. */
  readonly release: (threadId: string) => Effect.Effect<void>;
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

export const makeLocalModelLauncher = Effect.fn("LocalModelLauncher.make")(function* (input: {
  readonly command: ReadonlyArray<string>;
  readonly providers: ReadonlyArray<string>;
  readonly leaseMinutes: number;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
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

  return {
    serves: (openCodeProviderId: string) => providers.has(openCodeProviderId),
    acquire: ({ owner, threadId, task, signal }) =>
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
      ).pipe(
        Effect.flatMap((fiber) =>
          Fiber.join(fiber).pipe(
            Effect.timeoutOption(Duration.minutes(ACQUIRE_WAIT_MINUTES)),
            Effect.map(Option.getOrElse(() => stillStarting)),
            Effect.raceFirst(untilAborted(signal)),
          ),
        ),
      ),
    release: (threadId) =>
      enqueue(
        threadId,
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
        ),
      ).pipe(Effect.asVoid),
  } satisfies LocalModelLauncher;
});
