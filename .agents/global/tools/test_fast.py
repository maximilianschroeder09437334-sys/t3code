"""Tests for fast.py's job memory cap (Weekly review R19).  python -m unittest test_fast.py"""
import os, subprocess, sys, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
FAST = os.path.join(HERE, "fast.py")


def run(code, **env):
    return subprocess.run([sys.executable, FAST, sys.executable, "-c", code], capture_output=True, text=True,
                          env=dict(os.environ, **env), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


class FastMemCap(unittest.TestCase):
    def test_runaway_allocation_fails_inside_cap(self):
        r = run("b = bytearray(3 * 2**30)", FAST_MEM_CAP_GB="1")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("MemoryError", r.stderr)

    def test_normal_command_passes_and_exit_code_kept(self):
        r = run("import sys; b = bytearray(200 * 2**20); sys.exit(7)", FAST_MEM_CAP_GB="1")
        self.assertEqual(r.returncode, 7, r.stderr)

    def test_default_cap_leaves_reserve(self):
        sys.path.insert(0, HERE)
        import fast
        os.environ.pop("FAST_MEM_CAP_GB", None)
        self.assertGreater(fast.mem_cap_bytes(), 0)

    def test_cap_off(self):
        r = run("b = bytearray(2 * 2**30)", FAST_MEM_CAP_GB="0")
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
