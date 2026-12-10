"""Tests for compute_claim.py on fake status files (D28 wording + Pipeline-first aging, D538/D529 kept).

  python -m unittest test_compute_claim.py   (from the tools folder)
"""
import json, os, subprocess, sys, tempfile, time, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "compute_claim.py")


class ComputeClaim(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.status = os.path.join(self.dir, "compute-status.json")
        self.history = os.path.join(self.dir, "history.jsonl")
        self.env = dict(os.environ, COMPUTE_STATUS_FILE=self.status, COMPUTE_BOOST_FILE=os.path.join(self.dir, "boost.json"),
                        COMPUTE_HISTORY_FILE=self.history, COMPUTE_DISK_FREE_MIN_GB="0", T3CODE_THREAD_ID="mcp:test-thread")

    def write(self, claims=(), queue=()):
        with open(self.status, "w", encoding="utf-8") as f:
            json.dump({"claims": list(claims), "last_used": None, "queue": list(queue)}, f)

    def read(self):
        with open(self.status, encoding="utf-8") as f:
            return json.load(f)

    def run_cc(self, *args):
        r = subprocess.run([sys.executable, SCRIPT, *args], capture_output=True, text=True, env=self.env,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return r.returncode, r.stdout

    def waiter(self, owner, kind, eta_min, age_min, thread=""):
        t = int(time.time())
        return {"owner": owner, "what": "w", "kind": kind, "writes": "", "priority": 0, "eta_min": eta_min,
                "since": t - age_min * 60, "seen": t, "thread": thread}

    def test_status_names_live_claim_and_queued_waiter_with_threads(self):
        t = int(time.time())
        self.write(claims=[{"owner": "Pipeline rebuild q12", "what": "hour", "heavy": True, "kind": "exclusive",
                            "writes": "", "start": t, "eta": t + 600, "thread": "mcp:pipe"}],
                   queue=[self.waiter("T3 next features #195", "correctness", 30, 2, "mcp:child")])
        rc, out = self.run_cc("status")
        lines = out.splitlines()
        self.assertTrue(lines[0].startswith("BUSY: Pipeline rebuild q12 ("), out)  # prefix parsed by queue scripts
        self.assertIn("LIVE claim | thread mcp:pipe", lines[0])
        self.assertIn("QUEUED 1 (waiter, holds nothing yet): T3 next features #195", lines[1])
        self.assertIn("thread mcp:child", lines[1])

    def test_clear_prefix_kept(self):
        self.write()
        rc, out = self.run_cc("status")
        self.assertTrue(out.startswith("CLEAR"), out)

    def test_long_non_pipeline_waiter_does_not_age_past_pipeline_leg(self):
        self.write(queue=[self.waiter("T3 next features #195", "correctness", 30, 40),
                          self.waiter("Pipeline rebuild 4k-a3sh", "timing", 20, 20)])
        rc, out = self.run_cc("try", "--owner", "T3 next features #195", "--what", "w", "--eta-min", "30")
        self.assertEqual(rc, 2, out)
        self.assertIn("timing waiter ahead: Pipeline rebuild 4k-a3sh", out)

    def test_short_non_pipeline_waiter_still_ages_ahead(self):
        self.write(queue=[self.waiter("T3 next features #195", "correctness", 5, 40),
                          self.waiter("Pipeline rebuild 4k-a3sh", "timing", 20, 20)])
        rc, out = self.run_cc("try", "--owner", "T3 next features #195", "--what", "w", "--eta-min", "5")
        self.assertEqual(rc, 0, out)
        self.assertIn("GO", out)

    def test_pipeline_correctness_waiter_keeps_d538_aging(self):
        self.write(queue=[self.waiter("Pipeline rebuild CFAST", "correctness", 60, 20),
                          self.waiter("Pipeline rebuild M4", "timing", 20, 30)])
        rc, out = self.run_cc("try", "--owner", "Pipeline rebuild CFAST", "--what", "w", "--eta-min", "60")
        self.assertEqual(rc, 0, out)

    def test_timing_leg_waits_for_aged_waiter_ahead_d529(self):
        self.write(queue=[self.waiter("Pipeline rebuild CFAST", "correctness", 60, 20),
                          self.waiter("Pipeline rebuild M4", "timing", 20, 30)])
        rc, out = self.run_cc("try", "--owner", "Pipeline rebuild M4", "--what", "w", "--eta-min", "20", "--kind", "timing")
        self.assertEqual(rc, 2, out)
        self.assertIn("correctness waiter ahead: Pipeline rebuild CFAST", out)

    def test_claim_records_thread(self):
        rc, out = self.run_cc("claim", "--owner", "T3 next features #195", "--what", "emulator shots", "--eta-min", "30")
        self.assertEqual(rc, 0, out)
        self.assertEqual(self.read()["claims"][0]["thread"], "mcp:test-thread")

    def test_side_lane_claim_waits_behind_queued_pipeline_leg(self):  # R17: overnight T3 builds jumped Pipeline legs
        self.write(queue=[self.waiter("Pipeline rebuild 4k-a3sh", "timing", 20, 5)])
        rc, out = self.run_cc("claim", "--owner", "T3 next features #195", "--what", "build", "--eta-min", "40", "--heavy")
        self.assertEqual(rc, 2, out)
        self.assertIn("WAIT", out)
        self.assertEqual(self.read()["claims"], [])

    def test_side_lane_claim_waits_for_live_timing_leg(self):
        t = int(time.time())
        self.write(claims=[{"owner": "Pipeline rebuild w5a", "what": "hour", "heavy": True, "kind": "timing",
                            "writes": "", "start": t, "eta": t + 600}])
        rc, out = self.run_cc("claim", "--owner", "T3 next features", "--what", "apk", "--eta-min", "30", "--heavy")
        self.assertEqual(rc, 2, out)

    def test_pipeline_claim_stays_unconditional(self):
        t = int(time.time())
        self.write(claims=[{"owner": "T3 next features", "what": "apk", "heavy": True, "kind": "exclusive",
                            "writes": "", "start": t, "eta": t + 600}])
        rc, out = self.run_cc("claim", "--owner", "Pipeline rebuild q16", "--what", "leg", "--eta-min", "30", "--heavy")
        self.assertEqual(rc, 0, out)

    def test_short_claim_has_no_note(self):
        self.write(queue=[self.waiter("Pipeline rebuild 4k-a3sh", "timing", 20, 5)])
        rc, out = self.run_cc("claim", "--owner", "T3 next features #195", "--what", "x", "--eta-min", "5")
        self.assertNotIn("NOTE", out)

    def test_release_drops_claim_and_queue_entry(self):
        t = int(time.time())
        self.write(claims=[{"owner": "A", "what": "x", "kind": "correctness", "writes": "", "start": t, "eta": t + 600}],
                   queue=[self.waiter("A", "correctness", 10, 1)])
        rc, out = self.run_cc("release", "--owner", "A")
        d = self.read()
        self.assertEqual((d["claims"], d["queue"]), ([], []))
        self.assertTrue(out.startswith("CLEAR"), out)

    def test_history_logs_queue_wait_and_hold_time(self):
        # Weekly review R23: one jsonl line per claim (with queue wait) and per release (with hold time)
        self.write(queue=[self.waiter("Pipeline rebuild l6", "correctness", 10, 7)])
        rc, out = self.run_cc("try", "--owner", "Pipeline rebuild l6", "--what", "leg", "--kind", "correctness")
        self.assertEqual(rc, 0, out)
        self.run_cc("release", "--owner", "Pipeline rebuild l6")
        with open(self.history, encoding="utf-8") as f:
            ev = [json.loads(line) for line in f]
        self.assertEqual([e["ev"] for e in ev], ["claim", "release"])
        self.assertGreaterEqual(ev[0]["wait_s"], 7 * 60 - 5)
        self.assertEqual(ev[0]["thread"], "mcp:test-thread")
        self.assertIn("held_s", ev[1])


if __name__ == "__main__":
    unittest.main()
