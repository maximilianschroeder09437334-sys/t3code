import * as DateTime from "effect/DateTime";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { describe, expect, it } from "vite-plus/test";
import {
  canPlanResetAt,
  resetMarkersFor,
  resetTickOffset,
  paceRemainingPercent,
  withCodexPlan,
  collectLimitPools,
  formatResetMarkerLabel,
  formatResetStamp,
  hasActiveSessionLimit,
  type LimitAccount,
  midwayResetAt,
  pacePerHour,
  plannedResetAt,
  plannedResetPace,
  RESET_PACE_TOLERANCE,
  resetCreditCountForWindow,
  resetCreditExpiryMs,
  resetPaceStatus,
  resetPlanAt,
  resetPlanTargetWindow,
  showsLimitWindow,
} from "./usageLimits.ts";

const HOUR = 3_600_000;
const now = Date.parse("2026-12-06T19:30:00.000Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const weekly: ServerProviderUsageWindow = {
  id: "weekly",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 55,
  windowDurationMins: 7 * 24 * 60,
  resetsAt: iso(now + 4 * 24 * HOUR),
};
const fable: ServerProviderUsageWindow = {
  ...weekly,
  id: "weekly-fable",
  label: "Weekly · Fable",
  usedPercent: 30,
};
// What the Claude provider sends today: a plain model label with a stable id.
const providerWeekly: ServerProviderUsageWindow = { ...weekly, id: "seven_day" };
const providerFable: ServerProviderUsageWindow = {
  ...fable,
  id: "seven_day_fable",
  label: "Fable",
};
const credits = {
  availableCount: 2,
  options: [
    {
      creditId: "w",
      label: "Weekly reset",
      description: "d",
      availableCount: 1,
      expiresAt: iso(now + 3 * 24 * HOUR),
    },
    { creditId: "f", label: "Fable reset", description: "d", availableCount: 1 },
  ],
};

describe("pace to the reset", () => {
  it("paces to the earliest reset without moving the normal or planned tick", () => {
    const plan = { plannedAt: iso(now + 24 * HOUR) };
    const window = withCodexPlan(
      "codex",
      {
        ...weekly,
        announcedReset: {
          deadline: iso(now + 8 * HOUR),
          validUntil: iso(now + HOUR),
        },
      },
      plan,
      undefined,
    );
    const markers = resetMarkersFor(window, plan, undefined, now);
    expect(markers?.planned?.percent).toBe(25);
    expect(markers?.announced?.percent).toBe(10);
    expect(markers?.normalPercent).toBe(57);
    expect(paceRemainingPercent(window, now)).toBe(10);
    expect(paceRemainingPercent(window, now + HOUR)).toBe(24);
    expect(paceRemainingPercent(window, now + 24 * HOUR)).toBe(43);
    const moved = {
      ...window,
      announcedReset: { deadline: iso(now + 48 * HOUR), validUntil: iso(now + HOUR) },
    };
    expect(paceRemainingPercent(moved, now)).toBe(25);
    expect(resetMarkersFor(window, plan, undefined, now + HOUR)?.announced).toBeNull();
    const tied = resetMarkersFor(
      { ...window, announcedReset: { deadline: plan.plannedAt, validUntil: iso(now + HOUR) } },
      plan,
      undefined,
      now,
    )!;
    expect(resetTickOffset(tied, "announced")).not.toBe(resetTickOffset(tied, "planned"));
    expect(paceRemainingPercent(withCodexPlan("claudeAgent", weekly, plan, undefined), now)).toBe(
      57,
    );
    const account: LimitAccount = {
      key: "test",
      driver: ProviderDriverKind.make("codex"),
      displayName: null,
      email: undefined,
      plan: undefined,
      environments: [],
      sourceLabel: null,
      accentColor: undefined,
      redeem: null,
      limits: { checkedAt: iso(now), windows: [window] },
    };
    const pool = collectLimitPools([account], now)[0]!.windows[0]!;
    expect(pool.paceRemainingPercent).toBe(10);
    expect(pool.remainingPercent).toBe(45);
    expect(pool.resets[0]?.at).toBe(Date.parse(weekly.resetsAt!));
  });
  it("is the remaining percent over the hours until the reset", () => {
    expect(pacePerHour(45, 37.5)).toBeCloseTo(1.2, 5);
    expect(pacePerHour(0, 10)).toBe(0);
    expect(pacePerHour(45, 0)).toBeNull();
    expect(pacePerHour(45, -1)).toBeNull();
  });

  it("calls spending faster than the pace Ahead and slower Behind, inside one tolerance band", () => {
    const allowed = 1.2;
    expect(resetPaceStatus(allowed, allowed)).toBe("on");
    expect(resetPaceStatus(allowed * (1 + RESET_PACE_TOLERANCE * 0.9), allowed)).toBe("on");
    expect(resetPaceStatus(allowed * (1 - RESET_PACE_TOLERANCE * 0.9), allowed)).toBe("on");
    expect(resetPaceStatus(allowed * (1 + RESET_PACE_TOLERANCE * 1.1), allowed)).toBe("ahead");
    expect(resetPaceStatus(allowed * (1 - RESET_PACE_TOLERANCE * 1.1), allowed)).toBe("behind");
    expect(resetPaceStatus(1, 0)).toBe("ahead");
    expect(resetPaceStatus(0, 0)).toBe("on");
  });

  it("measures the burn rate since the window began", () => {
    // 3 days into the week (4 days left), 55% used: 55 / 72 h.
    const pace = plannedResetAt(weekly, { plannedAt: iso(now + 37.5 * HOUR) }, now);
    const result = plannedResetPace(weekly, pace!, now)!;
    expect(result.hoursToReset).toBeCloseTo(37.5, 5);
    expect(result.ratePerHour).toBeCloseTo(1.2, 5);
    expect(result.burnPerHour).toBeCloseTo(55 / 72, 5);
    expect(result.status).toBe("behind");
    expect(plannedResetPace({ ...weekly, usedPercent: 90 }, now + 37.5 * HOUR, now)).toMatchObject({
      status: "ahead",
    });
    expect(plannedResetPace(weekly, now - HOUR, now)).toBeNull();
    const { windowDurationMins: _d, ...noDuration } = weekly;
    expect(plannedResetPace(noDuration, now + HOUR, now)?.status).toBeNull();
  });
});

describe.each([
  ["provider", providerWeekly, providerFable],
  ["older server", weekly, fable],
])("reset marker per limit (%s windows)", (_source, weekly, fable) => {
  const plan = resetPlanAt(weekly, now + 10 * HOUR, "w");

  it("marks only the limit the credit resets", () => {
    expect(plannedResetAt(weekly, plan, now, credits)).toBe(now + 10 * HOUR);
    expect(plannedResetAt(fable, plan, now, credits)).toBeNull();
    const fablePlan = resetPlanAt(fable, now + 10 * HOUR, "f");
    expect(plannedResetAt(fable, fablePlan, now, credits)).toBe(now + 10 * HOUR);
    expect(plannedResetAt(weekly, fablePlan, now, credits)).toBeNull();
    // Without a credit list a plan belongs to the plain weekly limit.
    expect(plannedResetAt(weekly, { plannedAt: iso(now + HOUR) }, now)).toBe(now + HOUR);
    expect(plannedResetAt(fable, { plannedAt: iso(now + HOUR) }, now)).toBeNull();
  });

  it("targets the window the picked credit resets", () => {
    expect(resetPlanTargetWindow(credits, "w", [fable, weekly])).toBe(weekly);
    expect(resetPlanTargetWindow(credits, "f", [weekly, fable])).toBe(fable);
    expect(resetPlanTargetWindow(credits, "f", [weekly])).toBeNull();
  });

  it("marks nothing once the plan's credit is gone instead of falling back to Weekly", () => {
    const gonePlan = resetPlanAt(fable, now + 10 * HOUR, "gone");
    expect(plannedResetAt(weekly, gonePlan, now, credits)).toBeNull();
    expect(plannedResetAt(fable, gonePlan, now, credits)).toBeNull();
    expect(resetPlanTargetWindow(credits, "gone", [weekly, fable])).toBeNull();
  });

  it("labels the marker with the weekday and time", () => {
    const at = Date.parse("2026-12-08T09:00:00Z");
    expect(formatResetStamp(at, "UTC")).toBe("Tue 8 Dec 9:00 AM");
    expect(formatResetMarkerLabel(at, "UTC")).toBe("Reset Tue 9:00 AM");
  });
});

describe("credit count per limit", () => {
  it("counts the same credits for the Usage page and the compact views", () => {
    // Both views call this one function: a Weekly credit and a Fable credit split across two bars.
    expect(resetCreditCountForWindow(credits, weekly, now)).toBe(1);
    expect(resetCreditCountForWindow(credits, fable, now)).toBe(1);
    expect(resetCreditCountForWindow({ availableCount: 2 }, weekly, now)).toBe(2);
    expect(resetCreditCountForWindow({ availableCount: 2 }, fable, now)).toBe(0);
  });
});

describe("midway suggestion", () => {
  it("is the middle of the billing period, never after the credit expires", () => {
    const fresh = { ...weekly, resetsAt: iso(now + 6 * 24 * HOUR) };
    const middle = now + 6 * 24 * HOUR - 3.5 * 24 * HOUR;
    expect(midwayResetAt(fresh, null, now)).toBe(middle);
    expect(midwayResetAt(fresh, now + 5 * HOUR, now)).toBe(now + 5 * HOUR);
    expect(midwayResetAt(fresh, now - HOUR, now)).toBeNull();
  });

  it("falls back to the middle of what is left once the period's middle has passed", () => {
    const late = { ...weekly, resetsAt: iso(now + 24 * HOUR) };
    const at = midwayResetAt(late, null, now)!;
    expect(at).toBeGreaterThanOrEqual(now + 12 * HOUR);
    expect(at).toBeLessThan(now + 12 * HOUR + 60_000);
  });

  it("reads the expiry of the chosen credit and bounds planning by it", () => {
    expect(resetCreditExpiryMs(credits, "w")).toBe(now + 3 * 24 * HOUR);
    expect(resetCreditExpiryMs(credits, "f")).toBeNull();
    expect(resetCreditExpiryMs({ availableCount: 1 }, undefined)).toBeNull();
    const expires = now + 3 * 24 * HOUR;
    expect(canPlanResetAt(weekly, expires, now, expires)).toBe(true);
    expect(canPlanResetAt(weekly, expires + 1, now, expires)).toBe(false);
  });
});

describe("5-hour limit visibility", () => {
  const account = (windows: ServerProviderUsageWindow[]): LimitAccount => ({
    key: "k",
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: null,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [{ environmentId: EnvironmentId.make("env"), label: "PC" }],
    sourceLabel: null,
    redeem: null,
    limits: { checkedAt: iso(now), windows },
  });
  const session: ServerProviderUsageWindow = {
    id: "five",
    kind: "session",
    label: "5-hour",
    usedPercent: 10,
    windowDurationMins: 300,
    resetsAt: iso(now + HOUR),
  };

  it("is active only while a session window has not reset", () => {
    expect(hasActiveSessionLimit([account([weekly, session])], now)).toBe(true);
    expect(hasActiveSessionLimit([account([weekly])], now)).toBe(false);
    expect(
      hasActiveSessionLimit([account([weekly, { ...session, resetsAt: iso(now - 1) }])], now),
    ).toBe(false);
    const { resetsAt: _r, ...unstarted } = session;
    expect(hasActiveSessionLimit([account([unstarted])], now)).toBe(false);
  });

  it("hides only 5-hour bars that are not running", () => {
    expect(showsLimitWindow(weekly, now)).toBe(true);
    expect(showsLimitWindow(session, now)).toBe(true);
    expect(showsLimitWindow({ ...session, resetsAt: iso(now - 1) }, now)).toBe(false);
    const { resetsAt: _r, ...unstarted } = session;
    expect(showsLimitWindow(unstarted, now)).toBe(false);
    expect(showsLimitWindow({ ...session, usedPercent: 0 }, now)).toBe(false);
    expect(hasActiveSessionLimit([account([weekly, { ...session, usedPercent: 0 }])], now)).toBe(
      false,
    );
  });
});
