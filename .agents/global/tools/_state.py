"""Shared helpers for the small JSON state files in C:/Users/maximilian/.codex/state (lock, load, atomic save)."""
import json, os, time

STATE_DIR = os.environ.get("CODEX_STATE_DIR", "C:/Users/maximilian/.codex/state")
LOCK_STALE_S = 30


class Lock:
    def __init__(self, path):
        self.p = path + ".lock"

    def __enter__(self):
        os.makedirs(os.path.dirname(self.p), exist_ok=True)
        for _ in range(100):
            try:
                self.fd = os.open(self.p, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                return self
            except FileExistsError:
                try:
                    if time.time() - os.path.getmtime(self.p) > LOCK_STALE_S:
                        os.remove(self.p)
                except OSError:
                    pass
                time.sleep(0.1)
        raise SystemExit(f"lock busy: {self.p}")

    def __exit__(self, *a):
        os.close(self.fd)
        os.remove(self.p)


def load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(path, d):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, indent=1, ensure_ascii=False)
    # Windows refuses the replace while another process has the file open for a read (board.py read crashed
    # with WinError 5 on 7 Dec, D28: a failed write must not drop a message); retry briefly before failing loudly.
    for i in range(50):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == 49:
                raise
            time.sleep(0.1)
