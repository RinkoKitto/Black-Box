import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from safehouse_cloud.engine import HeartbeatEngine
from safehouse_cloud.store import CloudStore


NOW = 1_800_000_000_000
SEND = {"send": True, "messages": ["one", "two"]}


class RoundTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = CloudStore(tmp.name + "/test.db")
        self.state = {"bgConfig": {"enabled": True}, "characters": [{"characterId": "A"}]}
        self.store.save_state(self.state)
        self.store.upsert_schedule("A", 0)

    def test_pause_stops_next_character(self):
        self.state["characters"].append({"characterId": "B"})
        self.store.save_state(self.state)
        self.store.upsert_schedule("B", 0)
        calls = []

        def model(*args):
            calls.append(True)
            self.store.pause()
            return SEND

        HeartbeatEngine(self.store, llm_caller=model).tick(now_ms=NOW)
        self.assertEqual(len(calls), 1)
        self.assertEqual(self.store.pull_undelivered(), [])

    def test_pause_during_context(self):
        self.state["characters"][0]["world"] = {
            "mode": "real", "userZone": "Asia/Shanghai", "characterZone": "Europe/London",
            "user": {"name": "A", "lat": 34, "lon": 108},
            "character": {"name": "B", "lat": 51, "lon": 0},
        }
        self.store.save_state(self.state)
        with patch("safehouse_cloud.engine.world_prompt", side_effect=lambda *a: self.store.pause() or ""), \
             patch("safehouse_cloud.engine.call_openai_compatible") as model:
            engine = HeartbeatEngine(self.store, llm_caller=model)
            self.assertEqual(engine.tick(now_ms=NOW), [])
            model.assert_not_called()

    def test_send_requires_boolean_true(self):
        for value in ("false", "true", 1, False, None):
            engine = HeartbeatEngine(self.store, llm_caller=lambda *args: dict(SEND, send=value))
            self.assertEqual(engine.tick(force=True, now_ms=NOW)[0]["status"], "skipped")
        self.assertEqual(self.store.pull_undelivered(), [])

    def test_notification_failure_and_restart(self):
        def fail(message):
            raise RuntimeError("offline")

        engine = HeartbeatEngine(self.store, llm_caller=lambda *args: SEND, on_new_message=fail)
        with self.assertLogs(level="WARNING"):
            engine.tick(now_ms=NOW)
        reopened = CloudStore(self.store.db_path)
        self.assertEqual(HeartbeatEngine(reopened, llm_caller=lambda *args: SEND).tick(now_ms=NOW), [])
        self.assertEqual(reopened.get_schedule("A")["daily_count"], 1)
        self.assertEqual([m["content"] for m in reopened.pull_undelivered()], SEND["messages"])

    def test_competing_round_has_only_one_winner(self):
        def competing_model(*args):
            other = HeartbeatEngine(CloudStore(self.store.db_path), llm_caller=lambda *a: SEND)
            other.tick(now_ms=NOW)
            return SEND

        engine = HeartbeatEngine(self.store, llm_caller=competing_model)
        self.assertEqual(engine.tick(now_ms=NOW), [])
        self.assertEqual(len(self.store.pull_undelivered()), 2)

    def test_schedule_failure_rolls_back_messages(self):
        with sqlite3.connect(self.store.db_path) as db:
            db.execute("""CREATE TRIGGER fail BEFORE UPDATE ON character_schedule
                          BEGIN SELECT RAISE(ABORT, 'test'); END""")
        pushed = []
        engine = HeartbeatEngine(self.store, llm_caller=lambda *args: SEND, on_new_message=pushed.append)
        with self.assertRaises(sqlite3.IntegrityError):
            engine.tick(now_ms=NOW)
        self.assertEqual(pushed, [])
        self.assertEqual(self.store.pull_undelivered(), [])
        self.assertEqual(self.store.get_schedule("A")["next_wake_ms"], 0)

    def test_overlap_does_not_call_model_twice(self):
        calls = []
        def model(*args):
            calls.append(True)
            if len(calls) == 1:
                engine.tick(now_ms=NOW)
            return SEND

        engine = HeartbeatEngine(self.store, llm_caller=model)
        engine.tick(now_ms=NOW)
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(self.store.pull_undelivered()), 2)

    def test_stop_while_model_is_running(self):
        def model(*args):
            engine.stop()
            return SEND

        engine = HeartbeatEngine(self.store, llm_caller=model)
        engine.tick(now_ms=NOW)
        self.assertEqual(self.store.pull_undelivered(), [])

    def test_dnd_starts_during_model_call(self):
        self.state["bgConfig"].update(deviceZone="UTC", dndEnabled=True,
                                      dndStart="23:30", dndEnd="07:00")
        self.store.save_state(self.state)
        clock = [23 * 3600 + 29 * 60 + 59]
        def model(*args):
            clock[0] += 2
            return SEND

        with patch("safehouse_cloud.engine.time.time", side_effect=lambda: clock[0]):
            HeartbeatEngine(self.store, llm_caller=model).tick()
        self.assertGreater(clock[0], 23 * 3600 + 30 * 60)
        self.assertEqual(self.store.pull_undelivered(), [])

    def test_midnight_uses_delivery_day(self):
        self.state["bgConfig"]["deviceZone"] = "UTC"
        self.store.save_state(self.state)
        self.store.upsert_schedule("A", 0, daily_date="1970-01-01", daily_count=2)
        clock = [86399]
        def model(*args):
            clock[0] += 2
            return SEND

        with patch("safehouse_cloud.engine.time.time", side_effect=lambda: clock[0]):
            HeartbeatEngine(self.store, llm_caller=model).tick()
        row = self.store.get_schedule("A")
        self.assertEqual((row["daily_date"], row["daily_count"]), ("1970-01-02", 1))
        self.assertEqual(row["last_sent_ms"], 86401000)
