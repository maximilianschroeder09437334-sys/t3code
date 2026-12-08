// @effect-diagnostics globalDate:off
import type {
  ActivityEvent,
  UsageComparison,
  UsageComparisonInput,
  UsageComparisonPeriod,
  UsageContextDay,
  UsageSummary,
} from "@t3tools/contracts";
import { makeDayFormatter } from "./usageAggregation.ts";

const DAY_MS = 86_400_000;
const dayStart = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
const formatDay = (time: number) => new Date(time).toISOString().slice(0, 10);

export function comparisonWindows(input: UsageComparisonInput) {
  const bStart = input.rolloutSinceDay ?? input.periodB.sinceDay;
  const bEnd = input.periodB.untilDay;
  const duration = Math.round((dayStart(bEnd) - dayStart(bStart)) / DAY_MS) + 1;
  const aEnd = formatDay(dayStart(bStart) - DAY_MS);
  const aStart = formatDay(dayStart(aEnd) - (duration - 1) * DAY_MS);
  const {
    sinceTime: _sinceTime,
    untilTime: _untilTime,
    resolution: _resolution,
    ...base
  } = input.periodB;
  return {
    periodA: {
      ...base,
      sinceDay: aStart as UsageComparisonInput["periodB"]["sinceDay"],
      untilDay: aEnd as UsageComparisonInput["periodB"]["untilDay"],
      resolution: "day" as const,
    },
    periodB: {
      ...base,
      sinceDay: bStart as UsageComparisonInput["periodB"]["sinceDay"],
      untilDay: bEnd as UsageComparisonInput["periodB"]["untilDay"],
      resolution: "day" as const,
    },
  };
}

export function eventsInPeriod(
  events: readonly ActivityEvent[],
  timeZone: string,
  sinceDay: string,
  untilDay: string,
): readonly ActivityEvent[] {
  const toDay = makeDayFormatter(timeZone);
  return events.filter((event) => {
    const timestamp = Date.parse(event.at);
    return (
      Number.isFinite(timestamp) && toDay(timestamp) >= sinceDay && toDay(timestamp) <= untilDay
    );
  });
}

export function activityQueryStart(sinceDay: string): string {
  return new Date(dayStart(sinceDay) - DAY_MS).toISOString();
}

function summarizePeriod(
  summary: UsageSummary,
  events: readonly ActivityEvent[] | null,
): UsageComparisonPeriod {
  const completeEvents = events !== null && events.length < 500;
  const knownEvents = events ?? [];
  const completed = new Set(
    knownEvents.flatMap((event) =>
      event.kind === "done" && event.featureKey ? [`${event.projectId}\0${event.featureKey}`] : [],
    ),
  );
  const handedOff = new Set(
    knownEvents.flatMap((event) => (event.kind === "handoff" ? [event.threadId] : [])),
  );
  const settled = new Set(
    knownEvents.flatMap((event) => (event.kind === "settled" ? [event.threadId] : [])),
  );
  const usageIncomplete = !hasCompleteUsage(summary);
  const cost =
    usageIncomplete || summary.buckets.some((bucket) => bucket.unpricedRecords > 0)
      ? null
      : summary.buckets.reduce((total, bucket) => total + bucket.costUsd, 0);
  const featureCount = completeEvents ? completed.size : null;
  return {
    sinceDay: summary.sinceDay,
    untilDay: summary.untilDay,
    stats: usageIncomplete ? null : (summary.contextStats ?? null),
    apiEquivalentCostUsd: cost,
    completedFeatures: featureCount,
    costPerFeatureUsd:
      cost === null || featureCount === null || featureCount === 0 ? null : cost / featureCount,
    handedOffThreads: completeEvents ? handedOff.size : null,
    settledThreads: completeEvents ? settled.size : null,
    rateLimitEncounters: null,
  };
}

function hasCompleteUsage(summary: UsageSummary): boolean {
  return (
    summary.contextStats !== undefined &&
    summary.contextDays !== undefined &&
    summary.sources.length > 0 &&
    summary.sources.every(
      (source) =>
        source.status === "ok" && source.malformedRecords === 0 && source.refreshing !== true,
    )
  );
}

const indexDays = (days: readonly UsageContextDay[] | undefined) =>
  new Map<string, UsageContextDay>((days ?? []).map((day) => [day.day, day]));

/** Join only compact period aggregates and ledger events; raw usage records stay server-side. */
export function buildUsageComparison(
  periodA: UsageSummary,
  periodB: UsageSummary,
  eventsA: readonly ActivityEvent[] | null,
  eventsB: readonly ActivityEvent[] | null,
): UsageComparison {
  const a = indexDays(periodA.contextDays);
  const b = indexDays(periodB.contextDays);
  const costByDay = (summary: UsageSummary) => {
    const costs = new Map<string, number | null>();
    for (const bucket of summary.buckets) {
      const previous = costs.has(bucket.day) ? costs.get(bucket.day)! : 0;
      costs.set(
        bucket.day,
        previous === null || bucket.unpricedRecords > 0 ? null : previous + bucket.costUsd,
      );
    }
    return costs;
  };
  const costsA = costByDay(periodA);
  const costsB = costByDay(periodB);
  const completeA = hasCompleteUsage(periodA);
  const completeB = hasCompleteUsage(periodB);
  const length = Math.max(
    Math.round((dayStart(periodA.untilDay) - dayStart(periodA.sinceDay)) / DAY_MS) + 1,
    Math.round((dayStart(periodB.untilDay) - dayStart(periodB.sinceDay)) / DAY_MS) + 1,
  );
  const days: UsageComparison["days"] = Array.from({ length }, (_, index) => {
    const periodADay = formatDay(dayStart(periodA.sinceDay) + index * DAY_MS);
    const periodBDay = formatDay(dayStart(periodB.sinceDay) + index * DAY_MS);
    return {
      periodADay: periodADay as UsageComparison["periodA"]["sinceDay"],
      periodBDay: periodBDay as UsageComparison["periodB"]["sinceDay"],
      periodA: completeA
        ? (a.get(periodADay) ?? {
            day: periodADay as UsageComparison["periodA"]["sinceDay"],
            requests: 0,
            averageContextTokens: 0,
            cacheReadTokens: 0,
            costUsd: costsA.has(periodADay) ? costsA.get(periodADay)! : 0,
          })
        : null,
      periodB: completeB
        ? (b.get(periodBDay) ?? {
            day: periodBDay as UsageComparison["periodB"]["sinceDay"],
            requests: 0,
            averageContextTokens: 0,
            cacheReadTokens: 0,
            costUsd: costsB.has(periodBDay) ? costsB.get(periodBDay)! : 0,
          })
        : null,
    };
  });
  return {
    periodA: summarizePeriod(periodA, eventsA),
    periodB: summarizePeriod(periodB, eventsB),
    days,
  };
}
