import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// The launcher starts the model server when it is down, which includes loading the model.
const ACQUIRE_TIMEOUT = Duration.minutes(5);
const RELEASE_TIMEOUT = Duration.seconds(30);
// The launcher's documented exit for "no slot, machine busy, or yielding to another job".
const EXIT_NO_CAPACITY = 2;
const MAX_REASON_LENGTH = 600;

/**
 * Starts and leases a local model server for OpenCode models whose provider id is listed in
 * settings. The command gets `acquire --owner --thread --task` and `release --thread`; it owns
 * every resource rule (compute claims, slots, idle shutdown), and T3 only follows its answer.
 */
export interface LocalModelLauncher {
  readonly serves: (openCodeProviderId: string) => boolean;
  readonly acquire: (input: {
    readonly owner: string;
    readonly threadId: string;
    readonly task: string;
    /** Stop cancels the launcher; the caller then sees no failure and checks its own turn. */
    readonly signal: AbortSignal;
  }) => Effect.Effect<OrchestrationV2ProviderFailure | null>;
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

export function makeLocalModelLauncher(input: {
  readonly command: ReadonlyArray<string>;
  readonly providers: ReadonlyArray<string>;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
}): LocalModelLauncher | undefined {
  const [executable, ...prefix] = input.command;
  if (executable === undefined || input.providers.length === 0) return undefined;
  const providers = new Set(input.providers);
  const run = (args: ReadonlyArray<string>, timeout: Duration.Input) =>
    spawnAndCollect(executable, ChildProcess.make(executable, [...prefix, ...args])).pipe(
      Effect.timeout(timeout),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, input.spawner),
    );
  return {
    serves: (openCodeProviderId) => providers.has(openCodeProviderId),
    acquire: ({ owner, threadId, task, signal }) =>
      run(
        ["acquire", "--owner", owner, "--thread", threadId, "--task", task],
        ACQUIRE_TIMEOUT,
      ).pipe(
        Effect.map((result) => {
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
        }),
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
        Effect.raceFirst(untilAborted(signal)),
      ),
    release: (threadId) =>
      run(["release", "--thread", threadId], RELEASE_TIMEOUT).pipe(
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
  };
}
