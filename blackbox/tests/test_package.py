"""Check the release-style build context, Docker COPY targets and import semantics."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]

class PackageTest(unittest.TestCase):
    def test_build_context_import(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / "blackbox_memory"
            folder.mkdir()
            for name in ("config.yaml", "Dockerfile", "run.py"):
                (folder / name).write_bytes((ROOT / "deploy/haos/blackbox_memory" / name).read_bytes())
            package = folder / "blackbox"
            package.mkdir()
            for name in ("__init__.py", "core.py", "server.py", "recent.py", "embed.py", "organizer.py"):
                (package / name).write_bytes((ROOT / "src/blackbox" / name).read_bytes())
            dockerfile = (folder / "Dockerfile").read_text()
            self.assertIn("WORKDIR /opt/blackbox", dockerfile)
            self.assertIn("COPY blackbox /opt/blackbox/blackbox", dockerfile)
            self.assertIn("COPY run.py /opt/blackbox/run.py", dockerfile)
            self.assertIn('CMD ["python", "-u", "run.py"]', dockerfile)
            result = subprocess.run([sys.executable, "-c", "from blackbox.server import Server; print(Server.__name__)"], cwd=folder, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), "Server")
