import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const READY_APK_MANIFEST = "ready-apk.json";

/** Written by `scripts/write-ready-apk-manifest.ts` after an Android build is verified. */
const Manifest = Schema.Struct({
  apkPath: Schema.NonEmptyString,
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-fA-F]{64}$/)),
  buildId: Schema.NonEmptyString.check(Schema.isPattern(/^[0-9A-Za-z][0-9A-Za-z._+-]*$/)),
  versionName: Schema.NonEmptyString.check(Schema.isPattern(/^[0-9A-Za-z][0-9A-Za-z._+-]*$/)),
  buildLabel: Schema.optional(
    Schema.NonEmptyString.check(Schema.isPattern(/^[0-9A-Za-z][0-9A-Za-z._+-]*$/)),
  ),
  versionCode: Schema.Int.check(Schema.isGreaterThan(0)),
  builtAt: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T/)),
});

const decodeManifest = Schema.decodeEffect(Schema.fromJsonString(Manifest));

/** Folder holding `ready-apk.json`; unset or blank hides the offer. */
const readyApkDirConfig = Config.String("T3CODE_SAFE_UPDATE_READY_APK_DIR").pipe(
  Config.option,
  Config.map(Option.filter((value) => value.trim() !== "")),
);

export interface ReadyApk {
  readonly apkPath: string;
  readonly sha256: string;
  readonly buildId: string;
  readonly versionName: string;
  readonly buildLabel?: string | undefined;
  readonly versionCode: number;
  readonly sizeBytes: number;
  readonly builtAt: string;
}

/**
 * The APK waiting in `dir`, or none when the manifest is missing or invalid, or its file is gone,
 * not an .apk inside `dir`, or empty. Whether the phone already runs it is the phone's call: only
 * it knows its own build. The hash is checked by the phone after the download, not here, so
 * listing stays cheap.
 */
export const readReadyApk = Effect.fn("SafeUpdateReadyApk.read")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs.readFileString(path.join(dir, READY_APK_MANIFEST)).pipe(Effect.option);
  if (Option.isNone(text)) return Option.none<ReadyApk>();
  const manifest = yield* decodeManifest(text.value).pipe(Effect.option);
  if (Option.isNone(manifest)) return Option.none<ReadyApk>();
  const { apkPath, sha256, ...rest } = manifest.value;
  const isInside = (root: string, target: string) => {
    const relative = path.relative(root, target);
    return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  };
  const root = path.resolve(dir);
  const resolved = path.resolve(root, apkPath);
  if (!isInside(root, resolved) || !/\.apk$/i.test(resolved)) return Option.none<ReadyApk>();
  // A link inside the folder can point anywhere, so where both really are must match too.
  const real = yield* Effect.all([fs.realPath(root), fs.realPath(resolved)]).pipe(Effect.option);
  if (Option.isNone(real) || !isInside(...real.value)) return Option.none<ReadyApk>();
  const info = yield* fs.stat(resolved).pipe(Effect.option);
  if (Option.isNone(info) || info.value.type !== "File" || info.value.size === 0n)
    return Option.none<ReadyApk>();
  return Option.some<ReadyApk>({
    apkPath: resolved,
    sha256: sha256.toLowerCase(),
    ...rest,
    sizeBytes: Number(info.value.size),
  });
});

/** The ready APK of the configured folder, or none when no folder is set. */
export const currentReadyApk = Effect.gen(function* () {
  const dir = yield* readyApkDirConfig.pipe(Effect.orElseSucceed(() => Option.none<string>()));
  return Option.isNone(dir) ? Option.none<ReadyApk>() : yield* readReadyApk(dir.value);
});
