"""Use on a stopped app's copied data directory, or on a trusted local host."""
import argparse
from contextlib import closing
from blackbox.core import copy_database
import sqlite3
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('action', choices=['backup', 'restore'])
parser.add_argument('database', type=Path)
parser.add_argument('archive', type=Path)
args = parser.parse_args()
source, target = ((args.database, args.archive) if args.action == "backup"
                  else (args.archive, args.database))
if not source.is_file():
    parser.error("source missing")
try:
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        copy_database(db, target)
except (ValueError, OSError, sqlite3.Error) as exc:
    parser.error(f"snapshot failed ({type(exc).__name__}), use a valid source and a fresh destination")
print("ok")
