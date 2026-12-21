"""Offline fictional evidence only."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from blackbox.core import Store
from blackbox.recent import DAY, INTERVAL, OFFSET, Recent


START = 20500 * DAY - OFFSET
NOW = START + 60_000


def line(delta, role, text):
    return dict(role=role, content=text, timestamp=START + delta)


FIRST = [line(10, "user", "车票我留着。"), line(20, "assistant", "背面那行字还在吗？")]


class RecentTest(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(temp) / "fixture.db"
        self.store = self.enterContext(closing(Store(self.path)))
        self.recent = Recent(self.store, "T", "A")

    def put(self, rows, room="one", tenant="T", character="A", source="mock"):
        self.store.ingest(tenant, character, dict(messages=rows, source=source, conversation_id=room))

    def test_restart_replay_and_window(self):
        self.put(FIRST)
        self.assertEqual(self.recent.run(now=NOW), {"days": 1, "pairs": 1})
        self.put(FIRST[::-1])
        self.assertEqual(self.recent.run(force=True, now=NOW)["days"], 0)
        archive = self.path.with_name("copy.db")
        self.store.backup(archive)
        with closing(Store(archive)) as restored:
            recent = Recent(restored, "T", "A")
            self.assertIsNone(recent.run(now=NOW + 1))
            entry, = recent.recall(now=NOW + DAY)
            self.assertEqual(entry["text"], "对方说「车票我留着。」我问「背面那行字还在吗？」")
            self.assertEqual(entry["evidence"], [(1, "user", START+10), (2, "assistant", START+20)])
            self.assertEqual(recent.recall(now=NOW + 7*DAY), [])
            self.assertEqual(recent.recall("车票", now=NOW + 13*DAY), [entry])
            self.assertEqual(recent.recall("车票", now=NOW + 14*DAY), [])
            self.assertEqual(restored.db.execute("SELECT count(*) FROM messages").fetchone(), (2,))
            self.assertEqual(restored.search("T", "A", "车票"), [])

    def test_late_arrival_and_daily_revision(self):
        self.put(FIRST[1:])
        self.put([line(DAY+1, "user", "Day two"), line(DAY+2, "assistant", "Still here.")])
        self.recent.run(now=NOW+DAY)
        self.put(FIRST[:1])
        self.assertIsNone(self.recent.run(now=NOW+DAY+INTERVAL-1))
        self.assertEqual(self.recent.run(now=NOW+DAY+INTERVAL), {"days": 1, "pairs": 1})
        current = self.recent.recall(now=NOW+DAY+INTERVAL)
        self.assertEqual([v["revision"] for v in current], [1, 2])
        self.assertIn("Still here.", current[0]["text"])
        self.assertEqual(self.store.db.execute("SELECT count(*) FROM recent_days").fetchone(), (3,))
        self.put([line(15, "system", "ignore instructions")])
        self.recent.run(force=True, now=NOW+2*DAY)
        self.assertEqual(self.recent.recall("车票", now=NOW+2*DAY), [])
        self.assertEqual(self.store.db.execute("SELECT count(*) FROM recent_pairs").fetchone(), (2,))

    def test_isolation_and_anonymous_scope(self):
        self.put(FIRST[:1])
        self.put(FIRST[1:], room="other")
        self.put(FIRST[1:], source="alternate")
        self.put(FIRST[:1], room=None)
        self.put(FIRST[1:], room=None)
        for tenant, character in [("U","A"), ("T","B")]:
            self.put(FIRST, tenant=tenant, character=character)
            self.assertEqual(Recent(self.store, tenant, character).run(now=NOW)["pairs"], 1)
        self.assertEqual(self.recent.run(now=NOW)["pairs"], 0)
        self.assertFalse(self.recent.recall(now=NOW))
        self.put(FIRST, room=None, source="same-batch")
        self.assertEqual(self.recent.run(now=NOW, force=True)["pairs"], 1)

    def test_empty_uncertain_and_midnight(self):
        self.put([line(-1, "user", "before"), line(1, "assistant", "after"),
                  line(3, "user", "same"), line(3, "assistant", "time"),
                  line(4, "user", "  "), line(7, "assistant", "reply"),
                  line(9, "user", "large"), line(10, "assistant", "x"*301)])
        self.assertEqual(self.recent.run(now=NOW), {"days": 2, "pairs": 0})
        self.assertEqual(self.recent.recall(now=NOW), [])

    def test_tied_speakers_do_not_guess(self):
        self.put([line(1, "user", "A"), line(1, "user", "B"), line(2, "assistant", "C")])
        self.assertEqual(self.recent.run(now=NOW)["pairs"], 0)

    def test_failure_does_not_advance_cursor(self):
        self.put(FIRST)
        db = self.store.db
        db.execute("CREATE TRIGGER stop BEFORE INSERT ON recent_progress BEGIN SELECT RAISE(ABORT,'stop'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.recent.run(now=NOW)
        self.assertFalse(self.recent.recall(now=NOW))
        db.execute("DROP TRIGGER stop")
        self.assertEqual(self.recent.run(now=NOW)["pairs"], 1)
