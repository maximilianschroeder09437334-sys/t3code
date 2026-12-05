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
