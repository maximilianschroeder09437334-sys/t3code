import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

/**
 * Holds new run starts environment-wide, e.g. while T3 Code reaches a safe point for an update.
 * Messages still queue; whoever releases the hold restarts the queues.
 */
export class DispatchHold extends Context.Service<
  DispatchHold,
  {
    readonly isHeld: Effect.Effect<boolean>;
    readonly hold: Effect.Effect<void>;
    readonly release: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/DispatchHold") {}

export const layer = Layer.effect(
  DispatchHold,
  Effect.gen(function* () {
    const held = yield* Ref.make(false);
    return DispatchHold.of({
      isHeld: Ref.get(held),
      hold: Ref.set(held, true),
      release: Ref.set(held, false),
    });
  }),
);
