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
const JsonString = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeUnknownEffect(JsonString);
const decodeJson = Schema.decodeUnknownEffect(JsonString);

const BOOTSTRAP = [
  'process.stdin.setEncoding("utf8");',
  'let raw = "";',
  'process.stdin.on("data", (chunk) => raw += chunk);',
  'process.stdin.on("end", () => {',
  "  void (async () => {",
  "    const reply = process.send.bind(process);",
  "    delete process.send;",
  "    const stringify = JSON.stringify;",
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
  "    const encoded = stringify(result);",
  '    if (encoded === undefined) throw new TypeError("Hook script must return a JSON value");',
  `    reply(Buffer.byteLength(encoded) > ${MAX_HOOK_OUTPUT_BYTES} ? null : encoded);`,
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
      stdio: ["pipe", "pipe", "ignore", "ipc"],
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
    let cleanup = Effect.void;
    const output = Effect.tryPromise({
      try: () =>
        new Promise<string>((resolve, reject) => {
          const child = startProcess();
          const close = Promise.withResolvers<void>();
          let closed = false;
          cleanup = Effect.gen(function* () {
            if (closed) return;
            const killed = yield* Effect.try({
              try: () => child.kill(),
              catch: () => "kill-failed" as const,
            }).pipe(Effect.orElseSucceed(() => false));
            if (!killed) yield* Effect.logError("Could not terminate the hook process.");
            yield* Effect.promise(() => close.promise).pipe(
              Effect.timeoutOrElse({
                duration: 1_000,
                orElse: () => Effect.logError("The hook process did not confirm exit."),
              }),
            );
          });
          const fail = (reason: HookScriptRunnerError["reason"], cause?: unknown) =>
            reject(
              new HookScriptRunnerError({
                reason: started ? reason : "not-started",
                ...(cause === undefined ? {} : { cause }),
              }),
            );
          let stdout = "";
          let answer: string | undefined;
          let invalidAnswer = false;
          let outputLimitHit = false;

          // Replies and diagnostic output can arrive in either order. Only accept one
          // wrapper reply, after both channels close and the process has succeeded.
          child.on("message", (value: unknown) => {
            if (value === null) outputLimitHit = true;
            if (typeof value !== "string" || answer !== undefined) invalidAnswer = true;
            else answer = value;
          });
          // The extra IPC descriptor widens Node's spawn overload despite both pipes above.
          const diagnostics = child.stdout!;
          diagnostics.setEncoding("utf8");
          diagnostics.on("data", (chunk: string) => {
            if (outputLimitHit || diagnostics.destroyed) return;
            stdout += chunk;
            if (!started) {
              if (!stdout.startsWith(START_SIGNAL)) {
                // Anything but the beginning of the signal cannot become a start any more.
                if (!START_SIGNAL.startsWith(stdout)) {
                  diagnostics.destroy();
                  fail("not-started");
                }
                return;
              }
              started = true;
              start.resolve();
              stdout = stdout.slice(START_SIGNAL.length);
            }
            if (Buffer.byteLength(stdout, "utf8") > MAX_HOOK_OUTPUT_BYTES) {
              outputLimitHit = true;
              fail("output-limit");
            }
          });
          child.on("error", (cause) => fail("failed", cause));
          diagnostics.once("error", (cause) => fail("failed", cause));
          child.once("close", (code) => {
            closed = true;
            close.resolve();
            if (
              outputLimitHit ||
              Buffer.byteLength(stdout) + Buffer.byteLength(answer ?? "") > MAX_HOOK_OUTPUT_BYTES
            ) {
              fail("output-limit");
              return;
            }
            if (code !== 0) {
              fail("failed");
              return;
            }
            if (!started || invalidAnswer || answer === undefined) {
              fail("invalid-input");
              return;
            }
            resolve(answer);
          });
          child.stdin!.once("error", (cause) => fail("failed", cause));
          child.stdin!.end(request);
        }),
      catch: (cause) =>
        isHookScriptRunnerError(cause)
          ? cause
          : new HookScriptRunnerError({ reason: "failed", cause }),
    }).pipe(Effect.ensuring(Effect.suspend(() => cleanup)));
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

    return yield* decodeJson(encoded).pipe(
      Effect.mapError((cause) => new HookScriptRunnerError({ reason: "invalid-input", cause })),
    );
  });
  return HookScriptRunner.of({ run });
});

export const layer = Layer.effect(HookScriptRunner, make);

const isHookScriptRunnerError = Schema.is(HookScriptRunnerError);
