"""Is now a quiet moment to install and restart T3 on this Windows PC?

Quiet = outside the night window, no running Edit Timer, no game or fullscreen app, and no
mouse or keyboard input for --idle-min. Prints QUIET (exit 0) or the reasons (exit 1)."""

import argparse
import ctypes
import subprocess
import sys
import time
import winreg
from ctypes import wintypes
from pathlib import Path


def editing(tool):
    return subprocess.run(
        [sys.executable, tool], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW
    ).returncode != 0


def steam_game_running():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as key:
            return winreg.QueryValueEx(key, "RunningAppID")[0] != 0
    except OSError:
        return False


def fullscreen_app():
    state = ctypes.c_int()
    if ctypes.WinDLL("shell32").SHQueryUserNotificationState(ctypes.byref(state)):
        return False
    return state.value in (2, 3, 4)  # busy fullscreen, Direct3D fullscreen, presentation


def idle_minutes():
    class LastInput(ctypes.Structure):
        _fields_ = [("size", wintypes.UINT), ("tick", wintypes.DWORD)]

    info = LastInput(ctypes.sizeof(LastInput), 0)
    ctypes.WinDLL("user32").GetLastInputInfo(ctypes.byref(info))
    return ((ctypes.WinDLL("kernel32").GetTickCount() - info.tick) & 0xFFFFFFFF) / 60000


def reasons(args):
    found = []
    start, end = (int(part) for part in args.night.split("-"))
    hour = time.localtime().tm_hour
    if (start <= hour < end) if start < end else (hour >= start or hour < end):
        found.append(f"night window {args.night}")
    if editing(args.editing_tool):
        found.append("Maxi is editing")
    if steam_game_running():
        found.append("Steam game running")
    if fullscreen_app():
        found.append("fullscreen app")
    if idle_minutes() < args.idle_min:
        found.append(f"PC used {idle_minutes():.0f} min ago")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--idle-min", type=float, default=10)
    parser.add_argument("--night", default="23-9", help="local hours with no install, start-end")
    parser.add_argument("--wait-min", type=float, default=0, help="keep checking this long")
    parser.add_argument(
        "--editing-tool", default=str(Path.home() / ".codex/guidance/global/tools/maxi_editing.py")
    )
    args = parser.parse_args()
    deadline = time.time() + args.wait_min * 60
    while True:
        found = reasons(args)
        if not found:
            print("QUIET")
            return
        if time.time() >= deadline:
            sys.exit("NOT QUIET: " + ", ".join(found))
        time.sleep(60)


if __name__ == "__main__":
    main()
