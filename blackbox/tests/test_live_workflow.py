from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_h618 import run
from test_phase02_http import running, snapshot, Client
from check_memory_http import verify_mobile_fixture


class LiveWorkflow(unittest.TestCase):
    def test_fixture(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "mock.sqlite"
            with running(path) as clients:
                actor = clients[0]
                results = []
                def reconnect():
                    actor.seq = 0
                run(actor, clients[3], reconnect, results.append)
                self.assertEqual(results[-1], "after: exact search and read OK mem-1")
                run(actor, None, reconnect, results.append)
                self.assertEqual(results[-1], "after: exact search and read OK mem-2")

    def test_fresh_mobile_fixture(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "mock.sqlite"
            with running(path) as (a, b, *_):
                a.record("placeholder")
                self.assertEqual(a.record("紫杉车站842的钟停在六点，站长养了一只白色猫头鹰。"), "mem-2")
                before = snapshot(path)
                verify_mobile_fixture(Client(a.port, a.credential))
                with self.assertRaisesRegex(ValueError, "memory not found"):
                    verify_mobile_fixture(Client(b.port, b.credential))
                self.assertEqual(snapshot(path), before)
