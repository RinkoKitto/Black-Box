"""Synthetic clock, cloud upgrade, state isolation and offline weather tests."""
from datetime import datetime, timezone
from http.client import HTTPConnection
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from safehouse_cloud.engine import HeartbeatEngine
from safehouse_cloud.server import create_server
from safehouse_cloud.store import CloudStore
from safehouse_cloud.world import WeatherCache, fetch_weather, normalize_world, world_prompt


def epoch(iso):
    return int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)


MAPPING = {
    "mode": "real", "userZone": "Asia/Shanghai", "characterZone": "Europe/London",
    "user": {"name": "海岛", "lat": 34.26, "lon": 108.93},
    "character": {"name": "小屋", "lat": 51.51, "lon": -0.13},
}


class WorldTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "cloud.sqlite"

    def test_old_schema_upgrade_keeps_outbox_and_receipts(self):
        db = sqlite3.connect(self.db)
        db.executescript("""
            CREATE TABLE outbox_messages (
                id TEXT PRIMARY KEY, character_id TEXT, character_name TEXT, content TEXT,
                created_at_iso TEXT, created_at_ms INTEGER, delivered INTEGER
            );
            INSERT INTO outbox_messages VALUES ('a','C','Test','hello','2001-01-01T00:00:00Z',1,0);
            INSERT INTO outbox_messages VALUES ('b','C','Test','bye','2001-01-01T00:00:01Z',2,1);
        """)
        db.close()
        store = CloudStore(self.db)
        self.assertEqual([m["id"] for m in store.pull_undelivered()], ["a"])
        self.assertFalse(store.pull_undelivered()[0]["toolFollowup"])
        self.assertEqual(CloudStore(self.db).pull_undelivered()[0]["id"], "a")
        self.assertEqual(store.ack_messages(["a", "a"]), 1)
        self.assertEqual(store.ack_messages(["a"]), 0)
        self.assertEqual(store.pull_undelivered(), [])

    def test_virtual_time_isolated_from_dnd_and_message_timestamps(self):
        store = CloudStore(self.db)
        real = epoch("2026-01-01T17:15:00")
        virtual = epoch("2026-07-01T10:15:00")
        store.save_state({
            "bgConfig": {"enabled": True, "dndEnabled": True, "dndStart": "23:30", "dndEnd": "07:00"},
            "characters": [{"characterId": "A", "world": dict(MAPPING, mode="custom", fixedAtMs=virtual),
                            "languagePrompt": "角色原文用法语"}],
        })
        calls = []
        engine = HeartbeatEngine(store, llm_caller=lambda _, s, p: calls.append(p) or {
            "send": True, "messages": ["[贴纸:blocked]", "bonjour [CHAT_EMOJI:😊]"],
        })
        engine.weather = WeatherCache(lambda *_: "5°C，阴")
        self.assertEqual(engine.tick(now_ms=real), [])
        self.assertFalse(calls)
        messages = engine.tick(force=True, now_ms=real)[0]["messages"]
        self.assertEqual([m["content"] for m in messages], ["bonjour"])
        self.assertEqual(messages[0]["createdAtMs"], real)
        self.assertIn("2026-07-01 11:15 Europe/London", calls[0])
        self.assertIn("角色原文用法语", calls[0])
        self.assertNotIn("2026-01", calls[0])

    def test_authenticated_world_patch_and_isolation(self):
        server, store, engine, _ = create_server("127.0.0.1", 0, db_path=self.db, token="local", start_heartbeat=False)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        client = HTTPConnection("127.0.0.1", server.server_port, timeout=4)
        self.addCleanup(client.close)

        def send(path, body=None, auth=True):
            client.request("GET" if body is None else "POST", path, body=json.dumps(body) if body is not None else None,
                           headers={"Authorization": "Bearer local"} if auth else {})
            response = client.getresponse()
            return response.status, json.loads(response.read())

        with engine._tick_lock:
            self.assertEqual(send("/trigger/once", {}), (409, {"ok": False, "error": "heartbeat_busy"}))
        self.assertIn("world-v1", send("/health")[1]["capabilities"])
        self.assertEqual(send("/sync/world", {}, False)[0], 401)
        store.save_state({"api": {"apiKey": "fixture"}, "characters": []})
        body = {"characters": [{"characterId": "A"}, {"characterId": "B", "world": MAPPING}]}
        self.assertEqual(send("/sync/state", body)[0], 200)
        change = {"characterId": "A", "world": dict(MAPPING, mode="off", extra="not-saved"), "languagePrompt": "角色原文用法语"}
        self.assertEqual(send("/sync/world", change)[0], 200)
        self.assertEqual(send("/sync/world", {**change, "characterId": "absent"})[0], 409)
        self.assertEqual(send("/sync/world", {**change, "world": dict(MAPPING, userZone="unknown")})[0], 400)
        saved = CloudStore(self.db).load_state()
        self.assertEqual(saved["api"]["apiKey"], "fixture")
        self.assertEqual(saved["characters"][0]["world"], dict(MAPPING, mode="off"))
        self.assertEqual(saved["characters"][1]["world"], MAPPING)
        self.assertEqual(saved["characters"][0]["languagePrompt"], "角色原文用法语")
        self.assertNotIn("languagePrompt", saved["characters"][1])
        self.assertEqual(send("/sync/pause", {"characterId": "B"})[0], 200)
        self.assertEqual([c["characterId"] for c in store.load_state()["characters"]], ["A"])
        self.assertEqual(send("/sync/pause", {})[0], 200)
        paused = store.load_state()
        self.assertFalse(paused["bgConfig"]["enabled"])
        self.assertTrue(all("world" not in char for char in paused["characters"]))
        self.assertEqual(paused["api"], saved["api"])
        for bad in (True, 91, float("nan"), "90"):
            with self.assertRaises(ValueError):
                normalize_world(dict(MAPPING, user={"lat": bad, "lon": 1}))

    def test_weather_ttl_timezone_rollover_and_off(self):
        calls = []
        weather = WeatherCache(lambda lat, lon: calls.append((lat, lon)) or ("4°C，雾" if lat > 50 else "7°C，雨"))
        now = epoch("2026-12-31T17:15:00")
        with patch("safehouse_cloud.world.time.monotonic", return_value=100) as timer:
            text = world_prompt(MAPPING, now, weather)
            self.assertIn("2027-01-01 01:15 Asia/Shanghai", text)
            self.assertIn("2026-12-31 17:15 Europe/London", text)
            self.assertIn("小屋，4°C，雾", text)
            shared = world_prompt(dict(MAPPING, characterZone="Asia/Shanghai"), now, weather)
            self.assertEqual(shared.count("01:15"), 2)
            self.assertIn("小屋，4°C，雾", shared)
            off = world_prompt(dict(MAPPING, mode="off"), now, weather)
            self.assertNotIn("时间", off)
            self.assertIn("海岛，7°C，雨", off)
            self.assertEqual(len(calls), 2)
            timer.return_value = 1301
            world_prompt(MAPPING, now, weather)
            self.assertEqual(len(calls), 4)
            self.assertEqual(world_prompt({"mode": "off"}, now, weather), "")

    def test_concurrent_refreshes_share_one_result(self):
        calls = []
        started, release = threading.Event(), threading.Event()
        def fetch(*args):
            calls.append(args)
            started.set()
            release.wait(1)
            return "9°C，雨"
        weather = WeatherCache(fetch)
        results = []
        threads = [threading.Thread(target=lambda: results.append(weather.get(1, 2))) for _ in range(2)]
        threads[0].start()
        self.assertTrue(started.wait(1))
        threads[1].start()
        release.set()
        for worker in threads:
            worker.join(2)
        self.assertEqual(results, ["9°C，雨"] * 2)
        self.assertEqual(calls, [(1, 2)])

    def test_failed_weather_retries_then_recovers_without_faking_sun(self):
        attempts = []
        def fetch(*args):
            attempts.append(args)
            if len(attempts) <= 2:
                raise TimeoutError()
            return "9°C，雨"
        with patch("safehouse_cloud.world.time.monotonic", return_value=100) as timer:
            weather = WeatherCache(fetch)
            text = world_prompt(dict(MAPPING, character=MAPPING["user"]), 0, weather)
            self.assertIn("天气暂不可用", text)
            self.assertNotIn("晴", text)
            self.assertEqual(len(attempts), 2)
            timer.return_value = 221
            self.assertIn("9°C，雨", world_prompt(dict(MAPPING, character=MAPPING["user"]), 0, weather))
            self.assertEqual(len(attempts), 3)
        with patch("safehouse_cloud.world.urlopen") as opened:
            opened.return_value.__enter__.return_value.read.return_value = b'{"current":{"temperature_2m":null,"weather_code":0}}'
            with self.assertRaises(ValueError):
                fetch_weather(30, 80)
            self.assertEqual(opened.call_args.kwargs["timeout"], 4)
