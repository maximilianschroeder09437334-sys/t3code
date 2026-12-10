#!/usr/bin/env python3
"""Berlin local time without a tz database.

On this PC Python has no tzdata and Git Bash has no zoneinfo, so `TZ=Europe/Berlin date`
silently prints GMT (1 h behind Berlin in winter, 2 h in summer). Found by the weekly
thread review, 7 Dec 2026. EU rule: CEST from the last Sunday of March 01:00 UTC to the
last Sunday of October 01:00 UTC, CET otherwise.

  python berlin_time.py         -> Mon 07 Dec 2026 08:42 CET (Berlin)
  python berlin_time.py --iso   -> 2026-12-07T08:42:00+01:00
"""
import sys
from datetime import datetime, timedelta, timezone


def _last_sunday(year, month):
    last_day = datetime(year + (month == 12), month % 12 + 1, 1, tzinfo=timezone.utc) - timedelta(days=1)
    return last_day - timedelta(days=(last_day.weekday() + 1) % 7)


def berlin(dt_utc=None):
    """Aware datetime in Berlin time for an aware/naive-UTC datetime (default: now)."""
    dt = dt_utc or datetime.now(timezone.utc)
    dt = (dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt).astimezone(timezone.utc)
    summer = _last_sunday(dt.year, 3).replace(hour=1) <= dt < _last_sunday(dt.year, 10).replace(hour=1)
    return dt.astimezone(timezone(timedelta(hours=2 if summer else 1), "CEST" if summer else "CET"))


if __name__ == "__main__":
    now = berlin()
    print(now.isoformat(timespec="seconds") if "--iso" in sys.argv[1:]
          else now.strftime("%a %d %b %Y %H:%M ") + now.tzname() + " (Berlin)")
