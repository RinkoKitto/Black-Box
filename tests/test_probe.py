"""Exercise the actual HTTP endpoint on loopback with generated credentials."""
import contextlib
import http.client
import io
import json
import secrets
import threading
import unittest
from unittest.mock import patch

from deploy.haos.blackbox_probe.probe import Probe


class ProbeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.a, cls.b = secrets.token_hex(24), secrets.token_hex(24)
        cls.site = "https://test.invalid"
        cls.app = Probe(("127.0.0.1", 0), dict(
            bearer_a=cls.a, bearer_b=cls.b, origin=cls.site))
        cls.worker = threading.Thread(target=cls.app.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.app.shutdown()
        cls.worker.join()
        cls.app.server_close()

    def setUp(self):
        self.app.fault = "none"
        self.log = io.StringIO()
        capture = contextlib.redirect_stdout(self.log)
        capture.__enter__()
        self.addCleanup(capture.__exit__, None, None, None)

    def send(self, method="tools/list", params=None, *, verb="POST", auth=None,
             origin=None, body=None, notify=False, path="/mcp"):
        req = {"jsonrpc": "2.0", "method": method, "params": params or {}}
        if not notify:
            req["id"] = 19
        headers = {"Content-Type": "application/json"}
        if auth != "":
            headers["Authorization"] = "Bearer " + (auth or self.a)
        if origin:
            headers["Origin"] = origin
        conn = http.client.HTTPConnection(*self.app.server_address, timeout=3)
        try:
            conn.request(verb, path, body if body is not None else json.dumps(req), headers)
            resp = conn.getresponse()
            self.headers = resp.headers
            data = resp.read()
            return resp.status, json.loads(data) if data else None
        finally:
            conn.close()

    def call(self, name, args=None, **kwargs):
        return self.send("tools/call", {"name": name, "arguments": args or {}}, **kwargs)

    def test_auth_cors(self):
        self.assertEqual(self.send(auth="")[0], 401)
        self.assertEqual(self.send(auth="invalid")[0], 401)
        self.assertEqual(self.send(origin="null")[0], 403)
        self.assertEqual(self.send(origin=self.site + ".other")[0], 403)
        self.assertEqual(self.send(verb="OPTIONS", origin=self.site, auth="")[0], 204)
        self.assertEqual(self.headers["Access-Control-Allow-Origin"], self.site)
        self.assertEqual(self.send(verb="GET")[0], 405)
        self.assertEqual(self.send(path="/mcp?private")[0], 404)
        self.assertNotIn("invalid", self.log.getvalue())
        self.assertIn("origin_denied", self.log.getvalue())
        self.assertIn("auth_denied", self.log.getvalue())

    def test_handshake(self):
        status, reply = self.send("initialize", {"protocolVersion": "2025-06-18"})
        self.assertEqual((status, reply["id"]), (200, 19))
        self.assertEqual(reply["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual(self.send("notifications/initialized", notify=True), (202, None))
        self.assertEqual(self.send("ping")[1]["result"], {})
        tools = self.send()[1]["result"]["tools"]
        self.assertEqual([x["name"] for x in tools], [
            "search_memory", "read_memory", "record_memory", "probe_raw", "probe_summary"])

    def test_isolation(self):
        for key_value, own, other in ((self.a, "A", "B"), (self.b, "B", "A")):
            result = self.call("search_memory", {"_actor": other}, auth=key_value)[1]["result"]
            self.assertIn("paper-" + own, str(result))
            self.assertNotIn("paper-" + other, str(result))
            for letter in [own, other]:
                result = self.call("read_memory", {"id": "paper-" + letter}, auth=key_value)[1]["result"]
                self.assertEqual(result["isError"], letter == other)

    def test_no_payload(self):
        sample = {"_actor": {"id": "fake-owl"}, "messages": [
            {"id": 77, "sender": "fake-owl", "timestamp": 1700000000, "text": "Blue纸灯"},
            {"id": 77, "timestamp": 1700000000000, "text": "Green纸灯", "quote": "lost"}],
            "fake-private-field": "do-not-print"}
        for n in ("probe_raw", "probe_raw", "probe_summary", "record_memory"):
            reply = self.call(n, sample)[1]
            self.assertIn("not saved", str(reply))
            self.assertNotIn("Blue", str(reply))
        self.call("fake-unknown-tool")
        log = self.log.getvalue()
        for value in (self.a, "fake-", "Blue", "Green", "1700000000", "do-not-print", "lost"):
            self.assertNotIn(value, log)
        rows = list(map(json.loads, log.splitlines()))
        self.assertEqual(rows[0]["call_tag"], rows[1]["call_tag"])
        self.assertEqual(rows[0]["shape"]["arguments"]["_actor"], {"id": "string"})
        messages = rows[0]["shape"]["arguments"]["messages"]
        self.assertEqual([m["timestamp"] for m in messages], ["integer:10digits", "integer:13digits"])
        self.assertEqual(rows[-1]["tool"], "unknown")

    def test_candidate(self):
        self.assertEqual(self.call("store_raw_messages")[1]["error"]["code"], -32602)
        self.call("search_memory", {"n_results": 5, "limit": "hidden"})
        unknown, recall = map(json.loads, self.log.getvalue().splitlines())
        self.assertFalse(unknown["registered"])
        self.assertEqual(unknown["tool"], "store_raw_messages")
        self.assertEqual(recall["count_fields"], {"n_results": 5})

    def test_faults(self):
        self.app.fault = "unavailable"
        self.assertEqual(self.call("probe_raw")[0], 503)
        self.app.fault = "empty"
        self.assertEqual(self.call("search_memory")[1]["result"]["content"][0]["text"], "")
        self.app.fault = "delay"
        with patch("deploy.haos.blackbox_probe.probe.time.sleep") as sleep:
            self.call("probe_summary")
            sleep.assert_called_once_with(35)

    def test_invalid(self):
        self.assertEqual(self.send(body=b"{")[1]["error"]["code"], -32700)
        self.assertEqual(self.send(body=b"x" * 262145)[0], 413)
        self.assertEqual(self.call("unknown")[1]["error"]["code"], -32602)
        self.assertEqual(self.send("other")[1]["error"]["code"], -32601)
        for first, second in (("", ""), (self.a, self.a)):
            with self.assertRaises(ValueError):
                Probe(("127.0.0.1", 0), dict(bearer_a=first, bearer_b=second))
