"""Minimal SQLite memory store with credential-bound scopes."""
from contextlib import closing
import hashlib
import json
import sqlite3
import time
from pathlib import Path

SCHEMA = '''
CREATE TABLE IF NOT EXISTS batches (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, character TEXT NOT NULL,
 digest TEXT NOT NULL, source TEXT NOT NULL, received_ms INTEGER NOT NULL,
 UNIQUE(tenant, character, digest));
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
 tenant TEXT NOT NULL, character TEXT NOT NULL, ordinal INTEGER NOT NULL,
 role TEXT NOT NULL, content TEXT NOT NULL, timestamp_ms INTEGER NOT NULL,
 source TEXT NOT NULL, fingerprint TEXT NOT NULL,
 UNIQUE(tenant, character, fingerprint));
CREATE INDEX IF NOT EXISTS messages_scope_time ON messages(tenant, character, timestamp_ms);
CREATE TABLE IF NOT EXISTS memories (
 id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, character TEXT NOT NULL,
 text TEXT NOT NULL, created_ms INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS memory_versions (
 memory_id INTEGER NOT NULL REFERENCES memories(id), version INTEGER NOT NULL,
 text TEXT NOT NULL, created_ms INTEGER NOT NULL, source_message_id INTEGER,
 PRIMARY KEY(memory_id, version));
CREATE INDEX IF NOT EXISTS memories_scope ON memories(tenant, character);
'''


DELIVERY_SCHEMA = '''
CREATE TABLE IF NOT EXISTS batch_items (
 batch_id INTEGER NOT NULL REFERENCES batches(id), ordinal INTEGER NOT NULL,
 message_id INTEGER NOT NULL REFERENCES messages(id), anonymous INTEGER NOT NULL,
 conversation_digest TEXT, PRIMARY KEY(batch_id, ordinal));
CREATE TABLE IF NOT EXISTS receipts (
 id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
 received_ms INTEGER NOT NULL, inserted INTEGER NOT NULL, ambiguous INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS receipts_batch ON receipts(batch_id);
CREATE TABLE IF NOT EXISTS record_requests (
 tenant TEXT NOT NULL, character TEXT NOT NULL, request_digest TEXT NOT NULL,
 memory_id INTEGER NOT NULL REFERENCES memories(id),
 PRIMARY KEY(tenant, character, request_digest));
'''


def identity_digest(value):
    if value is None:
        return None
    return hashlib.sha256(json.dumps(value).encode()).hexdigest()


def optional_id(item, field):
    value = item.get(field)
    if value is None or value == '':
        return None
    if type(value) not in (int, str) or not str(value).strip() or len(str(value)) > 256:
        raise ValueError('invalid message or conversation identifier')
    return value


# Keep word boundaries and literal identifier characters intact.
SENTENCE_MARKS = str.maketrans({mark: '，' for mark in '，。？！；,?!;'})


def sentence_form(text):
    return text.translate(SENTENCE_MARKS)


class Store:
    def __init__(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.db = sqlite3.connect(path, timeout=10, check_same_thread=False)
        self.db.create_function('sentence_form', 1, sentence_form, deterministic=True)
        self.db.execute('PRAGMA foreign_keys=ON')
        self.db.execute('PRAGMA busy_timeout=10000')
        self.db.execute('PRAGMA journal_mode=WAL')
        version = self.db.execute('PRAGMA user_version').fetchone()[0]
        if version > 2:
            raise ValueError('database version is newer than server')
        if version < 2:
            with self.db:
                self.db.executescript('BEGIN IMMEDIATE;\n' + (SCHEMA if not version else '')
                                      + DELIVERY_SCHEMA + 'PRAGMA user_version=2;')

    def close(self):
        self.db.close()

    @staticmethod
    def scope(tenant, character):
        if not all(isinstance(v, str) and 0 < len(v) <= 128 for v in (tenant, character)):
            raise ValueError('invalid scope')

    def ingest(self, tenant, character, args):
        self.scope(tenant, character)
        messages = args.get('messages')
        if not isinstance(messages, list) or not 1 <= len(messages) <= 500:
            raise ValueError('messages must contain 1-500 entries')
        source = args.get('source', 'njj')
        if not isinstance(source, str) or not 0 < len(source) <= 128:
            raise ValueError('invalid source')
        conversation = optional_id(args, 'conversation_id')
        occurrences = {}
        normalized = []
        anonymous = []
        for msg in messages:
            if not isinstance(msg, dict) or not isinstance(msg.get('role'), str) or not msg['role']:
                raise ValueError('invalid role')
            content = msg.get('content')
            stamp = msg.get('timestamp')
            if not isinstance(content, str) or len(content) > 100000 or isinstance(stamp, bool) or not isinstance(stamp, int) or not 10**12 <= stamp < 10**13:
                raise ValueError('invalid content or 13-digit timestamp')
            entry = (msg['role'], content, stamp)
            identifier = optional_id(msg, 'id')
            # Anonymous rows retain the largest multiplicity witnessed in one
            # upload. Positions relative to other messages can shift on retry.
            occurrence = 1
            if identifier is None:
                occurrence = occurrences.get(entry, 0) + 1
                occurrences[entry] = occurrence
            # Keep both legacy hashes for ordinary anonymous rows.
            if conversation is not None or identifier is not None or occurrence > 1:
                entry += (('v2', conversation, identifier, occurrence),)
            normalized.append(entry)
            anonymous.append(identifier is None)
        digest = hashlib.sha256(json.dumps([source, normalized], ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
        received = int(time.time() * 1000)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            existing = self.db.execute('SELECT id FROM batches WHERE tenant=? AND character=? AND digest=?', (tenant, character, digest)).fetchone()
            if existing:
                batch = existing[0]
                # A schema-1 batch has no mapping until the next full replay.
                if self.db.execute('SELECT 1 FROM batch_items WHERE batch_id=? LIMIT 1', (batch,)).fetchone():
                    return self._receipt(batch, received, 0, sum(anonymous), True)
            else:
                batch = self.db.execute(
                    'INSERT INTO batches(tenant,character,digest,source,received_ms) VALUES(?,?,?,?,?)',
                    (tenant, character, digest, source, received)).lastrowid
            inserted = ambiguous = 0
            room = identity_digest(conversation)
            for index, entry in enumerate(normalized):
                role, content, stamp = entry[:3]
                fingerprint = hashlib.sha256(json.dumps([source, *entry], ensure_ascii=False).encode()).hexdigest()
                result = self.db.execute('INSERT OR IGNORE INTO messages(batch_id,tenant,character,ordinal,role,content,timestamp_ms,source,fingerprint) VALUES(?,?,?,?,?,?,?,?,?)', (batch, tenant, character, index, role, content, stamp, source, fingerprint))
                inserted += result.rowcount
                if result.rowcount:
                    mid = result.lastrowid
                else:
                    ambiguous += int(anonymous[index])
                    mid, = self.db.execute(
                        'SELECT id FROM messages WHERE tenant=? AND character=? AND fingerprint=?',
                        (tenant, character, fingerprint)).fetchone()
                self.db.execute('INSERT INTO batch_items VALUES(?,?,?,?,?)',
                                (batch, index, mid, anonymous[index], room))
            return self._receipt(batch, received, inserted, ambiguous, bool(existing))

    def _receipt(self, batch, received, inserted, ambiguous, duplicate):
        receipt = self.db.execute(
            'INSERT INTO receipts(batch_id,received_ms,inserted,ambiguous) VALUES(?,?,?,?)',
            (batch, received, inserted, ambiguous)).lastrowid
        return {'batch_id': batch, 'inserted': inserted, 'duplicate': duplicate,
                'receipt_id': receipt, 'ambiguous': ambiguous}

    def record(self, tenant, character, text, source_message_id=None, *, request_id=None):
        self.scope(tenant, character)
        if not isinstance(text, str) or not text.strip() or len(text) > 100000:
            raise ValueError('invalid memory text')
        now = int(time.time() * 1000)
        request = identity_digest(optional_id({'request_id': request_id}, 'request_id'))
        with self.db:
            if request is not None:
                self.db.execute('BEGIN IMMEDIATE')
                previous = self.db.execute(
                    'SELECT r.memory_id,v.text,v.source_message_id FROM record_requests r '
                    'JOIN memory_versions v ON v.memory_id=r.memory_id AND v.version=1 '
                    'WHERE r.tenant=? AND r.character=? AND r.request_digest=?',
                    (tenant, character, request)).fetchone()
                if previous:
                    if previous[1:] != (text, source_message_id):
                        raise ValueError('request_id reused with different content')
                    return f'mem-{previous[0]}'
            cursor = self.db.execute('INSERT INTO memories(tenant,character,text,created_ms) VALUES(?,?,?,?)', (tenant, character, text, now))
            self.db.execute('INSERT INTO memory_versions(memory_id,version,text,created_ms,source_message_id) VALUES(?,1,?,?,?)', (cursor.lastrowid, text, now, source_message_id))
            if request is not None:
                self.db.execute('INSERT INTO record_requests VALUES(?,?,?,?)',
                                (tenant, character, request, cursor.lastrowid))
            return f'mem-{cursor.lastrowid}'

    def read(self, tenant, character, memory_id):
        self.scope(tenant, character)
        if not isinstance(memory_id, str) or not memory_id.startswith('mem-') or not memory_id[4:].isdigit():
            raise ValueError('invalid memory id')
        return self.db.execute('SELECT text FROM memories WHERE id=? AND tenant=? AND character=?', (int(memory_id[4:]), tenant, character)).fetchone()

    def search(self, tenant, character, query, limit=5):
        self.scope(tenant, character)
        if not isinstance(query, str) or not 0 < len(query) <= 500 or isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 30:
            raise ValueError('invalid search')
        term = '%' + query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        rows = self.db.execute('SELECT id,text,created_ms FROM memories WHERE tenant=? AND character=? AND (text LIKE ? ESCAPE "\\" OR date(created_ms/1000, "unixepoch") LIKE ? ESCAPE "\\") ORDER BY created_ms DESC,id DESC LIMIT ?', (tenant, character, term, term, limit)).fetchall()
        # NJJ sends the whole message. Only relax sentence punctuation on a
        # literal miss. Never change stored text, widen scope or match empty terms.
        if not rows and any(ord(c) in SENTENCE_MARKS for c in query):
            normalized = sentence_form(query).rstrip('，')
            if sum(c.isalnum() for c in normalized) >= 4:
                rows = self.db.execute(
                    'SELECT id,text,created_ms FROM memories WHERE tenant=? AND character=? '
                    'AND instr(lower(sentence_form(text)),lower(?))>0 '
                    'ORDER BY created_ms DESC,id DESC LIMIT ?',
                    (tenant, character, normalized, limit)).fetchall()
        return [f'mem-{id} {text}' for id, text, _ in rows]

    def backup(self, target):
        copy_database(self.db, target)


def copy_database(source, target):
    """Take a complete SQLite snapshot, including committed WAL pages."""
    target = Path(target)
    version = source.execute("PRAGMA user_version").fetchone()[0]
    if version not in (1, 2):
        raise ValueError("unsupported Black Box schema")
    required = {"messages", "batches", "memories", "memory_versions"}
    if version == 2:
        required.update({'batch_items', 'receipts', 'record_requests'})
    tables = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not required <= tables:
        raise ValueError("missing Black Box tables")
    if any(Path(str(target) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")):
        raise FileExistsError("target has existing SQLite sidecars")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.touch(exist_ok=False)
    try:
        with closing(sqlite3.connect(target)) as copy:
            source.backup(copy)
            if (copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]
                    or copy.execute("PRAGMA foreign_key_check").fetchone() is not None):
                raise ValueError("backup integrity failed")
    except BaseException:
        target.unlink(missing_ok=True)
        raise
