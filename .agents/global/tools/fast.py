"""Run a command at high priority with all cores (Maxi 6 Dec 2026: "speed matters").

    python C:/Users/maximilian/.codex/guidance/global/tools/fast.py <command> [args...]
    python .../fast.py --normal <command> ...      # normal instead of above-normal CPU

Why: T3 shells and scheduled tasks start below normal priority, which on Windows
also means LOW disk priority, so builds, tests and model loads crawl as soon as
anything else uses the disk (6 Dec: FlowLite read its model at ~1 MB/s from an
NVMe that does 550 MB/s). This starts the command above normal CPU priority
with normal disk and memory priority and power throttling (EcoQoS) off; its
child processes inherit that. Hidden window, exit code passed through.
Memory cap (Weekly review R19, D217, 9 Dec 2026, after a test pushed commit to ~98 GB at 04:00 and starved the
other runs): the command and all its children share a Windows job whose committed memory is capped at the system
commit limit (RAM + page file) minus FAST_MEM_RESERVE_GB (default 16), so one runaway gets an allocation error
instead of taking the whole PC to the commit limit (normal big jobs may still page).
FAST_MEM_CAP_GB=<n> sets the cap directly, 0 switches it off.
While Maxi is gaming, don't start heavy runs at all (global Silent PC rule).
"""
from __future__ import annotations

import ctypes
import os
import subprocess
import sys

ABOVE_NORMAL, NORMAL = 0x8000, 0x20
CREATE_NO_WINDOW = 0x08000000


def boost(priority_class: int = ABOVE_NORMAL, pid: int | None = None) -> None:
    """Raise this process (or pid) to priority_class, normal I/O + memory priority, EcoQoS off."""
    k32, nt = ctypes.WinDLL("kernel32"), ctypes.WinDLL("ntdll")
    k32.GetCurrentProcess.restype = k32.OpenProcess.restype = ctypes.c_void_p
    h = ctypes.c_void_p(k32.GetCurrentProcess() if pid is None else k32.OpenProcess(0x0200 | 0x1000, False, pid))
    if not h.value:
        return
    k32.SetPriorityClass(h, priority_class)
    io = ctypes.c_ulong(2)
    nt.NtSetInformationProcess(h, 33, ctypes.byref(io), 4)          # I/O priority normal
    mem = ctypes.c_ulong(5)
    k32.SetProcessInformation(h, 0, ctypes.byref(mem), 4)           # memory priority normal
    eco = (ctypes.c_ulong * 3)(1, 1, 0)
    k32.SetProcessInformation(h, 4, ctypes.byref(eco), 12)          # power throttling off


class _Basic(ctypes.Structure):
    _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", ctypes.c_uint32), ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", ctypes.c_uint32),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", ctypes.c_uint32), ("SchedulingClass", ctypes.c_uint32)]


class _Extended(ctypes.Structure):
    _fields_ = [("Basic", _Basic), ("Io", ctypes.c_uint64 * 6), ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t)]


class _MemStatus(ctypes.Structure):
    _fields_ = [("dwLength", ctypes.c_uint32), ("dwMemoryLoad", ctypes.c_uint32)] +                [(n, ctypes.c_uint64) for n in ("TotalPhys", "AvailPhys", "TotalPageFile", "AvailPageFile",
                                                "TotalVirtual", "AvailVirtual", "AvailExtendedVirtual")]


def mem_cap_bytes() -> int:
    if os.environ.get("FAST_MEM_CAP_GB"):
        return int(float(os.environ["FAST_MEM_CAP_GB"]) * 2**30)
    st = _MemStatus(dwLength=ctypes.sizeof(_MemStatus))
    ctypes.WinDLL("kernel32").GlobalMemoryStatusEx(ctypes.byref(st))
    return max(0, st.TotalPageFile - int(float(os.environ.get("FAST_MEM_RESERVE_GB", "16")) * 2**30))


def cap_memory(cap: int) -> bool:
    """Put this process (and so every child it starts) into a job with a committed-memory cap."""
    if cap <= 0:
        return False
    k32 = ctypes.WinDLL("kernel32")
    k32.CreateJobObjectW.restype = k32.GetCurrentProcess.restype = ctypes.c_void_p
    job = k32.CreateJobObjectW(None, None)
    info = _Extended()
    info.Basic.LimitFlags = 0x200                      # JOB_OBJECT_LIMIT_JOB_MEMORY
    info.JobMemoryLimit = cap
    ok = job and k32.SetInformationJobObject(ctypes.c_void_p(job), 9, ctypes.byref(info), ctypes.sizeof(info))
    return bool(ok and k32.AssignProcessToJobObject(ctypes.c_void_p(job), ctypes.c_void_p(k32.GetCurrentProcess())))


def main(argv: list[str]) -> int:
    cls = ABOVE_NORMAL
    if argv and argv[0] == "--normal":
        cls, argv = NORMAL, argv[1:]
    if not argv:
        print(__doc__)
        return 2
    boost(cls)
    cap_memory(mem_cap_bytes())   # before Popen, so every child is inside the capped job (no race)
    env = dict(os.environ)
    n = str(os.cpu_count() or 8)
    for var in ("CMAKE_BUILD_PARALLEL_LEVEL", "MAKEFLAGS"):
        env.setdefault(var, n if var != "MAKEFLAGS" else f"-j{n}")
    proc = subprocess.Popen(argv, env=env, creationflags=cls | CREATE_NO_WINDOW,
                            stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr)  # pass output through
    boost(cls, proc.pid)   # also lift I/O + memory priority of the child (inherits to its children)
    return proc.wait()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
