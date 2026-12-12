"""Use on a stopped app's copied data directory, or on a trusted local host."""
import argparse
import shutil
import sqlite3
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('action', choices=['backup', 'restore'])
parser.add_argument('database', type=Path)
parser.add_argument('archive', type=Path)
args = parser.parse_args()
if args.action == 'backup':
    if not args.database.is_file():
        parser.error('database missing')
    from blackbox.core import Store
    store = Store(args.database)
    try:
        store.backup(args.archive)
    finally:
        store.close()
else:
    if args.database.exists() or not args.archive.is_file():
        parser.error('stop the app, remove old target only after a verified copy, then restore to a new path')
    with sqlite3.connect(f'file:{args.archive}?mode=ro', uri=True) as source:
        if source.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            parser.error('archive failed integrity check')
    args.database.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(args.archive, args.database)
    with sqlite3.connect(args.database) as restored:
        if restored.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            args.database.unlink()
            parser.error('restored database failed integrity check')
print('ok')
