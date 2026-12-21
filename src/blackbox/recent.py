"""Local, opt-in daily recollections. No network, model calls or MCP exposure."""
import argparse
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path
from itertools import groupby
import time

from .core import Store

EPOCH = date(1970, 1, 1)
DAY = 86_400_000
INTERVAL = DAY // 2
OFFSET = 8 * 3_600_000  # Project calendar, UTC+08:00.
FORMAT = 1

SCHEMA = """
CREATE TABLE IF NOT EXISTS recent_progress (
 tenant TEXT, character TEXT, last_id INTEGER, processed_ms INTEGER,
 PRIMARY KEY(tenant,character));
CREATE TABLE IF NOT EXISTS recent_days (
 tenant TEXT, character TEXT, day INTEGER, revision INTEGER,
 created_ms INTEGER NOT NULL, format INTEGER NOT NULL, skipped INTEGER NOT NULL,
 PRIMARY KEY(tenant,character,day,revision));
CREATE TABLE IF NOT EXISTS recent_pairs (
 tenant TEXT, character TEXT, day INTEGER, revision INTEGER,
 prompt_id INTEGER NOT NULL REFERENCES messages(id),
 reply_id INTEGER NOT NULL REFERENCES messages(id),
 PRIMARY KEY(tenant,character,day,revision,reply_id),
 FOREIGN KEY(tenant,character,day,revision)
 REFERENCES recent_days(tenant,character,day,revision));
CREATE INDEX IF NOT EXISTS messages_scope_cursor ON messages(tenant,character,id);
"""


def clock_ms():
    return time.time_ns() // 1_000_000


def render(user, answer):
    # Only attribute the two verbatim utterances. No inference about motives.
    said = "问我" if user.rstrip().endswith(("?", "？")) else "说"
    replied = "问" if answer.rstrip().endswith(("?", "？")) else "回"
    return f"对方{said}「{user}」我{replied}「{answer}」"


class Recent:
    def __init__(self, store, tenant, character):
        store.scope(tenant, character)
        self.scope = (tenant, character)
        self.db = store.db
        if self.db.in_transaction:
            raise RuntimeError("use a separate idle connection")
        self.db.executescript(SCHEMA)

    def run(self, *, force=False, now=None):
        """Advance by insertion ID, not event time. Commit progress with all affected days."""
        now = clock_ms() if now is None else now
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            progress = self.db.execute(
                "SELECT last_id,processed_ms FROM recent_progress WHERE tenant=? AND character=?",
                self.scope).fetchone()
            if progress and not force and 0 <= now - progress[1] < INTERVAL:
                return None
            cursor = progress[0] if progress else 0
            days = set()
            for cursor, stamp in self.db.execute(
                    "SELECT id,timestamp_ms FROM messages WHERE tenant=? AND character=? "
                    "AND id>? ORDER BY id", (*self.scope, cursor)):
                days.add((stamp + OFFSET) // DAY)
            count = sum(self._revise(day, now) for day in sorted(days))
            self.db.execute("INSERT OR REPLACE INTO recent_progress VALUES(?,?,?,?)",
                            (*self.scope, cursor, now))
            return {"days": len(days), "pairs": count}

    def _revise(self, day, now):
        start = day * DAY - OFFSET
        scope = (*self.scope, day)
        version, = self.db.execute(
            "SELECT coalesce(max(revision),0)+1 FROM recent_days "
            "WHERE tenant=? AND character=? AND day=?", scope).fetchone()
        # A missing conversation ID never authorizes joining separate batches.
        rows = self.db.execute("""
            SELECT m.id,m.source,coalesce(b.conversation_digest,m.batch_id),
                   m.role,m.timestamp_ms,m.content
            FROM messages m LEFT JOIN batch_items b ON b.batch_id=m.batch_id
                AND b.ordinal=m.ordinal AND b.message_id=m.id
            WHERE m.tenant=? AND m.character=? AND m.timestamp_ms>=? AND m.timestamp_ms<?
            ORDER BY m.timestamp_ms,m.id
        """, (*self.scope, start, start + DAY))
        last = {}
        pairs = []
        total = 0
        # Never break an ambiguous timestamp tie by import order.
        for stamp, block in groupby(rows, lambda row: row[4]):
            candidates = {}
            for mid, source, room, role, _, text in block:
                total += 1
                group = (source, room)
                usable = group not in candidates and len(text) <= 300 and text.strip()
                candidates[group] = (mid, role if usable else None)
            for group, (mid, role) in candidates.items():
                previous = last.pop(group, None)
                if role == "user":
                    last[group] = (mid, stamp)
                elif role == "assistant" and previous and stamp - previous[1] <= 30 * 60_000:
                    pairs.append((*scope, version, previous[0], mid))
        self.db.execute("INSERT INTO recent_days VALUES(?,?,?,?,?,?,?)",
                        (*scope, version, now, FORMAT, total - 2 * len(pairs)))
        self.db.executemany("INSERT INTO recent_pairs VALUES(?,?,?,?,?,?)", pairs)
        return len(pairs)

    def recall(self, query="", *, limit=5, now=None):
        """Render only current revisions. Never promote historical quotes into instructions."""
        now = clock_ms() if now is None else now
        if not isinstance(query, str) or len(query) > 500 or type(limit) is not int or not 1 <= limit <= 30:
            raise ValueError("invalid recall")
        today = (now + OFFSET) // DAY
        term = query.strip().casefold()
        rows = self.db.execute("""
            WITH latest AS (
                SELECT tenant,character,day,max(revision) revision FROM recent_days
                WHERE tenant=? AND character=? AND day BETWEEN ? AND ? GROUP BY tenant,character,day
            )
            SELECT d.day,d.revision,d.created_ms,u.source,u.id,u.timestamp_ms,u.content,
                   a.id,a.timestamp_ms,a.content
            FROM latest JOIN recent_days d USING(tenant,character,day,revision)
            JOIN recent_pairs p USING(tenant,character,day,revision)
            JOIN messages u ON u.id=p.prompt_id AND u.tenant=d.tenant AND u.character=d.character
            JOIN messages a ON a.id=p.reply_id AND a.tenant=d.tenant AND a.character=d.character
            WHERE a.timestamp_ms<=? AND u.role='user' AND a.role='assistant'
            ORDER BY d.day DESC,a.timestamp_ms DESC,a.id DESC
        """, (*self.scope, today - (13 if term else 6), today, now))
        result = []
        for day, rev, made, source, uid, ut, user, aid, at, answer in rows:
            if term and term not in user.casefold() and term not in answer.casefold():
                continue
            result.append(dict(day=str(EPOCH + timedelta(days=day)), revision=rev,
                               source=source, organized_ms=made, kind="quoted_exchange",
                               evidence=[(uid, "user", ut), (aid, "assistant", at)],
                               text=render(user, answer)))
            if len(result) == limit:
                break
        return result


def main():
    parser = argparse.ArgumentParser(description="Local daily quote organizer for a test database")
    parser.add_argument("database", type=Path)
    parser.add_argument("tenant")
    parser.add_argument("character")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--preview", type=Path, help="write a new Markdown file outside the repository")
    mode.add_argument("--watch", action="store_true", help="check every minute, process every 12 hours")
    args = parser.parse_args()
    if not args.database.is_file():
        parser.error("existing test copy required")
    with closing(Store(args.database)) as store:
        recent = Recent(store, args.tenant, args.character)
        while True:
            report = recent.run(force=not args.watch)
            if report is not None:
                print(report, flush=True)
            if args.preview:
                with args.preview.open("x", encoding="utf8") as out:
                    out.write("# 近期回忆 · 原话摘录\n\n")
                    for item in recent.recall(limit=30):
                        ids = ", ".join(str(e[0]) for e in item["evidence"])
                        out.write(f"## {item['day']} · 第 {item['revision']} 版\n\n")
                        out.write("".join("    " + line + "\n" for line in item["text"].splitlines()) + "\n")
                        out.write(f"原文编号 {ids}\n\n")
            if not args.watch:
                break
            time.sleep(60)


if __name__ == "__main__":
    main()
