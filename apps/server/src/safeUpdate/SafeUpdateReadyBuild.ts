import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { compareSemverVersions } from "@t3tools/shared/semver";

const READY_UPDATE_MANIFEST = "ready-update.json";

/** Written by `scripts/write-ready-update-manifest.ts` after a desktop build is verified. */
const Manifest = Schema.Struct({
  installerPath: Schema.NonEmptyString,
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]{64}$/)),
  version: Schema.NonEmptyString.check(Schema.isPattern(/^[0-9A-Za-z][0-9A-Za-z._+-]*$/)),
  sourceHead: Schema.optionalKey(Schema.String),
  builtAt: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T/)),
});

const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(Manifest));

export interface ReadyBuild {
  readonly installerPath: string;
  readonly sha256: string;
  readonly version: string;
  readonly sourceHead?: string;
  readonly builtAt: string;
}

/**
 * The build waiting in `dir`, or none when the manifest is missing or invalid, its installer is
 * gone, not an .exe inside `dir`, or not newer than the running version. The installer's hash is
 * checked again when the update is queued, not here, so listing stays cheap.
 */
export const readReadyBuild = Effect.fn("SafeUpdateReadyBuild.read")(function* (input: {
  readonly dir: string;
  readonly runningVersion: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(input.dir, READY_UPDATE_MANIFEST))
    .pipe(Effect.option);
  if (Option.isNone(text)) return Option.none<ReadyBuild>();
  const manifest = yield* decodeManifest(text.value).pipe(Effect.option);
  if (
    Option.isNone(manifest) ||
    compareSemverVersions(manifest.value.version, input.runningVersion) <= 0
  )
    return Option.none<ReadyBuild>();
  const { installerPath, sha256, version, sourceHead, builtAt } = manifest.value;
  const dir = path.resolve(input.dir);
  const resolved = path.resolve(dir, installerPath);
  const relative = path.relative(dir, resolved);
  const insideDir = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  if (!insideDir || !/\.exe$/i.test(resolved)) return Option.none<ReadyBuild>();
  if (!(yield* fs.exists(resolved).pipe(Effect.orElseSucceed(() => false))))
    return Option.none<ReadyBuild>();
  return Option.some<ReadyBuild>({
    installerPath: resolved,
    sha256: sha256.toLowerCase(),
    version,
    ...(sourceHead === undefined ? {} : { sourceHead }),
    builtAt,
  });
});
