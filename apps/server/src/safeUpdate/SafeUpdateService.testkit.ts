import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { UpdateUnconfirmedError } from "../orchestration-v2/DispatchHold.ts";
import { SafeUpdateError } from "./SafeUpdateIntent.ts";
import * as SafeUpdateService from "./SafeUpdateService.ts";

const noUpdate = Effect.fail(new SafeUpdateError({ reason: "No update in this fixture" }));

/** A server without a pending update, except for what a test overrides. */
export const layerNoUpdate = (
  overrides: Partial<SafeUpdateService.SafeUpdateService["Service"]> = {},
) =>
  Layer.succeed(SafeUpdateService.SafeUpdateService, {
    holdForVerdict: Effect.succeed(false),
    awaitVerdict: Effect.void,
    admitCommand: Effect.void,
    consumePending: Effect.void,
    enqueue: () => noUpdate,
    readyBuild: Effect.succeedNone,
    installReady: noUpdate,
    cancelQueued: () => noUpdate,
    reportEta: () => noUpdate,
    step: Effect.succeedNone,
    statusChanges: Stream.empty,
    failureChanges: Stream.empty,
    ...overrides,
  });

/** A freshly updated server that refuses writes until `confirmed` is set. */
export const makeUnconfirmedUpdate = () => {
  const update = { confirmed: false };
  const admitCommand = Effect.suspend(() =>
    update.confirmed ? Effect.void : Effect.fail(new UpdateUnconfirmedError({})),
  );
  return { update, admitCommand, layer: layerNoUpdate({ admitCommand }) };
};
