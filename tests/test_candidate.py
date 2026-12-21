import hashlib
import json
from pathlib import Path
import runpy
import secrets
import tempfile
import unittest

from blackbox.core import Store
from blackbox.server import Server


ROW = dict(role="user", content="虚构同文", timestamp=1750000000000)
ADDON = Path(__file__).resolve().parents[1] / "deploy/haos/blackbox_memory/run.py"


class Candidate(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "mock.sqlite"
        self.store = Store(self.path)
        self.addCleanup(self.store.close)

    def ingest(self, *rows, **args):
        return self.store.ingest("T", "A", dict(messages=rows and list(rows), **args))["inserted"]

    def test_anonymous_overlap(self):
        other = dict(ROW, role="assistant")
        self.assertEqual(self.ingest(ROW, other, ROW), 3)
        self.assertEqual(self.ingest(ROW, ROW, other), 0)
        self.assertEqual(self.ingest(ROW, ROW, ROW), 1)
        self.assertEqual(self.ingest(ROW), 0)
        self.store.close()
        with_store = Store(self.path)
        self.addCleanup(with_store.close)
        self.assertEqual(with_store.ingest("T", "A", dict(messages=[ROW] * 3))["inserted"], 0)
        self.assertEqual(with_store.db.execute("SELECT COUNT(*) FROM messages").fetchone(), (4,))

    def test_legacy_replay_recovers_only_missing_occurrences(self):
        triple = list(ROW.values())
        old_hash = hashlib.sha256(json.dumps(["njj", *triple], ensure_ascii=False).encode()).hexdigest()
        db = self.store.db
        for count in (1, 2):
            payload = json.dumps(["njj", [triple] * count], ensure_ascii=False, separators=(",", ":"))
            digest = hashlib.sha256(payload.encode()).hexdigest()
            db.execute("INSERT INTO batches VALUES(?, 'T', 'A', ?, 'njj', 1)", (count, digest))
        db.execute("INSERT INTO messages VALUES(1,1,'T','A',0,?,?,?,'njj',?)", (*triple, old_hash))
        db.commit()
        self.assertTrue(self.store.ingest("T", "A", dict(messages=[ROW]))["duplicate"])
        self.assertEqual(self.ingest(ROW, ROW), 1)
        self.assertEqual(self.ingest(ROW, ROW), 0)
        self.assertEqual(db.execute("SELECT count(*) FROM messages").fetchone(), (2,))
        self.assertEqual(db.execute("SELECT fingerprint FROM messages WHERE id=1").fetchone(), (old_hash,))

    def test_optional_ids_and_scope(self):
        a, b = dict(ROW, id=0), dict(ROW, id="0")
        self.assertEqual(self.ingest(a, b, a), 2)
        self.assertEqual(self.ingest(b, a), 0)
        self.assertEqual(self.ingest(dict(a, content="虚构更正")), 1)
        for scope in ("room-one", "room-two"):
            self.assertEqual(self.ingest(a, ROW, ROW, conversation_id=scope), 3)
            self.assertEqual(self.ingest(ROW, a, conversation_id=scope), 0)

    def test_invalid_id_atomic(self):
        for value in (False, [], {}, 1.5, " ", "x" * 257):
            with self.assertRaises(ValueError):
                self.ingest(ROW, dict(ROW, id=value))
            with self.assertRaises(ValueError):
                self.ingest(ROW, conversation_id=value)
        self.assertEqual(self.store.db.execute("SELECT count(*) FROM batches").fetchone(), (0,))

    def test_addon_scopes_disabled_by_default(self):
        bindings = runpy.run_path(str(ADDON))["bindings"]
        cfg = {"tenant": "T", "character": "A", "actor_token": secrets.token_urlsafe(),
               "raw_token": secrets.token_urlsafe()}
        self.assertEqual(len(bindings(cfg)), 2)
        for field, original in (("test_character", "A"), ("test_tenant", "T")):
            with self.assertRaises(ValueError):
                bindings({**cfg, field: "B"})
            pair = {field + "_actor": cfg["actor_token"], field + "_raw": secrets.token_urlsafe()}
            with self.assertRaises(ValueError):
                bindings({**cfg, field: original, **pair})
            with self.assertRaisesRegex(ValueError, "duplicated"):
                Server(("127.0.0.1", 0), self.path, bindings({**cfg, field: "B", **pair}))
