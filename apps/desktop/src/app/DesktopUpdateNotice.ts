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

/**
 * Status phases after which the update is over. The watchdog ends every update with `done` (the
 * outcome says how); the rest are the server's own end states, accepted so an older or newer
 * watchdog never keeps T3 shut.
 */
const FINISHED_PHASES: ReadonlySet<string> = new Set([
  "done",
  "rolled_back",
  "failed",
  "cancelled",
]);

// The watchdog writes `updating.lock` right before it closes T3; the server wrote `go.json`.
const Lock = Schema.Struct({ id: Schema.String, at: Schema.String });
const Go = Schema.Struct({ backAt: Schema.optional(Schema.String) });
const Status = Schema.Struct({ phase: Schema.String });

const decodeLock = Schema.decodeUnknownOption(Schema.fromJsonString(Lock));
const decodeGo = Schema.decodeUnknownOption(Schema.fromJsonString(Go));
const decodeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(Status));

const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

export interface UpdateNotice {
  /** When T3 is expected back (epoch ms); null when the server gave no time. */
  readonly backAtMs: number | null;
}

/**
 * The update that is closing or installing T3 right now, if any. Nothing for the watchdog's own
 * relaunch, for a finished update, for a released stale lock, or when a failed rollback left T3 closed on
 * purpose (opening it is then the only way forward).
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

  const raw = yield* fs
    .readFileString(path.join(input.runtimeDir, "updating.lock"))
    .pipe(Effect.catch((error) => Effect.succeed(error.reason._tag === "NotFound" ? null : "")));
  if (raw === null) return Option.none<UpdateNotice>();
  if (
    yield* fs
      .exists(path.join(input.runtimeDir, "rollback-failed.json"))
      .pipe(Effect.orElseSucceed(() => false))
  )
    return Option.none<UpdateNotice>();

  const lock = decodeLock(raw);
  if (Option.isNone(lock) || !SAFE_ID.test(lock.value.id))
    return Option.some<UpdateNotice>({ backAtMs: null });
  const dir = path.join(input.runtimeDir, lock.value.id);
  const status = (yield* read(path.join(dir, "status.json"))).pipe(Option.flatMap(decodeStatus));
  if (Option.isSome(status) && FINISHED_PHASES.has(status.value.phase))
    return Option.none<UpdateNotice>();

  // The watchdog denies writes before publishing the lock. Only a successful non-creating
  // open proves it exited. Older scripts lack the marker, so keep the manual override.
  if (
    input.nowMs - Date.parse(lock.value.at) > LOCK_MAX_AGE_MS &&
    (yield* Effect.scoped(fs.open(path.join(dir, "watchdog.live"), { flag: "r+" })).pipe(
      Effect.isSuccess,
    ))
  )
    return Option.none<UpdateNotice>();

  const go = (yield* read(path.join(dir, "go.json"))).pipe(Option.flatMap(decodeGo));
  const backAt = go.pipe(
    Option.flatMapNullishOr((value) => value.backAt),
    Option.map(Date.parse),
    Option.filter((value) => Number.isFinite(value) && value > input.nowMs),
  );
  return Option.some<UpdateNotice>({ backAtMs: Option.getOrNull(backAt) });
});

/** Dialog buttons: "OK" leaves; "Open anyway" starts T3 when the notice is wrong (a stuck lock). */
export const UPDATE_NOTICE_BUTTONS = ["OK", "Open anyway"] as const;
export const OPEN_ANYWAY_RESPONSE = UPDATE_NOTICE_BUTTONS.indexOf("Open anyway");

/** The wording of the small dialog, with the same clock as the in-app banner and toast. */
export function updateNoticeMessage(notice: UpdateNotice): string {
  if (notice.backAtMs === null) return "T3 is updating. It reopens by itself.";
  return `T3 is updating, back ~${safeUpdateClockLabel(notice.backAtMs)}. It reopens by itself.`;
}
