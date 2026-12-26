import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  LIMIT_MEASURE_LABEL,
  type CalibrationBlock,
  type LimitMeasure,
  type LimitRate,
  type ProviderLimitEstimate,
} from "./usageEstimate.ts";
import { formatUsd } from "./usageFormat.ts";
import { remainingPercent } from "./usageLimits.ts";

const BLOCKED_TEXT: Partial<Record<CalibrationBlock, string>> = {
  probeFailed: "The last limit check failed.",
  stale: "The limit reading is too old to calibrate.",
  noReset: "The limit reading has no reset time.",
  incomplete: "Waiting for complete usage data to calibrate.",
  otherAccounts: "Usage from an account T3 can't tell apart blocks calibration.",
  mixedAccounts: "The selected environments use more than one account.",
  unattributedHistory: "Usage history T3 can't tie to this account blocks calibration.",
  accountHistory: "Calibrates once this account has been seen here for a whole window.",
};

/** How a limit figure was arrived at; a missing one is never shown as no limit. */
export function rateBasisText(
  rate: LimitRate,
  measure: LimitMeasure,
  estimate: ProviderLimitEstimate,
  resolve: M = mSource,
): string {
  const window = LIMIT_MEASURE_LABEL[measure];
  if (rate.basis === "noLimit") return `No ${window} limit on this account.`;
  const usd =
    rate.usdPerWindow === null
      ? ""
      : resolve(msg`${{ amount: formatUsd(rate.usdPerWindow) }} API fills it`);
  const unreported = rate.windowUnreported ? `No ${window} window reported. ` : "";
  const notes = [
    rate.rejectedUsdPerWindow === undefined
      ? null
      : `This window read ${formatUsd(rate.rejectedUsdPerWindow)}, too far off to trust.`,
    rate.blocked === undefined ? null : (BLOCKED_TEXT[rate.blocked] ?? null),
  ]
    .filter((note) => note !== null)
    .map((note) => ` ${note}`)
    .join("");
  switch (rate.basis) {
    case "calibrated": {
      const remaining = remainingPercent({ usedPercent: rate.usedPercent ?? 0 });
      return resolve(msg`${{ usd }}, worked out with ${{ remaining }}% left at the last check.`);
    }
    case "remembered":
      return `${unreported}${usd}, calibrated in an earlier window.${notes}`;
    case "public":
      return `${unreported}${usd}, public estimate for ${estimate.plan.label}.${notes}`;
    case "unknown":
      return `${unreported}Unknown: no ${window} figure for ${estimate.plan.label}.${notes}`;
  }
}
