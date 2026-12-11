"""Refuse a heavy fork build when the PC cannot take it (exit 2 = wait and retry, 0 = go).

Root cause (11 Dec 2026, 10:46): a p312 APK build got the compute claim 4 s after a Pipeline q23 leg released its
claim while the leg process was still running; WSL grew to 31 GB, Windows ran out of commit memory and the Pipeline
leg died with WinError 1455 (paging file too small). The claim alone does not prove the machine is free, so this
guard measures it: free commit memory and GPU load (a Pipeline leg keeps the GPU busy).

Env: T3_GUARD_COMMIT_MIN_GB (default 20: idle PC has ~22 GB; a Pipeline leg drops it to 6-16), T3_GUARD_GPU_UTIL_MAX (default 30 %),
T3_GUARD_SAMPLES (GPU samples 1 s apart, default 5; all must be at or below the max). T3_GUARD_SKIP=1 skips (tests).
"""
import ctypes
import os
import subprocess
import sys
import time


class MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


def commit_gb():
    """Return (available commit GB, commit limit GB, free physical GB)."""
    m = MEMORYSTATUSEX()
    m.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
        return None, None, None
    g = 2**30
    return m.ullAvailPageFile / g, m.ullTotalPageFile / g, m.ullAvailPhys / g


def gpu_util_max(samples):
    """Highest GPU utilisation % over `samples` 1-s samples; None when nvidia-smi is unavailable."""
    peak = None
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    for i in range(samples):
        try:
            r = subprocess.run(
                ["nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=10, creationflags=flags,
            )
            vals = [int(x) for x in r.stdout.split() if x.strip().isdigit()]
        except (OSError, subprocess.SubprocessError, ValueError):
            return peak
        if vals:
            peak = max(vals + ([peak] if peak is not None else []))
        if i + 1 < samples:
            time.sleep(1)
    return peak


def main():
    if os.environ.get("T3_GUARD_SKIP") == "1":
        print("GUARD skipped (T3_GUARD_SKIP=1)")
        return 0
    need = float(os.environ.get("T3_GUARD_COMMIT_MIN_GB", "20"))
    gpu_max = int(os.environ.get("T3_GUARD_GPU_UTIL_MAX", "30"))
    samples = int(os.environ.get("T3_GUARD_SAMPLES", "5"))
    avail, limit, phys = commit_gb()
    gpu = gpu_util_max(samples)
    mem = "unreadable" if avail is None else f"{avail:.1f}/{limit:.1f} GB, RAM free {phys:.1f} GB"
    line = f"commit free {mem} (need {need:g}), GPU peak {gpu}% (max {gpu_max})"
    reasons = []
    if avail is None or avail < need:
        reasons.append("low commit memory")
    if gpu is not None and gpu > gpu_max:
        reasons.append("GPU busy (Pipeline leg?)")
    if reasons:
        print(f"GUARD WAIT: {', '.join(reasons)}; {line}")
        return 2
    print(f"GUARD OK: {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
