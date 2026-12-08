import type { UsageContextDay, UsageContextStats } from "@t3tools/contracts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";

import { makeDayFormatter } from "./usageAggregation.ts";

/** Context above this is large enough that losing its cache costs real money. */
const LARGE_CONTEXT_TOKENS = 60_000;
/** Lower bounds of the context histogram; the last bucket is open-ended. */
const CONTEXT_BUCKET_LOWER_BOUNDS = [
  0, 25_000, 50_000, 100_000, 150_000, 200_000, 300_000,
] as const;

export interface ContextPeriod {
  readonly sinceDay: string;
  readonly untilDay: string;
}

interface MutablePeriod {
  requests: number;
  contextTokens: number;
  cacheReadTokens: number;
  compactionDrops: number;
  coldCacheMisses: number;
  coldCacheMissTokens: number;
  readonly contextBuckets: number[];
  readonly sessionPeaks: Map<string, number>;
  readonly days: Map<string, { requests: number; contextTokens: number; cacheReadTokens: number }>;
}

function contextTokens(record: UsageRecord): number {
  return (
    record.totals.uncachedInputTokens +
    record.totals.cachedInputTokens +
    record.totals.cacheCreationTokens
  );
}

// Claude Code writes subagent transcripts below `<session>/subagents/`; their context is separate.
function isSidechainFile(filePath: string): boolean {
  return /[\\/]subagents[\\/]/.test(filePath);
}

/**
 * Per-request context statistics for compare periods. Feed it each counted record in file order;
 * drops compare against its per-file logical predecessor, including deduplicated copied history.
 */
export class UsageContextCollector {
  readonly #periods: readonly (ContextPeriod & { readonly stats: MutablePeriod })[];
  readonly #toDay: (timestampMs: number) => string;
  readonly #previousContext = new Map<string, number>();

  constructor(timeZone: string, periods: readonly ContextPeriod[]) {
    this.#toDay = makeDayFormatter(timeZone);
    this.#periods = periods.map((period) => ({
      ...period,
      stats: {
        requests: 0,
        contextTokens: 0,
        cacheReadTokens: 0,
        compactionDrops: 0,
        coldCacheMisses: 0,
        coldCacheMissTokens: 0,
        contextBuckets: CONTEXT_BUCKET_LOWER_BOUNDS.map(() => 0),
        sessionPeaks: new Map(),
        days: new Map(),
      },
    }));
  }

  add(record: UsageRecord, filePath: string, previousRecord?: UsageRecord | null): void {
    const day = this.#toDay(record.timestampMs);
    const context = contextTokens(record);
    const sidechain = isSidechainFile(filePath);
    const historyKey = JSON.stringify([filePath, record.provider, record.sessionId]);
    const previous = sidechain
      ? undefined
      : previousRecord === undefined
        ? this.#previousContext.get(historyKey)
        : previousRecord === null
          ? undefined
          : contextTokens(previousRecord);
    if (!sidechain) this.#previousContext.set(historyKey, context);

    const period = this.#periods.find((p) => day >= p.sinceDay && day <= p.untilDay);
    if (period === undefined) return;
    const stats = period.stats;
    const cacheRead = record.totals.cachedInputTokens;
    stats.requests += 1;
    stats.contextTokens += context;
    stats.cacheReadTokens += cacheRead;
    let bucket = CONTEXT_BUCKET_LOWER_BOUNDS.length - 1;
    while (bucket > 0 && context < CONTEXT_BUCKET_LOWER_BOUNDS[bucket]!) bucket -= 1;
    stats.contextBuckets[bucket]! += 1;
    stats.sessionPeaks.set(filePath, Math.max(stats.sessionPeaks.get(filePath) ?? 0, context));
    const dayStats = stats.days.get(day);
    if (dayStats === undefined) {
      stats.days.set(day, { requests: 1, contextTokens: context, cacheReadTokens: cacheRead });
    } else {
      dayStats.requests += 1;
      dayStats.contextTokens += context;
      dayStats.cacheReadTokens += cacheRead;
    }

    if (previous !== undefined && previous > LARGE_CONTEXT_TOKENS && context < previous * 0.5)
      stats.compactionDrops += 1;
    const uncached = record.totals.uncachedInputTokens;
    if (context > LARGE_CONTEXT_TOKENS && uncached > context * 0.5) {
      stats.coldCacheMisses += 1;
      stats.coldCacheMissTokens += uncached;
    }
  }

  finish(): readonly {
    readonly stats: UsageContextStats;
    readonly days: ReadonlyMap<string, Omit<UsageContextDay, "day" | "costUsd">>;
  }[] {
    return this.#periods.map(({ stats }) => {
      const peaks = [...stats.sessionPeaks.values()].sort((a, b) => a - b);
      const quantile = (p: number) =>
        peaks.length === 0 ? 0 : peaks[Math.min(peaks.length - 1, Math.floor(p * peaks.length))]!;
      return {
        stats: {
          requests: stats.requests,
          sessions: peaks.length,
          contextTokens: stats.contextTokens,
          cacheReadTokens: stats.cacheReadTokens,
          averageContextTokens:
            stats.requests === 0 ? 0 : Math.round(stats.contextTokens / stats.requests),
          peakContextTokens: { p50: quantile(0.5), p90: quantile(0.9), max: quantile(1) },
          compactionDrops: stats.compactionDrops,
          coldCacheMisses: stats.coldCacheMisses,
          coldCacheMissTokens: stats.coldCacheMissTokens,
          contextBuckets: CONTEXT_BUCKET_LOWER_BOUNDS.map((lowerBound, index) => ({
            lowerBound,
            requests: stats.contextBuckets[index]!,
          })),
        },
        days: new Map(
          [...stats.days].map(([day, value]) => [
            day,
            {
              requests: value.requests,
              averageContextTokens: Math.round(value.contextTokens / value.requests),
              cacheReadTokens: value.cacheReadTokens,
            },
          ]),
        ),
      };
    });
  }
}
