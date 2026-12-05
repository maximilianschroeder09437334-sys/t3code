import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, PositiveInt, ProjectId } from "./baseSchemas.ts";

/** One upstream feature: the commits of a pull request, or of a conventional-commit type and scope. */
export const UpstreamFeature = Schema.Struct({
  /** Stable grouping key: `pr:1234`, `type(scope)`, or `other`. */
  key: Schema.String,
  title: Schema.String,
  prNumber: Schema.NullOr(PositiveInt),
  commitCount: PositiveInt,
  /** Files touched, summed over the feature's commits, so a file edited twice counts twice. */
  filesChanged: NonNegativeInt,
  insertions: NonNegativeInt,
  deletions: NonNegativeInt,
  newestAt: Schema.NullOr(IsoDateTime),
});
export type UpstreamFeature = typeof UpstreamFeature.Type;

/**
 * `no_source_checkout`: no T3 project has a git remote at the configured upstream URL.
 * `check_failed`: the project was found but git could not fetch or count; `message` says why.
 */
export const UpstreamUpdateState = Schema.Literals(["ok", "no_source_checkout", "check_failed"]);
export type UpstreamUpdateState = typeof UpstreamUpdateState.Type;

export const UpstreamUpdateSource = Schema.Struct({
  projectId: ProjectId,
  projectTitle: Schema.String,
  workspaceRoot: Schema.String,
  /** The remote of that checkout that points at the upstream URL, whatever it is named. */
  remoteName: Schema.String,
});
export type UpstreamUpdateSource = typeof UpstreamUpdateSource.Type;

export const UpstreamUpdateStatus = Schema.Struct({
  state: UpstreamUpdateState,
  checkedAt: IsoDateTime,
  remoteUrl: Schema.String,
  branch: Schema.String,
  source: Schema.NullOr(UpstreamUpdateSource),
  /** Upstream commits this checkout lacks (`HEAD..remote/branch`). */
  behind: NonNegativeInt,
  /** Commits only this checkout has (`remote/branch..HEAD`). */
  ahead: NonNegativeInt,
  /** All features behind, before the list is capped. */
  featureCount: NonNegativeInt,
  /** Biggest first, at most the configured cap. */
  features: Schema.Array(UpstreamFeature),
  message: Schema.NullOr(Schema.String),
});
export type UpstreamUpdateStatus = typeof UpstreamUpdateStatus.Type;

/** One tag the update thread left before a merge, and how far the checkout has moved since. */
export const UpstreamRollbackPoint = Schema.Struct({
  tag: Schema.String,
  /** The commit the tag points at, peeled through annotated tags. */
  commit: Schema.String,
  createdAt: Schema.NullOr(IsoDateTime),
  /** Commits on the checkout's HEAD that are not in the tag (`tag..HEAD`): what going back loses. */
  commitsSince: NonNegativeInt,
});
export type UpstreamRollbackPoint = typeof UpstreamRollbackPoint.Type;

/** Read-only: lists local tags, never fetches or changes anything. `state` follows the check. */
export const UpstreamRollbackPoints = Schema.Struct({
  state: UpstreamUpdateState,
  checkedAt: IsoDateTime,
  tagPattern: Schema.String,
  /** Branch checked out in the source checkout, or null when detached. */
  currentBranch: Schema.NullOr(Schema.String),
  source: Schema.NullOr(UpstreamUpdateSource),
  /** Newest first, at most the server's cap. */
  points: Schema.Array(UpstreamRollbackPoint),
  message: Schema.NullOr(Schema.String),
});
export type UpstreamRollbackPoints = typeof UpstreamRollbackPoints.Type;
