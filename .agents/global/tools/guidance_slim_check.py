"""Check a slimmed global AGENTS.md against an older version (Rules slim, D204).

Usage:
  python guidance_slim_check.py --base <git rev> [--repo <.codex checkout>] [--moved-to <repo path> ...]

Prints the startup size (AGENTS.md + skill-list descriptions, ~tokens = bytes/4)
before and after, then checks that nothing load-bearing went missing:
  - every "quoted" string and every D-id in the base AGENTS.md still appears in the
    new AGENTS.md or in a file the text moved to (--moved-to, defaults below);
  - every anchor string that hooks and tools grep for is still in the new AGENTS.md;
  - every skill's SKILL.md header parses as strict YAML with a string description.
Exit 0 = all found, 1 = something missing (listed), 2 = usage error.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

AGENTS = "guidance/global/AGENTS.md"
DEFAULT_MOVED_TO = [
    "skills/thread-recovery/SKILL.md",
    "skills/rework-real-ui/SKILL.md",
    "guidance/global/BUILT.md",
    "workflows/development.md",
    "skills/maxi-readable-handoff/SKILL.md",
    "skills/heavy-runs/SKILL.md",
    "skills/github-feature-workflow/SKILL.md",
    "skills/plan-watchdog/SKILL.md",
    "skills/layered-agent-guidance/SKILL.md",
]
# Strings other code relies on finding in AGENTS.md (who reads it).
ANCHORS = {
    "Free the machine": "survey-resource-check hook message",
    "Holder rule": "survey-resource-check hook message, board.py",
    "Maxi is editing": "maxi_editing.py header",
    "Keeps running: <what, why>": "survey-resource-check hook override line",
    "Silent PC": "fast.py header, BUILT entries",
    "Working rules": "BUILT.md header, thread_review.json",
    "Built-things registry": "BUILT.md header",
    "waiting on Maxi": "thread titles, watchdog",
    "**What happened**": "T3 report hook (AGENTS.md report format)",
    "**Next steps in order**": "T3 report hook (AGENTS.md report format)",
    "Maxi: nothing needed right now.": "T3 report hook",
}
# A quote opens after whitespace, "(", "[" or ":" and closes before whitespace or
# punctuation, so a quote inside `code` cannot shift the pairing of the next ones.
QUOTE_RE = re.compile(r'(?<![^\s(\[:])"([^"\n]{2,300}?)"(?=[\s).,;:\]!?]|$)'
                      r'|“([^”\n]{2,300})”')
DID_RE = re.compile(r"\bD\d{1,4}\b")
NEVER_RE = re.compile(r"\bnever(?:\s+[\w'/-]+){1,3}", re.IGNORECASE)


def git_show(repo: Path, rev: str, path: str) -> str:
    out = subprocess.run(["git", "-C", str(repo), "show", f"{rev}:{path}"],
                         capture_output=True, text=True, encoding="utf-8")
    return out.stdout if out.returncode == 0 else ""


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", text)


def description(skill_md: str) -> str:
    m = re.search(r"^description:\s*(.+)$", skill_md, re.MULTILINE)
    return m.group(1).strip().strip('"') if m else ""


def skill_bytes(repo: Path, names: list[str], rev: str | None) -> int:
    total = 0
    for name in names:
        rel = f"skills/{name}/SKILL.md"
        if rev:
            text = git_show(repo, rev, rel)
        else:
            p = repo / rel
            text = p.read_text(encoding="utf-8") if p.exists() else ""
        if text:
            total += len(f"- {name}: {description(text)}\n".encode("utf-8"))
    return total


def frontmatter_errors(repo: Path, names: list[str]) -> list[str]:
    """Strict YAML parse of every SKILL.md header. Claude Code tolerates a ': ' inside
    a plain description, strict parsers (Codex) may skip the skill."""
    try:
        import yaml
    except ImportError:
        print("note: PyYAML missing, frontmatter not checked")
        return []
    errors = []
    for name in names:
        text = (repo / "skills" / name / "SKILL.md").read_text(encoding="utf-8")
        m = re.match(r"---\r?\n(.*?)\r?\n---", text, re.DOTALL)
        try:
            data = yaml.safe_load(m.group(1)) if m else None
            if not isinstance(data, dict) or not isinstance(data.get("description"), str):
                raise ValueError("no string description")
        except Exception as e:  # noqa: BLE001 - report any parse failure
            errors.append(f"yaml   skills/{name}/SKILL.md: {str(e).splitlines()[0]}")
    return errors


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--base", required=True, help="git rev of the old AGENTS.md")
    ap.add_argument("--repo", default=str(Path(__file__).resolve().parents[3]))
    ap.add_argument("--moved-to", nargs="*", default=DEFAULT_MOVED_TO)
    ap.add_argument("--claude-skills", default=str(Path.home() / ".claude" / "skills"))
    a = ap.parse_args()
    repo = Path(a.repo)

    old = git_show(repo, a.base, AGENTS)
    if not old:
        print(f"cannot read {AGENTS} at {a.base}", file=sys.stderr)
        return 2
    new = (repo / AGENTS).read_text(encoding="utf-8")
    moved_files = [(p, (repo / p).read_text(encoding="utf-8")) for p in a.moved_to if (repo / p).exists()]
    moved = "".join(t for _, t in moved_files)
    haystack = norm(new + "\n" + moved)

    claude_dir = Path(a.claude_skills)
    claude = sorted(p.name for p in claude_dir.iterdir()
                    if (p / "SKILL.md").exists()) if claude_dir.exists() else []
    codex = sorted(p.name for p in (repo / "skills").iterdir()
                   if not p.name.startswith(".") and (p / "SKILL.md").exists())
    ob, nb = len(old.encode("utf-8")), len(new.encode("utf-8"))
    rows = [("AGENTS.md", ob, nb),
            (f"Claude skill list ({len(claude)})", skill_bytes(repo, claude, a.base), skill_bytes(repo, claude, None)),
            (f"Codex skill list ({len(codex)})", skill_bytes(repo, codex, a.base), skill_bytes(repo, codex, None))]
    rows.append(("Claude startup", rows[0][1] + rows[1][1], rows[0][2] + rows[1][2]))
    rows.append(("Codex startup", rows[0][1] + rows[2][1], rows[0][2] + rows[2][2]))
    for label, b, n in rows:
        pct = (n - b) / b * 100 if b else 0.0
        print(f"{label:28} {b:6} B (~{b // 4} tok) -> {n:6} B (~{n // 4} tok)  {pct:+.1f}%")

    missing = []
    quotes = {norm(m.group(1) or m.group(2)) for m in QUOTE_RE.finditer(old)}
    new_n = norm(new)
    # Found, but no longer in AGENTS.md: listed so a chance hit in a big file (BUILT.md) is visible.
    elsewhere = []
    for q in sorted(quotes):
        if q not in haystack:
            missing.append(f'quote  "{q}"')
        elif q not in new_n:
            elsewhere.append(f'quote  "{q[:60]}" only in ' + ", ".join(p for p, t in moved_files if q in norm(t)))
    for d in sorted(set(DID_RE.findall(old)), key=lambda s: int(s[1:])):
        if not re.search(rf"\b{d}\b", haystack):
            missing.append(f"D-id   {d}")
        elif not re.search(rf"\b{d}\b", new):
            elsewhere.append(f"D-id   {d} only in " + ", ".join(p for p, t in moved_files if re.search(rf"\b{d}\b", t)))
    for s, who in ANCHORS.items():
        if s not in new_n:
            missing.append(f"anchor '{s}' ({who})")
    missing += frontmatter_errors(repo, codex)
    # "never" rules stay in AGENTS.md (Rules trim review, 9 Dec 2026): a never-phrase of the base that is
    # gone from the new AGENTS.md is listed for a human look (rewording is fine, so it does not fail).
    never_gone = sorted({p for p in (norm(m.group(0)).lower() for m in NEVER_RE.finditer(old))
                         if p not in new_n.lower()})
    print(f"checked {len(quotes)} quotes, {len(set(DID_RE.findall(old)))} D-ids, {len(ANCHORS)} anchors; missing {len(missing)}"
          f"; never-phrases to look at {len(never_gone)}")
    for e in elsewhere:
        print("MOVED  ", e)
    for p in never_gone:
        print("NEVER? ", p)
    for m in missing:
        print("MISSING", m)
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
