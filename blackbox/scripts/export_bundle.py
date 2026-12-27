"""Export a single phone-readable snapshot from an offline SQLite backup."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from types import SimpleNamespace
from blackbox.bundle import transfer


def export(db, tenant, character):
    db.execute("BEGIN")
    records, cursor = [], 0
    while cursor is not None:
        page = transfer(SimpleNamespace(db=db), tenant, character, "export_bundle", {"cursor": cursor})
        records.extend(page["records"])
        cursor = page.pop("next_cursor")
    return dict(page, records=records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("db", type=Path)
    parser.add_argument("tenant")
    parser.add_argument("character")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with closing(sqlite3.connect(args.db.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        snapshot = export(db, args.tenant, args.character)
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(snapshot, out, ensure_ascii=False)
