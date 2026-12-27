"""SQLite storage for Safehouse Cloud (background activity state & real-time outbox)."""
from __future__ import annotations

from contextlib import contextmanager
import json
import os
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Iterator
from datetime import datetime, timezone

from .world import normalize_world, zone


class CloudStore:
    def __init__(self, db_path: str | Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sync_state (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    payload_json TEXT NOT NULL,
                    updated_at_ms INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS character_schedule (
                    character_id TEXT PRIMARY KEY,
                    next_wake_ms INTEGER NOT NULL,
                    last_sent_ms INTEGER NOT NULL DEFAULT 0,
                    daily_date TEXT NOT NULL DEFAULT '',
                    daily_count INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS generation_leases (
                    character_id TEXT PRIMARY KEY,
                    owner TEXT NOT NULL,
                    expires_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS outbox_messages (
                    id TEXT PRIMARY KEY,
                    character_id TEXT NOT NULL,
                    character_name TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at_iso TEXT NOT NULL,
                    created_at_ms INTEGER NOT NULL,
                    delivered INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_outbox_undelivered
                    ON outbox_messages (delivered, created_at_ms);
                """
            )

            columns = {row["name"] for row in conn.execute("PRAGMA table_info(outbox_messages)")}
            if "tool_followup" not in columns:
                conn.execute("ALTER TABLE outbox_messages ADD COLUMN tool_followup INTEGER NOT NULL DEFAULT 0")

    def save_state(self, payload: dict[str, Any]) -> int:
        if not isinstance(payload, dict) or not isinstance(payload.get("characters", []), list):
            raise ValueError("invalid state")
        bg = payload.get("bgConfig", {})
        if not isinstance(bg, dict):
            raise ValueError("invalid background rules")
        if "deviceZone" in bg:
            zone(bg["deviceZone"])
        for char in payload.get("characters", []):
            if not isinstance(char, dict):
                raise ValueError("invalid character")
            if "world" in char:
                char["world"] = normalize_world(char["world"])
        now_ms = int(time.time() * 1000)
        with self._lock, self._connect() as conn:
            # If the client omits apiKey during routine sync, preserve the previously
            # stored API credentials on the box instead of wiping them.
            merged = dict(payload)
            incoming_api = merged.get("api")
            has_incoming_key = isinstance(incoming_api, dict) and bool(incoming_api.get("apiKey"))
            if not has_incoming_key and not merged.get("clearApi"):
                row = conn.execute("SELECT payload_json FROM sync_state WHERE id = 1").fetchone()
                if row:
                    try:
                        prev = json.loads(row["payload_json"])
                        prev_api = prev.get("api") if isinstance(prev, dict) else None
                        if isinstance(prev_api, dict) and prev_api.get("apiKey"):
                            merged["api"] = prev_api
                    except Exception:
                        pass
            encoded = json.dumps(merged, ensure_ascii=False)
            conn.execute(
                """
                INSERT INTO sync_state (id, payload_json, updated_at_ms)
                VALUES (1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json,
                                              updated_at_ms = excluded.updated_at_ms
                """,
                (encoded, now_ms),
            )
        return now_ms

    def pause(self, character_id: str | None = None) -> None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT payload_json FROM sync_state WHERE id = 1").fetchone()
            if not row:
                return
            state = json.loads(row["payload_json"])
            if character_id:
                state["characters"] = [c for c in state.get("characters", []) if c.get("characterId") != character_id]
            else:
                state.setdefault("bgConfig", {})["enabled"] = False
                for char in state.get("characters", []):
                    char.pop("world", None)
            conn.execute("UPDATE sync_state SET payload_json = ?, updated_at_ms = ? WHERE id = 1",
                         (json.dumps(state, ensure_ascii=False), int(time.time() * 1000)))

    def update_world(self, character_id: str, world: dict[str, Any], language_prompt: str | None = None) -> int:
        """A settings edit must never replace credentials, other characters or rules."""
        normalized = normalize_world(world)
        if not character_id or (language_prompt is not None and (not isinstance(language_prompt, str) or len(language_prompt) > 500)):
            raise ValueError("invalid character settings")
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT payload_json FROM sync_state WHERE id = 1").fetchone()
            state = json.loads(row["payload_json"]) if row else {}
            char = next((c for c in state.get("characters", []) if c.get("characterId") == character_id), None)
            if char is None:
                raise LookupError("sync character rules first")
            char["world"] = normalized
            if language_prompt is not None:
                char["languagePrompt"] = language_prompt
            updated = int(time.time() * 1000)
            conn.execute("UPDATE sync_state SET payload_json = ?, updated_at_ms = ? WHERE id = 1",
                         (json.dumps(state, ensure_ascii=False), updated))
            return updated

    def load_state(self) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT payload_json FROM sync_state WHERE id = 1").fetchone()
            if not row:
                return None
            return json.loads(row["payload_json"])

    def get_schedule(self, character_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM character_schedule WHERE character_id = ?",
                (character_id,),
            ).fetchone()
            return dict(row) if row else None

    def upsert_schedule(
        self,
        character_id: str,
        next_wake_ms: int,
        *,
        last_sent_ms: int | None = None,
        daily_date: str | None = None,
        daily_count: int | None = None,
    ) -> None:
        with self._lock, self._connect() as conn:
            prev = conn.execute(
                "SELECT * FROM character_schedule WHERE character_id = ?",
                (character_id,),
            ).fetchone()
            final_last = last_sent_ms if last_sent_ms is not None else (prev["last_sent_ms"] if prev else 0)
            final_date = daily_date if daily_date is not None else (prev["daily_date"] if prev else "")
            final_count = daily_count if daily_count is not None else (prev["daily_count"] if prev else 0)
            self._write_schedule(conn, character_id, next_wake_ms, final_last, final_date, final_count)

    @staticmethod
    def _write_schedule(conn, character_id, next_wake_ms, final_last, final_date, final_count):
        conn.execute(
            """
            INSERT INTO character_schedule (character_id, next_wake_ms, last_sent_ms, daily_date, daily_count)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(character_id) DO UPDATE SET
                next_wake_ms = excluded.next_wake_ms,
                last_sent_ms = excluded.last_sent_ms,
                daily_date = excluded.daily_date,
                daily_count = excluded.daily_count
            """,
            (character_id, int(next_wake_ms), int(final_last), final_date, int(final_count)),
        )

    def enqueue_message(
        self,
        character_id: str,
        character_name: str,
        content: str,
        *,
        created_at_iso: str,
        created_at_ms: int,
        tool_followup: bool = False,
    ) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            return self._insert_message(conn, character_id, character_name, content,
                                        created_at_iso, created_at_ms, tool_followup)

    @staticmethod
    def _insert_message(conn, character_id, character_name, content,
                        created_at_iso, created_at_ms, tool_followup):
        msg_id = f"cloud_msg_{created_at_ms}_{uuid.uuid4().hex[:8]}"
        conn.execute(
            """
            INSERT INTO outbox_messages (id, character_id, character_name, content, created_at_iso, created_at_ms, tool_followup, delivered)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0)
            """,
            (msg_id, character_id, character_name, content, created_at_iso, int(created_at_ms), int(tool_followup)),
        )
        return {
            "id": msg_id,
            "characterId": character_id,
            "characterName": character_name,
            "content": content,
            "createdAt": created_at_iso,
            "createdAtMs": int(created_at_ms),
            "toolFollowup": tool_followup,
        }

    @contextmanager
    def generation_lease(self, character_id: str, expected_schedule: dict | None) -> Iterator[str | None]:
        """Serialize callers sharing one database without holding SQLite open during HTTP."""
        owner = uuid.uuid4().hex
        acquired = False
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM character_schedule WHERE character_id = ?",
                               (character_id,)).fetchone()
            if (dict(row) if row else None) == expected_schedule:
                now = time.time()
                acquired = conn.execute("""
                    INSERT INTO generation_leases VALUES (?, ?, ?)
                    ON CONFLICT(character_id) DO UPDATE SET owner=excluded.owner, expires_at=excluded.expires_at
                    WHERE generation_leases.expires_at <= ?
                """, (character_id, owner, now + 120, now)).rowcount == 1
        try:
            yield owner if acquired else None
        finally:
            if acquired:
                with self._lock, self._connect() as conn:
                    conn.execute("DELETE FROM generation_leases WHERE character_id=? AND owner=?",
                                 (character_id, owner))

    def finish_round(self, character_id: str, character_name: str, expected_schedule: dict | None,
                     next_wake: int, today: str, daily_count: int, now_ms: int,
                     messages: list[str], followup: bool, is_current: Callable[[dict], bool],
                     owner: str | None = None
                     ) -> list[dict] | None:
        """Commit only if no other worker advanced this schedule. None means stale."""
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if owner is not None and not conn.execute(
                "SELECT 1 FROM generation_leases WHERE character_id=? AND owner=? AND expires_at>?",
                (character_id, owner, time.time()),
            ).fetchone():
                return None
            state = conn.execute("SELECT payload_json FROM sync_state WHERE id = 1").fetchone()
            if not state or not is_current(json.loads(state[0])):
                return None
            row = conn.execute("SELECT * FROM character_schedule WHERE character_id = ?",
                               (character_id,)).fetchone()
            if (dict(row) if row else None) != expected_schedule:
                return None
            emitted = []
            for idx, text in enumerate(messages):
                stamp = now_ms + idx * 1200
                iso = datetime.fromtimestamp(stamp / 1000, tz=timezone.utc).isoformat().replace("+00:00", "Z")
                emitted.append(self._insert_message(conn, character_id, character_name, text, iso,
                                                    stamp, followup and idx == len(messages) - 1))
            last_sent = now_ms if emitted else (row["last_sent_ms"] if row else 0)
            self._write_schedule(conn, character_id, next_wake, last_sent, today,
                                 daily_count + int(bool(emitted)))
            return emitted

    def pull_undelivered(self, *, mark_delivered: bool = False, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, character_id, character_name, content, created_at_iso, created_at_ms, tool_followup
                FROM outbox_messages
                WHERE delivered = 0
                ORDER BY created_at_ms ASC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
            items = [
                {
                    "id": r["id"],
                    "characterId": r["character_id"],
                    "characterName": r["character_name"],
                    "content": r["content"],
                    "createdAt": r["created_at_iso"],
                    "createdAtMs": r["created_at_ms"],
                    "toolFollowup": bool(r["tool_followup"]),
                }
                for r in rows
            ]
            if mark_delivered and items:
                conn.executemany(
                    "UPDATE outbox_messages SET delivered = 1 WHERE id = ?",
                    [(item["id"],) for item in items],
                )
            return items

    def mark_delivered(self, msg_id: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("UPDATE outbox_messages SET delivered = 1 WHERE id = ?", (msg_id,))

    def ack_messages(self, msg_ids: list[str]) -> int:
        clean_ids = [str(i).strip() for i in msg_ids if isinstance(i, str) and i.strip()]
        if not clean_ids:
            return 0
        with self._lock, self._connect() as conn:
            placeholders = ",".join("?" for _ in clean_ids)
            cur = conn.execute(
                f"UPDATE outbox_messages SET delivered = 1 WHERE delivered = 0 AND id IN ({placeholders})",
                clean_ids,
            )
            return int(cur.rowcount or 0)
