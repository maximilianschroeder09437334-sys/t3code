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

/** A lock older than this is left over from a crashed watchdog, not an update in progress. */
const LOCK_MAX_AGE_MS = 3 * 60 * 60_000;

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
 * relaunch, for a finished update, for a stale lock, or when a failed rollback left T3 closed on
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

  const lock = (yield* read(path.join(input.runtimeDir, "updating.lock"))).pipe(
    Option.flatMap(decodeLock),
  );
  if (Option.isNone(lock) || !SAFE_ID.test(lock.value.id)) return Option.none<UpdateNotice>();
  const lockedAt = Date.parse(lock.value.at);
  if (!Number.isFinite(lockedAt) || input.nowMs - lockedAt > LOCK_MAX_AGE_MS)
    return Option.none<UpdateNotice>();
  if (
    yield* fs
      .exists(path.join(input.runtimeDir, "rollback-failed.json"))
      .pipe(Effect.orElseSucceed(() => false))
  )
    return Option.none<UpdateNotice>();

  const dir = path.join(input.runtimeDir, lock.value.id);
  const status = (yield* read(path.join(dir, "status.json"))).pipe(Option.flatMap(decodeStatus));
  if (Option.isSome(status) && status.value.phase === "done") return Option.none<UpdateNotice>();

  const go = (yield* read(path.join(dir, "go.json"))).pipe(Option.flatMap(decodeGo));
  const backAt = go.pipe(
    Option.flatMapNullishOr((value) => value.backAt),
    Option.map(Date.parse),
    Option.filter((value) => Number.isFinite(value) && value > input.nowMs),
  );
  return Option.some<UpdateNotice>({ backAtMs: Option.getOrNull(backAt) });
});

const pad = (value: number) => String(value).padStart(2, "0");

/** The wording of the small dialog: the same sentence the banner and the toast use. */
export function updateNoticeMessage(notice: UpdateNotice): string {
  if (notice.backAtMs === null) return "T3 is updating. It reopens by itself.";
  // @effect-diagnostics-next-line globalDate:off -- the local wall-clock time of a fixed instant
  const back = new Date(notice.backAtMs);
  return `T3 is updating, back ~${pad(back.getHours())}:${pad(back.getMinutes())}. It reopens by itself.`;
}
