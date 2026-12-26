import "./testing/i18n.ts";
import { mSource, type M } from "gt-i18n";
import { SUBSCRIPTION_PLANS, type LimitRate, type ProviderLimitEstimate } from "./usageEstimate.ts";
import { describe, expect, it } from "vite-plus/test";

import { rateBasisText } from "./usageLimitText.ts";

const plan = (id: string) => SUBSCRIPTION_PLANS.find((entry) => entry.id === id)!;

function estimates(session: LimitRate): ProviderLimitEstimate {
  return {
    provider: "codex",
    plan: plan("codex-pro-200"),
    planSource: "detected",
    detectedPlanId: "codex-pro-200",
    account: "email:codex:a",
    rates: { weekly: { basis: "public", usdPerWindow: 700 }, session },
  };
}

describe("missing limit states", () => {
  it("translates the API amount before inserting it in the limit explanation", () => {
    const resolve: M = (message, options) => {
      const source = mSource(message, options);
      return (source === "$700.00 API fills it" ? "API $700.00" : source) as typeof source;
    };
    const estimate = estimates({ basis: "public", usdPerWindow: 115 });
    for (const basis of ["calibrated", "public", "remembered"] as const) {
      const text = rateBasisText({ basis, usdPerWindow: 700 }, "weekly", estimate, resolve);
      expect(text).toContain("API $700.00");
      expect(text).not.toContain("fills it");
    }
  });

  it("says no limit only for a verified absence", () => {
    const verified = estimates({ basis: "noLimit", usdPerWindow: null });
    expect(rateBasisText(verified.rates.session, "session", verified)).toBe(
      "No 5-hour limit on this account.",
    );
  });

  it("says unknown when no figure exists, without claiming there is no limit", () => {
    const unknown = estimates({ basis: "unknown", usdPerWindow: null, windowUnreported: true });
    const text = rateBasisText(unknown.rates.session, "session", unknown);
    expect(text).toContain("Unknown");
    expect(text).not.toContain("No 5-hour limit");
  });

  it("labels an unreported window that falls back to the public estimate", () => {
    const fallback = estimates({
      basis: "public",
      usdPerWindow: 115,
      windowUnreported: true,
      blocked: "noReading",
    });
    expect(rateBasisText(fallback.rates.session, "session", fallback)).toBe(
      "No 5-hour window reported. $115.00 API fills it, public estimate for ChatGPT Pro 200.",
    );
  });

  it("names the balance left at the reading a figure was calibrated from", () => {
    const estimate = estimates({ basis: "public", usdPerWindow: 115 });
    expect(
      rateBasisText(
        { basis: "calibrated", usdPerWindow: 700, usedPercent: 40.4 },
        "weekly",
        estimate,
      ),
    ).toBe("$700.00 API fills it, worked out with 60% left at the last check.");
  });

  it("explains why the live reading did not calibrate", () => {
    const estimate = estimates({ basis: "public", usdPerWindow: 115 });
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
