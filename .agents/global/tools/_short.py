"""Shared helpers for short tool output (D257, 9 Dec 2026): every printed line is cached and re-read on later turns."""
import re


def clip(text, n):
    """One line, at most n chars (n <= 0 = no cut)."""
    s = " ".join(str(text or "").split())
    return s if n <= 0 or len(s) <= n else s[: n - 3] + "..."


def matcher(pattern):
    """Case-insensitive regex test for --grep; a bad regex is matched literally. None = match all."""
    if not pattern:
        return lambda s: True
    try:
        rx = re.compile(pattern, re.I)
    except re.error:
        rx = re.compile(re.escape(pattern), re.I)
    return lambda s: bool(rx.search(s or ""))
