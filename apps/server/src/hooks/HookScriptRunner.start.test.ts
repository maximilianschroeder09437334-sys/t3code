import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import {
  hookResult,
  makeFakeHookProcesses,
  settle,
  START_LINE,
} from "../../testkit/FakeHookProcess.ts";
import * as HookScriptRunner from "./HookScriptRunner.ts";

/** Runs one script against a process the test controls. */
const begin = Effect.fn("begin")(function* (waitForStart: boolean) {
  const fake = makeFakeHookProcesses();
  const fiber = yield* Effect.gen(function* () {
    const runner = yield* HookScriptRunner.HookScriptRunner;
    return yield* runner.run({
      script: "return true;",
      input: {},
      ...(waitForStart ? { waitForStart } : {}),
    });
  }).pipe(
    Effect.provide(
      HookScriptRunner.layer.pipe(
        Layer.provide(Layer.succeed(HookScriptRunner.HookProcess, fake.start)),
      ),
    ),
    Effect.forkScoped,
  );
  const process = yield* fake.waitFor(0);
  const pass = (duration: string) =>
    TestClock.adjust(duration as "1 second").pipe(Effect.andThen(settle));
  const pending = Effect.sync(() => fiber.pollUnsafe() === undefined);
  const reason = Fiber.join(fiber).pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );
  return { fiber, process, pass, pending, reason };
});

describe("a script that is given time to start", () => {
  it.effect("waits for close on stdout failure and bounds a refused kill", () =>
    Effect.gen(function* () {
      const { process, pass, pending, reason } = yield* begin(true);
      let requested = false;
      process.kill = () => {
        requested = true;
        return false;
      };
      process.print(START_LINE);
      process.stdout.destroy(new Error("broken"));
      yield* settle;
      expect(requested).toBe(true);
      expect(yield* pending).toBe(true);
      yield* pass("1 second");
      expect(yield* reason).toBe("failed");
    }),
  );

  it.effect("rejects duplicate and malformed wrapper replies even with a printed allow", () =>
    Effect.gen(function* () {
      for (const answers of [
        ['{"decision":"block"}', '{"decision":"allow"}'],
        [true],
        ["true false"],
      ]) {
        const { process, reason } = yield* begin(true);
        process.print(START_LINE + hookResult({ decision: "allow" }));
        for (const answer of answers) process.emit("message", answer);
        process.exit();
        expect(yield* reason).toBe("invalid-input");
      }
    }),
  );

  it.effect("accepts the result of a script that starts after 59 seconds", () =>
    Effect.gen(function* () {
      const { fiber, process, pass } = yield* begin(true);
      yield* pass("59 seconds");
      process.print(START_LINE);
      yield* settle;
      yield* pass("4 seconds");
      process.reply({ decision: "allow" });
      process.exit();
      expect(yield* Fiber.join(fiber)).toEqual({ decision: "allow" });
    }),
  );

  it.effect("gives up after 60 seconds without a start and stops the process", () =>
    Effect.gen(function* () {
      const { process, pass, pending, reason } = yield* begin(true);
      yield* pass("59999 millis");
      expect(yield* pending).toBe(true);
      yield* pass("1 millis");
      expect(yield* reason).toBe("not-started");
      expect(process.killed).toBe(true);
    }),
  );

  it.effect("stops a script that started and then hung after its own 5 seconds", () =>
    Effect.gen(function* () {
      const { process, pass, pending, reason } = yield* begin(true);
      yield* pass("30 seconds");
      process.print(START_LINE);
      yield* settle;
      yield* pass("4999 millis");
      expect(yield* pending).toBe(true);
      yield* pass("1 millis");
      expect(yield* pending).toBe(false);
      expect(yield* reason).toBe("timed-out");
      expect(process.killed).toBe(true);
    }),
  );

  it.effect("puts a start line together that arrives in pieces, or with the result", () =>
    Effect.gen(function* () {
      const split = yield* begin(true);
      split.process.print(START_LINE.slice(0, 7));
      yield* settle;
      split.process.print(START_LINE.slice(7));
      split.process.reply("split");
      split.process.exit();
      expect(yield* Fiber.join(split.fiber)).toBe("split");
    }),
  );

  it.effect("counts a cut-off start line as never started", () =>
    Effect.gen(function* () {
      const closed = yield* begin(true);
      closed.process.print(START_LINE.slice(0, -1));
      closed.process.exit();
      expect(yield* closed.reason).toBe("not-started");

      const silent = yield* begin(true);
      silent.process.print(START_LINE.slice(0, -1));
      yield* silent.pass("60 seconds");
      expect(yield* silent.reason).toBe("not-started");
    }),
  );

  it.effect("rejects other output, an exit or a broken pipe before the start line", () =>
    Effect.gen(function* () {
      const other = yield* begin(true);
      other.process.print(`x${START_LINE}${hookResult({ decision: "allow" })}`);
      expect(yield* other.reason).toBe("not-started");
      expect(other.process.killed).toBe(true);

      const crashed = yield* begin(true);
      crashed.process.exit(1);
      expect(yield* crashed.reason).toBe("not-started");

      const broken = yield* begin(true);
      broken.process.stdout.destroy(new Error("broken pipe"));
      expect(yield* broken.reason).toBe("not-started");
    }),
  );

  it.effect("keeps the reasons of a script that fails after its start", () =>
    Effect.gen(function* () {
      const failed = yield* begin(true);
      failed.process.print(START_LINE);
      failed.process.exit(1);
      expect(yield* failed.reason).toBe("failed");

      const silent = yield* begin(true);
      silent.process.print(START_LINE);
      silent.process.exit(0);
      expect(yield* silent.reason).toBe("invalid-input");

      const verbose = yield* begin(true);
      verbose.process.print(START_LINE + "x".repeat(65537));
      expect(yield* verbose.reason).toBe("output-limit");
      expect(verbose.process.killed).toBe(true);
    }),
  );
});

describe("a script that is not given time to start", () => {
  it.effect("still has 5 seconds in all and is not asked for a start line", () =>
    Effect.gen(function* () {
      const { process, pass, pending, reason } = yield* begin(false);
      yield* settle;
      expect(JSON.parse(String(process.stdin.read()))).toEqual({
        script: "return true;",
        input: {},
      });
      yield* pass("4999 millis");
      expect(yield* pending).toBe(true);
      yield* pass("1 millis");
      expect(yield* reason).toBe("timed-out");
    }),
  );
});
