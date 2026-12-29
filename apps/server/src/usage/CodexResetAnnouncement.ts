import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import { windowReadAt } from "@t3tools/shared/usageLimits";

const decodeStatus = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      checked_at: Schema.String,
      stopped: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      active: Schema.Struct({
        post_id: Schema.NonEmptyString,
        posted: Schema.String,
        deadline_utc: Schema.String,
        window_end: Schema.String,
        remaining_pct: Schema.NullOr(Schema.Number),
        minimum_pct: Schema.optional(Schema.Number),
        observed_at: Schema.String,
        missing: Schema.optional(Schema.Number),
      }),
    }),
  ),
);

// Allow five missed three-minute updates, including while a client is disconnected.
const MAX_AGE = 15 * 60_000;
const WINDOW_DRIFT = 5 * 60_000;

export const readAnnouncement = Effect.fn("CodexResetAnnouncement.read")(function* (
  path: string,
  now: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const raw = yield* fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""));
  const parsed = decodeStatus(raw);
  if (Option.isNone(parsed)) return null;
  const { checked_at, active, stopped } = parsed.value;
  const checked = Date.parse(checked_at);
  const end = Date.parse(active.window_end);
  const deadline = Date.parse(active.deadline_utc);
  const observed = Date.parse(active.observed_at);
  const left = active.minimum_pct ?? active.remaining_pct;
  if (
    active.missing ||
    stopped?.[active.post_id] ||
    left === null ||
    left < 0 ||
    left > 100 ||
    (active.remaining_pct !== null && active.remaining_pct > left) ||
    !(checked <= now && now < checked + MAX_AGE) ||
    !(Date.parse(active.posted) <= now && observed <= now) ||
    !(now < deadline && now < end)
  )
    return null;
  return {
    deadline: DateTime.formatIso(DateTime.makeUnsafe(deadline)),
    validUntil: DateTime.formatIso(DateTime.makeUnsafe(checked + MAX_AGE)),
    observed,
    end,
    left,
  };
});

const current = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const path = yield* Path.Path;
  const file =
    env.T3CODE_CODEX_RESET_STATUS ??
    path.join(yield* HostProcess.HomeDirectory, ".codex", "state", "codex-resets", "status.json");
  return file ? yield* readAnnouncement(file, DateTime.toEpochMillis(yield* DateTime.now)) : null;
});

export function withAnnouncement(
  driver: string,
  limits: ServerProviderUsageLimits,
  announcement: Effect.Success<typeof current>,
): ServerProviderUsageLimits {
  if (driver !== "codex" || !announcement) return limits;
  const { deadline, validUntil, observed, end, left } = announcement;
  const windows = limits.windows.map((window) => {
    if (
      window.kind !== "weekly" ||
      !window.resetsAt ||
      !(Math.abs(Date.parse(window.resetsAt) - end) <= WINDOW_DRIFT) ||
      (Date.parse(windowReadAt(limits, window)) > observed && 100 - window.usedPercent > left)
    )
      return window;
    return { ...window, announcedReset: { deadline, validUntil } };
  });
  return { ...limits, windows };
}

function hasWeekly(account: Pick<ServerProvider, "driver" | "usageLimits">) {
  return (
    account.driver === "codex" &&
    account.usageLimits?.windows.some((window) => window.kind === "weekly")
  );
}

// Decorate outgoing snapshots only. Sparse provider updates, history and redemption retain the measured clock.
export const announceProviders = Effect.fn("CodexResetAnnouncement.providers")(function* (
  providers: readonly ServerProvider[],
) {
  if (!providers.some(hasWeekly)) return providers;
  const announcement = yield* current;
  return announcement
    ? providers.map((provider) =>
        provider.usageLimits && hasWeekly(provider)
          ? {
              ...provider,
              usageLimits: withAnnouncement(provider.driver, provider.usageLimits, announcement),
            }
          : provider,
      )
    : providers;
});

export const announceSources = Effect.fn("CodexResetAnnouncement.sources")(function* (
  sources: UsageLimitSourceSnapshots,
) {
  if (!sources.some((source) => source.accounts.some(hasWeekly))) return sources;
  const announcement = yield* current;
  return announcement
    ? sources.map((source) => ({
        ...source,
        accounts: source.accounts.map((account) =>
          hasWeekly(account)
            ? {
                ...account,
                usageLimits: withAnnouncement(account.driver, account.usageLimits, announcement),
              }
            : account,
        ),
      }))
    : sources;
});
