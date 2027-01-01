import * as Schema from "effect/Schema";

import { NonNegativeInt } from "./baseSchemas.ts";

/**
 * The machine's compute claim: which agent holds the heavy-compute slot, until when, and who
 * waits behind it. The user's claim tool writes the status file; T3 reads it and writes only the
 * hold file next to it. Times are epoch milliseconds.
 */
export const ComputeClaimHolder = Schema.Struct({
  owner: Schema.String,
  what: Schema.String,
  /** T3 thread of the claiming agent; clients resolve it against their threads. */
  threadId: Schema.NullOr(Schema.String),
  kind: Schema.optional(Schema.String),
  vramGb: Schema.optional(Schema.Number),
  progress: Schema.optional(NonNegativeInt),
  startedAt: NonNegativeInt,
  /** Estimated finish. An overdue job keeps its original estimate until extended. */
  etaAt: NonNegativeInt,
});
export type ComputeClaimHolder = typeof ComputeClaimHolder.Type;

export const ComputeClaimWaiter = Schema.Struct({
  owner: Schema.String,
  what: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  etaMinutes: NonNegativeInt,
});
export type ComputeClaimWaiter = typeof ComputeClaimWaiter.Type;

export const ComputeClaimStopMode = Schema.Literals(["now", "after-save-point"]);
export type ComputeClaimStopMode = typeof ComputeClaimStopMode.Type;

/** A Stop the user sent: the claimer is asked to stop and nothing new starts until `holdUntil`. */
export const ComputeClaimStopRequest = Schema.Struct({
  mode: ComputeClaimStopMode,
  requestedAt: NonNegativeInt,
  holdUntil: NonNegativeInt,
});
export type ComputeClaimStopRequest = typeof ComputeClaimStopRequest.Type;

/**
 * The gaming window: the running claim finishes, then no new claim starts. `until` null holds
 * until the user switches it off.
 */
export const ComputeClaimGamingWindow = Schema.Struct({
  enabled: Schema.Boolean,
  until: Schema.NullOr(NonNegativeInt),
});
export type ComputeClaimGamingWindow = typeof ComputeClaimGamingWindow.Type;

/** Why a snapshot has no claim data: the feature is off, or the status file is missing or unreadable. */
export const ComputeClaimSnapshotState = Schema.Literals(["ok", "disabled", "missing"]);
export type ComputeClaimSnapshotState = typeof ComputeClaimSnapshotState.Type;

export const ComputeClaimSnapshot = Schema.Struct({
  state: ComputeClaimSnapshotState,
  claim: Schema.NullOr(ComputeClaimHolder),
  /** All active jobs, including simultaneous shared claims. Older servers send only claim. */
  claims: Schema.optional(Schema.Array(ComputeClaimHolder)),
  /** Past the booking grace period. Display only, never a holder or Stop target. */
  overdue: Schema.optional(Schema.Array(ComputeClaimHolder)),
  queue: Schema.Array(ComputeClaimWaiter),
  gaming: ComputeClaimGamingWindow,
  stopRequest: Schema.NullOr(ComputeClaimStopRequest),
});
export type ComputeClaimSnapshot = typeof ComputeClaimSnapshot.Type;

export const ComputeClaimStopInput = Schema.Struct({ mode: ComputeClaimStopMode });
export type ComputeClaimStopInput = typeof ComputeClaimStopInput.Type;

export const ComputeClaimSetGamingInput = Schema.Struct({
  enabled: Schema.Boolean,
  /** Epoch milliseconds the window ends; omit to hold until switched off. */
  until: Schema.optional(NonNegativeInt),
});
export type ComputeClaimSetGamingInput = typeof ComputeClaimSetGamingInput.Type;

export const ComputeClaimStopResult = Schema.Struct({
  /** Confirmed holders and queued threads that received the Stop message. */
  notifiedThreadIds: Schema.Array(Schema.String),
  holdUntil: NonNegativeInt,
});
export type ComputeClaimStopResult = typeof ComputeClaimStopResult.Type;

export class ComputeClaimError extends Schema.TaggedError<ComputeClaimError>()(
  "ComputeClaimError",
  {
    reason: Schema.Literals(["disabled", "no_claim", "write_failed"]),
    message: Schema.String,
  },
) {}
