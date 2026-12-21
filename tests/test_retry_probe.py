import contextlib
import io
import json
import secrets
import sys
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from retry_probe import RetryProbe
from test_phase02_http import Client, STAMP


class RetryHTTP(unittest.TestCase):
    def setUp(self):
        self.cred = secrets.token_hex(16)
        self.log = io.StringIO()
        self.enterContext(contextlib.redirect_stdout(self.log))
        self.app = self.enterContext(RetryProbe(("127.0.0.1", 0), self.cred, "test-A", "demo-79"))
        t = threading.Thread(target=self.app.serve_forever, daemon=True)
        t.start()
        self.addCleanup(t.join)
        self.addCleanup(self.app.shutdown)
        self.client = Client(self.app.server_port, self.cred)
        self.first = dict(role="user", timestamp=STAMP, content="demo-79", messageId="value-17")
        self.second = dict(self.first, timestamp=STAMP+1, content="response", messageId="value-16")

    def send(self, rows, status=200, actor="test-A"):
        args = dict(messages=rows, _actor=dict(characterId=actor), sessionId="test-session")
        self.client.rpc("tools/call", dict(name="ingest_raw", arguments=args), status)

    def test_scope_and_marker(self):
        Client(self.app.server_port, "").rpc("initialize", {}, 401)
        self.client.initialize()
        self.assertEqual({t["name"] for t in self.client.rpc("tools/list", {})["result"]["tools"]},
                         {"search_memory", "ingest_raw"})
        self.send([self.first], 403, "test-B")
        self.send([self.second])
        self.send([self.first, self.first], 403)
        self.assertIsNone(self.app.first)
        self.send([self.first], 503)
        self.send([self.second])
        self.assertIn("no_overlap_or_source_changed", self.log.getvalue())
        self.assertEqual(self.client.call("search_memory", query="query-83"), "")
        self.send([self.first])
        self.assertIn("equal_in_sample", self.log.getvalue())

    def test_order_and_no_disclosure(self):
        self.send([self.first, self.second], 503)
        self.send([self.second, dict(self.first, messageId="value-18")])
        out = self.log.getvalue()
        result = json.loads(out.splitlines()[-1])
        self.assertEqual(result["matched"], 2)
        self.assertEqual(result["fields"]["message.messageId"]["status"], "changed")
        for value in (self.cred, "value-1", "demo-79", "response", "test-session", str(STAMP), "test-A"):
            self.assertNotIn(value, out + repr(self.app.first))

    def test_cumulative_coverage(self):
        self.send([self.first, self.second], 503)
        self.send([self.first])
        self.send([self.first])
        self.send([self.second])
        reports = [json.loads(line) for line in self.log.getvalue().splitlines()[1:]]
        self.assertEqual([r["first_not_seen_again"] for r in reports], [1, 1, 0])
        self.assertEqual([r["first_seen_again"] for r in reports], [1, 1, 2])

    def test_control_then_fault(self):
        self.app.phase, self.app.second = "A", "demo-B"
        self.send([self.first, self.second])
        self.send([self.first, self.second])
        self.assertEqual(self.app.repeats, 1)
        self.app.until = 0
        self.send([self.first])
        self.assertIsNone(self.app.first)
        self.assertIn("demo-B", self.app.display())
        later = dict(self.second, content="demo-B")
        self.send([self.first, later], 503)
        self.send([self.first])
        self.assertEqual(len(self.app.unseen), 1)
        self.app.until = 0
        self.app.display()
        self.assertEqual(self.app.phase, "done")
        events = [json.loads(line) for line in self.log.getvalue().splitlines()]
        ended = [r for r in events if r["event"] == "window_end"]
        self.assertEqual([(r["phase"], r["marker_repeated"], r["unseen"]) for r in ended],
                         [("A", True, 0), ("B", False, 1)])
        self.assertNotIn("demo-", self.log.getvalue())

    def test_continuous_prior_coverage(self):
        self.app.phase, self.app.second = "A", "demo-B"
        rows = [dict(self.first, timestamp=STAMP+i, content=f"sample-{i}") for i in range(34)]
        rows[0] = self.first
        rows[31]["content"] = "demo-B"
        self.send(rows[:31])
        self.app.until = 0
        self.send(rows[1:32], 503)
        for start in (2, 3, 4):
            self.send(rows[start:start+30])
        self.app.until = 0
        self.app.display()
        report = json.loads(self.log.getvalue().splitlines()[-1])
        self.assertEqual((report["prior_matches"], report["new_to_probe"]), (30, 1))
        self.assertEqual((report["unseen_but_prior"], report["new_not_repeated"]), (1, 0))
        self.assertFalse(self.app.prior)

    def test_all_new_rows_covered_after_503(self):
        self.app.phase, self.app.second = "A", "demo-B"
        self.send([self.first])
        self.app.until = 0
        batch = [self.first, dict(self.second, content="demo-B")]
        self.send(batch, 503)
        self.send(batch[::-1])
        self.send([self.first])
        self.app.until = 0
        self.app.display()
        report = json.loads(self.log.getvalue().splitlines()[-1])
        self.assertEqual((report["prior_matches"], report["new_to_probe"]), (1, 1))
        self.assertEqual((report["unseen"], report["new_not_repeated"], report["marker_uncovered"]),
                         (0, 0, 0))

    def test_previous_other_session_and_source_do_not_cover_missing(self):
        for change in (dict(sessionId="different"), dict(source="different")):
            args = dict(messages=[self.second], _actor=dict(characterId="test-A"), sessionId="test-session")
            args.update(change)
            self.client.rpc("tools/call", dict(name="ingest_raw", arguments=args))
        self.send([self.first, self.second], 503)
        self.send([self.first])
        self.app.until = 0
        self.app.display()
        report = json.loads(self.log.getvalue().splitlines()[-1])
        self.assertEqual((report["prior_matches"], report["new_not_repeated"]), (0, 1))

    def test_b_only_stops_after_one_window(self):
        self.assertTrue(self.app.display().startswith("B "))
        self.send([self.first], 503)
        self.assertIn("请勿发消息", self.app.display())
        self.app.until = 0
        self.app.display()
        self.assertEqual(self.app.phase, "done")
        self.assertIsNone(self.app.first)
        self.assertFalse(self.app.unseen)
        self.send([self.first])
        self.assertEqual(self.log.getvalue().count("first_503"), 1)
        self.assertEqual(self.log.getvalue().count("window_end"), 1)

    def test_no_ids(self):
        self.first.pop("messageId")
        self.send([self.first], 503)
        self.send([self.first])
        result = json.loads(self.log.getvalue().splitlines()[-1])
        self.assertEqual(list(result["fields"]), ["batch.sessionId"])
