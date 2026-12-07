/**
 * Pure helpers behind the shared date + time fields. Values keep the formats the forms
 * stored before the custom picker: "HH:mm" for a time of day and "YYYY-MM-DDTHH:mm"
 * (the old datetime-local value, local time) for a date and time.
 */

const MINUTES_PER_DAY = 1440;

import { msg } from "gt-react";

/** Quick chips under the clock face; each adds to the currently selected time. */
export const QUICK_ADD_CHIPS = [
  { label: msg("+15 min"), minutes: 15 },
  { label: "+1 h", minutes: 60 },
  { label: "+8 h", minutes: 480 },
] as const;

export interface ClockTime {
  /** 1..12 */
  readonly hour12: number;
  /** 0..59 */
  readonly minute: number;
  readonly pm: boolean;
}

export type ClockStep = "hour" | "minute";

const pad2 = (value: number) => String(value).padStart(2, "0");

/** "HH:mm" to minutes since midnight, or null when it is not a valid time. */
export function parseTimeOfDay(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

export function formatTimeOfDay(minutes: number): string {
  return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

export function toClockTime(minutes: number): ClockTime {
  const hour24 = Math.floor(minutes / 60);
  return { hour12: hour24 % 12 === 0 ? 12 : hour24 % 12, minute: minutes % 60, pm: hour24 >= 12 };
}

export function fromClockTime(clock: ClockTime): number {
  return ((clock.hour12 % 12) + (clock.pm ? 12 : 0)) * 60 + clock.minute;
}

/** Minutes since local midnight right now; the start point for an unset time. */
export function currentMinutesOfDay(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

/** Adds minutes to a time of day, wrapping at midnight; dayOffset is how many days it rolled. */
export function addMinutesToTimeOfDay(
  minutes: number,
  delta: number,
): { readonly minutes: number; readonly dayOffset: number } {
  const total = minutes + delta;
  const dayOffset = Math.floor(total / MINUTES_PER_DAY);
  return { minutes: total - dayOffset * MINUTES_PER_DAY, dayOffset };
}

/** Maps a dial angle (degrees clockwise from 12 o'clock) to the hour or minute it points at. */
export function dialValueFromAngle(degrees: number, step: ClockStep): number {
  const turn = ((degrees % 360) + 360) % 360;
  return step === "hour" ? Math.round(turn / 30) % 12 || 12 : Math.round(turn / 6) % 60;
}

export function formatLocalDateTime(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** "YYYY-MM-DD" for a local date. */
function formatLocalDate(date: Date): string {
  return formatLocalDateTime(date).slice(0, 10);
}

interface WallClock {
  readonly year: number;
  /** 1..12 */
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

/**
 * Reads "YYYY-MM-DDTHH:mm" as wall-clock parts. Checked in UTC so a clock-change day
 * never rejects a value: 02:30 on the spring-forward day is still a valid field value.
 */
function parseWallClock(value: string): WallClock | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const utc = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const valid =
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day &&
    utc.getUTCHours() === hour &&
    utc.getUTCMinutes() === minute;
  return valid ? { year, month, day, hour, minute } : null;
}

function formatWallClock(clock: WallClock): string {
  return `${String(clock.year).padStart(4, "0")}-${pad2(clock.month)}-${pad2(clock.day)}T${pad2(clock.hour)}:${pad2(clock.minute)}`;
}

/** True when the value is a well-formed "YYYY-MM-DDTHH:mm" with a real calendar date. */
export function isLocalDateTime(value: string): boolean {
  return parseWallClock(value) !== null;
}

/** "YYYY-MM-DDTHH:mm" (local) to a Date, or null when empty or malformed. */
export function parseLocalDateTime(value: string): Date | null {
  const clock = parseWallClock(value);
  return clock === null
    ? null
    : new Date(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);
}

/**
 * Adds minutes to a date + time value, rolling the date over midnight. The sum is done on
 * the wall clock, so "+1 h" always moves the shown time by an hour, also on the night the
 * clocks go back. An empty value starts from `now`, so a chip on an unset field still
 * does something sensible.
 */
export function addMinutesToLocalDateTime(value: string, delta: number, now: Date): string {
  const base = parseWallClock(value) ?? parseWallClock(formatLocalDateTime(now));
  if (base === null) return value;
  const sum = new Date(
    Date.UTC(base.year, base.month - 1, base.day, base.hour, base.minute + delta),
  );
  return formatWallClock({
    year: sum.getUTCFullYear(),
    month: sum.getUTCMonth() + 1,
    day: sum.getUTCDate(),
    hour: sum.getUTCHours(),
    minute: sum.getUTCMinutes(),
  });
}

/** Replaces the date part of a date + time value; an unset time falls back to `fallbackTime`. */
export function withLocalDate(value: string, date: Date, fallbackTime: string): string {
  const time = isLocalDateTime(value) ? value.slice(11) : fallbackTime;
  return `${formatLocalDate(date)}T${time}`;
}

/** Replaces the time part of a date + time value; an unset date falls back to `fallbackDate`. */
export function withLocalTime(value: string, time: string, fallbackDate: Date): string {
  const date = isLocalDateTime(value) ? value.slice(0, 10) : formatLocalDate(fallbackDate);
  return `${date}T${time}`;
}
