// oxlint-disable effecttsgo/node-builtin-import -- stands in for a Node child process
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";

import * as Effect from "effect/Effect";

import type { HookChildProcess } from "../src/hooks/HookScriptRunner.ts";

export const START_LINE = "__T3_HOOK_STARTED__\n";
export const hookResult = (value: unknown) =>
  `\n__T3_HOOK_RESULT__${Buffer.from(JSON.stringify(value)).toString("base64url")}\n`;

/** A hook process whose output arrives only when the test sends it. */
export class FakeHookProcess extends NodeEvents.EventEmitter {
  readonly stdin = new NodeStream.PassThrough();
  readonly stdout = new NodeStream.PassThrough();
  killed = false;

  print(text: string) {
    this.stdout.write(text);
  }

  reply(value: unknown) {
    this.emit("message", JSON.stringify(value));
  }

  exit(code: number | null = 0) {
    if (this.stdout.destroyed) return void this.emit("close", code);
    this.stdout.once("end", () => this.emit("close", code));
    this.stdout.end();
  }

  kill() {
    if (!this.killed) this.exit(null);
    this.killed = true;
    return true;
  }
}

/** Lets stream events and promise callbacks arrive without moving the test clock. */
export const settle = Effect.promise(async () => {
  for (let turn = 0; turn < 10; turn += 1) await new Promise((done) => setImmediate(done));
});

export const makeFakeHookProcesses = () => {
  const processes: Array<FakeHookProcess> = [];
  const start = () => {
    const process = new FakeHookProcess();
    processes.push(process);
    return process as unknown as HookChildProcess;
  };
  /** The next process, once the code under test has started it. */
  const waitFor = (index: number) =>
    settle.pipe(
      Effect.andThen(Effect.sync(() => processes[index])),
      Effect.repeat({ until: (process) => process !== undefined }),
      Effect.map((process) => process!),
    );
  return { processes, start, waitFor };
};
