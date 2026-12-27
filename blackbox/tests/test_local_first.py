import json
import os
import secrets
import subprocess
import sys
import tempfile
import sqlite3
from datetime import datetime, timezone
from unittest.mock import patch
import threading
import unittest
from contextlib import closing
from pathlib import Path

from blackbox.bundle import transfer
from blackbox.core import Store
from blackbox.embed import Embedder
from blackbox.recent import Recent
from blackbox.server import Server
from test_phase02_http import Client, running


class LocalFirst(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "test.db"

    def test_local_entry(self):
        token = secrets.token_urlsafe(32)
        env = {k: v for k, v in os.environ.items() if not k.startswith("BLACKBOX_")}
        env["BLACKBOX_ACTOR_TOKEN"] = token
        proc = subprocess.Popen([sys.executable, "-B", "-m", "blackbox", "--port", "0",
                                 "--tenant", "T", "--character", "A", "--db", str(self.path)],
                                env=env, stdout=subprocess.PIPE, text=True)
        try:
            client = Client(int(proc.stdout.readline().split()[-1]), token)
            self.assertEqual(client.initialize(), "0.4.4")
            tools = client.rpc("tools/list", {})["result"]["tools"]
            self.assertEqual(len(tools), 3)
            for tool in tools:
                self.assertTrue(tool["inputSchema"]["required"])
                self.assertTrue(all(p.get("description") for p in tool["inputSchema"]["properties"].values()))
        finally:
            proc.terminate()
            proc.wait(5)
            proc.stdout.close()

    def test_protocol_and_identity(self):
        with running(self.path) as (actor, _, _, raw, *_):
            identity = dict(characterId="A", userId="Test")
            actor.call("record_memory", text="绿色灯塔", _actor=identity)
            self.assertIn("绿色灯塔", actor.call("search_memory", query="灯塔", _actor=identity))
            for wrong in ("A", {"characterId": "B"}, None):
                actor.call("search_memory", denied=True, query="灯塔", _actor=wrong)
            for name in ("import_bundle", "export_bundle"):
                actor.call(name, denied=True)
            for method, params, code in [("other", {}, -32601), ("tools/call", {"name": 1}, -32602)]:
                self.assertEqual(actor.rpc(method, params)["error"]["code"], code)
            item = dict(id="a", content="示例", layer="event", versions=[], links=[])
            self.assertEqual(json.loads(raw.call("import_bundle", records=[item]))["added"], 1)
            self.assertEqual(json.loads(raw.call("export_bundle"))["records"], [item])

    def test_backup_1000_resume_versions_and_locked(self):
        with closing(Store(self.path)) as db:
            def put(items):
                return transfer(db, "T", "A", "import_bundle", dict(records=items))
            data = [dict(id=str(i), content="正文" + str(i), layer="fact", versions=[dict(version=1)],
                         links=[], status="active") for i in range(1000)]
            for pos in range(0, 1000, 100):
                page = data[pos:pos+100]
                self.assertEqual(put(page)["added"], 100)
                self.assertEqual(put(page)["skipped"], 100)
            with self.assertRaises(ValueError):
                put(data[:101])
            with self.assertRaises(ValueError):
                put([dict(id="bad", content="字"*70000)])
            with self.assertRaises(ValueError):
                put([dict(id="extra", content="撤销"), {}])
            data[0].update(content="新版", status="locked")
            self.assertEqual(put(data[:1])["updated"], 1)
            conflict = put([dict(data[0], content="不可覆盖")])
            self.assertTrue(conflict["mapping"][0]["locked"])
            self.assertEqual(db.db.execute("SELECT count(*) FROM memory_versions").fetchone()[0], 1001)
            out, cursor = [], 0
            while cursor is not None:
                page = transfer(db, "T", "A", "export_bundle", {"cursor": cursor})
                out.extend(page["records"])
                cursor = page["next_cursor"]
            self.assertEqual(data, out)
            self.assertEqual(transfer(db, "T", "B", "export_bundle", {})["records"], [])

    def test_undated_projection_and_organizer_retry(self):
        with closing(Store(self.path)) as db:
            recent = Recent(db, "T", "A")
            db.ingest("T", "A", {"messages": [dict(role="user", content="琥珀色灯塔", timestamp=None)]})
            self.assertIn("琥珀色灯塔", str(recent.context("琥珀色灯塔", 1)))
            rows, _ = db.fetch_organizer_batch("T","A",batch_size=5)
            mid = rows[0][0]
            db.item_limit = 1
            for _ in range(2):
                run = db.begin_organizer_run("T","A","day",1,1)
                db.commit_organizer_run("T","A",run_id=run,last_message_id=mid,valid_ids={mid},
                    memories=[dict(source_message_id=mid,text="灯塔")] * 2,updates=[],prompt_tokens=2,completion_tokens=1)
            self.assertEqual(db.db.execute("SELECT count(*) FROM memories").fetchone()[0], 1)
            self.assertEqual(db.db.execute("SELECT sum(dropped) FROM organizer_runs").fetchone()[0], 2)
            db.begin_organizer_run("T","A","day",1,1)
            self.assertEqual(db.organizer_daily_usage("T","A","day"), (3,6))
            db.recover_runs()
            self.assertFalse(db.db.execute("SELECT 1 FROM organizer_runs WHERE status='running'").fetchone())

    def test_ingest_can_pass_blocked_query(self):
        entered, resume = threading.Event(), threading.Event()
        class Slow:
            timeout_ms, model = 500, "test"
            def embed_one(self, *args, **kwargs):
                entered.set()
                resume.wait(5)
                return [1,0]
        actor, raw = [dict(token=secrets.token_urlsafe(32), tenant="T",character="A",permission=p)
                      for p in ("actor","raw")]
        with Server(("127.0.0.1",0),self.path,[actor,raw],embedder=Slow()) as srv:
            thread = threading.Thread(target=srv.serve_forever)
            thread.start()
            query = threading.Thread(target=Client(srv.server_port,actor["token"]).call,
                                     args=("search_memory",), kwargs=dict(query="模拟"))
            try:
                query.start()
                self.assertTrue(entered.wait(2))
                self.assertEqual(Client(srv.server_port,raw["token"]).ingest(), 1)
                self.assertTrue(query.is_alive())
            finally:
                resume.set()
                query.join()
                srv.shutdown()
                thread.join()

    def test_v5_upgrade_reindexes_once_and_date_is_local(self):
        with closing(Store(self.path)) as db:
            db.db.executescript("""
                DROP TABLE external_memories;
                DROP INDEX embeddings_recent;
                DROP TRIGGER undated_to_messages;
                ALTER TABLE organizer_runs DROP COLUMN dropped;
                PRAGMA user_version=5;
            """)
            db.ingest("T","A",dict(messages=[dict(role="user",content="无时间旧记录",timestamp=None)]))
            self.assertEqual(db.db.execute("SELECT count(*) FROM messages").fetchone()[0],0)
        for _ in range(2):
            with closing(Store(self.path)) as db:
                self.assertEqual(db.db.execute("SELECT count(*) FROM messages").fetchone()[0],1)
                self.assertEqual(len(db.fts_search_messages("T","A","无时间旧记录")),1)
                if hasattr(sqlite3, "SQLITE_DBCONFIG_DQS_DML"):
                    db.db.setconfig(sqlite3.SQLITE_DBCONFIG_DQS_DML,False)
                with patch("blackbox.core.time.time",return_value=datetime(2026,1,1,16,5,tzinfo=timezone.utc).timestamp()):
                    db.record("T","A","当地凌晨",request_id="fixed")
                self.assertIn("当地凌晨", str(db.search("T","A","2026-01-02")))
                self.assertFalse(db.search("T","A","2026-01-01"))

    def test_backlog_advances_in_pages(self):
        with closing(Store(self.path)) as db:
            recent = Recent(db,"T","A")
            db.ingest("T","A",dict(messages=[
                dict(id=str(i),role="user",content="同一天",timestamp=1700000000000+i) for i in range(450)]))
            for expected in (200,400,450):
                recent.context("找不到的词",1)
                self.assertEqual(db.db.execute("SELECT last_id FROM recent_progress").fetchone()[0],expected)

    def test_failed_embed_then_repair(self):
        from blackbox.embed import schedule_memory_embedding
        from blackbox.organizer import Organizer
        class Model:
            model, index_timeout_ms = "fixture", 500
            def embed_one(self, *args, **kwargs):
                raise TimeoutError()
            def embed_batch(self, texts):
                return [[1,0] for _ in texts]
        with closing(Store(self.path)) as db:
            lock = threading.RLock()
            mid = db.record("T","A","示例")
            schedule_memory_embedding(db,lock,Model(),"T","A",mid,"示例").join()
            self.assertEqual(db.embed_fail[("T","A")],1)
            Organizer(db,lock,None,embedder=Model()).run_once("T","A")
            self.assertEqual(db.missing_embeddings("T","A","fixture"),[])

    def test_local_endpoints(self):
        Embedder("http://127.0.0.1:11434", "", "local")
        with self.assertRaises(ValueError):
            Embedder("http://10.evil.com", "", "test")
