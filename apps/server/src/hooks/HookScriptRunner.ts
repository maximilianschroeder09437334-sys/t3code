// oxlint-disable effecttsgo/node-builtin-import -- synchronous Node builtin outside an Effect context
import * as NodeChildProcess from "node:child_process";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const MAX_HOOK_SCRIPT_BYTES = 16 * 1024;
const MAX_HOOK_INPUT_BYTES = 256 * 1024;
const MAX_HOOK_OUTPUT_BYTES = 64 * 1024;
const HOOK_TIMEOUT_MS = 5_000;
/** How long a check may take to get started when `waitForStart` is set, before its own time counts. */
const HOOK_START_TIMEOUT_MS = 60_000;
const START_SIGNAL = "__T3_HOOK_STARTED__\n";
const RESULT_MARKER = "__T3_HOOK_RESULT__";
const JsonString = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeUnknownEffect(JsonString);
const decodeJson = Schema.decodeUnknownEffect(JsonString);

const BOOTSTRAP = [
  'process.stdin.setEncoding("utf8");',
  'let raw = "";',
  'process.stdin.on("data", (chunk) => raw += chunk);',
  'process.stdin.on("end", () => {',
  "  void (async () => {",
  "    const request = JSON.parse(raw);",
  // The first output, delivered before any approved source runs: a script can neither send it
  // early nor hold it back.
  '    if (request.announceStart) await new Promise((resolve, reject) => process.stdout.write("__T3_HOOK_STARTED__" + String.fromCharCode(10), (error) => error ? reject(error) : resolve()));',
  "    const freeze = (value) => {",
  '      if (value && typeof value === "object" && !Object.isFrozen(value)) {',
  "        for (const child of Object.values(value)) freeze(child);",
  "        Object.freeze(value);",
  "      }",
  "      return value;",
  "    };",
  "    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;",
  '    const run = new AsyncFunction("input", "\'use strict;\'" + String.fromCharCode(10) + request.script);',
  "    const result = await run(freeze(request.input));",
  "    const encoded = JSON.stringify(result);",
  '    if (encoded === undefined) throw new TypeError("Hook script must return a JSON value");',
  '    process.stdout.write(String.fromCharCode(10) + "__T3_HOOK_RESULT__" + Buffer.from(encoded).toString("base64url") + String.fromCharCode(10));',
  "  })().catch(() => { process.exitCode = 1; });",
  "});",
].join(String.fromCharCode(10));

export class HookScriptRunnerError extends Schema.TaggedError<HookScriptRunnerError>()(
  "HookScriptRunnerError",
  {
    reason: Schema.Literals([
      "invalid-input",
      "not-started",
      "timed-out",
      "failed",
      "output-limit",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "invalid-input":
        return "Hook script input or output was invalid.";
      case "not-started":
        return "Hook script never started.";
      case "timed-out":
        return "Hook script exceeded its execution time limit.";
      case "failed":
        return "Hook script failed in its restricted runtime.";
      case "output-limit":
        return "Hook script exceeded its output limit.";
    }
  }
}

const startHookProcess = () =>
  NodeChildProcess.spawn(
    process.execPath,
    ["--permission", "--max-old-space-size=64", "--eval", BOOTSTRAP],
    {
      cwd: process.cwd(),
      env: {
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        ...(process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}),
        // The desktop server itself runs Electron as Node; retain that mode for hooks.
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
      },
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    },
  );

export type HookChildProcess = ReturnType<typeof startHookProcess>;

/** Starts the restricted process. Tests replace it to control when its output arrives. */
export class HookProcess extends Context.Reference<() => HookChildProcess>(
  "t3/hooks/HookScriptRunner/HookProcess",
  { defaultValue: () => startHookProcess },
) {}

export class HookScriptRunner extends Context.Service<
  HookScriptRunner,
  {
    readonly run: (input: {
      readonly script: string;
      readonly input: unknown;
      /** Gives getting started its own limit; the script's time counts from its start. */
      readonly waitForStart?: boolean;
    }) => Effect.Effect<Schema.Json, HookScriptRunnerError>;
  }
>()("t3/hooks/HookScriptRunner") {}

const make = Effect.gen(function* () {
  const startProcess = yield* HookProcess;
  const run: HookScriptRunner["Service"]["run"] = Effect.fn("HookScriptRunner.run")(function* ({
    script,
    input,
    waitForStart = false,
  }) {
    if (Buffer.byteLength(script, "utf8") > MAX_HOOK_SCRIPT_BYTES) {
      return yield* new HookScriptRunnerError({ reason: "invalid-input" });
    }
    const request = yield* encodeJson({
      script,
      input,
      ...(waitForStart ? { announceStart: true } : {}),
    }).pipe(
      Effect.mapError((cause) => new HookScriptRunnerError({ reason: "invalid-input", cause })),
    );
    if (Buffer.byteLength(request, "utf8") > MAX_HOOK_INPUT_BYTES) {
      return yield* new HookScriptRunnerError({ reason: "invalid-input" });
    }

    let started = !waitForStart;
    const start = Promise.withResolvers<void>();
    const timedOut = Effect.fail(new HookScriptRunnerError({ reason: "timed-out" }));
    const output = Effect.tryPromise({
      try: (signal) =>
        new Promise<string>((resolve, reject) => {
          const child = startProcess();
          const fail = (reason: HookScriptRunnerError["reason"], cause?: unknown) =>
            reject(
              new HookScriptRunnerError({
                reason: started ? reason : "not-started",
                ...(cause === undefined ? {} : { cause }),
              }),
            );
          let stdout = "";
          let outputLimitHit = false;
          const stop = () => child.kill();
          if (signal.aborted) stop();
          else signal.addEventListener("abort", stop, { once: true });

          child.stdout.setEncoding("utf8");
          child.stdout.on("data", (chunk: string) => {
            stdout += chunk;
            if (!started) {
              if (!stdout.startsWith(START_SIGNAL)) {
                // Anything but the beginning of the signal cannot become a start any more.
                if (!START_SIGNAL.startsWith(stdout)) {
                  fail("not-started");
                  child.kill();
                }
                return;
              }
              started = true;
              start.resolve();
              stdout = stdout.slice(START_SIGNAL.length);
            }
            if (Buffer.byteLength(stdout, "utf8") > MAX_HOOK_OUTPUT_BYTES) {
              outputLimitHit = true;
              child.kill();
            }
          });
          child.once("error", (cause) => fail("failed", cause));
          if (waitForStart) child.stdout.once("error", (cause) => fail("failed", cause));
          child.once("close", (code) => {
            signal.removeEventListener("abort", stop);
            if (outputLimitHit) {
              fail("output-limit");
              return;
            }
            if (code !== 0) {
              fail("failed");
              return;
            }
            const marker = String.fromCharCode(10) + RESULT_MARKER;
            const markerIndex = stdout.lastIndexOf(marker);
            if (markerIndex < 0) {
              fail("invalid-input");
              return;
            }
            resolve(stdout.slice(markerIndex + marker.length).trim());
          });
          child.stdin.once("error", () => undefined);
          child.stdin.end(request);
        }),
      catch: (cause) =>
        isHookScriptRunnerError(cause)
          ? cause
          : new HookScriptRunnerError({ reason: "failed", cause }),
    });
    const encoded = yield* waitForStart
      ? output.pipe(
          Effect.raceFirst(
            Effect.promise(() => start.promise).pipe(
              Effect.timeoutOrElse({
                duration: HOOK_START_TIMEOUT_MS,
                orElse: () => Effect.fail(new HookScriptRunnerError({ reason: "not-started" })),
              }),
              Effect.andThen(Effect.sleep(HOOK_TIMEOUT_MS)),
              Effect.andThen(timedOut),
            ),
          ),
        )
      : output.pipe(Effect.timeoutOrElse({ duration: HOOK_TIMEOUT_MS, orElse: () => timedOut }));

    return yield* decodeJson(Buffer.from(encoded, "base64url").toString("utf8")).pipe(
      Effect.mapError((cause) => new HookScriptRunnerError({ reason: "invalid-input", cause })),
    );
  });
  return HookScriptRunner.of({ run });
});

export const layer = Layer.effect(HookScriptRunner, make);

const isHookScriptRunnerError = Schema.is(HookScriptRunnerError);
