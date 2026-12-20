from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from compare_retry import compare


class RetryCheck(unittest.TestCase):
    def setUp(self):
        self.a = dict(role="user", content="dummy-text", timestamp=1700000000010, id="fake-A")
        self.b = dict(self.a, timestamp=1700000000011, id="fake-B")

    def check_pair(self, rows):
        return compare(dict(messages=[self.a, self.b], sessionId="dummy-session"),
                       dict(messages=rows, sessionId="dummy-session"))

    def test_order_and_privacy(self):
        report = self.check_pair([self.b, dict(self.a, unknown="private")])
        self.assertEqual(report["fields"]["message.id"]["status"], "equal_in_sample")
        self.assertEqual(report["matched"], 2)
        for marker in ("dummy", "fake", "unknown", "private", "1700000000010"):
            self.assertNotIn(marker, str(report))

    def test_changed_missing_and_type(self):
        for value, status in [("other", "changed"), (None, "incomplete_or_invalid"),
                              (True, "incomplete_or_invalid"), (1, "incomplete_or_invalid")]:
            result = self.check_pair([dict(self.b, id=value), self.a])
            self.assertEqual(result["fields"]["message.id"]["status"], status)
        del self.b["id"]
        self.assertEqual(self.check_pair([self.b])["fields"].keys(), {"batch.sessionId"})

    def test_ambiguous_and_reused(self):
        with self.assertRaises(ValueError):
            self.check_pair([self.a, dict(self.a, id="different")])
        self.b["id"] = self.a["id"]
        self.assertEqual(self.check_pair([self.b, self.a])["fields"]["message.id"]["status"], "reused")
