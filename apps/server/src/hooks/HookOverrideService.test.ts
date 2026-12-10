import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HookOverrideService from "./HookOverrideService.ts";

const hook = {
  id: "guard",
  event: "before_file_write" as const,
  scope: "project" as const,
  projectId: "project",
  scriptSha256: "a".repeat(64),
};
const actor = {
  threadId: "thread",
  runId: "run",
  providerSessionId: "session",
  caller: "root" as const,
};
const action = { ...actor, hook, actionId: "exact-action", verifiedSubagentAncestors: [] };

it.effect("holds a blocked action until a human decision and consumes one-time approval", () =>
  Effect.gen(function* () {
    const broker = yield* HookOverrideService.HookOverrideService;
    const denial = yield* broker.recordDenial({ ...action, reason: "Protected." });
    const pending = yield* broker.prepare(denial.id, actor);
    const waiting = yield* Effect.forkChild(broker.wait(pending.id));
    assert.isFalse(broker.authorize(action));
    yield* broker.resolve(pending.id, "once");
    assert.equal(yield* Fiber.join(waiting), "once");
    assert.isTrue(broker.authorize(action));
    assert.isFalse(broker.authorize(action));
  }).pipe(Effect.provide(HookOverrideService.layer)),
);

it.effect("cancelled or stale approvals cannot release or grant a blocked action", () =>
  Effect.gen(function* () {
    const broker = yield* HookOverrideService.HookOverrideService;
    const denial = yield* broker.recordDenial({ ...action, reason: "Protected." });
    const pending = yield* broker.prepare(denial.id, actor);
    yield* broker.cancel(pending.id);
    assert.isTrue((yield* Effect.exit(broker.resolve(pending.id, "once")))._tag === "Failure");
    assert.isFalse(broker.authorize(action));
  }).pipe(Effect.provide(HookOverrideService.layer)),
);

it.effect("ending a run cancels its outstanding approval and revokes its one-action grant", () =>
  Effect.gen(function* () {
    const broker = yield* HookOverrideService.HookOverrideService;
    const denial = yield* broker.recordDenial({ ...action, reason: "Protected." });
    const pending = yield* broker.prepare(denial.id, actor);
    yield* broker.finishRun(actor.threadId, actor.runId);
    assert.equal((yield* Effect.exit(broker.wait(pending.id)))._tag, "Failure");
    assert.equal((yield* Effect.exit(broker.resolve(pending.id, "once")))._tag, "Failure");
    assert.isFalse(broker.authorize(action));
  }).pipe(Effect.provide(HookOverrideService.layer)),
);
