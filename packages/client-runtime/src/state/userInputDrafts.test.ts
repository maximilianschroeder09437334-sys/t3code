import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Atom from "effect/reactivity/Atom";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UserInputDraftAnswer } from "@t3tools/contracts/userInputDrafts";
import { describe, expect, it } from "vite-plus/test";
import { runAtomCommand } from "./runtime.ts";
import { createUserInputDraftSyncClient } from "./userInputDrafts.ts";

const environmentId = EnvironmentId.make("env-1");
const target = {
  environmentId,
  threadId: ThreadId.make("thread-1"),
  requestId: "request-1",
  questionId: "note",
};

describe("the shared draft client", () => {
  it("keeps the local text when the write command fails", async () => {
    let writes = 0;
    const environments = EnvironmentRegistry.EnvironmentRegistry.of({
      run: () => Effect.suspend(() => ((writes += 1), Effect.fail("offline"))),
    } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
    const registry = AtomRegistry.make();
    const local = new Map<string, UserInputDraftAnswer>();
    const timers: Array<() => void> = [];
    const { atoms, sync } = createUserInputDraftSyncClient(
      Atom.runtime(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environments)),
      {
        registry,
        sourceId: "phone",
        readLocal: (field) => local.get(field.questionId),
        writeLocal: (field, answer) => void local.set(field.questionId, answer),
        portOverrides: {
          schedule: (run) => {
            timers.push(run);
            return () => void timers.splice(timers.indexOf(run), 1);
          },
        },
      },
    );
    sync.setEnabled(environmentId, true);
    const typed = { customAnswer: "typed offline" };
    sync.receive(environmentId, {
      drafts: [
        {
          threadId: target.threadId,
          requestId: target.requestId,
          updatedAt: "2026-12-05T10:00:00.000Z",
          questions: {
            note: {
              answer: { customAnswer: "from the PC" },
              sourceId: "pc",
              updatedAt: "2026-12-05T10:00:00.000Z",
            },
          },
        },
      ],
    });
    local.set("note", typed);
    sync.localEdit(target, typed, "option");
    // Writes share one serial lane per environment, so this command ends after the draft write.
    await runAtomCommand(
      registry,
      atoms.clear,
      { environmentId, input: { threadId: target.threadId, requestId: target.requestId } },
      { reportFailure: false },
    );
    for (let tick = 0; tick < 10; tick++) await Promise.resolve();
    timers.splice(0).forEach((run) => run());

    expect(writes).toBe(2);
    expect(local.get("note")).toEqual(typed);
    registry.dispose();
  });
});
