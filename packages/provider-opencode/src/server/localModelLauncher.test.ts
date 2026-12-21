import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import { makeLocalModelLauncher } from "./localModelLauncher.ts";

// `exitCodes` answers runs in order; once used up, every run exits 0.
const recordingSpawner = (calls: Array<string>, exitCodes: Array<number> = []) =>
  ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      if (command._tag === "StandardCommand") calls.push(command.args.map(String).join(" "));
      const code = ChildProcessSpawner.ExitCode(exitCodes.shift() ?? 0);
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(code),
        exitStatus: Effect.succeed({ _tag: "Exited", code }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );

const openLauncher = Effect.fn("openLauncher")(function* (
  scope: Scope.Closeable,
  overrides: {
    readonly command?: ReadonlyArray<string>;
    readonly healthUrl?: string;
    readonly exitCodes?: Array<number>;
  } = {},
) {
  const calls: Array<string> = [];
  const launcher = yield* makeLocalModelLauncher({
    command: overrides.command ?? ["launcher"],
    providers: ["localqwen"],
    leaseMinutes: 60,
    releaseGraceSeconds: 120,
    healthUrl: overrides.healthUrl ?? "",
    healthCheckSeconds: 30,
    failedChecksBeforeRestart: 2,
    maxRestartsPerTurn: 2,
    spawner: recordingSpawner(calls, overrides.exitCodes),
    checkHealth: (url) => Effect.succeed(url.endsWith("/up")),
    noCapacityRetrySeconds: 30,
  }).pipe(Scope.provide(scope));
  return { launcher, calls };
});

const acquireInput = {
  owner: "T3 thread",
  threadId: "thread-1",
  task: "T3 chat on qwen",
  signal: new AbortController().signal,
};
// Only the Stop test aborts it.
const stopController = new AbortController();
const ACQUIRE = "acquire --owner=T3 thread --thread=thread-1 --task=T3 chat on qwen --ttl-min=60";

describe("makeLocalModelLauncher", () => {
  it.effect("is off without a command, so OpenCode turns run as before", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher } = yield* openLauncher(scope, { command: [] });
      expect(launcher).toBeUndefined();
    }),
  );

  it.effect("releases a lease only after the grace period", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope);
      expect(yield* launcher!.acquire(acquireInput)).toBeNull();
      yield* launcher!.release("thread-1");
      yield* TestClock.adjust("119 seconds");
      expect(calls).toEqual([ACQUIRE]);
      yield* TestClock.adjust("1 second");
      expect(calls).toEqual([ACQUIRE, "release --thread=thread-1"]);
      // Already released, so shutdown has nothing left to release.
      yield* Scope.close(scope, Exit.void);
      expect(calls).toEqual([ACQUIRE, "release --thread=thread-1"]);
    }),
  );

  it.effect("keeps the lease when the thread acquires again within the grace period", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope);
      yield* launcher!.acquire(acquireInput);
      yield* launcher!.release("thread-1");
      yield* TestClock.adjust("60 seconds");
      yield* launcher!.acquire(acquireInput);
      yield* TestClock.adjust("10 minutes");
      expect(calls).toEqual([ACQUIRE, ACQUIRE]);
    }),
  );

  it.effect("renews a held lease at half its TTL until it is released", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope);
      yield* launcher!.acquire(acquireInput);
      yield* TestClock.adjust("30 minutes");
      expect(calls).toEqual([ACQUIRE, ACQUIRE]);
      yield* launcher!.release("thread-1");
      yield* TestClock.adjust("2 minutes");
      expect(calls).toEqual([ACQUIRE, ACQUIRE, "release --thread=thread-1"]);
      yield* TestClock.adjust("2 hours");
      expect(calls).toEqual([ACQUIRE, ACQUIRE, "release --thread=thread-1"]);
    }),
  );

  it.effect("releases a lease still in its grace period when T3 shuts down", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope);
      yield* launcher!.release("thread-1");
      yield* Scope.close(scope, Exit.void);
      expect(calls).toEqual(["release --thread=thread-1"]);
    }),
  );

  it.effect("waits out a busy machine (exit 2) and asks again instead of failing the turn", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope, { exitCodes: [2, 2] });
      const waiting = yield* launcher!.acquire(acquireInput).pipe(Effect.forkChild);
      yield* TestClock.adjust("29 seconds");
      expect(calls).toEqual([ACQUIRE]);
      yield* TestClock.adjust("1 second");
      expect(calls).toEqual([ACQUIRE, ACQUIRE]);
      yield* TestClock.adjust("30 seconds");
      expect(yield* Fiber.join(waiting)).toBeNull();
      expect(calls).toEqual([ACQUIRE, ACQUIRE, ACQUIRE]);
    }),
  );

  it.effect("stops asking for a slot once the turn is stopped", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope, { exitCodes: [2, 2, 2, 2, 2] });
      const stop = stopController;
      const waiting = yield* launcher!
        .acquire({ ...acquireInput, signal: stop.signal })
        .pipe(Effect.forkChild);
      yield* TestClock.adjust("30 seconds");
      expect(calls).toEqual([ACQUIRE, ACQUIRE]);
      stop.abort();
      expect(yield* Fiber.join(waiting)).toBeNull();
      yield* TestClock.adjust("5 minutes");
      expect(calls).toEqual([ACQUIRE, ACQUIRE]);
    }),
  );

  it.effect("still fails at once when the launcher itself fails", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { launcher, calls } = yield* openLauncher(scope, { exitCodes: [1] });
      const failure = yield* launcher!.acquire(acquireInput);
      expect(failure?.code).toBe("endpoint_unavailable");
      expect(calls).toEqual([ACQUIRE]);
    }),
  );

  it.effect("checks the URL it is given; an empty setting leaves the URL to the caller", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const unset = yield* openLauncher(scope);
      expect(unset.launcher!.liveness!.url).toBeUndefined();
      expect(yield* unset.launcher!.liveness!.alive("http://127.0.0.1:1/up")).toBe(true);
      const set = yield* openLauncher(scope, { healthUrl: "http://127.0.0.1:1/down" });
      expect(set.launcher!.liveness!.url).toBe("http://127.0.0.1:1/down");
      expect(yield* set.launcher!.liveness!.alive(set.launcher!.liveness!.url!)).toBe(false);
    }),
  );
});
