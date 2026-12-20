"""Regression checks for opaque IDs and reversible scope changes."""
import secrets
import tempfile
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from blackbox.server import Server
from test_phase02_http import Client


class CharacterScope(unittest.TestCase):
    def test_switch_and_restore(self):
        credential = secrets.token_urlsafe(32)
        numeric = "1000000000123"
        other = str(uuid4())

        @contextmanager
        def bound(character):
            identity = dict(tenant="sample", character=character, permission="actor")
            identity["token"] = credential
            with Server(("127.0.0.1", 0), path, [identity]) as srv:
                thread = threading.Thread(target=srv.serve_forever, args=(0.01,))
                thread.start()
                try:
                    client = Client(srv.server_port, credential)
                    client.initialize()
                    yield client
                finally:
                    srv.shutdown()
                    thread.join()

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "sample.sqlite"
            with bound("sample-old") as client:
                mid = client.record("sample-light")
            for current, different in ((numeric, other), (other, numeric)):
                with bound(current) as client:
                    actor = {"characterId": current}
                    self.assertEqual(client.call("search_memory", query="sample-light", _actor=actor), "")
                    client.call("read_memory", id=mid, denied=True, _actor=actor)
                    for invalid in (different, int(numeric), "sample-old"):
                        client.call("search_memory", query="sample-light", denied=True,
                                    _actor={"characterId": invalid})
                    new_id = client.record("sample-light")
                    self.assertEqual(client.call("read_memory", id=new_id, _actor=actor), "sample-light")
            with bound("sample-old") as client:
                self.assertEqual(client.call("search_memory", query="sample-light"), mid + " sample-light")
