import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitSources from "./UsageLimitSources.ts";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import {
  type UsageLimitHistory as UsageLimitHistoryResult,
  type UsageLimitHistoryEntry,
  type UsageLimitHistoryInput,
  UsageLimitHistoryReadError,
} from "@t3tools/contracts/usageLimitHistory";
import { limitsNotice } from "@t3tools/shared/usageLimits";

const MIN_PERCENT_STEP = 1;
/** Providers derive `resetsAt` from a countdown, so it drifts by seconds between polls. */
const RESET_TIME_JITTER_MS = 60_000;
const EARLY_RESET_SHIFT_MS = Duration.toMillis(Duration.hours(1));
const RESET_FLOOR_PERCENT = 5;
const RESET_FLOOR_DROP = 5;
const RESET_BIG_DROP = 30;

export interface UsageLimitAccountReading {
  readonly provider: string;
  readonly accountId: string;
  readonly accountLabel?: string | undefined;
  readonly plan?: string | undefined;
  readonly limits: ServerProviderUsageLimits;
}

export class UsageLimitHistory extends Context.Service<
  UsageLimitHistory,
  {
    readonly record: (accounts: ReadonlyArray<UsageLimitAccountReading>) => Effect.Effect<void>;
    readonly read: (
      input: UsageLimitHistoryInput,
    ) => Effect.Effect<UsageLimitHistoryResult, UsageLimitHistoryReadError>;
  }
>()("t3/usage/UsageLimitHistory") {}

interface HistoryRow {
  readonly recorded_at: string;
  readonly provider: string;
  readonly account_id: string;
  readonly account_label: string | null;
  readonly window_id: string;
  readonly window_kind: UsageLimitHistoryEntry["windowKind"];
  readonly window_label: string;
  readonly plan: string | null;
  readonly used_percent: number;
  readonly resets_at: string | null;
  readonly early_reset: number;
}

const millis = (value: string | null | undefined) => {
  const parsed = value == null ? NaN : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const isEarlyReset = (
  previous: HistoryRow,
  next: { readonly at: number; readonly usedPercent: number; readonly resetsAt: number | null },
) => {
  const dueAt = millis(previous.resets_at);
  if (dueAt === null) return false;
  const drop = previous.used_percent - next.usedPercent;
  const sharpDrop =
    drop >= RESET_BIG_DROP || (next.usedPercent <= RESET_FLOOR_PERCENT && drop >= RESET_FLOOR_DROP);
  return (
    (sharpDrop && next.at < dueAt - RESET_TIME_JITTER_MS) ||
    (next.resetsAt !== null && next.resetsAt < dueAt - EARLY_RESET_SHIFT_MS)
  );
};

const resetMoved = (previous: string | null, next: number | null) => {
  const before = millis(previous);
  if (before === null || next === null) return before !== next;
  return Math.abs(before - next) > RESET_TIME_JITTER_MS;
};

const normalizeTime = (value: string | undefined) =>
  value === undefined
    ? Effect.undefined
    : Effect.fromOption(DateTime.make(value)).pipe(
        Effect.map(DateTime.formatIso),
        Effect.mapError(() => new UsageLimitHistoryReadError({ cause: `Invalid time: ${value}` })),
      );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettings.ServerSettingsService;

  const recordWindow = Effect.fn("UsageLimitHistory.recordWindow")(function* (
    account: UsageLimitAccountReading,
    window: ServerProviderUsageLimits["windows"][number],
    recordedAt: string,
  ) {
    const [previous] = yield* sql<HistoryRow>`
      SELECT * FROM usage_limit_history
      WHERE provider = ${account.provider} AND account_id = ${account.accountId}
        AND window_id = ${window.id}
      ORDER BY id DESC LIMIT 1
    `;
    const resetsAt = millis(window.resetsAt);
    const next = { at: Date.parse(recordedAt), usedPercent: window.usedPercent, resetsAt };
    const early = previous !== undefined && isEarlyReset(previous, next);
    const changed =
      previous === undefined ||
      early ||
      (previous.plan ?? null) !== (account.plan ?? null) ||
      Math.abs(previous.used_percent - window.usedPercent) >= MIN_PERCENT_STEP ||
      resetMoved(previous.resets_at, resetsAt);
    if (!changed) return false;
    yield* sql`
      INSERT INTO usage_limit_history (
        recorded_at, provider, account_id, account_label, window_id, window_kind, window_label,
        plan, used_percent, resets_at, early_reset
      ) VALUES (
        ${recordedAt}, ${account.provider}, ${account.accountId}, ${account.accountLabel ?? null},
        ${window.id}, ${window.kind}, ${window.label}, ${account.plan ?? null},
        ${window.usedPercent}, ${window.resetsAt ?? null}, ${early ? 1 : 0}
      )
    `;
    return true;
  });

  const record = Effect.fn("UsageLimitHistory.record")(
    function* (accounts: ReadonlyArray<UsageLimitAccountReading>) {
      let inserted = false;
      for (const account of accounts) {
        if (limitsNotice(account.limits) !== null) continue;
        const checkedAt = DateTime.make(account.limits.checkedAt);
        if (checkedAt._tag === "None") continue;
        const recordedAt = DateTime.formatIso(checkedAt.value);
        for (const window of account.limits.windows) {
          inserted = (yield* recordWindow(account, window, recordedAt)) || inserted;
        }
      }
      if (!inserted) return;
      // Limit history shares the usage history retention setting.
      const { usageHistoryRetentionDays } = yield* settingsService.getSettings;
      if (usageHistoryRetentionDays === "unlimited") return;
      const cutoff = DateTime.formatIso(
        DateTime.subtract(yield* DateTime.now, { days: usageHistoryRetentionDays }),
      );
      yield* sql`DELETE FROM usage_limit_history WHERE recorded_at < ${cutoff}`;
    },
    Effect.ignoreCause({ log: true }),
  );

  const read = Effect.fn("UsageLimitHistory.read")(function* (input: UsageLimitHistoryInput) {
    const since = yield* normalizeTime(input.sinceTime);
    const until = yield* normalizeTime(input.untilTime);
    const filtered = sql`
      SELECT * FROM usage_limit_history
      WHERE 1 = 1
        ${since === undefined ? sql`` : sql`AND recorded_at >= ${since}`}
        ${until === undefined ? sql`` : sql`AND recorded_at < ${until}`}
    `;
    // A busy window must not push the older cycles of quieter windows out of a shared limit.
    const source =
      input.limitPerWindow === undefined
        ? filtered
        : sql`
          SELECT * FROM (
            SELECT *, ROW_NUMBER() OVER (
              PARTITION BY provider, account_id, window_id ORDER BY recorded_at DESC, id DESC
            ) AS window_rank
            FROM (${filtered})
          ) WHERE window_rank <= ${input.limitPerWindow}
        `;
    const rows = yield* sql<HistoryRow>`
      SELECT * FROM (${source})
      ORDER BY recorded_at DESC, id DESC
      ${input.limit === undefined ? sql`` : sql`LIMIT ${input.limit}`}
    `.pipe(Effect.mapError((cause) => new UsageLimitHistoryReadError({ cause })));
    return {
      readAt: DateTime.formatIso(yield* DateTime.now),
      entries: rows.map((row): UsageLimitHistoryEntry => ({
        recordedAt: row.recorded_at,
        provider: row.provider,
        accountId: row.account_id,
        ...(row.account_label === null ? {} : { accountLabel: row.account_label }),
        windowId: row.window_id,
        windowKind: row.window_kind,
        windowLabel: row.window_label,
        ...(row.plan === null ? {} : { plan: row.plan }),
        usedPercent: row.used_percent,
        ...(row.resets_at === null ? {} : { resetsAt: row.resets_at }),
        earlyReset: row.early_reset === 1,
      })),
    } satisfies UsageLimitHistoryResult;
  });

  return UsageLimitHistory.of({ record, read });
});

export const layer = Layer.effect(UsageLimitHistory, make);

const nativeReadings = (providers: ReadonlyArray<ServerProvider>) =>
  providers.flatMap((provider): UsageLimitAccountReading[] =>
    provider.enabled && provider.usageLimits
      ? [
          {
            provider: provider.driver,
            accountId: provider.instanceId,
            accountLabel: provider.auth.email ?? provider.displayName,
            plan: provider.auth.label,
            limits: provider.usageLimits,
          },
        ]
      : [],
  );

const accountKey = (driver: string, email: string) => `${driver}:${email.toLowerCase()}`;

/** Native accounts by driver and email, so a hub copy of the same account is skipped. */
const nativeAccountKeys = (providers: ReadonlyArray<ServerProvider>) =>
  new Set(
    providers.flatMap((provider) =>
      provider.enabled && provider.usageLimits && provider.auth.email
        ? [accountKey(provider.driver, provider.auth.email)]
        : [],
    ),
  );

const hubReadings = (
  sources: ReadonlyArray<UsageLimitSourceSnapshot>,
  nativeAccounts: ReadonlySet<string>,
) =>
  sources.flatMap((source) =>
    source.accounts.flatMap((account): UsageLimitAccountReading[] =>
      account.email && nativeAccounts.has(accountKey(account.driver, account.email))
        ? []
        : [
            {
              provider: account.driver,
              accountId: `${source.id}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`,
              accountLabel: account.email ?? account.id,
              plan: account.plan,
              limits: account.usageLimits,
            },
          ],
    ),
  );

/** Records every limit reading the server sees, native providers and hub accounts alike. */
export const layerRecorder = Layer.effectDiscard(
  Effect.gen(function* () {
    const history = yield* UsageLimitHistory;
    const registry = yield* ProviderRegistry.ProviderRegistry;
    const sources = yield* UsageLimitSources.UsageLimitSources;
    yield* Stream.concat(Stream.fromEffect(registry.getProviders), registry.streamChanges).pipe(
      Stream.runForEach((providers) => history.record(nativeReadings(providers))),
      Effect.forkScoped,
    );
    yield* sources.streamChanges.pipe(
      Stream.runForEach((snapshots) =>
        registry.getProviders.pipe(
          Effect.flatMap((providers) =>
            history.record(hubReadings(snapshots, nativeAccountKeys(providers))),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
