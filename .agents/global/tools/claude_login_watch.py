"""Warn Maxi days before a Claude Code login runs out (Maxi, 8 Dec 2026, D95).

Two logins are watched:
- the stored sign-in (`claude auth status --text` without the token variable):
  fixed end ~30 days after sign-in, use does not extend it. Overnight work died
  at ~02:30 on 8 Dec when it was reached. usage.py still reads this login.
- the one-year `claude setup-token` token in the user variable
  CLAUDE_CODE_OAUTH_TOKEN (agents use it first): its end is not reported, so the
  creation date lives in claude_login_watch.json.
When either end is within warn_days it shows one silent Windows toast and posts
to the board, at most once per day. Run by the scheduled task "Claude Login Watch".

  python claude_login_watch.py            # print status, warn if due
  python claude_login_watch.py --check    # print status only, never warn
"""
import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import winreg
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATE = HERE / "claude_login_watch.state.json"
CONFIG = HERE / "claude_login_watch.json"
TOKEN_VAR = "CLAUDE_CODE_OAUTH_TOKEN"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def find_claude():
    return shutil.which("claude") or str(Path.home() / ".local/bin/claude.exe")


def user_token_set():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            return bool(winreg.QueryValueEx(key, TOKEN_VAR)[0])
    except OSError:
        return bool(os.environ.get(TOKEN_VAR))


def stored_login_end():
    env = {k: v for k, v in os.environ.items() if k != TOKEN_VAR}
    out = subprocess.run([find_claude(), "auth", "status", "--text"], capture_output=True, env=env,
                         text=True, timeout=60, creationflags=NO_WINDOW)
    text = (out.stdout or "") + (out.stderr or "")
    line = next((l.strip() for l in text.splitlines() if l.strip().lower().startswith("sign-in ends")), "")
    dates = re.findall(r"\d{4}-\d{2}-\d{2}", line)
    earliest = dt.date.fromisoformat(dates[0]) if dates else None
    unsure = not dates or "may have ended" in line or "any day now" in line
    return line or "could not read the sign-in end date", earliest, unsure


def notify(title, body):
    esc = lambda s: s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "''")
    xml = ('<toast><visual><binding template="ToastGeneric"><text>%s</text><text>%s</text></binding></visual>'
           '<audio silent="true"/></toast>') % (esc(title), esc(body))
    ps = ("[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;"
          "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null;"
          "$x = New-Object Windows.Data.Xml.Dom.XmlDocument; $x.LoadXml('%s');"
          "$t = New-Object Windows.UI.Notifications.ToastNotification $x;"
          "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Claude login watch').Show($t)") % xml
    subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
                   capture_output=True, timeout=60, creationflags=NO_WINDOW)
    subprocess.run([sys.executable.replace("pythonw.exe", "python.exe"), str(HERE / "board.py"), "post",
                    "--from", "Claude login watch", "--to", "all", "--text", f"{title}: {body}"],
                   capture_output=True, timeout=60, creationflags=NO_WINDOW)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    cfg = json.loads(CONFIG.read_text()) if CONFIG.exists() else {}
    warn_days = int(cfg.get("warn_days", 5))
    today = dt.date.today()
    warnings, lines = [], []

    line, end, unsure = stored_login_end()
    days = None if end is None else (end - today).days
    lines.append(f"stored sign-in: {line}" + ("" if days is None else f" -> earliest end in {days} day(s)"))
    if unsure or days <= warn_days:
        when = "may end any day now" if days is None or days <= 0 else f"ends in {days} day(s) (earliest {end})"
        warnings.append(("Claude sign-in " + when,
                         "Run in a terminal: claude auth login  (usage readings and token-less runs need it)"))

    if user_token_set():
        created = cfg.get("oauth_token_created")
        if created:
            end = dt.date.fromisoformat(created) + dt.timedelta(days=int(cfg.get("oauth_token_valid_days", 365)))
            days = (end - today).days
            lines.append(f"one-year token: created {created}, ends ~{end} -> {days} day(s)")
            if days <= warn_days:
                warnings.append((f"Claude one-year token ends in {days} day(s) ({end})",
                                 "Run: claude setup-token, then give the new token to a T3 agent (secret card)"))
        else:
            lines.append("one-year token: set, creation date unknown (add oauth_token_created to claude_login_watch.json)")
    for l in lines:
        print(l)
    if args.check:
        return 0

    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    if warnings and state.get("last_warned") != today.isoformat():
        for title, body in warnings:
            notify(title, body)
        state["last_warned"] = today.isoformat()
    state["last_check"] = dt.datetime.now().isoformat(timespec="seconds")
    state["last_status"] = lines
    STATE.write_text(json.dumps(state, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
