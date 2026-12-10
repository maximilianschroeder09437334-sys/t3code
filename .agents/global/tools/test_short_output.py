"""Short-output defaults of board.py read, decisions.py list, checklist.py list and quiet.py (D257). Isolated state files."""
import os, subprocess, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))


class ShortOutput(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = self.tmp.name
        self.env = dict(os.environ, CODEX_STATE_DIR=d, BOARD_FILE=f"{d}/board.json", DECISIONS_FILE=f"{d}/decisions.json",
                        CHECKLIST_FILE=f"{d}/checklist.json", QUIET_LOG_DIR=f"{d}/q", T3_STATE_DB=f"{d}/none.sqlite",
                        BOARD_READ_BROADCAST="2", BOARD_READ_DIRECT="1", DECISIONS_GLOBAL="2", CHECKLIST_LIST_MAX="2")

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args, code=0):
        p = subprocess.run([sys.executable, os.path.join(HERE, args[0]), *args[1:]], env=self.env,
                           capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(p.returncode, code, p.stdout + p.stderr)
        return p.stdout

    def test_board(self):
        for k in range(4):
            self.run_tool("board.py", "post", "--from", "X", "--to", "all", "--text", f"broadcast {k} " + "x" * 300)
        for k in range(2):
            self.run_tool("board.py", "post", "--from", "X", "--to", "W", "--text", f"direct {k} " + "y" * 300)
        out = self.run_tool("board.py", "read", "--ws", "W", "--peek")
        self.assertNotIn("broadcast 0", out)
        self.assertIn("broadcast 3", out)
        self.assertIn("direct 1 " + "y" * 300, out)  # newest direct note in full
        self.assertIn("direct 0", out)               # older direct note still shown, cut
        self.assertNotIn("direct 0 " + "y" * 300, out)
        self.assertIn("6 new note(s) for W; 2 older", out)
        self.assertEqual(self.run_tool("board.py", "read", "--ws", "W", "--peek", "--all").count("broadcast"), 4)
        self.assertIn("y" * 300, self.run_tool("board.py", "read", "--ws", "W", "--peek", "--all", "--full"))
        self.run_tool("board.py", "read", "--ws", "W")  # marks read
        self.assertIn("0 new note(s)", self.run_tool("board.py", "read", "--ws", "W"))
        g = self.run_tool("board.py", "read", "--ws", "W", "--grep", "broadcast 0")
        self.assertIn("broadcast 0", g)
        self.assertIn("1 note(s)", g)

    def test_decisions(self):
        for k in range(4):
            self.run_tool("decisions.py", "add", "--ws", "W", "--scope", "global", "--about", f"g{k}", "--said", f"global {k}")
        self.run_tool("decisions.py", "add", "--ws", "W", "--about", "own", "--said", "line one\nline two")
        self.run_tool("decisions.py", "add", "--ws", "W", "--about", "old", "--said", "replaced", "--supersedes", "5")
        out = self.run_tool("decisions.py", "list", "--ws", "W")
        self.assertNotIn("global 0", out)
        self.assertIn("global 3", out)
        self.assertIn("2 older global decision(s) D1-D2 not shown", out)
        self.assertNotIn("line one", out)  # superseded
        self.assertIn('"line one line two"', self.run_tool("decisions.py", "list", "--ws", "W", "--all"))
        self.assertIn("global 0", self.run_tool("decisions.py", "list", "--ws", "W", "--full"))
        g = self.run_tool("decisions.py", "list", "--ws", "W", "--grep", "global [01]")
        self.assertIn("global 0", g)
        self.assertNotIn("global 3", g)
        self.assertIn("g1", self.run_tool("decisions.py", "list", "--ws", "W", "--about", "g1", "--full"))
        self.run_tool("decisions.py", "list", code=1)

    def test_checklist(self):
        self.run_tool("checklist.py", "add", "--ws", "W", "--title", "parent")
        for k in range(3):
            self.run_tool("checklist.py", "add", "--ws", "W", "--title", f"kid {k}", "--parent", "1", "--note", "n" * 200)
        out = self.run_tool("checklist.py", "list", "--ws", "W")
        self.assertIn("4 item(s); 1 older item(s) not shown", out)
        self.assertIn("owners: W -> no owner", out)
        self.assertNotIn("n" * 200, out)
        self.assertIn("n" * 200, self.run_tool("checklist.py", "list", "--ws", "W", "--full"))
        self.assertIn("1 item(s)", self.run_tool("checklist.py", "list", "--grep", "kid 0"))
        self.run_tool("checklist.py", "set", "2", "--status", "done")
        self.assertIn("4 item(s)", self.run_tool("checklist.py", "list", "--ws", "W", "--done", "--full"))

    def test_quiet(self):
        ok = self.run_tool("quiet.py", sys.executable, "-c", "print('a\\n' * 50 + '3 passed')")
        self.assertIn("3 passed", ok)
        self.assertNotIn("a\na", ok)
        self.assertIn("exit 0 |", ok)
        bad = self.run_tool("quiet.py", "--tail", "2", sys.executable, "-c",
                            "import sys; print('x\\nValueError: boom\\nlast'); sys.exit(4)", code=4)
        self.assertIn("ValueError: boom", bad)
        self.assertIn("--- last 2 lines ---", bad)
        self.assertIn("exit 4 |", bad)
        self.assertEqual(self.run_tool("quiet.py", "--all", sys.executable, "-c", "print('z\\n' * 5)").count("z\n"), 5)
        self.assertEqual(len(os.listdir(self.env["QUIET_LOG_DIR"])), 3)


if __name__ == "__main__":
    unittest.main()
