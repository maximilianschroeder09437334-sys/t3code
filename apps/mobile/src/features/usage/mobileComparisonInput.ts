import type { UsageComparisonInput } from "@t3tools/contracts";

export function mobileComparisonInput(
  enabled: boolean,
  rolloutDate: string,
  window: Pick<UsageComparisonInput["periodB"], "sinceDay" | "untilDay" | "timeZone">,
) {
  const validRolloutDate =
    /^\d{4}-\d{2}-\d{2}$/.test(rolloutDate) &&
    Number.isFinite(Date.parse(`${rolloutDate}T00:00:00Z`)) &&
    new Date(`${rolloutDate}T00:00:00Z`).toISOString().slice(0, 10) === rolloutDate &&
    rolloutDate <= window.untilDay;
  const sinceDay = validRolloutDate
    ? (rolloutDate as UsageComparisonInput["periodB"]["sinceDay"])
    : window.sinceDay;
  const input: UsageComparisonInput | null = enabled
    ? {
        ...(validRolloutDate ? { rolloutSinceDay: sinceDay } : {}),
        periodB: {
          sinceDay,
          untilDay: window.untilDay,
          timeZone: window.timeZone,
          resolution: "day",
        },
      }
    : null;
  return { validRolloutDate, input };
}
