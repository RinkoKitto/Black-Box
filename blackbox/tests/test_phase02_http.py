"""Phase 02. Run with python phase02.py. No external requests or saved credentials."""
import http.client
import json
import multiprocessing as mp
import runpy
import secrets
import sqlite3
import tempfile
import time
import threading
import unittest
from contextlib import closing, contextmanager
from pathlib import Path

from blackbox.server import Server
from blackbox.core import Store

VERSION = "2025-03-26"
TEXT = "虚构-蓝鲸灯塔 %_ 🐋\n  完整原文  "
STAMP = 1750000000000


class Client:
    endpoint = "/mcp"

    def __init__(self, port, credential, host="127.0.0.1"):
        self.host, self.port, self.credential = host, port, credential
        self.seq = 0

    def rpc(self, method, params, status=200):
        self.seq += 1
        packet = dict(jsonrpc="2.0", method=method, params=params)
        if status != 202:
            packet["id"] = self.seq
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                   "MCP-Protocol-Version": VERSION}
        if self.credential:
            headers["Authorization"] = "Bearer " + self.credential
        with closing(http.client.HTTPConnection(self.host, self.port, timeout=5)) as conn:
            conn.request("POST", self.endpoint, json.dumps(packet), headers)
            res = conn.getresponse()
            data = res.read()
            if res.status != status:
                raise AssertionError(f"HTTP {res.status}, expected {status}")
            if status != 200:
                return
            reply = json.loads(data)
            if reply["jsonrpc"] != "2.0" or reply["id"] != self.seq:
                raise AssertionError("invalid RPC envelope")
            return reply

    def initialize(self):
        info = self.rpc("initialize", dict(protocolVersion=VERSION, capabilities={},
                        clientInfo=dict(name="phase02", version="1")))["result"]
        if info["protocolVersion"] != VERSION or "tools" not in info["capabilities"]:
            raise AssertionError("negotiation failed")
        self.rpc("notifications/initialized", {}, 202)
        return info["serverInfo"]["version"]

    def call(self, name, denied=False, **args):
        response = self.rpc("tools/call", dict(name=name, arguments=args))
        if denied:
            if response.get("result", {}).get("isError") is not True:
                raise AssertionError("expected denial")
            return
        if response["result"]["isError"]:
            raise ValueError(response["result"]["content"][0]["text"])
        return response["result"]["content"][0]["text"]

    def record(self, text=TEXT):
        return json.loads(self.call("record_memory", text=text))["id"]

    def ingest(self, stamp=STAMP, source="mock", **extra):
        msg = dict(role="user", content=TEXT, timestamp=stamp, **extra)
        return json.loads(self.call("ingest_raw", messages=[msg], source=source))["inserted"]


def connected(port, identities):
    clients = [Client(port, item["token"]) for item in identities]
    for client in clients:
        client.version = client.initialize()
    return clients


@contextmanager
def loopback(path, identities):
    with Server(("127.0.0.1", 0), path, identities) as service:
        worker = threading.Thread(target=service.serve_forever, args=(0.01,))
        worker.start()
        try:
            yield service
        finally:
            service.shutdown()
            worker.join()


def serve(pipe, path, identities):
    with Server(("127.0.0.1", 0), path, identities) as service:
        pipe.send(service.server_port)
        service.serve_forever()


@contextmanager
def running(path):
    addon = Path(__file__).resolve().parents[1] / "deploy/haos/blackbox_memory/run.py"
    fields = ("actor_token", "raw_token", "test_character_actor", "test_character_raw",
              "test_tenant_actor", "test_tenant_raw")
    config = dict(tenant="T", character="A", test_character="B", test_tenant="U")
    config.update({field: secrets.token_urlsafe(32) for field in fields})
    identities = runpy.run_path(str(addon))["bindings"](config)
    rx, tx = mp.Pipe(False)
    proc = mp.Process(target=serve, args=(tx, path, identities))
    proc.start()
    tx.close()
    try:
        if not rx.poll(10):
            raise TimeoutError("startup")
        port = rx.recv()
        yield connected(port, identities)
    finally:
        rx.close()
        proc.terminate()
        proc.join(5)
        if proc.is_alive():
            proc.kill()
            proc.join()
        proc.close()


def snapshot(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("pragma integrity_check").fetchall() != [("ok",)] or db.execute("pragma foreign_key_check").fetchall():
            raise AssertionError("database integrity")
        return {table: db.execute(f"select * from {table} order by rowid").fetchall()
                for table in ("batches", "messages", "memories", "memory_versions")}


class Acceptance(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "source.sqlite"

    def test_scoped_diagnostics(self):
        def counts(client):
            return client.rpc("blackbox/diagnostics", {})["result"]

        with running(self.path) as (actor, _, _, raw, other, _):
            raw.endpoint = "/raw/mcp"
            Client(actor.port, None).rpc("blackbox/diagnostics", {}, 401)
            self.assertEqual(counts(raw), {})
            raw.rpc("tools/list", {})
            raw.call("search_memory", query=TEXT, denied=True)
            raw.call("ingest_raw", messages=[], denied=True)
            raw.call("ingest_raw", messages=[dict(role="user", content=TEXT, timestamp=str(STAMP))], denied=True)
            raw.call(TEXT, denied=True)
            raw.ingest(id="sample")
            raw.ingest(id="sample")
            actor.call("search_memory", query="absent")
            actor.record()
            actor.call("search_memory", query=TEXT)
            self.assertEqual(counts(actor), {"hit": 1, "empty": 1})
            self.assertEqual(counts(other), {})
            self.assertEqual(counts(raw), {"listed": 1, "denied": 2, "invalid": 2,
                                           "ingest_raw.messages": 1, "ingest_raw.timestamp_string": 1,
                                           "search_memory.permission": 1, "other.permission": 1,
                                           "added": 1, "no_new_rows": 1})
        with running(self.path) as clients:
            self.assertEqual(counts(clients[3]), {})

    def test_timestamp_type_diagnostics_whitelist(self):
        def counts(client):
            return client.rpc("blackbox/diagnostics", {})["result"]

        with running(self.path) as (_, _, _, raw, *_):
            raw.endpoint = "/raw/mcp"
            valid = dict(role="user", content=TEXT, timestamp=STAMP)
            cases = [
                ([dict(role="user", content=TEXT)], "missing", False),
                ([dict(role="user", content=TEXT, timestamp=True)], "bool", False),
                ([dict(role="user", content=TEXT, timestamp=1750000000000.0)], "float_int", False),
                ([dict(role="user", content=TEXT, timestamp=1750000000000.5)], "float_frac", False),
                ([dict(role="user", content=TEXT, timestamp=[STAMP])], "container", False),
                ([dict(role="user", content=TEXT, timestamp={"ms": STAMP})], "container", False),
                ([valid, dict(role="user", content=TEXT)], "missing", True),
                ([dict(role="user", content=TEXT), dict(role="user", content=TEXT, timestamp=True)], "mixed", False),
                ([valid, dict(role="user", content=TEXT, timestamp=1750000000000.0),
                  dict(role="user", content=TEXT, timestamp=True)], "mixed", True),
            ]
            before = snapshot(self.path)
            for msgs, _, _ in cases:
                raw.call("ingest_raw", messages=msgs, denied=True)
            self.assertEqual(snapshot(self.path), before)
            diag = counts(raw)
            self.assertEqual(diag, {
                "invalid": len(cases),
                "ingest_raw.timestamp_type": len(cases),
                "ingest_raw.timestamp_type.missing": 2,
                "ingest_raw.timestamp_type.bool": 1,
                "ingest_raw.timestamp_type.float_int": 1,
                "ingest_raw.timestamp_type.float_frac": 1,
                "ingest_raw.timestamp_type.container": 2,
                "ingest_raw.timestamp_type.mixed": 2,
                "ingest_raw.timestamp_type.partial": 2,
            })

    def test_undated_null_timestamp_mixed_batch(self):
        def counts(client):
            return client.rpc("blackbox/diagnostics", {})["result"]

        with running(self.path) as (_, _, _, raw, *_):
            raw.endpoint = "/raw/mcp"
            batch = [
                dict(role="system", content="开场白无时间", timestamp=None),
                dict(role="user", content="蓝莓站台长椅有绿色雨伞", timestamp=STAMP),
                dict(role="assistant", content="记住了", timestamp=STAMP + 1000),
                dict(role="user", content="无时间补充", timestamp=None),
            ]
            first = json.loads(raw.call("ingest_raw", messages=batch))
            self.assertEqual((first["inserted"], first["undated"], first["undated_inserted"], first["duplicate"]),
                             (2, 2, 2, False))
            second = json.loads(raw.call("ingest_raw", messages=batch))
            self.assertEqual((second["inserted"], second["undated"], second["undated_inserted"], second["duplicate"]),
                             (0, 2, 0, True))
            with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True)) as db:
                dated = db.execute("SELECT role,content,timestamp_ms FROM messages WHERE fingerprint NOT IN (SELECT fingerprint FROM undated_messages) ORDER BY id").fetchall()
                undated = db.execute("SELECT role,content FROM undated_messages ORDER BY id").fetchall()
            self.assertEqual(dated, [("user", "蓝莓站台长椅有绿色雨伞", STAMP), ("assistant", "记住了", STAMP + 1000)])
            self.assertEqual(undated, [("system", "开场白无时间"), ("user", "无时间补充")])
            self.assertEqual(counts(raw), {
                "added": 1,
                "no_new_rows": 1,
                "ingest_raw.undated_batches": 2,
                "ingest_raw.undated_rows": 4,
                "ingest_raw.undated_inserted": 2,
                "ingest_raw.undated_role.system": 2,
                "ingest_raw.undated_role.user": 2,
            })

    def test_01_protocol(self):
        with running(self.path) as (a, *others):
            for credential in (None, secrets.token_urlsafe(32)):
                Client(a.port, credential).rpc("initialize", {}, 401)
            tools = a.rpc("tools/list", {})["result"]["tools"]
            self.assertEqual({t["name"] for t in tools}, {"record_memory", "search_memory", "read_memory"})
            raw = others[2]
            for endpoint in ("/mcp", "/raw/mcp"):
                raw.endpoint = endpoint
                self.assertEqual(raw.initialize(), a.version)
                listing = raw.rpc("tools/list", {})["result"]["tools"]
                self.assertEqual([t["name"] for t in listing], ["ingest_raw", "import_bundle", "export_bundle"])
                raw.call("search_memory", query="test", denied=True)
            self.assertEqual(raw.ingest(), 1)
            wrong = Client(a.port, a.credential)
            wrong.endpoint = "/raw/mcp"
            wrong.rpc("tools/list", {}, 403)
            wrong.credential = None
            wrong.rpc("tools/list", {}, 401)
            wrong.endpoint = "/raw/mcp-extra"
            wrong.rpc("tools/list", {}, 404)
            self.assertEqual(a.call("search_memory", query="虚构"), "")
            manifest = Path(__file__).resolve().parents[1] / "deploy/haos/blackbox_memory" / "config.yaml"
            self.assertIn(f'version: "{a.version}"', manifest.read_text(encoding="utf8").splitlines())
            print("initialize", a.version, "tools", len(tools), "auth 401/401")

    def test_02_write_and_04_restart(self):
        with running(self.path) as (a, *_):
            start = time.time_ns() // 1000000
            mid = a.record()
            self.verify(a, mid)
            row, = snapshot(self.path)["memories"]
            self.assertEqual((mid, *row[1:4]), (f"mem-{row[0]}", "T", "A", TEXT))
            self.assertTrue(start <= row[4] <= time.time_ns() // 1000000)
        with running(self.path) as (a, *_):
            self.verify(a, mid)
            print("process restart", mid, "created_ms", row[4], "exact match")

    def verify(self, a, mid):
        self.assertEqual(a.call("search_memory", query="蓝鲸"), mid + " " + TEXT)
        self.assertEqual(a.call("read_memory", id=mid, _actor={"characterId": "A"}), TEXT)

    def test_03_dedup(self):
        with running(self.path) as (_, b, u, a, raw_b, raw_u):
            self.assertEqual([a.ingest(), a.ingest(), a.ingest(), a.ingest(STAMP+1),
                              a.ingest(source="other"), raw_b.ingest(), raw_u.ingest()], [1,0,0,1,1,1,1])
            rows = snapshot(self.path)["messages"]
            self.assertEqual(len(rows), 5)
            self.assertEqual(rows[0][5:9], ("user", TEXT, STAMP, "mock"))

    def test_03_partial_replay_after_restart(self):
        messages = [dict(role="user", content=TEXT, timestamp=STAMP+i) for i in range(3)]
        with running(self.path) as (_, _, _, raw, *_):
            raw.call("ingest_raw", messages=messages[:2])
        with running(self.path) as (_, _, _, raw, *_):
            raw.call("ingest_raw", messages=messages[1:])
            raw.call("ingest_raw", messages=messages[::-1])
            raw.call("ingest_raw", messages=messages[:2])
            rows = snapshot(self.path)["messages"]
            self.assertEqual(sorted(row[7] for row in rows), [STAMP, STAMP+1, STAMP+2])

    def test_03_rolling_uploads_after_failed_first_batch(self):
        # Two hypothetical traces fit the same overlap counts against the first
        # batch. Only one resends all original rows. No phone content is used.
        messages = [dict(role="user", content=TEXT, timestamp=STAMP+i) for i in range(33)]
        first = messages[:31]
        with running(self.path) as (_, _, _, raw, *_):
            for source, second, missing in [
                ("sliding", messages[2:32], {STAMP}),
                ("recovered", [messages[0]] + messages[3:32], set()),
            ]:
                windows = [messages[1:31], second, messages[3:33]]
                initial = {m["timestamp"] for m in first}
                for rows, expected in zip(windows, (30, 29, 28)):
                    self.assertEqual(len(rows), 30)
                    self.assertEqual(len(initial.intersection(m["timestamp"] for m in rows)), expected)
                    raw.call("ingest_raw", source=source, messages=rows)

                def stamps():
                    return [r[7] for r in snapshot(self.path)["messages"] if r[8] == source]

                expected_all = {m["timestamp"] for m in messages}
                self.assertCountEqual(stamps(), expected_all - missing)
                raw.call("ingest_raw", source=source, messages=first)
                raw.call("ingest_raw", source=source, messages=first)
                self.assertCountEqual(stamps(), expected_all)

    def test_03_same_repeats_with_and_without_prior_archive(self):
        # The uncovered row is placed first for this fixture only. Its real
        # position and whether it was already archived are unknown.
        rows = [dict(role="user", content=TEXT, timestamp=STAMP+i) for i in range(33)]
        with running(self.path) as (_, _, _, raw, *_):
            for source, seed in (("accepted", rows[:31]), ("prior", rows[:1]), ("cold", [])):
                if seed:
                    raw.call("ingest_raw", source=source, messages=seed)
                for start in (1, 2, 3):
                    raw.call("ingest_raw", source=source, messages=rows[start:start+30])
        with running(self.path) as (_, _, _, raw, *_):
            for source in ("accepted", "prior", "cold"):
                saved = [r[7] for r in snapshot(self.path)["messages"] if r[8] == source]
                self.assertCountEqual(saved, range(STAMP + int(source == "cold"), STAMP+33))
                raw.call("ingest_raw", source=source, messages=rows[:31])
                fixed = [r[7] for r in snapshot(self.path)["messages"] if r[8] == source]
                self.assertCountEqual(fixed, range(STAMP, STAMP+33))

    def test_03_continuous_full_replay_after_503(self):
        # Synthetic chronology consistent with the counts, not captured phone data.
        rows = [dict(role="user", content=TEXT, timestamp=STAMP+i) for i in range(37)]

        def check(size):
            saved = snapshot(self.path)["messages"]
            self.assertCountEqual([r[7] for r in saved], range(STAMP, STAMP+size))

        with running(self.path) as (_, _, _, raw, *_):
            raw.call("ingest_raw", messages=rows[:31])
            for start in (1, 2, 3, 4):
                raw.call("ingest_raw", messages=rows[start:start+30])
            check(34)
            # B's failed request never reaches storage. The next batch covers it.
            failed = rows[5:35]
            self.assertEqual(sum(r["timestamp"] < STAMP+34 for r in failed), 29)
            raw.call("ingest_raw", messages=failed)
            check(35)
            for start in (6, 7):
                raw.call("ingest_raw", messages=rows[start:start+30])
            check(37)
        with running(self.path) as (_, _, _, raw, *_):
            check(37)
            raw.call("ingest_raw", messages=failed[::-1])
            check(37)

    def test_03_invalid_tail_is_atomic(self):
        with running(self.path) as (_, _, _, raw, *_):
            first = dict(role="user", content=TEXT, timestamp=STAMP)
            before = snapshot(self.path)
            raw.call("ingest_raw", denied=True, messages=[first, dict(first, timestamp=True)])
            self.assertEqual(snapshot(self.path), before)
            raw.call("ingest_raw", messages=[first])
            self.assertEqual(len(snapshot(self.path)["messages"]), 1)

    def test_03_timestamp_boundaries(self):
        with running(self.path) as (_, b, u, raw, *rest):
            for stamp in (10**12, 10**13-1):
                self.assertEqual(raw.ingest(stamp), 1)
            for stamp in (10**12-1, 10**13, True, "1750000000000"):
                raw.call("ingest_raw", denied=True,
                         messages=[dict(role="user", content=TEXT, timestamp=stamp)])
            self.assertEqual(len(snapshot(self.path)["messages"]), 2)

    def test_03_explicit_retry_and_unidentified_replay(self):
        msg = dict(role="user", content=TEXT, timestamp=STAMP)
        with running(self.path) as (a, b, u, raw, *_):
            def record(c):
                return c.call("record_memory", text=TEXT, request_id="mock-operation")
            saved = record(a)
            self.assertEqual(len({saved, record(b), record(u)}), 3)
            a.call("record_memory", denied=True, text="changed", request_id="mock-operation")
            self.assertNotEqual(a.record(TEXT), saved)
            first = json.loads(raw.call("ingest_raw", messages=[msg]))
            self.assertEqual(first["inserted"], 1)
        with running(self.path) as (a, b, u, raw, *_):
            self.assertEqual(record(a), saved)
            second = json.loads(raw.call("ingest_raw", messages=[msg]))
            self.assertEqual((second["inserted"], second["ambiguous"]), (0, 1))
            self.assertNotEqual(first["receipt_id"], second["receipt_id"])
            self.assertEqual(first["batch_id"], second["batch_id"])

    def test_03_distinct_synthetic_ids(self):
        with running(self.path) as (_, b, u, raw, *rest):
            self.assertEqual(raw.ingest(id="mock-1"), 1)
            self.assertEqual(raw.ingest(id="mock-2"), 1)
            self.assertEqual(raw.ingest(id="mock-1"), 0)

    def test_07_njj_full_message_and_keyword(self):
        with running(self.path) as (a, b, *_):
            def search(client, query):
                args = dict(query=query, question=query, limit=5, top_k=5, n_results=5)
                return client.rpc("tools/call", dict(name="search_memory", arguments=args))

            marker = "紫杉车站842"
            text = marker + " 的钟停在六点。"
            mid = a.record(text)
            full = search(a, "请查找「" + marker + "」的记忆。")
            self.assertFalse(full["result"]["isError"])
            self.assertEqual(full["result"]["content"][0]["text"], "")
            hit = search(a, marker)["result"]
            self.assertEqual(hit["content"][0]["text"], mid + " " + text)
            self.assertEqual(a.call("read_memory", id=mid), text)
            self.assertEqual(search(b, marker)["result"]["content"][0]["text"], "")
            denied = a.rpc("tools/call", dict(name="search_memory",
                           arguments=dict(query=marker, _actor={"characterId": "B"})))
            self.assertEqual(denied["result"]["content"][0]["text"], "actor mismatch")

    def test_07_sentence_marks_only_on_literal_miss(self):
        with running(self.path) as (a, b, u, *_):
            text = "虚构港口A42的编号是什么？只回复编号，查不到说未知。 编号为 7269"
            mid = a.record(text)
            q = "虚构港口a42的编号是什么，只回复编号，查不到说未知"
            args = dict(query=q, question=q, limit=5, top_k=5, n_results=5)
            self.assertEqual(a.call("search_memory", **args), mid + " " + text)
            for other in (b, u):
                self.assertEqual(other.call("search_memory", **args), "")
            self.assertEqual(a.call("search_memory", query="虚构港口A42 编号"), mid + " " + text)
            for miss in ("虚构港口%_？", "？！", q.replace("编号", "密码")):
                self.assertEqual(a.call("search_memory", query=miss), "")
            literal = a.record(q)
            self.assertEqual(a.call("search_memory", **args), literal + " " + q)
            self.assertEqual(a.call("read_memory", id=mid), text)

    def test_07_auto_and_tool_search_return_same_record(self):
        with running(self.path) as (a, b, *_):
            marker = "紫杉车站842"
            text = marker + "的钟停在六点，站长养了一只白色猫头鹰。"
            mid = a.record(text)
            auto = a.call("search_memory", query=marker, question=marker,
                          limit=5, top_k=5, n_results=5)
            tool = a.call("search_memory", query=marker)
            self.assertEqual(auto, tool)
            found, body = tool.split(" ", 1)
            self.assertEqual((found, body), (mid, text))
            self.assertEqual(a.call("read_memory", id=found), body)
            b.call("read_memory", id=found, denied=True)
            self.assertEqual(len(snapshot(self.path)["memories"]), 1)

    def test_07_new_client_reads_by_id_after_empty_prequery(self):
        with running(self.path) as (writer, other, *_):
            text = "虚构测试：松林小站的钟停在三点。"
            mid = writer.record(text)
            reader = Client(writer.port, writer.credential)
            reader.initialize()
            query = f"请调用 read_memory 读取 {mid} 的原文。"
            result = reader.rpc("tools/call", dict(name="search_memory", arguments=dict(
                query=query, question=query, limit=5, top_k=5, n_results=5)))
            self.assertFalse(result["result"]["isError"])
            self.assertEqual(result["result"]["content"][0]["text"], "")
            self.assertEqual(reader.call("read_memory", id=mid), text)
            other.call("read_memory", id=mid, denied=True)
            self.assertEqual(len(snapshot(self.path)["memories"]), 1)

    def test_05_isolation(self):
        with running(self.path) as (a, b, u, raw, *_):
            clients = (a,b,u)
            ids = [c.record("fixture-" + str(i)) for i,c in enumerate(clients)]
            for i,c in enumerate(clients):
                self.assertEqual(c.call("read_memory", id=ids[i]), f"fixture-{i}")
                self.assertEqual(c.call("search_memory", query="fixture", tenant="U", character="B"),
                                 ids[i] + f" fixture-{i}")
                for j,mid in enumerate(ids):
                    if i != j:
                        c.call("read_memory", denied=True, id=mid, tenant="U", character="B")
            a.call("read_memory", denied=True, id=ids[0], _actor={"characterId":"B"})
            a.call("read_memory", denied=True, id=ids[2], _actor={"characterId":"A", "tenant":"U"})
            raw.call("read_memory", denied=True, id=ids[0])
            a.call("ingest_raw", denied=True, messages=[dict(role="user",content=TEXT,timestamp=STAMP)])

    def test_06_backup(self):
        backup = self.path.with_name("backup.sqlite")
        restored = self.path.with_name("restore.sqlite")
        with running(self.path) as (a,b,u,raw,*_):
            mid = a.record()
            b.record("fixture-b")
            u.record("fixture-u")
            raw.ingest()
            before = snapshot(self.path)
            with closing(Store(self.path)) as store:
                store.backup(backup)
                with backup.open("rb") as stream:
                    self.assertEqual(stream.read(15), b"SQLite format 3")
                with self.assertRaises(FileExistsError):
                    store.backup(backup)
        with closing(Store(backup)) as store:
            store.backup(restored)
        for path in (backup, restored):
            self.assertEqual(snapshot(path), before)
        print("backup/restore", {k:len(v) for k,v in before.items()})
        with running(restored) as (a,b,u,*_):
            self.verify(a, mid)
            for other in (b,u):
                other.call("read_memory", denied=True, id=mid)
                self.assertEqual(other.call("search_memory", query="蓝鲸"), "")
            self.assertEqual(b.call("read_memory", id=b.record("追加")), "追加")
        self.assertEqual(snapshot(self.path), before)
        self.assertEqual(snapshot(backup), before)


class MobileRecall(unittest.TestCase):
    def test_new_only_and_restart(self):
        addon = Path(__file__).resolve().parents[1] / "deploy/haos/blackbox_memory/run.py"
        bindings = runpy.run_path(str(addon))["bindings"]
        config = dict(tenant="T", character="A")
        for field in ("actor_token", "raw_token"):
            config[field] = secrets.token_urlsafe(32)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "phone.db"
            now = int(time.time()*1000)-10000
            query = "青柠码头0785的取件码是什么"
            def send(raw, offset, value):
                rows = [dict(role="user", content="青柠码头0785的取件码是"+value, timestamp=now+offset),
                        dict(role="assistant", content="收到", timestamp=now+offset+1)]
                raw.call("ingest_raw", messages=rows)
            for step, mode in enumerate(("", "A", "A", "B")):
                ids = bindings(dict(config, recent_character=mode))
                with loopback(path, ids) as srv:
                    actor, raw = connected(srv.server_port, ids)
                    if not mode:
                        send(raw, 0, "old")
                    if step == 1:
                        self.assertFalse(actor.call("search_memory", query=query))
                        send(raw, 10, "blue")
                        send(raw, 10, "blue")
                    hit = actor.call("search_memory", query=query, question=query, top_k=5, n_results=5)
                    self.assertEqual(hit.count("blue"), int(mode == "A"))
                    self.assertNotIn("old", hit)
                    raw.call("search_memory", query=query, denied=True)
                    self.assertFalse(actor.call("search_memory", query="是什么"))
                    actor.call("search_memory", query=query, denied=True, _actor={"characterId":"B"})

    def test_separate_batches_and_natural_question_fallback(self):
        addon = Path(__file__).resolve().parents[1] / "deploy/haos/blackbox_memory/run.py"
        bindings = runpy.run_path(str(addon))["bindings"]
        config = dict(tenant="T", character="A", recent_character="A")
        for field in ("actor_token", "raw_token"):
            config[field] = secrets.token_urlsafe(32)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "split.db"
            now = int(time.time() * 1000) - 10000
            ids = bindings(config)
            with loopback(path, ids) as srv:
                actor, raw = connected(srv.server_port, ids)
                # Separate anonymous batches + >300-char assistant reply
                raw.call("ingest_raw", messages=[dict(role="user", content="琥珀灯塔的管理员养了一只戴红围巾的银狐。", timestamp=now)])
                raw.call("ingest_raw", messages=[dict(role="assistant", content="我记住琥珀灯塔的银狐了。" + "细节" * 200, timestamp=now + 500)])
                exact = actor.call("search_memory", query="琥珀灯塔")
                self.assertIn("琥珀灯塔", exact)
                self.assertIn("银狐", exact)
                natural = actor.call("search_memory", query="琥珀灯塔的管理员养了什么？")
                self.assertIn("戴红围巾的银狐", natural)
                self.assertFalse(actor.call("search_memory", query="是什么"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
