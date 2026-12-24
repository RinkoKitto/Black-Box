"""CLI restore must include committed WAL pages and preserve existing targets."""
from contextlib import closing
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from blackbox.core import Store

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "backup_memory.py"


class BackupCLI(unittest.TestCase):
    def test_live_snapshot_and_restore(self):
        with tempfile.TemporaryDirectory() as folder:
            source, archive, restored = [Path(folder) / name for name in
                                         ("source.sqlite", "archive.sqlite", "restored.sqlite")]

            def invoke(*args, success=True):
                result = subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True)
                self.assertEqual(result.returncode == 0, success, result.stderr)

            with closing(Store(source)) as db:
                mid = db.record("T", "A", "mock")
                invoke("backup", source, archive)
                invoke("backup", source, archive, success=False)
            with closing(Store(archive)) as copy:
                last = copy.record("T", "B", "wal-fixture")
                invoke("restore", restored, archive)
                invoke("restore", restored, archive, success=False)
            with closing(Store(restored)) as db:
                self.assertEqual(db.read("T", "A", mid), ("mock",))
                self.assertIsNone(db.read("T", "A", last))
                self.assertEqual(db.read("T", "B", last), ("wal-fixture",))
                db.record("T", "A", "new")

    def test_invalid_source(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "empty.sqlite"
            target = Path(folder) / "new.sqlite"
            source.touch()
            for args in [("backup", source, target), ("restore", target, source)]:
                result = subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(target.exists())
                self.assertEqual(source.stat().st_size, 0)
