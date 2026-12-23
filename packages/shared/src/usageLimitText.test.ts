import { SUBSCRIPTION_PLANS, type LimitRate, type ProviderLimitEstimate } from "./usageEstimate.ts";
import { describe, expect, it } from "vite-plus/test";

import {
  type LimitEstimateView,
  MEASURE_HEADING,
  missingShareLabel,
  modelShareColumns,
  rateBasisText,
  shareOf,
  shareRowDetail,
} from "./usageLimitText.ts";

const plan = (id: string) => SUBSCRIPTION_PLANS.find((entry) => entry.id === id)!;

function estimates(session: LimitRate, weekly: LimitRate = { basis: "public", usdPerWindow: 700 }) {
  const estimate: ProviderLimitEstimate = {
    provider: "codex",
    plan: plan("codex-pro-200"),
    planSource: "detected",
    detectedPlanId: "codex-pro-200",
    account: "email:codex:a",
    rates: { weekly, session },
  };
  const value: LimitEstimateView = {
    measure: "session",
    byProvider: new Map([["codex", estimate]]),
  };
  return { value, estimate };
}

describe("missing limit states", () => {
  it("says no limit only for a verified absence", () => {
    const verified = estimates({ basis: "noLimit", usdPerWindow: null });
    expect(missingShareLabel(verified.value, "codex")).toBe("No limit");
    expect(rateBasisText(verified.estimate.rates.session, "session", verified.estimate)).toBe(
      "No 5-hour limit on this account.",
    );
    expect(shareRowDetail({ ...verified.value, measure: "weekly" }, "codex", 70)).toBe(
      "no 5-hour limit · $70.00 API",
    );
    // Without a running 5-hour limit the row names no 5-hour share at all.
    expect(shareRowDetail({ ...verified.value, measure: "weekly" }, "codex", 70, false)).toBe(
      "$70.00 API",
    );
  });

  it("says unknown when no figure exists, without claiming there is no limit", () => {
    const unknown = estimates({ basis: "unknown", usdPerWindow: null, windowUnreported: true });
    expect(missingShareLabel(unknown.value, "codex")).toBe("Unknown");
    const text = rateBasisText(unknown.estimate.rates.session, "session", unknown.estimate);
    expect(text).toContain("Unknown");
    expect(text).not.toContain("No 5-hour limit");
    expect(shareRowDetail({ ...unknown.value, measure: "weekly" }, "codex", 70)).toBe(
      "5-hour unknown · $70.00 API",
    );
    // A provider without an estimate is unknown too.
    expect(missingShareLabel(unknown.value, "claude")).toBe("Unknown");
  });

  it("labels an unreported window that falls back to the public estimate", () => {
    const fallback = estimates({
      basis: "public",
      usdPerWindow: 115,
      windowUnreported: true,
      blocked: "noReading",
    });
    expect(rateBasisText(fallback.estimate.rates.session, "session", fallback.estimate)).toBe(
      "No 5-hour window reported. $115.00 API fills it, public estimate for ChatGPT Pro 200.",
    );
  });

  it("names the balance left at the reading a figure was calibrated from", () => {
    const { estimate } = estimates({ basis: "public", usdPerWindow: 115 });
    expect(
      rateBasisText(
        { basis: "calibrated", usdPerWindow: 700, usedPercent: 40.4 },
        "weekly",
        estimate,
      ),
    ).toBe("$700.00 API fills it, calibrated with 60% left at the last check.");
  });

  it("explains why the live reading did not calibrate", () => {
    const { estimate } = estimates({ basis: "public", usdPerWindow: 115 });
    const text = (blocked: NonNullable<LimitRate["blocked"]>) =>
      rateBasisText({ basis: "public", usdPerWindow: 700, blocked }, "weekly", estimate);
    expect(text("probeFailed")).toContain("The last limit check failed.");
    expect(text("stale")).toContain("too old");
    expect(text("incomplete")).toContain("Waiting for complete usage data");
    expect(text("mixedAccounts")).toContain("more than one account");
    expect(text("otherAccounts")).toContain("can't tell apart");
    expect(text("unattributedHistory")).toContain("can't tie to this account");
    expect(text("accountHistory")).toContain("seen here for a whole window");
    // Early in a window a thin reading is normal and needs no note.
    expect(text("thin")).toBe("$700.00 API fills it, public estimate for ChatGPT Pro 200.");
  });
});

describe("share of a limit", () => {
  it("scales cost by the selected window and has no share without a figure", () => {
    const { value } = estimates({ basis: "public", usdPerWindow: 10 });
    expect(shareOf(value, "codex", 5)).toBe(0.5);
    expect(shareOf(value, "codex", 5, "weekly")).toBeCloseTo(5 / 700);
    expect(shareOf({ ...value, measure: "weekly" }, "codex", 5)).toBeCloseTo(5 / 700);
    expect(shareOf(value, "claude", 5)).toBeNull();
    const unknown = estimates({ basis: "unknown", usdPerWindow: null }).value;
    expect(shareOf(unknown, "codex", 5)).toBeNull();
  });
});

describe("model share columns", () => {
  it("puts the selected window first, the only share column a phone shows", () => {
    expect(modelShareColumns("session")).toEqual({ primary: "session", secondary: "weekly" });
    expect(modelShareColumns("weekly")).toEqual({ primary: "weekly", secondary: "session" });
    expect(MEASURE_HEADING[modelShareColumns("session").primary]).toBe("5-hour");
  });
});
