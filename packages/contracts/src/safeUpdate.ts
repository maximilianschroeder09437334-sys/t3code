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

const Sha256Hex = Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]{64}$/));

/** An Android build waiting to be downloaded by the phone app. Holds no server path. */
export const SafeUpdateReadyApk = Schema.Struct({
  /** The git commit the APK was built from; the running app embeds its own to compare. */
  buildId: TrimmedNonEmptyString,
  versionName: TrimmedNonEmptyString,
  /** The build's own name, such as "i51"; every build shares one version name. */
  buildLabel: Schema.optional(TrimmedNonEmptyString),
  versionCode: Schema.Int,
  sha256: Sha256Hex,
  sizeBytes: Schema.Int,
  builtAt: IsoDateTime,
});
export type SafeUpdateReadyApk = typeof SafeUpdateReadyApk.Type;

export const SafeUpdateReadyApkResult = Schema.Struct({
  /** Null when no ready APK folder is configured or its manifest is unusable. */
  apk: Schema.NullOr(SafeUpdateReadyApk),
});
export type SafeUpdateReadyApkResult = typeof SafeUpdateReadyApkResult.Type;

export const SafeUpdateReadyApkDownloadResult = Schema.Struct({
  /** A signed asset URL; resolve it against the environment's HTTP base URL. */
  relativeUrl: TrimmedNonEmptyString,
  expiresAt: Schema.Number,
});
export type SafeUpdateReadyApkDownloadResult = typeof SafeUpdateReadyApkDownloadResult.Type;

export class SafeUpdateReadyApkError extends Schema.TaggedError<SafeUpdateReadyApkError>()(
  "SafeUpdateReadyApkError",
  { message: Schema.String },
) {}
