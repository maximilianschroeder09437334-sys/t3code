"""R30: thread_review.readonly_shell must classify like hooks/batch-nudge/batch-nudge.cjs (same cases as its test)."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from thread_review import readonly_shell  # noqa: E402

CFG = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "hooks", "batch-nudge",
                                  "batch-nudge.config.json"), encoding="utf-8"))
RO = [
    'git status --short',
    'git -C "C:/a b" log --oneline -3',
    'git diff --stat && git log -1',
    'ls -la | head -5',
    'cat a.txt 2>/dev/null',
    'grep -n foo x.ts 2>&1 | head',
    'f=$(ls -t *.jsonl | head -1); tail -n 3 "$f" | grep -o x',
    'cd C:/x && python C:/t/board.py read --ws "Weekly review"',
    'python tools/decisions.py list --ws X',
    'sed -n 1,30p file.ts',
    'find . -name "*.ts"',
    'git branch',
    'git remote -v',
    'rg -n -m 20 "a > b" src',
]
RW = [
    'git commit -m x', 'git branch -D old', 'git push origin main', 'echo a > f.txt', 'sed -i s/a/b/ f',
    'find . -name x -delete', 'rm -rf x', 'echo $(rm -rf x)', 'python fast.py npm run build',
    'python tools/board.py post --to all --text hi', 'npm test', 'cat <<EOF\nx\nEOF', 'tee out.txt < a', '',
]


def test_parity():
    for c in RO:
        assert readonly_shell(c, CFG), "should be read-only: " + c
    for c in RW:
        assert not readonly_shell(c, CFG), "should not be read-only: " + c


if __name__ == "__main__":
    test_parity()
    print("readonly_shell parity OK (%d cases)" % (len(RO) + len(RW)))
