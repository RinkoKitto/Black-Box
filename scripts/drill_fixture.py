"""Offline drill for a local copy of the Phase 02 synthetic fixture only."""
from contextlib import closing
from pathlib import Path
import argparse
import re
import sqlite3
import tempfile

from blackbox.core import Store, copy_database

TABLES = ("batches", "messages", "memories", "memory_versions")
MOBILE = "紫杉车站842的钟停在六点，站长养了一只白色猫头鹰。"
RAW = "虚构-蓝鲸灯塔 %_ 🐋\n  完整原文  "


def require(condition, label):
    if not condition:
        raise ValueError(label)


def snapshot(db):
    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "integrity")
    require(not db.execute("PRAGMA foreign_key_check").fetchall(), "foreign keys")
    result = {name: db.execute(f"SELECT * FROM {name} ORDER BY rowid").fetchall()
            for name in TABLES}
    # A v1 source becomes a v2 database with empty receipt tables on open.
    upgraded = db.execute("PRAGMA user_version").fetchone()[0] >= 2
    for name in ("batch_items", "receipts", "record_requests"):
        result[name] = db.execute(f"SELECT * FROM {name} ORDER BY rowid").fetchall() if upgraded else []
    return result


def check_fixture(db):
    rows = db.execute("SELECT id,tenant,character,text,created_ms FROM memories WHERE id IN (1,2) ORDER BY id").fetchall()
    require(len(rows) == 2, "fixture records")
    first, second = rows
    old, new = first[1:3], second[1:3]
    require(old[0] == new[0] and old[1] != new[1], "distinct character scopes")
    marker = first[3].split(" ", 1)[0]
    require(re.fullmatch(r"bbm-fixture-[0-9a-f]{20}", marker), "synthetic marker")
    require(first[3] == marker + " 蓝鲸灯塔 🐋\n  完整原文  " and second[3] == MOBILE, "text")
    require(10**12 <= first[4] <= second[4] < 10**13, "creation times")
    for row in rows:
        version = db.execute("SELECT text,created_ms FROM memory_versions WHERE memory_id=? AND version=1",
                             (row[0],)).fetchone()
        require(version == row[3:], "original version")
    raw = db.execute("""SELECT m.tenant,m.character,m.role,m.content,m.timestamp_ms,m.source
                        FROM messages m JOIN batches b ON m.batch_id=b.id
                        AND (m.tenant,m.character,m.source)=(b.tenant,b.character,b.source)
                        WHERE m.source IN (?,?) ORDER BY m.id""", (marker), (marker+"-b"))).fetchall()
    require(len(raw) == 3, "raw count")
    stamp = raw[0][4]
    require(10**12 <= stamp < 10**13, "message time")
    require(raw == [(*old, "user", RAW, t, src) for t, src in
                    [(stamp, marker), (stamp+1, marker), (stamp, marker+"-b")]], "raw dedup")
    return old, new


def drill(path):
    with tempfile.TemporaryDirectory() as folder:
        archive, restored = [Path(folder) / n for n in ("snapshot.sqlite", "restore.sqlite")]
        with closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro", uri=True)) as source:
            source.execute("PRAGMA trusted_schema=OFF")
            source.execute("BEGIN")
            old, new = check_fixture(source)
            original = snapshot(source)
            copy_database(source, archive)
        with closing(sqlite3.connect(archive.as_uri()+"?mode=ro", uri=True)) as backup:
            require(snapshot(backup) == original, "backup rows")
            copy_database(backup, restored)
        with closing(Store(restored)) as store:
            require(snapshot(store.db) == original, "restored rows")
            for own, other, mid in [(old, new, "mem-1"), (new, old, "mem-2")]:
                require(store.read(*own, mid) is not None and store.read(*other, mid) is None, "scope")
            require(not store.search(*old, MOBILE), "search scope")
            added = store.record(*new, "local restore fixture")
        with closing(Store(restored)) as store:
            require(snapshot(store.db) == original, "restored rows")
            require(store.read(*new, added) == ("local restore fixture",), "reopen")
            require(store.read(*old, added) is None, "new record scope")
        for item in (path, archive):
            with closing(sqlite3.connect(item.resolve().as_uri()+"?mode=ro", uri=True)) as original_db:
                require(snapshot(original_db) == original, "source unchanged")
        return {name: len(original[name]) for name in TABLES}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("fixture_copy", type=Path)
    args = parser.parse_args()
    try:
        counts = drill(args.fixture_copy)
    except (sqlite3.Error, OSError, ValueError, TypeError) as exc:
        parser.exit(1, "Drill failed: " + (str(exc) if type(exc) is ValueError else type(exc).__name__) + "\n")
    print("PASS: integrity, exact rows, fixtures, scopes, restored write and reopen", counts)
