import { describe, expect, it } from "vite-plus/test";

import {
  QUICK_ADD_CHIPS,
  addMinutesToLocalDateTime,
  addMinutesToTimeOfDay,
  dialValueFromAngle,
  formatLocalDateTime,
  formatTimeOfDay,
  fromClockTime,
  isLocalDateTime,
  parseLocalDateTime,
  parseTimeOfDay,
  toClockTime,
  withLocalDate,
  withLocalTime,
} from "./dateTimeFields";

const NOW = new Date(2026, 11, 6, 18, 6);

describe("12 hour conversion", () => {
  it.each([
    ["00:00", { hour12: 12, minute: 0, pm: false }],
    ["00:45", { hour12: 12, minute: 45, pm: false }],
    ["09:30", { hour12: 9, minute: 30, pm: false }],
    ["11:59", { hour12: 11, minute: 59, pm: false }],
    ["12:00", { hour12: 12, minute: 0, pm: true }],
    ["13:05", { hour12: 1, minute: 5, pm: true }],
    ["23:59", { hour12: 11, minute: 59, pm: true }],
  ])("converts %s", (value, clock) => {
    const minutes = parseTimeOfDay(value);
    expect(minutes).not.toBeNull();
    expect(toClockTime(minutes!)).toEqual(clock);
    expect(formatTimeOfDay(fromClockTime(clock))).toBe(value);
  });

  it("flips AM and PM without moving the hour or minute", () => {
    const clock = toClockTime(parseTimeOfDay("09:15")!);
    expect(formatTimeOfDay(fromClockTime({ ...clock, pm: true }))).toBe("21:15");
    expect(formatTimeOfDay(fromClockTime({ ...toClockTime(0), pm: true }))).toBe("12:00");
  });

  it("rejects values that are not a time of day", () => {
    for (const bad of ["", "9:30", "24:00", "12:60", "ab:cd", "12:30:00"]) {
      expect(parseTimeOfDay(bad)).toBeNull();
    }
  });
});

describe("dial angles", () => {
  it("maps hours, with 12 at the top", () => {
    expect(dialValueFromAngle(0, "hour")).toBe(12);
    expect(dialValueFromAngle(90, "hour")).toBe(3);
    expect(dialValueFromAngle(180, "hour")).toBe(6);
    expect(dialValueFromAngle(359, "hour")).toBe(12);
    expect(dialValueFromAngle(-90, "hour")).toBe(9);
  });

  it("maps any minute, with 0 at the top", () => {
    expect(dialValueFromAngle(0, "minute")).toBe(0);
    expect(dialValueFromAngle(6, "minute")).toBe(1);
    expect(dialValueFromAngle(90, "minute")).toBe(15);
    expect(dialValueFromAngle(359, "minute")).toBe(0);
  });
});

describe("quick add chips", () => {
  it("offers exactly +15 min, +1 h and +8 h", () => {
    expect(QUICK_ADD_CHIPS.map((chip) => [chip.label, chip.minutes])).toEqual([
      ["+15 min", 15],
      ["+1 h", 60],
      ["+8 h", 480],
    ]);
  });

  it("adds to a time of day and wraps past midnight", () => {
    expect(addMinutesToTimeOfDay(9 * 60, 15)).toEqual({ minutes: 9 * 60 + 15, dayOffset: 0 });
    expect(addMinutesToTimeOfDay(23 * 60 + 50, 15)).toEqual({ minutes: 5, dayOffset: 1 });
    expect(addMinutesToTimeOfDay(20 * 60, 480)).toEqual({ minutes: 4 * 60, dayOffset: 1 });
  });

  it("keeps adding to the selected value: +1 h twice moves two hours", () => {
    const once = addMinutesToLocalDateTime("2026-12-06T18:06", 60, NOW);
    const twice = addMinutesToLocalDateTime(once, 60, NOW);
    expect(once).toBe("2026-12-06T19:06");
    expect(twice).toBe("2026-12-06T20:06");
  });

  it("moves from the selected date, not from today", () => {
    expect(addMinutesToLocalDateTime("2026-12-07T09:00", 15, NOW)).toBe("2026-12-07T09:15");
  });

  it("rolls the date over midnight, month and year", () => {
    expect(addMinutesToLocalDateTime("2026-12-06T20:00", 480, NOW)).toBe("2026-12-07T04:00");
    expect(addMinutesToLocalDateTime("2026-12-31T23:50", 15, NOW)).toBe("2027-01-01T00:05");
    expect(addMinutesToLocalDateTime("2026-02-28T23:30", 60, NOW)).toBe("2026-03-01T00:30");
  });

  it("starts from now when the field is empty", () => {
    expect(addMinutesToLocalDateTime("", 60, NOW)).toBe("2026-12-06T19:06");
  });
});

describe("date and time values", () => {
  it("round trips the datetime-local format", () => {
    const parsed = parseLocalDateTime("2026-12-06T18:06");
    expect(parsed).not.toBeNull();
    expect(formatLocalDateTime(parsed!)).toBe("2026-12-06T18:06");
  });

  it("rejects empty and impossible values", () => {
    for (const bad of ["", "2026-12-06", "2026-02-30T10:00", "2026-12-06T25:00", "x"]) {
      expect(parseLocalDateTime(bad)).toBeNull();
    }
  });

  it("changes the date without touching the time, and the reverse", () => {
    expect(withLocalDate("2026-12-06T18:06", new Date(2026, 11, 9), "09:00")).toBe(
      "2026-12-09T18:06",
    );
    expect(withLocalTime("2026-12-06T18:06", "07:30", NOW)).toBe("2026-12-06T07:30");
  });

  it("fills in the missing half of an empty value", () => {
    expect(withLocalDate("", new Date(2026, 11, 9), "09:00")).toBe("2026-12-09T09:00");
    expect(withLocalTime("", "07:30", NOW)).toBe("2026-12-06T07:30");
  });
});

// Clock-change days (Berlin: 29 Mar 2026 02:00 -> 03:00, 25 Oct 2026 03:00 -> 02:00). The
// helpers work on the wall clock, so these hold in every time zone the tests run in.
describe("clock-change days", () => {
  it("keeps a time that the spring-forward night skips", () => {
    expect(isLocalDateTime("2026-03-29T02:30")).toBe(true);
    expect(parseLocalDateTime("2026-03-29T02:30")).not.toBeNull();
    expect(withLocalTime("2026-03-29T02:30", "09:00", NOW)).toBe("2026-03-29T09:00");
    expect(withLocalDate("2026-03-29T02:30", new Date(2026, 2, 30), "09:00")).toBe(
      "2026-03-30T02:30",
    );
  });

  it("moves +1 h on the fall-back night", () => {
    expect(addMinutesToLocalDateTime("2026-10-25T02:30", 60, NOW)).toBe("2026-10-25T03:30");
    expect(addMinutesToLocalDateTime("2026-10-25T01:30", 60, NOW)).toBe("2026-10-25T02:30");
  });

  it("moves +1 h across the spring-forward gap", () => {
    expect(addMinutesToLocalDateTime("2026-03-29T01:30", 60, NOW)).toBe("2026-03-29T02:30");
    expect(addMinutesToLocalDateTime("2026-03-29T02:30", 60, NOW)).toBe("2026-03-29T03:30");
  });
});
