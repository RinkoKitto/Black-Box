"""仅用虚构路径检验 Git 规则，无须创建文件。"""
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def ignored(paths):
    result = subprocess.run(
        ["git", "check-ignore", "--no-index", "--stdin"],
        cwd=ROOT, input="\n".join(paths) + "\n", text=True, capture_output=True,
    )
    if result.returncode not in (0, 1):
        raise RuntimeError(result.stderr)
    return set(result.stdout.splitlines())


class PrivacyTests(unittest.TestCase):
    def test_excluded(self):
        paths = {
            "archive/message.md", "export.json", "events.jsonl", "facts/demo.md",
            "memory/note.md", "dreams/demo.md", "logs/debug.md", "debug.log.1",
            "demo.sqlite3", "demo.db-wal", "demo.sqlite-shm", "demo.db-journal",
            "vec.npy", "store.faiss", "vectors/a.dat", "embeddings/a.dat",
            "backup.zip", "backups/copy.md", ".env", "nested/.env.local",
            "private.pem", "bearer_token", "secrets/api", "data/a.md",
        }
        self.assertEqual(ignored(paths), paths)

    def test_public_templates(self):
        self.assertFalse(ignored([".env.example", "docs/MEMORY_SYSTEM.md", "pyproject.toml"]))
