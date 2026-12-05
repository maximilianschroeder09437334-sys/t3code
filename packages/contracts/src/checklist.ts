import * as Schema from "effect/Schema";

import { NonNegativeInt } from "./baseSchemas.ts";

/**
 * The shared build checklist the user's agents keep in a JSON file (`checklist.json`, written by
 * the checklist tool). The server only reads it and writes the `hidden` flag; items belong to a
 * workstream (`ws`), never to a thread id.
 */
export const ChecklistStatus = Schema.Literals(["todo", "doing", "done", "dropped"]);
export type ChecklistStatus = typeof ChecklistStatus.Type;

export const ChecklistItem = Schema.Struct({
  id: NonNegativeInt,
  parent: Schema.NullOr(NonNegativeInt),
  title: Schema.String,
  /** Owning workstream: the part of a thread title before the colon. */
  ws: Schema.String,
  /** T3 project title the item belongs to. */
  project: Schema.NullOr(Schema.String),
  status: ChecklistStatus,
  note: Schema.String,
  hidden: Schema.Boolean,
  updated: NonNegativeInt,
  /**
   * The thread the board currently names as the workstream's owner (successors re-register
   * there), or null when the workstream has no owner. Clients resolve it against their threads.
   */
  ownerThreadId: Schema.NullOr(Schema.String),
});
export type ChecklistItem = typeof ChecklistItem.Type;

/** Why a snapshot has no items: the feature is off, or the file is missing or unreadable. */
export const ChecklistSnapshotState = Schema.Literals(["ok", "disabled", "missing"]);
export type ChecklistSnapshotState = typeof ChecklistSnapshotState.Type;

export const ChecklistSnapshot = Schema.Struct({
  state: ChecklistSnapshotState,
  items: Schema.Array(ChecklistItem),
});
export type ChecklistSnapshot = typeof ChecklistSnapshot.Type;

export const ChecklistSetHiddenInput = Schema.Struct({
  id: NonNegativeInt,
  hidden: Schema.Boolean,
});
export type ChecklistSetHiddenInput = typeof ChecklistSetHiddenInput.Type;

export class ChecklistError extends Schema.TaggedError<ChecklistError>()("ChecklistError", {
  reason: Schema.Literals(["disabled", "not_found", "lock_busy", "write_failed"]),
  message: Schema.String,
}) {}
