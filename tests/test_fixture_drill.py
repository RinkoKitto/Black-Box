from contextlib import closing
from pathlib import Path
import sys
import io
import tarfile
import tempfile
import unittest

from blackbox.core import Store
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from drill_fixture import drill, MOBILE, RAW
from drill_haos import APP, DB, extract_fixture, run


class FixtureDrill(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "sample.sqlite"
        marker = "bbm-fixture-" + "a"*20
        with closing(Store(self.path)) as store:
            store.record("T", "A", marker+" 蓝鲸灯塔 🐋\n  完整原文  ")
            store.record("T", "B", MOBILE)
            for delta, suffix in [(0, ""), (0, ""), (1, ""), (0, "-b")]:
                store.ingest("T", "A", dict(source=marker+suffix, messages=[
                    dict(role="user", content=RAW, timestamp=1700000000000+delta)]))

    def test_roundtrip(self):
        self.assertEqual(drill(self.path), dict(batches=3, messages=3, memories=2, memory_versions=2))

    def test_reject_merged_scope(self):
        with closing(Store(self.path)) as store, store.db:
            store.db.execute("UPDATE memories SET character='A'")
        with self.assertRaisesRegex(ValueError, "distinct character"):
            drill(self.path)

    def test_reject_changed_raw(self):
        with closing(Store(self.path)) as store, store.db:
            store.db.execute("UPDATE messages SET timestamp_ms=timestamp_ms+1 WHERE id=2")
        with self.assertRaisesRegex(ValueError, "raw dedup"):
            drill(self.path)

    def test_reject_wrong_version(self):
        with closing(Store(self.path)) as store, store.db:
            store.db.execute("UPDATE memory_versions SET text='incorrect' WHERE memory_id=2")
        with self.assertRaisesRegex(ValueError, "original version"):
            drill(self.path)

    def archive(self, extra=False, duplicate=False):
        def put(tar, name, body):
            entry = tarfile.TarInfo(name)
            entry.size = len(body)
            tar.addfile(entry, io.BytesIO(body))
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as app:
            put(app, "data/options.json", b"ignored")
            put(app, "../outside", b"ignored")
            put(app, DB, self.path.read_bytes())
            if duplicate:
                put(app, DB, b"duplicate")
        path = self.path.with_name("sample.tar")
        with tarfile.open(path, "w") as outer:
            put(outer, APP, buf.getvalue())
            put(outer, "./backup.json", b"{}")
            if extra:
                put(outer, "other.tar.gz", b"unrelated")
        return path

    def test_haos_restore_and_http(self):
        archive = self.archive()
        self.assertEqual(run(archive)["messages"], 3)
        target = self.path.with_name("only-db")
        target.mkdir()
        extract_fixture(archive, target)
        self.assertEqual([item.name for item in target.iterdir()], ["memory.sqlite"])
        self.assertFalse((target.parent / "outside").exists())

    def test_reject_multiapp(self):
        with self.assertRaisesRegex(ValueError, "Memory-only"):
            run(self.archive(extra=True))

    def test_reject_duplicate_member(self):
        with self.assertRaises(FileExistsError):
            run(self.archive(duplicate=True))
