import { describe, expect, it } from "vite-plus/test";

import { applyUsageLimitsUpdate, resolveUsageLimitsAfterProbe } from "./usageLimits.ts";

const checkedAt = "2026-09-03T12:00:00.000Z";
const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-09-03T14:00:00.000Z",
} as const;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 20,
  windowDurationMins: 10_080,
} as const;
const published = { checkedAt, windows: [session, weekly] };

describe("applyUsageLimitsUpdate", () => {
  it("returns the published object itself when no window moved", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [
          { ...weekly },
          { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 },
        ],
      },
    });
    expect(next).toBe(published);
    expect(
      applyUsageLimitsUpdate({
        previous: published,
        checkedAt,
        update: { windows: [{ ...weekly, overageAllowed: true }] },
      })?.windows.find((window) => window.id === weekly.id)?.overageAllowed,
    ).toBe(true);
    const scoped = { checkedAt, windows: [{ ...weekly, modelIds: ["opencode/a"] }] };
    const providerScoped = { checkedAt, windows: [{ ...weekly, providerIds: ["opencode"] }] };
    expect(
      applyUsageLimitsUpdate({
        previous: providerScoped,
        checkedAt,
        update: { windows: [{ ...weekly, providerIds: ["console-custom"] }] },
      })?.windows[0]?.providerIds,
    ).toEqual(["console-custom"]);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/a"] }] },
      }),
    ).toBe(scoped);
    expect(
      applyUsageLimitsUpdate({
        previous: scoped,
        checkedAt,
        update: { windows: [{ ...weekly, modelIds: ["opencode/b"] }] },
      })?.windows[0]?.modelIds,
    ).toEqual(["opencode/b"]);
  });

  it("upserts by id and keeps the reset a percent-only update omits", () => {
    const next = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: {
        windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 55 }],
      },
    });
    expect(next).not.toBe(published);
    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 55 },
        { ...weekly, observedAt: checkedAt },
      ],
    });
  });

  it("keeps the time an omitted window was read across repeated sparse updates", () => {
    const first = applyUsageLimitsUpdate({
      previous: published,
      checkedAt: "2026-09-03T12:10:00.000Z",
      update: { windows: [{ ...session, usedPercent: 50 }] },
    });
    const second = applyUsageLimitsUpdate({
      previous: first,
      checkedAt: "2026-09-03T12:20:00.000Z",
      update: { windows: [{ ...session, usedPercent: 60 }] },
    });
    expect(second?.checkedAt).toBe("2026-09-03T12:20:00.000Z");
    // The weekly percentage is still the 12:00 reading, however often the session moves.
    expect(second?.windows.find((window) => window.id === weekly.id)).toEqual({
      ...weekly,
      observedAt: checkedAt,
    });
    expect(second?.windows.find((window) => window.id === session.id)?.observedAt).toBeUndefined();
    // Resending the weekly window makes it current again.
    const resent = applyUsageLimitsUpdate({
      previous: second,
      checkedAt: "2026-09-03T12:30:00.000Z",
      update: { windows: [{ ...weekly, usedPercent: 21 }] },
    });
    expect(resent?.windows.find((window) => window.id === weekly.id)?.observedAt).toBeUndefined();
    expect(resent?.windows.find((window) => window.id === session.id)?.observedAt).toBe(
      "2026-09-03T12:20:00.000Z",
    );
  });

  it("clears a stale reading time when an unchanged window is resent", () => {
    const stale = {
      checkedAt,
      windows: [session, { ...weekly, observedAt: "2026-09-03T11:00:00.000Z" }],
    };
    const next = applyUsageLimitsUpdate({
      previous: stale,
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: { windows: [{ ...weekly }] },
    });
    expect(next).not.toBe(stale);
    expect(next?.windows.find((window) => window.id === "seven_day")?.observedAt).toBeUndefined();
  });

  it("preserves reset credits and a $0 cap when a streamed window update changes usage", () => {
    const resetCredits = { availableCount: 2, nextExpiresAt: "2026-10-01T00:00:00.000Z" };
    const next = applyUsageLimitsUpdate({
      previous: { ...published, resetCredits, zeroSpendCap: true },
      checkedAt: "2026-09-03T12:00:05.000Z",
      update: { windows: [{ ...session, usedPercent: 55 }] },
    });

    expect(next).toEqual({
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 55 },
        { ...weekly, observedAt: checkedAt },
      ],
      resetCredits,
      zeroSpendCap: true,
    });
  });
});

describe("resolveUsageLimitsAfterProbe", () => {
  it("uses read order for windows while taking metadata from the successful probe", () => {
    const live = {
      checkedAt: "2026-09-03T12:00:05.000Z",
      windows: [
        { ...session, usedPercent: 95 },
        { ...weekly, usedPercent: 70 },
      ],
      resetCredits: { availableCount: 2 },
      externalUsage: { label: "Old dashboard", url: "https://example.com/old" },
    };
    const probed = {
      ...published,
      windows: [{ ...session, usedPercent: 0 }],
      resetCredits: { availableCount: 1 },
      externalUsage: { label: "Usage dashboard", url: "https://example.com/usage" },
    };

    expect(resolveUsageLimitsAfterProbe({ published: live, probed })).toEqual({
      ...probed,
      checkedAt: live.checkedAt,
      windows: live.windows,
    });

    const sameTime = { ...probed, checkedAt: live.checkedAt };
    const newer = { ...probed, checkedAt: "2026-09-03T12:00:06.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: sameTime })).toEqual(sameTime);
    expect(resolveUsageLimitsAfterProbe({ published: live, probed: newer })).toEqual(newer);
  });

  it("keeps the last good windows through a failed probe but not an unsupported one", () => {
    const failed = { checkedAt, windows: [], unavailable: { reason: "probeFailed" as const } };
    const unsupported = { checkedAt, windows: [], unavailable: { reason: "unsupported" as const } };
    const kept = resolveUsageLimitsAfterProbe({ published, probed: failed });
    // The same window array keeps the server-side read times that belong to it.
    expect(kept?.windows).toBe(published.windows);
    expect(kept?.checkedAt).toBe(checkedAt);
    expect(resolveUsageLimitsAfterProbe({ published, probed: unsupported })).toBe(unsupported);
    expect(resolveUsageLimitsAfterProbe({ published: undefined, probed: failed })).toBe(failed);
  });
});

describe("a failed check after a good one", () => {
  const failedAt = "2026-09-03T12:30:00.000Z";
  const failedProbe = (at: string) => ({
    checkedAt: at,
    windows: [],
    unavailable: { reason: "probeFailed" as const },
  });
  const good = { ...published, resetCredits: { availableCount: 2 } };

  it("keeps the last good reading and says when the check failed", () => {
    expect(
      resolveUsageLimitsAfterProbe({ published: good, probed: failedProbe(failedAt) }),
    ).toEqual({ ...good, failedAt, resetCredits: { availableCount: 2, stale: true } });
  });

  it("publishes nothing new when the next check fails too", () => {
    const first = resolveUsageLimitsAfterProbe({ published: good, probed: failedProbe(failedAt) });
    const second = resolveUsageLimitsAfterProbe({
      published: first,
      probed: failedProbe("2026-09-03T12:35:00.000Z"),
    });
    expect(second).toBe(first);
  });

  it("is over after the next good check, but not after an older one that finishes late", () => {
    const first = resolveUsageLimitsAfterProbe({ published: good, probed: failedProbe(failedAt) });
    const later = { ...good, checkedAt: "2026-09-03T12:40:00.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: first, probed: later })).toBe(later);
    const overlapping = { ...good, checkedAt: "2026-09-03T12:29:00.000Z" };
    expect(resolveUsageLimitsAfterProbe({ published: first, probed: overlapping })).toEqual({
      ...overlapping,
      failedAt,
      resetCredits: { availableCount: 2, stale: true },
    });
  });

  it("makes only the windows a later update sends current again, even unchanged ones", () => {
    const failed = resolveUsageLimitsAfterProbe({ published: good, probed: failedProbe(failedAt) });
    const updatedAt = "2026-09-03T12:31:00.000Z";
    const next = applyUsageLimitsUpdate({
      previous: failed,
      checkedAt: updatedAt,
      update: { windows: [{ ...session }] },
    });
    expect(next).toEqual({
      checkedAt: updatedAt,
      windows: [session, { ...weekly, observedAt: checkedAt }],
      failedAt,
      resetCredits: { availableCount: 2, stale: true },
    });
    // Token ticks repeat the same limits; once confirmed they stay no-ops.
    expect(
      applyUsageLimitsUpdate({
        previous: next,
        checkedAt: "2026-09-03T12:32:00.000Z",
        update: { windows: [{ ...session }] },
      }),
    ).toBe(next);
  });
});

it("keeps the read time of windows a finished probe reports under a newer update", () => {
  const live = applyUsageLimitsUpdate({
    previous: published,
    checkedAt: "2026-09-03T12:10:00.000Z",
    update: { windows: [{ ...session, usedPercent: 50 }] },
  });
  const probedAt = "2026-09-03T12:09:00.000Z";
  expect(
    resolveUsageLimitsAfterProbe({
      published: live,
      probed: { checkedAt: probedAt, windows: [session, { ...weekly, usedPercent: 25 }] },
    }),
  ).toEqual({
    checkedAt: "2026-09-03T12:10:00.000Z",
    windows: [
      { ...session, usedPercent: 50 },
      { ...weekly, usedPercent: 25, observedAt: probedAt },
    ],
  });
});
