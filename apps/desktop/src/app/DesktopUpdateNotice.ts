import { safeUpdateClockLabel } from "@t3tools/client-runtime/state/safe-update";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * Set by the update watchdog's hidden launcher, so the T3 it relaunches (install or rollback)
 * is not mistaken for a person opening a second T3 while the update runs.
 */
export const UPDATE_RELAUNCH_ENV = "T3_UPDATE_WATCHDOG_RELAUNCH";

/**
 * After an hour check whether the watchdog died. Sleep can age the lock while setup is running.
 */
export const LOCK_MAX_AGE_MS = 60 * 60_000;

// The watchdog writes `updating.lock` right before it closes T3; the server wrote `go.json`.
const Lock = Schema.Struct({ id: Schema.String, at: Schema.String });
const Go = Schema.Struct({ backAt: Schema.optional(Schema.String) });
// Only the watchdog's final result can retire a legacy lock without a live marker.
const FinishedStatus = Schema.Struct({
  id: Schema.String,
  phase: Schema.Literal("done"),
  outcome: Schema.Literals(["installed", "rolled_back", "failed"]),
});

const decodeLock = Schema.decodeUnknownOption(Schema.fromJsonString(Lock));
const decodeGo = Schema.decodeUnknownOption(Schema.fromJsonString(Go));
const decodeFinished = Schema.decodeUnknownOption(Schema.fromJsonString(FinishedStatus));

const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

export interface UpdateNotice {
  readonly message: string;
  readonly detail?: string;
}

/**
 * The update that is closing or installing T3 right now, if any. Nothing for the watchdog's own
 * relaunch, for a finished update, or for a released stale lock without a recovery hold.
 */
export const readUpdateNotice = Effect.fn("DesktopUpdateNotice.read")(function* (input: {
  /** `<T3 home>/runtime/safe-update`, where the server and the watchdog keep their files. */
  readonly runtimeDir: string;
  readonly nowMs: number;
  readonly relaunchedByWatchdog: boolean;
}) {
  if (input.relaunchedByWatchdog) return Option.none<UpdateNotice>();
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const read = (file: string) =>
    fs.readFileString(file).pipe(Effect.asSome, Effect.orElseSucceed(Option.none<string>));

  const lockPath = path.join(input.runtimeDir, "updating.lock");
  const recoveryPath = path.join(input.runtimeDir, "rollback-failed.json");
  const recovery = fs.stat(recoveryPath).pipe(
    Effect.match({
      onSuccess: () => true,
      onFailure: (error) => error.reason._tag !== "NotFound",
    }),
  );
  const recoveryNotice = Option.some<UpdateNotice>({
    message: `Keep T3 closed until the updater has stopped and you have followed the recovery instructions in "${recoveryPath}".`,
  });
  const notice = (backAtMs: number | null) =>
    Option.some<UpdateNotice>({
      message: updateNoticeMessage({ backAtMs }),
      detail: `If T3 stays closed, confirm the updater, installer and rollback have all stopped before renaming "${lockPath}" and reopening T3.`,
    });
  const raw = yield* fs
    .readFileString(lockPath)
    .pipe(Effect.catch((error) => Effect.succeed(error.reason._tag === "NotFound" ? null : "")));
  const lock = decodeLock(raw ?? "");
  if (Option.isNone(lock) || !SAFE_ID.test(lock.value.id)) {
    if (yield* recovery) return recoveryNotice;
    return raw === null ? Option.none<UpdateNotice>() : notice(null);
  }
  const dir = path.join(input.runtimeDir, lock.value.id);
  // The watchdog denies writes before publishing the lock. A sharing error can mean
  // rollback is still restoring the database, even with rollback-failed.json present.
  const owner = yield* Effect.scoped(fs.open(path.join(dir, "watchdog.live"), { flag: "r+" })).pipe(
    Effect.match({
      onSuccess: () => "released" as const,
      onFailure: (error) =>
        error.reason._tag === "NotFound" ? ("missing" as const) : ("unknown" as const),
    }),
  );
  const finished = (yield* read(path.join(dir, "status.json"))).pipe(
    Option.flatMap(decodeFinished),
  );
  if (yield* recovery) return recoveryNotice;
  // A successful result is published before cleanup releases the live handle.
  if (
    (Option.isSome(finished) &&
      finished.value.id === lock.value.id &&
      (finished.value.outcome !== "failed" || owner !== "unknown")) ||
    (owner === "released" && input.nowMs - Date.parse(lock.value.at) > LOCK_MAX_AGE_MS)
  )
    return Option.none<UpdateNotice>();

  const go = (yield* read(path.join(dir, "go.json"))).pipe(Option.flatMap(decodeGo));
  const backAt = go.pipe(
    Option.flatMapNullishOr((value) => value.backAt),
    Option.map(Date.parse),
    Option.filter((value) => Number.isFinite(value) && value > input.nowMs),
  );
  return notice(Option.getOrNull(backAt));
});

/** Dialog buttons: "OK" leaves; "Open anyway" starts T3 when the notice is wrong (a stuck lock). */
export const UPDATE_NOTICE_BUTTONS = ["OK", "Open anyway"] as const;
export const OPEN_ANYWAY_RESPONSE = UPDATE_NOTICE_BUTTONS.indexOf("Open anyway");

/** The wording of the small dialog, with the same clock as the in-app banner and toast. */
export function updateNoticeMessage(notice: { readonly backAtMs: number | null }): string {
  if (notice.backAtMs === null) return "T3 is updating. It reopens by itself.";
  return `T3 is updating, back ~${safeUpdateClockLabel(notice.backAtMs)}. It reopens by itself.`;
}
