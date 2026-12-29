import "./testing/i18n.ts";
import * as DateTime from "effect/DateTime";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  ServerProviderResetCredits,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import { describe, expect, it } from "vite-plus/test";
import {
  collectLimitAccounts,
  collectLimitPools,
  isStaleReading,
  paceOf,
  paceRemainingPercent,
  poolWindowResetCredits,
  resetCountdown,
  resetCreditCountForWindow,
  suggestedResetCredits,
  usableResetCredits,
  windowLeft,
  withoutExpiredResetCredits,
} from "./usageLimits.ts";
import {
  collectLimitNotices,
  formatLimitLeft,
  lastKnownNotice,
  resetCreditChoices,
  resetCreditsNote,
} from "./usageLimitsCopy.ts";

const now = Date.parse("2026-12-23T14:00:00.000Z");
const minutes = (count: number) => DateTime.formatIso(DateTime.makeUnsafe(now + count * 60_000));
const claude = ProviderDriverKind.make("claudeAgent");

const session: ServerProviderUsageWindow = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 38,
  windowDurationMins: 300,
  resetsAt: minutes(120),
};
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 81,
  windowDurationMins: 7 * 24 * 60,
  resetsAt: minutes(-30),
  observedAt: minutes(-60),
} as const;
const liveWeekly = { ...weekly, resetsAt: minutes(3 * 24 * 60) };
const expiredCredit: ServerProviderResetCredits = {
  availableCount: 1,
  nextCreditId: "weekly_a",
  nextExpiresAt: minutes(-10),
  options: [
    {
      creditId: "weekly_a",
      label: "Weekly reset",
      description: "Refills your weekly limit.",
      availableCount: 1,
      expiresAt: minutes(-10),
    },
  ],
};
const liveCredit: ServerProviderResetCredits = {
  ...expiredCredit,
  nextExpiresAt: minutes(24 * 60),
  options: [{ ...expiredCredit.options![0]!, expiresAt: minutes(24 * 60) }],
};

const presentations = (...accounts: ReadonlyArray<ServerProviderUsageLimits>) =>
  new Map([
    [
      EnvironmentId.make("env-a"),
      {
        entry: { target: { label: "Laptop" } },
        serverConfig: {
          providers: accounts.map((usageLimits, index): ServerProvider => ({
            instanceId: ProviderInstanceId.make(`claude-${index}`),
            driver: claude,
            displayName: `Claude ${index + 1}`,
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated", email: `${index}@example.test` },
            checkedAt: usageLimits.checkedAt,
            models: [],
            slashCommands: [],
            skills: [],
            usageLimits,
          })),
          usageLimitSources: [],
        },
      },
    ],
  ]);
const pool = (...accounts: ReadonlyArray<ServerProviderUsageLimits>) =>
  collectLimitPools(collectLimitAccounts(presentations(...accounts)), now)[0]!.windows;

// The reviewed case: the session was read a minute ago, the weekly limit an hour ago, and the
// weekly reset and the credit's expiry have both passed since.
const reviewed: ServerProviderUsageLimits = {
  checkedAt: minutes(-1),
  windows: [session, weekly],
  resetCredits: expiredCredit,
};

describe("a limit whose reset has passed", () => {
  it("is unknown until it is read again", () => {
    expect(windowLeft(weekly, now)).toBeNull();
    expect(windowLeft(liveWeekly, now)).toBe(19);
    expect(windowLeft({ ...weekly, resetsAt: minutes(0) }, now)).toBeNull();
    expect(windowLeft({ usedPercent: 81 }, now)).toBe(19);
    expect(formatLimitLeft(windowLeft(weekly, now))).toBe("Unknown");
    expect(formatLimitLeft(windowLeft(liveWeekly, now))).toBe("19% left");
  });

  it("has no pace, and its reset time is not repeated forever", () => {
    expect(paceOf(weekly, now)).toBeNull();
    expect(paceRemainingPercent(weekly, now)).toBeNull();
    expect(resetCountdown(weekly, now)).toBeNull();
    expect(resetCountdown({ ...weekly, resetsAt: minutes(-0.5) }, now)).toEqual({ kind: "now" });
  });

  it("makes a pooled limit unknown, not the known part of it", () => {
    const [sessionRow, weeklyRow] = pool(reviewed);
    expect(sessionRow).toMatchObject({ remainingPercent: 62 });
    expect(weeklyRow).toMatchObject({
      remainingPercent: null,
      pace: null,
      paceRemainingPercent: null,
      resets: [],
    });
    const [, shared] = pool(reviewed, {
      checkedAt: minutes(-1),
      windows: [session, { ...liveWeekly, observedAt: undefined }],
    });
    expect(shared).toMatchObject({ remainingPercent: null, pace: null });
    expect(shared?.members).toHaveLength(2);
    expect(shared?.resets.map((reset) => reset.at)).toEqual([Date.parse(liveWeekly.resetsAt)]);
  });

  it("no longer blocks the session once a spent weekly limit has reset", () => {
    const [sessionRow] = pool({ ...reviewed, windows: [session, { ...weekly, usedPercent: 100 }] });
    expect(sessionRow).toMatchObject({ remainingPercent: 62 });
    const [blocked] = pool({
      ...reviewed,
      windows: [session, { ...liveWeekly, usedPercent: 100 }],
    });
    expect(blocked).toMatchObject({ remainingPercent: 0 });
  });
});

describe("reset credits that cannot be used now", () => {
  const stale = { ...liveCredit, stale: true };

  it("are not counted when expired or unconfirmed", () => {
    expect(resetCreditCountForWindow(expiredCredit, liveWeekly, now)).toBe(0);
    expect(resetCreditCountForWindow(stale, liveWeekly, now)).toBe(0);
    expect(resetCreditCountForWindow(liveCredit, liveWeekly, now)).toBe(1);
    expect(
      resetCreditCountForWindow({ availableCount: 2, nextExpiresAt: minutes(-1) }, liveWeekly, now),
    ).toBe(0);
    const count = (resetCredits: ServerProviderResetCredits) =>
      poolWindowResetCredits(
        pool({ checkedAt: minutes(-1), windows: [liveWeekly], resetCredits })[0]!,
        now,
      );
    expect([expiredCredit, stale, liveCredit].map(count)).toEqual([0, 0, 1]);
  });

  it("are not offered for planning", () => {
    expect(usableResetCredits(undefined, now)).toBeUndefined();
    expect(usableResetCredits(expiredCredit, now)).toBeUndefined();
    expect(usableResetCredits(stale, now)).toBeUndefined();
    expect(usableResetCredits(liveCredit, now)).toEqual(liveCredit);
    expect(suggestedResetCredits(stale, liveWeekly, now)).toEqual([]);
    expect(suggestedResetCredits(liveCredit, liveWeekly, now)).toHaveLength(1);
  });

  it("leave no redeem button when expired, and carry a note when unconfirmed", () => {
    const input = { instanceId: ProviderInstanceId.make("claude-0") };
    const choices = (credits: ServerProviderResetCredits) =>
      resetCreditChoices(credits, input, now).map((choice) => choice.availableCount);
    expect(choices(expiredCredit)).toEqual([]);
    expect(choices({ availableCount: 2, nextExpiresAt: minutes(-1) })).toEqual([0]);
    expect(choices(liveCredit)).toEqual([1]);
    expect(resetCreditsNote(liveCredit)).toBeNull();
    expect(resetCreditsNote(stale)).toContain("last known number");
  });
});

describe("a reading older than a failed check", () => {
  const failed = { checkedAt: minutes(-20), failedAt: minutes(-2), windows: [session] };
  const time = (at: string) => `<${at}>`;

  it("counts as stale by the time of each window, not of the account", () => {
    expect(isStaleReading(reviewed, session, now)).toBe(false);
    expect(isStaleReading(reviewed, weekly, now)).toBe(true);
    // A failure right after a good reading does not have to wait ten minutes.
    const recent = { checkedAt: minutes(-3), failedAt: minutes(-2) };
    expect(isStaleReading(recent, session, now)).toBe(true);
    expect(isStaleReading(recent, { observedAt: minutes(-1) }, now)).toBe(false);
    expect(isStaleReading({ checkedAt: "" }, {}, now)).toBe(true);
  });

  it("says since when the numbers are old", () => {
    expect(lastKnownNotice([failed], undefined, time)).toBe(
      `Could not refresh limits. Showing the last known values from <${minutes(-20)}>.`,
    );
    // The oldest reading still on show decides, and one read after the failure is current.
    expect(
      lastKnownNotice([failed, { ...failed, windows: [session, weekly] }], undefined, time),
    ).toContain(minutes(-60));
    expect(lastKnownNotice([reviewed], undefined, time)).toBeNull();
    expect(
      lastKnownNotice(
        [{ ...failed, windows: [{ ...session, observedAt: minutes(-1) }] }],
        undefined,
        time,
      ),
    ).toBeNull();
  });

  it("is named on the Usage page for the account it belongs to", () => {
    const notices = collectLimitNotices(presentations(failed, reviewed), undefined, time);
    expect(notices).toEqual([
      `Claude 1: Could not refresh limits. Showing the last known values from <${minutes(-20)}>.`,
    ]);
  });
});

describe("withoutExpiredResetCredits", () => {
  const credits = {
    availableCount: 2,
    nextCreditId: "weekly_a",
    nextExpiresAt: "2026-09-23T00:00:00.000Z",
    options: [
      {
        creditId: "weekly_a",
        label: "Weekly reset",
        description: "Refills your weekly limit.",
        availableCount: 1,
        expiresAt: "2026-09-23T00:00:00.000Z",
      },
      {
        creditId: "fable_a",
        label: "Fable reset",
        description: "Refills your Fable allowance.",
        availableCount: 1,
        expiresAt: "2027-03-09T07:59:00.000Z",
      },
    ],
  };

  it("keeps live credits and drops the ones that expired", () => {
    expect(withoutExpiredResetCredits(credits, Date.parse("2026-09-22T12:00:00Z"))).toEqual(
      credits,
    );
    expect(withoutExpiredResetCredits(credits, Date.parse("2026-09-24T00:00:00Z"))).toEqual({
      availableCount: 1,
      nextCreditId: "fable_a",
      nextExpiresAt: "2027-03-09T07:59:00.000Z",
      options: [credits.options[1]],
    });
    expect(withoutExpiredResetCredits(credits, Date.parse("2028-01-01T00:00:00Z"))).toBeUndefined();
  });
});
