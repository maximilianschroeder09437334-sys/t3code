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
    if state.value == 2:  # busy: also set by our own black monitor cover, so look at the windows
        return covering_window(IGNORED_COVERS)
    return state.value in (3, 4)  # Direct3D fullscreen, presentation


# The Ulanzi deck tool puts a black cover over idle monitors (BUILT.md "Ulanzi Maxi Deck").
IGNORED_COVERS = ("controls.exe",)
SHELL_CLASSES = ("Progman", "WorkerW")


class MonitorInfo(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD),
        ("monitor", wintypes.RECT),
        ("work", wintypes.RECT),
        ("flags", wintypes.DWORD),
    ]


def process_name(pid):
    kernel32 = ctypes.WinDLL("kernel32")
    kernel32.OpenProcess.restype = wintypes.HANDLE
    handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ""
    name, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
    kernel32.QueryFullProcessImageNameW(
        wintypes.HANDLE(handle), 0, name, ctypes.byref(size)
    )
    kernel32.CloseHandle(wintypes.HANDLE(handle))
    return Path(name.value).name.lower()


def covering_window(ignored):
    """True if a visible window of an app not in `ignored` covers a whole monitor."""
    user32, dwmapi = ctypes.WinDLL("user32"), ctypes.WinDLL("dwmapi")
    user32.MonitorFromWindow.restype = wintypes.HANDLE
    found = []

    def check(hwnd, _):
        window = wintypes.HWND(hwnd)
        cloaked = wintypes.DWORD()
        dwmapi.DwmGetWindowAttribute(window, 14, ctypes.byref(cloaked), 4)  # DWMWA_CLOAKED
        if cloaked.value or not user32.IsWindowVisible(window) or user32.IsIconic(window):
            return True
        rect, info = wintypes.RECT(), MonitorInfo(ctypes.sizeof(MonitorInfo))
        user32.GetWindowRect(window, ctypes.byref(rect))
        monitor = wintypes.HANDLE(user32.MonitorFromWindow(window, 2))
        user32.GetMonitorInfoW(monitor, ctypes.byref(info))
        area = info.monitor
        if (
            rect.left > area.left
            or rect.top > area.top
            or rect.right < area.right
            or rect.bottom < area.bottom
        ):
            return True
        # A maximized window has a title-bar style and hangs over the monitor by its frame.
        has_caption = user32.GetWindowLongW(window, -16) & 0xC00000 == 0xC00000
        if has_caption and rect.left < area.left:
            return True
        name = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(window, name, 64)
        if name.value in SHELL_CLASSES:
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(window, ctypes.byref(pid))
        if process_name(pid.value) not in ignored:
            found.append(pid.value)
        return True

    user32.EnumWindows(
        ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(check), 0
    )
    return bool(found)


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
