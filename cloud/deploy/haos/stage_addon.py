"""Stage the HAOS safehouse_cloud add-on from the single source of truth."""
from __future__ import annotations

import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "safehouse_cloud"
ADDON = ROOT / "deploy" / "haos" / "safehouse_cloud"
DIST = ROOT / "deploy" / "haos" / "dist" / "safehouse_cloud"


def main() -> None:
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(ADDON, DIST)
    shutil.copytree(
        SRC,
        DIST / "safehouse_cloud",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    print(f"Staged HAOS add-on to: {DIST}")


if __name__ == "__main__":
    main()
