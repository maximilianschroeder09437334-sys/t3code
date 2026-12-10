"""Night sweep check (Weekly review R14, Maxi D224, 9 Dec 2026).

Read-only. Prints whether surveys left open while Maxi sleeps should be dismissed, and which ones.
Used by the T3 scheduled tasks "Night sweep" (01:00/03:00/05:00 Berlin): the agent dismisses each listed
request with t3_pending_request dismiss and posts one board line. Settings: night-guard block in
~/.claude/hooks/survey-resource-check/check-survey-resources.config.json plus SWEEP_* below.

Output: first line GO / NO <reason>; then one line per request: <threadId> <requestId> open=<min>
Exit 0 = GO (something to dismiss), 1 = nothing to do.
"""
import json, os, sqlite3, sys
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from berlin_time import berlin  # no tz database on this PC (zoneinfo fails); CET/CEST rule

CFG = os.path.expanduser('~/.claude/hooks/survey-resource-check/check-survey-resources.config.json')
SWEEP_OPEN_MIN = 30  # dismiss only surveys open at least this long


def hm(s):
    h, m = s.split(':')
    return int(h) * 60 + int(m)


def main():
    ng = json.load(open(CFG, encoding='utf-8')).get('nightGuard', {})
    now = datetime.now(timezone.utc)
    loc = berlin(now)
    cur, a, b = loc.hour * 60 + loc.minute, hm(ng.get('nightStart', '23:30')), hm(ng.get('nightEnd', '06:30'))
    night = (a <= cur < b) if a <= b else (cur >= a or cur < b)
    db = os.path.expanduser(ng.get('t3Db', '~/.t3/userdata/statev2.sqlite')).replace(os.sep, '/')
    con = sqlite3.connect('file:%s?mode=ro' % db, uri=True, timeout=15)
    last = con.execute(
        "select created_at from orchestration_v2_projection_messages where role='user'"
        " and json_extract(payload_json,'$.createdBy')='user' and json_extract(payload_json,'$.notification') is null"
        " order by rowid desc limit 1").fetchone()
    idle = (now - datetime.fromisoformat(last[0].replace('Z', '+00:00'))).total_seconds() / 60 if last else 1e9
    rows = con.execute(
        "select thread_id, runtime_request_id, created_at from orchestration_v2_projection_runtime_requests"
        " where kind='user_input' and resolved_at is null and status not in ('resolved','cancelled')").fetchall()
    stale = []
    for tid, rid, created in rows:
        age = (now - datetime.fromisoformat(created.replace('Z', '+00:00'))).total_seconds() / 60
        if age >= SWEEP_OPEN_MIN:
            stale.append((tid, rid, age))
    head = 'Berlin %s, Maxi idle %d min, %d open survey(s), %d over %d min' % (
        loc.strftime('%H:%M'), min(idle, 99999), len(rows), len(stale), SWEEP_OPEN_MIN)
    if not night:
        print('NO day (%s)' % head); return 1
    if idle < ng.get('inactiveMin', 20):
        print('NO Maxi active (%s)' % head); return 1
    if not stale:
        print('NO nothing open (%s)' % head); return 1
    print('GO (%s)' % head)
    for tid, rid, age in stale:
        print('%s %s open=%d' % (tid, rid, age))
    return 0


if __name__ == '__main__':
    sys.exit(main())
