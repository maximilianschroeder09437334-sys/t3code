import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import { makeLocalModelLauncher } from "./localModelLauncher.ts";

const recordingSpawner = (calls: Array<string>) =>
  ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      if (command._tag === "StandardCommand") calls.push(command.args.map(String).join(" "));
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
        exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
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
  overrides: { readonly command?: ReadonlyArray<string>; readonly healthUrl?: string } = {},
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
    spawner: recordingSpawner(calls),
    checkHealth: (url) => Effect.succeed(url.endsWith("/up")),
  }).pipe(Scope.provide(scope));
  return { launcher, calls };
});

const acquireInput = {
  owner: "T3 thread",
  threadId: "thread-1",
  task: "T3 chat on qwen",
  signal: new AbortController().signal,
};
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
