import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HookOverridePolicy } from "./HookOverridePolicy.ts";
import { HookOverrideRequests } from "./HookOverrideRequests.ts";

type DenialInput = Parameters<HookOverrideRequests["recordDenial"]>[0];
type Actor = Parameters<HookOverrideRequests["request"]>[1];
type Choice = Parameters<HookOverrideRequests["resolve"]>[1];
type Action = Parameters<HookOverridePolicy["consume"]>[0];

export class HookOverrideError extends Schema.TaggedError<HookOverrideError>()(
  "HookOverrideError",
  {
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return "This hook approval is unavailable or no longer active.";
  }
}

export class HookOverrideService extends Context.Service<
  HookOverrideService,
  {
    readonly recordDenial: (
      input: DenialInput,
    ) => Effect.Effect<ReturnType<HookOverrideRequests["recordDenial"]>>;
    readonly prepare: (
      denialId: string,
      actor: Actor,
    ) => Effect.Effect<ReturnType<HookOverrideRequests["request"]>, HookOverrideError>;
    readonly claimSteer: (
      denialId: string,
      threadId: string,
      runId: string,
    ) => Effect.Effect<string | undefined>;
    readonly wait: (requestId: string) => Effect.Effect<Choice, HookOverrideError>;
    readonly resolve: (requestId: string, choice: Choice) => Effect.Effect<void, HookOverrideError>;
    readonly cancel: (requestId: string) => Effect.Effect<void>;
    readonly finishRun: (threadId: string, runId: string) => Effect.Effect<void>;
    readonly authorize: (action: Action) => boolean;
  }
>()("t3/hooks/HookOverrideService") {}

const make = Effect.sync(() => {
  const policy = new HookOverridePolicy();
  const requests = new HookOverrideRequests(policy);
  const waiting = new Map<
    string,
    {
      readonly deferred: Deferred.Deferred<Choice, HookOverrideError>;
      readonly threadId: string;
      readonly runId: string;
    }
  >();
  return HookOverrideService.of({
    recordDenial: Effect.fn("HookOverrideService.recordDenial")(function* (input) {
      return yield* Effect.sync(() => requests.recordDenial(input));
    }),
    prepare: Effect.fn("HookOverrideService.prepare")(function* (denialId, actor) {
      const deferred = yield* Deferred.make<Choice, HookOverrideError>();
      return yield* Effect.try({
        try: () => {
          const request = requests.request(denialId, actor);
          waiting.set(request.id, { deferred, threadId: actor.threadId, runId: actor.runId });
          return request;
        },
        catch: (cause) => new HookOverrideError({ cause }),
      });
    }),
    claimSteer: Effect.fn("HookOverrideService.claimSteer")((denialId, threadId, runId) =>
      Effect.sync(() => requests.claimSteer(denialId, threadId, runId)),
    ),
    wait: Effect.fn("HookOverrideService.wait")(function* (requestId) {
      const entry = waiting.get(requestId);
      if (!entry) return yield* new HookOverrideError({});
      return yield* Deferred.await(entry.deferred).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (waiting.get(requestId) === entry) waiting.delete(requestId);
          }),
        ),
      );
    }),
    resolve: Effect.fn("HookOverrideService.resolve")(function* (requestId, choice) {
      const entry = waiting.get(requestId);
      if (!entry) return yield* new HookOverrideError({});
      yield* Effect.try({
        try: () => requests.resolve(requestId, choice),
        catch: (cause) => new HookOverrideError({ cause }),
      });
      yield* Deferred.succeed(entry.deferred, choice);
    }),
    cancel: Effect.fn("HookOverrideService.cancel")(function* (requestId) {
      const entry = waiting.get(requestId);
      waiting.delete(requestId);
      requests.cancel(requestId);
      if (entry) yield* Deferred.fail(entry.deferred, new HookOverrideError({}));
    }),
    finishRun: Effect.fn("HookOverrideService.finishRun")(function* (threadId, runId) {
      requests.finishRun(threadId, runId);
      for (const [id, entry] of waiting) {
        if (entry.threadId === threadId && entry.runId === runId) {
          waiting.delete(id);
          yield* Deferred.fail(entry.deferred, new HookOverrideError({}));
        }
      }
    }),
    authorize: (action) => policy.consume(action),
  });
});
export const layer = Layer.effect(HookOverrideService, make);
