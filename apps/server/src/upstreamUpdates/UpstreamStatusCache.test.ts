import { describe, expect, it } from "@effect/vitest";
import type { UpstreamUpdateStatus } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";

import { makeUpstreamStatusCache } from "./UpstreamStatusCache.ts";

const status = (
  state: UpstreamUpdateStatus["state"],
  behind = 0,
  message: string | null = null,
): UpstreamUpdateStatus => ({
  state,
  checkedAt: "2026-12-05T10:00:00.000Z",
  remoteUrl: "https://github.com/pingdotgg/t3code",
  branch: "main",
  source: null,
  behind,
  ahead: 0,
  featureCount: 0,
  features: [],
  message,
});

describe("UpstreamStatusCache", () => {
  const harness = Effect.fn(function* (
    results: ReadonlyArray<UpstreamUpdateStatus>,
    hours: number | Ref.Ref<number> = 6,
  ) {
    const calls = yield* Ref.make(0);
    const hoursRef = typeof hours === "number" ? yield* Ref.make(hours) : hours;
    const cache = yield* makeUpstreamStatusCache({
      check: () =>
        Ref.getAndUpdate(calls, (n) => n + 1).pipe(
          Effect.map((n) => results[Math.min(n, results.length - 1)]!),
        ),
      autoCheckHours: Ref.get(hoursRef),
      startupDelay: Duration.seconds(30),
      disabledPoll: Duration.minutes(10),
    });
    yield* cache.start();
    return { cache, calls: Ref.get(calls), hoursRef };
  });

  it.effect("has no status until the first check, then serves it without another check", () =>
    Effect.gen(function* () {
      const { cache, calls } = yield* harness([status("ok", 3)]);
      expect(yield* cache.cached).toBeNull();
      yield* TestClock.adjust("29 seconds");
      expect(yield* calls).toBe(0);
      yield* TestClock.adjust("2 seconds");
      expect((yield* cache.cached)?.behind).toBe(3);
      expect(yield* calls).toBe(1);
      yield* cache.cached;
      yield* cache.cached;
      expect(yield* calls).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("repeats every configured number of hours and keeps the newest status", () =>
    Effect.gen(function* () {
      const { cache, calls } = yield* harness([status("ok", 3), status("ok", 5)], 6);
      yield* TestClock.adjust("31 seconds");
      expect(yield* calls).toBe(1);
      yield* TestClock.adjust(Duration.hours(5));
      expect(yield* calls).toBe(1);
      yield* TestClock.adjust(Duration.hours(1));
      expect(yield* calls).toBe(2);
      expect((yield* cache.cached)?.behind).toBe(5);
    }).pipe(Effect.scoped),
  );

  it.effect("does nothing while the setting is 0 and starts once it is raised", () =>
    Effect.gen(function* () {
      const { calls, hoursRef } = yield* harness([status("ok", 1)], 0);
      yield* TestClock.adjust(Duration.hours(2));
      expect(yield* calls).toBe(0);
      yield* Ref.set(hoursRef, 6);
      yield* TestClock.adjust(Duration.minutes(10));
      expect(yield* calls).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("a manual check updates the cache", () =>
    Effect.gen(function* () {
      const { cache } = yield* harness([status("ok", 7)]);
      yield* cache.check();
      expect((yield* cache.cached)?.behind).toBe(7);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the failed status and survives a check that throws", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const cache = yield* makeUpstreamStatusCache({
        check: () =>
          Ref.getAndUpdate(calls, (n) => n + 1).pipe(
            Effect.flatMap((n) =>
              n === 0
                ? Effect.die("boom")
                : Effect.succeed(status("check_failed", 0, "git fetch failed")),
            ),
          ),
        autoCheckHours: Effect.succeed(1),
        startupDelay: Duration.seconds(30),
        disabledPoll: Duration.minutes(10),
      });
      yield* cache.start();
      yield* TestClock.adjust("31 seconds");
      expect(yield* cache.cached).toBeNull();
      yield* TestClock.adjust(Duration.minutes(10));
      expect((yield* cache.cached)?.state).toBe("check_failed");
      expect(yield* Ref.get(calls)).toBe(2);
    }).pipe(Effect.scoped),
  );
});
