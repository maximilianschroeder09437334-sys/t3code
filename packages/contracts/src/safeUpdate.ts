import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A desktop build that is verified and waiting to be installed. */
export const SafeUpdateReadyBuild = Schema.Struct({
  version: TrimmedNonEmptyString,
  /** The commit the build was made from, when the manifest records it. */
  sourceHead: Schema.optionalKey(TrimmedNonEmptyString),
  builtAt: IsoDateTime,
});
export type SafeUpdateReadyBuild = typeof SafeUpdateReadyBuild.Type;

export const SafeUpdateReadyBuildResult = Schema.Struct({
  /** Null when no ready build is configured or it is not newer than the running app. */
  build: Schema.NullOr(SafeUpdateReadyBuild),
});
export type SafeUpdateReadyBuildResult = typeof SafeUpdateReadyBuildResult.Type;

export const SafeUpdateInstallReadyResult = Schema.Struct({
  targetVersion: TrimmedNonEmptyString,
});
export type SafeUpdateInstallReadyResult = typeof SafeUpdateInstallReadyResult.Type;

export class SafeUpdateInstallError extends Schema.TaggedError<SafeUpdateInstallError>()(
  "SafeUpdateInstallError",
  { message: Schema.String },
) {}
