import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const READY_UPDATE_MANIFEST = "ready-update.json";

/** Written by `scripts/write-ready-update-manifest.mjs` after a desktop build is verified. */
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
 * gone, or it is the running version. The installer's hash is checked again when the update is
 * queued, not here, so listing stays cheap.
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
  if (Option.isNone(manifest) || manifest.value.version === input.runningVersion)
    return Option.none<ReadyBuild>();
  const { installerPath, sha256, version, sourceHead, builtAt } = manifest.value;
  const resolved = path.resolve(input.dir, installerPath);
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
