"""Exercise a single unencrypted HAOS Memory backup locally. No device connection."""
from contextlib import closing
from pathlib import Path
import argparse
import secrets
import sqlite3
import tarfile
import tempfile
import threading

from blackbox.core import copy_database
from blackbox.server import Server
from check_memory_http import Client
from drill_fixture import check_fixture, drill, require, snapshot, MOBILE

APP = "local_blackbox_memory.tar.gz"
DB = "data/blackbox/memory.sqlite"


def extract_fixture(archive, folder):
    # Never call extractall. Ignore options, images, credentials and shared-memory caches.
    with tarfile.open(archive, "r:") as outer:
        files = [m for m in outer if m.name.removeprefix("./") != "backup.json"]
        require(len(files) == 1 and files[0].isfile() and
                files[0].name.removeprefix("./") == APP, "expected Memory-only backup")
        with tarfile.open(fileobj=outer.extractfile(files[0]), mode="r|*") as inner:
            for item in inner:
                name = item.name.removeprefix("./")
                if name == DB + "-journal":
                    raise ValueError("unexpected rollback journal")
                if name not in (DB, DB + "-wal"):
                    continue
                require(item.isfile() and 0 <= item.size <= 32*1024*1024, "invalid fixture member")
                target = folder / ("memory.sqlite" + name[len(DB):])
                with target.open("xb") as stream:
                    data = inner.extractfile(item).read()
                    require(len(data) == item.size, "incomplete member")
                    stream.write(data)
    path = folder / "memory.sqlite"
    require(path.is_file(), "missing fixture database")
    return path


def verify_http(restored, scopes):
    identities = [{"tenant": t, "character": c, "permission": "actor",
                   "token": secrets.token_urlsafe(32)} for t, c in scopes]
    with Server(("127.0.0.1", 0), restored, identities) as srv:
        worker = threading.Thread(target=srv.serve_forever, args=(0.05,))
        worker.start()
        try:
            clients = [Client(srv.server_port, i["token"]) for i in identities]
            for client in clients:
                client.initialize()
            third = "isolated-tenant-" + secrets.token_hex(8)
            mids = ["mem-1", "mem-2", clients[2].record(third)]
            queries = ["蓝鲸灯塔", MOBILE, third]
            for idx, client in enumerate(clients):
                own = client.call("read_memory", id=mids[idx], _actor={"characterId": scopes[idx][1]})
                require(queries[idx] in own, "own read")
                for j, mid in enumerate(mids):
                    if j == idx:
                        continue
                    client.call("read_memory", denied=True, id=mid,
                                tenant=scopes[j][0], character=scopes[j][1])
                    result = client.call("search_memory", query=queries[j],
                                         tenant=scopes[j][0], character=scopes[j][1])
                    require(result == "", "foreign search")
            clients[0].call("read_memory", denied=True, id=mids[0],
                            _actor={"characterId": scopes[1][1]})
        finally:
            srv.shutdown()
            worker.join()


def run(archive):
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        path = extract_fixture(archive, directory)
        counts = drill(path)
        restored = directory / "isolated.sqlite"
        with closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as db:
            db.execute("PRAGMA trusted_schema=OFF")
            old, new = check_fixture(db)
            original = snapshot(db)
            copy_database(db, restored)
        verify_http(restored, [old, new, ("mock-" + secrets.token_hex(12), new[1])])
        with closing(sqlite3.connect(path.as_uri()+"?mode=ro", uri=True)) as db:
            require(snapshot(db) == original, "fixture changed")
        return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    try:
        result = run(parser.parse_args().archive)
    except Exception as exc:
        parser.exit(1, "Drill failed: " + type(exc).__name__ + "\n")
    print("PASS: fixture, backup, restore, reopen and loopback scope checks", result)
