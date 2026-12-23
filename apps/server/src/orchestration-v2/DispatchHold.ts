import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

/** Nothing was accepted, so the sender still has it and can send it again. */
export class UpdateUnconfirmedError extends Schema.TaggedError<UpdateUnconfirmedError>()(
  "UpdateUnconfirmedError",
  {},
) {
  override get message(): string {
    return "T3 Code was just updated and is still being checked, so nothing was sent or changed. This usually takes a few minutes. Try again then.";
  }
}

const isUpdateUnconfirmedError = Schema.is(UpdateUnconfirmedError);

/** The refusal inside an error that wraps it, so the person is told to try again. */
export const unconfirmedUpdateIn = (error: unknown): UpdateUnconfirmedError | undefined => {
  if (isUpdateUnconfirmedError(error)) return error;
  return Predicate.hasProperty(error, "cause") ? unconfirmedUpdateIn(error.cause) : undefined;
};

/**
 * The same refusal for the phone app. Its outbox keeps a message and sends it again by itself only
 * when the text ends like a lost connection (`isTransportConnectionErrorMessage`); after any other
 * text the message goes back to the draft. Installed phone apps have that rule built in.
 */
export const UPDATE_UNCONFIRMED_PHONE_MESSAGE =
  "T3 Code was just updated and is still being checked. Try again in a few minutes. Until then it is not connected.";

/**
 * Holds new run starts environment-wide, e.g. while T3 Code reaches a safe point for an update.
 * Messages still queue; whoever releases the hold restarts the queues.
 *
 * `refuse` goes further: no command is accepted at all. A freshly updated server does that until
 * its update can no longer be rolled back, because a rollback restores the older database.
 */
export class DispatchHold extends Context.Service<
  DispatchHold,
  {
    readonly isHeld: Effect.Effect<boolean>;
    readonly hold: Effect.Effect<void>;
    readonly release: Effect.Effect<void>;
    readonly refuse: Effect.Effect<void>;
    readonly accept: Effect.Effect<void>;
    /** Fails while commands are refused. */
    readonly admit: Effect.Effect<void, UpdateUnconfirmedError>;
    /** Waits until commands are accepted; done at once when they are. */
    readonly awaitAccepting: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/DispatchHold") {}

export const layer = Layer.effect(
  DispatchHold,
  Effect.gen(function* () {
    const held = yield* Ref.make(false);
    const refusing = yield* Ref.make<Deferred.Deferred<void> | null>(null);
    return DispatchHold.of({
      isHeld: Ref.get(held),
      hold: Ref.set(held, true),
      release: Ref.set(held, false),
      refuse: Deferred.make<void>().pipe(
        Effect.flatMap((accepted) => Ref.update(refusing, (current) => current ?? accepted)),
      ),
      accept: Ref.getAndSet(refusing, null).pipe(
        Effect.flatMap((accepted) =>
          accepted === null ? Effect.void : Effect.asVoid(Deferred.succeed(accepted, undefined)),
        ),
      ),
      admit: Ref.get(refusing).pipe(
        Effect.flatMap((accepted) =>
          accepted === null ? Effect.void : Effect.fail(new UpdateUnconfirmedError({})),
        ),
      ),
      awaitAccepting: Ref.get(refusing).pipe(
        Effect.flatMap((accepted) => (accepted === null ? Effect.void : Deferred.await(accepted))),
      ),
    });
  }),
);

/**
 * Whether this request may write what only the database keeps. The server's HTTP middleware sets
 * it (`requestAdmission.ts`), so it also holds inside a web socket; elsewhere every write may.
 */
export const WriteAdmission = Context.Reference<Effect.Effect<void, UpdateUnconfirmedError>>(
  "t3/orchestration-v2/WriteAdmission",
  { defaultValue: () => Effect.void },
);

/** For a write that reaches the database without a command. Fails while commands are refused. */
export const admitWrite = Effect.flatten(WriteAdmission);
