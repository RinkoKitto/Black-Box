"""Unit tests for Safehouse Cloud (pure synthetic fixtures, no real API calls)."""
from __future__ import annotations

from datetime import datetime
import http.client
import json
import random
import tempfile
import threading
import unittest
from pathlib import Path

from safehouse_cloud.engine import HeartbeatEngine, TZ_SHANGHAI, compute_next_wake_ms, is_in_dnd
from safehouse_cloud.server import create_server
from safehouse_cloud.store import CloudStore


class CloudEngineTests(unittest.TestCase):
    def test_dnd_cross_midnight(self):
        self.assertTrue(is_in_dnd(datetime(2026, 12, 24, 2, 15, tzinfo=TZ_SHANGHAI), True, "23:30", "07:30"))
        self.assertFalse(is_in_dnd(datetime(2026, 12, 24, 14, 0, tzinfo=TZ_SHANGHAI), True, "23:30", "07:30"))
        self.assertFalse(is_in_dnd(datetime(2026, 12, 24, 2, 15, tzinfo=TZ_SHANGHAI), False, "23:30", "07:30"))

    def test_randomized_jitter_bounds(self):
        rng = random.Random(42)
        now = 1_700_000_000_000
        # 5 hours medium -> 300 min -> [180 min, 420 min]
        for _ in range(20):
            nxt = compute_next_wake_ms(now, 5, "hours", "medium", rng=rng)
            delta_min = (nxt - now) / 60_000
            self.assertGreaterEqual(delta_min, 180.0)
            self.assertLessEqual(delta_min, 420.0)

    def test_realistic_send_and_skip_and_timestamp(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = CloudStore(Path(tmp) / "cloud.sqlite")
            store.save_state({
                "bgConfig": {"enabled": True, "intervalValue": 1, "intervalUnit": "hours", "dndEnabled": False},
                "api": {"baseUrl": "http://mock", "apiKey": "k", "model": "m"},
                "characters": [{
                    "characterId": "char_keith",
                    "name": "Keith",
                    "persona": "Accountant",
                    "frequency": "medium",
                    "realisticMode": True,
                    "restraint": "normal",
                    "proactivityOffset": 0,
                    "limitCountEnabled": True,
                    "maxProactiveCount": 1,
                    "recentMessages": [],
                }],
            })

            pushed = []
            # 1) 模型决定不打扰（skip）
            engine_skip = HeartbeatEngine(
                store,
                on_new_message=pushed.append,
                llm_caller=lambda _a, _s, _u: {"send": False, "messages": []},
            )
            r1 = engine_skip.tick(force=True, now_ms=1_798_060_000_000)
            self.assertEqual(r1[0]["status"], "skipped")
            self.assertEqual(len(pushed), 0)

            # 2) 模型决定半夜发 2 条消息，精确保留原时间戳并实时推送
            fixed_ms = 1_798_063_600_000
            engine_send = HeartbeatEngine(
                store,
                on_new_message=pushed.append,
                llm_caller=lambda _a, _s, _u: {"send": True, "toolFollowup": True, "messages": ["睡了吗？", "刚核对完一份表格。"]},
            )
            r2 = engine_send.tick(force=True, now_ms=fixed_ms)
            self.assertEqual(r2[0]["status"], "sent")
            self.assertEqual(len(pushed), 2)
            self.assertEqual([m["toolFollowup"] for m in pushed], [False, True])
            self.assertEqual([m["toolFollowup"] for m in store.pull_undelivered()], [False, True])
            self.assertEqual(pushed[0]["createdAtMs"], fixed_ms)
            self.assertEqual(pushed[1]["createdAtMs"], fixed_ms + 1200)

            # 3) 拉取一次后不再重复返回
            pulled = store.pull_undelivered(mark_delivered=True)
            self.assertEqual(len(pulled), 2)
            self.assertEqual(pulled[0]["content"], "睡了吗？")
            self.assertEqual(store.pull_undelivered(mark_delivered=True), [])


class CloudHTTPTests(unittest.TestCase):
    def test_http_auth_sync_and_pull(self):
        with tempfile.TemporaryDirectory() as tmp:
            server, store, _engine, _broker = create_server(
                "127.0.0.1", 0, db_path=Path(tmp) / "http.sqlite", token="secret-test-token", start_heartbeat=False
            )
            port = server.server_address[1]
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                # /health 无需鉴权
                conn.request("GET", "/health")
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                resp.read()

                # 无凭据访问受保护接口返回 401
                conn.request("GET", "/sync/pull")
                resp = conn.getresponse()
                self.assertEqual(resp.status, 401)
                resp.read()

                # 带正确 Bearer Token 同步配置成功
                headers = {"Authorization": "Bearer secret-test-token", "Content-Type": "application/json"}
                conn.request("POST", "/sync/state", body=json.dumps({"bgConfig": {"enabled": True}}), headers=headers)
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                self.assertTrue(json.loads(resp.read())["ok"])

                # 入队一条消息后拉取（未 ACK 前模拟断网重拉，消息不会丢失）
                msg = store.enqueue_message("c1", "Keith", "早安", created_at_iso="2026-12-24T00:00:00Z", created_at_ms=1_798_070_400_000)
                conn.request("GET", "/sync/pull", headers=headers)
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                data = json.loads(resp.read())
                self.assertEqual(len(data["messages"]), 1)
                self.assertEqual(data["messages"][0]["content"], "早安")

                # 模拟手机落盘前断网，未发 ACK，再次拉取仍可收到同一条消息
                conn.request("GET", "/sync/pull", headers=headers)
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                retry_data = json.loads(resp.read())
                self.assertEqual(len(retry_data["messages"]), 1)
                self.assertEqual(retry_data["messages"][0]["id"], msg["id"])

                # 手机落盘成功后发送 POST /sync/ack，确认送达
                conn.request("POST", "/sync/ack", body=json.dumps({"ids": [msg["id"]]}), headers=headers)
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                ack_data = json.loads(resp.read())
                self.assertTrue(ack_data["ok"])
                self.assertEqual(ack_data["acked"], 1)

                # ACK 之后再次拉取应返回空列表
                conn.request("GET", "/sync/pull", headers=headers)
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                self.assertEqual(json.loads(resp.read())["messages"], [])
                conn.close()
            finally:
                server.shutdown()
                server.server_close()

    def test_save_state_preserves_api_key_when_omitted(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = CloudStore(Path(tmp) / "cloud.db")
            store.save_state({
                "bgConfig": {"enabled": True},
                "api": {"baseUrl": "https://api.example.com", "apiKey": "sk-keep-me", "model": "gpt-4o"},
                "characters": [{"characterId": "simon"}],
            })
            # Subsequent sync omitting apiKey must preserve existing stored api credentials
            store.save_state({
                "bgConfig": {"enabled": True},
                "api": {},
                "characters": [{"characterId": "simon", "recentMessages": [{"role": "user", "content": "hi"}]}],
            })
            loaded = store.load_state()
            self.assertIsNotNone(loaded)
            self.assertEqual(loaded["api"]["apiKey"], "sk-keep-me")
            self.assertEqual(len(loaded["characters"][0]["recentMessages"]), 1)


if __name__ == "__main__":
    unittest.main()
