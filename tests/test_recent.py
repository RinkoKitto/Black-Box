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


CARD = [line(10, "user", "车站那张明信片画完了。钟停在六点。"),
        line(20, "assistant", "站长那只白猫头鹰呢？"),
        line(30, "user", "挤不下了，下次补给你。"),
        line(40, "assistant", "行。我等它。")]
RETURN = [line(12*DAY+10, "user", "翻到那张车站明信片背面。欠你的那只，补上了。"),
          line(12*DAY+20, "assistant", "我等了十二天。它倒好，连六点零一都没等到。")]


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

    def test_card_evidence_and_later_reply(self):
        self.put(CARD)
        self.recent.run(now=NOW)
        original, = self.recent.candidates(now=NOW)
        self.assertEqual(original["reason"], "follow_up")
        self.assertEqual(original["chars"], len(original["text"]))
        self.assertEqual([e[1:] for e in original["evidence"]],
                         [(r["role"], r["timestamp"]) for r in CARD])
        for r in CARD:
            self.assertIn(r["content"], original["text"])
        self.assertEqual(len(self.recent.recall(now=NOW)), 2)
        self.put(RETURN[:1])
        later = NOW + 12*DAY
        self.recent.run(now=later)
        self.assertFalse(self.recent.candidates(now=later))
        self.put(RETURN[1:])
        self.recent.run(force=True, now=later)
        with closing(Store(self.path)) as restored:
            recent = Recent(restored, "T", "A")
            new, old = recent.candidates("明信片", now=later)
            self.assertEqual(original, old)
            self.assertEqual(new["reason"], "return")
            self.assertIn("六点零一", new["text"])
            self.assertNotIn("六点零一", old["text"])
            self.assertNotIn("白猫头鹰", new["text"])
            self.assertEqual(recent.candidates(now=later), [new])
            self.assertFalse(recent.candidates("几点发车", now=later))
            self.assertEqual(recent.candidates("猫头鹰", now=NOW+13*DAY), [old])
            self.assertFalse(recent.candidates("猫头鹰", now=NOW+14*DAY))

    def test_no_join_between_rooms_or_speakers(self):
        self.put(CARD[:2])
        for options in (dict(room="two"), dict(source="external"), dict(room=None),
                        dict(tenant="other"), dict(character="other")):
            self.put(CARD[2:], **options)
        self.put(CARD[:2], room=None)
        self.recent.run(now=NOW)
        items = self.recent.candidates(now=NOW)
        self.assertEqual(len(items), 5)
        self.assertTrue(all(len(i["evidence"]) == 2 for i in items))

    def test_break_on_late_interruption(self):
        self.put(CARD)
        self.recent.run(now=NOW)
        self.put([line(25, "system", "interruption")])
        self.recent.run(force=True, now=NOW)
        items = self.recent.candidates(now=NOW)
        self.assertEqual([i["reason"] for i in items], ["waiting", "question"])
        self.assertTrue(all(i["revision"] == 2 for i in items))
        self.assertEqual(self.store.db.execute(
            "SELECT count(*) FROM recent_choices WHERE revision=1").fetchone(), (1,))

    def test_skip_noise_and_show_only_reason(self):
        self.put([line(1, "user", "车站买票"), line(2, "assistant", "我等会去。"),
                  line(3, "user", "[图片]"), line(4, "assistant", "我等你。")])
        self.recent.run(now=NOW)
        self.assertFalse(self.recent.candidates(now=NOW))
        audit = self.recent.candidates(now=NOW, include_skipped=True)
        self.assertEqual([i["reason"] for i in audit], ["placeholder", "brief"])
        self.assertTrue(all(not i["text"] and i["chars"] == 0 for i in audit))

    def test_upgrade_quote_only_days_once(self):
        self.put(CARD)
        self.recent.run(now=NOW)
        self.store.db.executescript("DROP TABLE recent_choices; UPDATE recent_days SET format=1;")
        recent = Recent(self.store, "T", "A")
        self.assertEqual(recent.run(force=True, now=NOW)["days"], 1)
        self.assertEqual(recent.candidates(now=NOW)[0]["revision"], 2)
        self.assertEqual(recent.run(force=True, now=NOW)["days"], 0)
        self.assertEqual(len(recent.recall(now=NOW)), 2)

    def test_topic_change_and_gap(self):
        for gap, prefix, expected in [(900000, "", 1), (900001, "", 2), (1, "另外，", 2)]:
            room = str(gap)
            self.put(CARD[:2] + [line(20+gap, "user", prefix + CARD[2]["content"]),
                                 line(21+gap, "assistant", CARD[3]["content"])], room=room,
                     character=room)
            recent = Recent(self.store, "T", room)
            recent.run(now=NOW+DAY)
            self.assertEqual(len(recent.candidates(now=NOW+DAY)), expected)
