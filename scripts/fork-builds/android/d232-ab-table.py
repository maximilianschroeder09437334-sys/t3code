"""Summarise d232-ab.sh output: per run first snapshot, fresh data (sync marker), Reconnecting shown; medians and verdict.
Usage: d232-ab-table.py <out-dir> <base-label> <cand-label> [sync marker, default NIGHTLY]"""
import re
import statistics
import sys
from pathlib import Path

out = Path(sys.argv[1])
base, cand = sys.argv[2], sys.argv[3]
marker = sys.argv[4] if len(sys.argv) > 4 else "NIGHTLY"
labels = "|".join(re.escape(x) for x in (base, cand))
runs = {}
for f in out.glob("b*-r*-0*-*ms.txt"):
    m = re.match(rf"(b\d-({labels})-r\d)-0(\d)-(\d+)ms\.txt", f.name)
    if m:
        runs.setdefault(m.group(1), []).append((int(m.group(3)), int(m.group(4)), f.read_text(errors="ignore")))

rows, by_build = [], {base: [], cand: []}
for run in sorted(runs):
    snaps = sorted(runs[run])
    first = snaps[0][1] / 1000
    fresh = next((ms / 1000 for _, ms, t in snaps if marker in t), None)
    recon = any(re.search(r"reconnect", t, re.I) for _, _, t in snaps)
    build = re.match(rf"b\d-({labels})-r\d", run).group(1)
    by_build[build].append(first)
    rows.append(f"| {run} | {first:.2f} s | {f'{fresh:.2f} s' if fresh else 'not seen'} | {'yes' if recon else 'no'} |")

print(f"| run | first snapshot | fresh data ({marker}) | Reconnecting shown |\n|---|---|---|---|")
print("\n".join(rows))
med = {b: statistics.median(v) for b, v in by_build.items() if v}
print()
for b, v in med.items():
    print(f"median {b}: {v:.2f} s (n={len(by_build[b])})")
if len(med) == 2:
    verdict = "FAIL (regression)" if med[cand] > med[base] + 0.3 else "PASS (no regression)"
    print(f"rule: {cand} median > {base} median + 0.3 s -> {verdict}")
