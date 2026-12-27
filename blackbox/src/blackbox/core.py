"""Minimal SQLite memory store with credential-bound scopes."""
from array import array
from contextlib import closing
import hashlib
import heapq
import json
import math
from operator import mul
import re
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


UNDATED_SCHEMA = '''
CREATE TABLE IF NOT EXISTS undated_messages (
 id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
 tenant TEXT NOT NULL, character TEXT NOT NULL, ordinal INTEGER NOT NULL,
 role TEXT NOT NULL, content TEXT NOT NULL, received_ms INTEGER NOT NULL,
 source TEXT NOT NULL, fingerprint TEXT NOT NULL,
 UNIQUE(tenant, character, fingerprint));
CREATE INDEX IF NOT EXISTS undated_scope ON undated_messages(tenant, character, id);
'''


STAGE2_SCHEMA = '''
CREATE INDEX IF NOT EXISTS memories_scope_status ON memories(tenant, character, status);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
 text, content='memories', content_rowid='id', tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
 INSERT INTO memories_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
 INSERT INTO memories_fts(memories_fts, rowid, text) VALUES('delete', old.id, old.text);
END;
CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE OF text ON memories BEGIN
 INSERT INTO memories_fts(memories_fts, rowid, text) VALUES('delete', old.id, old.text);
 INSERT INTO memories_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
 content, content='messages', content_rowid='id', tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
 INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
 INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.id, old.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF content ON messages BEGIN
 INSERT INTO messages_fts(messages_fts, rowid, content) VALUES('delete', old.id, old.content);
 INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TABLE IF NOT EXISTS embeddings (
 owner_type TEXT NOT NULL CHECK(owner_type IN ('memory', 'message')),
 owner_id INTEGER NOT NULL,
 tenant TEXT NOT NULL,
 character TEXT NOT NULL,
 model TEXT NOT NULL,
 dim INTEGER NOT NULL,
 vector BLOB NOT NULL,
 norm REAL NOT NULL,
 updated_ms INTEGER NOT NULL,
 PRIMARY KEY(owner_type, owner_id, model));
CREATE INDEX IF NOT EXISTS embeddings_scope ON embeddings(tenant, character, owner_type, model);
CREATE TABLE IF NOT EXISTS organizer_progress (
 tenant TEXT NOT NULL,
 character TEXT NOT NULL,
 last_message_id INTEGER NOT NULL DEFAULT 0,
 updated_ms INTEGER NOT NULL,
 PRIMARY KEY(tenant, character));
CREATE TABLE IF NOT EXISTS organizer_runs (
 id INTEGER PRIMARY KEY,
 tenant TEXT NOT NULL,
 character TEXT NOT NULL,
 day TEXT NOT NULL,
 started_ms INTEGER NOT NULL,
 finished_ms INTEGER,
 status TEXT NOT NULL,
 input_messages INTEGER NOT NULL DEFAULT 0,
 memories_created INTEGER NOT NULL DEFAULT 0,
 memories_updated INTEGER NOT NULL DEFAULT 0,
 prompt_tokens INTEGER NOT NULL DEFAULT 0,
 completion_tokens INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS organizer_runs_scope_day ON organizer_runs(tenant, character, day);
'''

VALID_STATUSES = ('active', 'finished_cold', 'locked')
_FTS_QUESTION_STOP = re.compile(
    r'(?:请问|你记得|你还记得|还记得吗|记得吗|告诉我|是什么|是多少|怎么样|怎么了|在哪里|在哪儿|是谁|什么|哪些|哪个|多少|有没有|吗|呢|啊|呀|吧)'
)


def _fts_quote(term):
    return '"' + term.replace('"', '""') + '"'


def _fts_tokens(query):
    """Extract clean >=3-char segments for SQLite FTS5 trigram queries."""
    if '%' in query:
        return []
    cleaned = _FTS_QUESTION_STOP.sub(' ', query.strip())
    parts = re.findall(r'[\u4e00-\u9fff]{3,}|[A-Za-z0-9_-]{3,}', cleaned)
    seen = set()
    tokens = []
    for part in parts:
        # Split long Chinese runs on common possessive/verb connectors ("的", "了", "在", "养了", "去过")
        subs = re.split(r'(?:的|了|在|是|有|和|与|给|把|被)', part) if re.match(r'^[\u4e00-\u9fff]+$', part) else [part]
        for sub in subs:
            if len(sub) >= 3 and sub not in seen:
                seen.add(sub)
                tokens.append(sub)
        if len(part) >= 3 and part not in seen:
            seen.add(part)
            tokens.append(part)
    return tokens[:8]


def _pack_vector(vector):
    if not isinstance(vector, (list, tuple)) or not vector:
        raise ValueError('invalid embedding vector')
    arr = array('f', (float(x) for x in vector))
    norm = math.sqrt(math.fsum(x * x for x in arr))
    if not math.isfinite(norm) or norm <= 0.0:
        raise ValueError('invalid embedding norm')
    return arr.tobytes(), len(arr), norm


def _cosine_blob(query_arr, query_norm, blob, norm):
    if norm <= 0.0 or query_norm <= 0.0:
        return 0.0
    vec = array('f')
    vec.frombytes(blob)
    if len(vec) != len(query_arr):
        return 0.0
    dot = math.fsum(map(mul, query_arr, vec))
    return dot / (query_norm * norm)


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


def _timestamp_kind(msg):
    if not isinstance(msg, dict) or 'timestamp' not in msg:
        return 'missing'
    stamp = msg['timestamp']
    if isinstance(stamp, bool):
        return 'bool'
    if type(stamp) is int:
        return 'valid' if 10**12 <= stamp < 10**13 else 'range'
    if stamp is None:
        return 'null'
    if isinstance(stamp, str):
        return 'string'
    if isinstance(stamp, float):
        if math.isfinite(stamp):
            return 'float_int' if stamp.is_integer() else 'float_frac'
        return 'other'
    if isinstance(stamp, (list, dict)):
        return 'container'
    return 'other'


def classify_timestamp_batch(messages):
    """Return (whitelist_kind, has_valid_rows) for failed timestamp batches. Never records raw values."""
    kinds = [_timestamp_kind(msg) for msg in messages]
    bad = {k for k in kinds if k != 'valid'}
    partial = 'valid' in kinds and bool(bad)
    if not bad:
        return 'other', False
    if len(bad) > 1:
        return 'mixed', partial
    kind = next(iter(bad))
    if kind in ('missing', 'null', 'bool', 'float_int', 'float_frac', 'container', 'other'):
        return kind, partial
    return 'other', partial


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
        if version > 6:
            raise ValueError('database version is newer than server')
        if version < 5:
            with self.db:
                sql = 'BEGIN IMMEDIATE;\n'
                if version < 1:
                    sql += SCHEMA
                if version < 2:
                    sql += DELIVERY_SCHEMA
                if version < 3:
                    sql += UNDATED_SCHEMA
                self.db.executescript(sql)
                cols = {row[1] for row in self.db.execute('PRAGMA table_info(memories)')}
                if 'status' not in cols:
                    self.db.execute(
                        "ALTER TABLE memories ADD COLUMN status TEXT NOT NULL DEFAULT 'active' "
                        "CHECK (status IN ('active', 'finished_cold', 'locked'))"
                    )
                bi_cols = {row[1] for row in self.db.execute('PRAGMA table_info(batch_items)')}
                if 'external_id_digest' not in bi_cols:
                    self.db.execute('ALTER TABLE batch_items ADD COLUMN external_id_digest TEXT')
                self.db.execute(
                    'CREATE INDEX IF NOT EXISTS batch_items_ext_id ON batch_items(external_id_digest)'
                )
                if version < 4:
                    self.db.executescript(
                        STAGE2_SCHEMA
                        + "INSERT INTO memories_fts(memories_fts) VALUES('rebuild');\n"
                        + "INSERT INTO messages_fts(messages_fts) VALUES('rebuild');\n"
                    )
                self.db.execute('PRAGMA user_version=5')

        self.scan_limit = 3000
        self.item_limit = 10
        self.offset_minutes = 480
        self.embed_fail = {}
        if version < 6:
            with self.db:
                self.db.executescript("""
                    BEGIN IMMEDIATE;
                    CREATE TABLE external_memories (
                        tenant TEXT NOT NULL, character TEXT NOT NULL, local_id TEXT NOT NULL,
                        memory_id INTEGER NOT NULL UNIQUE REFERENCES memories(id),
                        content_digest TEXT NOT NULL, updated_ms INTEGER NOT NULL,
                        payload TEXT NOT NULL, character_name TEXT NOT NULL,
                        PRIMARY KEY(tenant,character,local_id));
                    ALTER TABLE organizer_runs ADD COLUMN dropped INTEGER NOT NULL DEFAULT 0;
                    CREATE INDEX embeddings_recent ON embeddings(tenant,character,owner_type,model,dim,owner_id);
                    INSERT OR IGNORE INTO messages(batch_id,tenant,character,ordinal,role,content,timestamp_ms,source,fingerprint)
                        SELECT batch_id,tenant,character,ordinal,role,content,received_ms,source,fingerprint
                        FROM undated_messages ORDER BY id;
                    CREATE TRIGGER undated_to_messages AFTER INSERT ON undated_messages BEGIN
                        INSERT OR IGNORE INTO messages(batch_id,tenant,character,ordinal,role,content,timestamp_ms,source,fingerprint)
                        VALUES(new.batch_id,new.tenant,new.character,new.ordinal,new.role,new.content,new.received_ms,new.source,new.fingerprint);
                    END;
                    PRAGMA user_version=6;
                """)

    def recover_runs(self):
        with self.db:
            self.db.execute("UPDATE organizer_runs SET status='error',finished_ms=? WHERE status='running'",
                            (int(time.time()*1000),))

    def embed_failed(self, tenant, character):
        key = (tenant, character)
        self.embed_fail[key] = self.embed_fail.get(key, 0) + 1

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
        ext_ids = []
        for msg in messages:
            if not isinstance(msg, dict) or not isinstance(msg.get('role'), str) or not msg['role']:
                raise ValueError('invalid role')
            content = msg.get('content')
            if not isinstance(content, str) or len(content) > 100000:
                raise ValueError('invalid content')
            if 'timestamp' not in msg:
                raise ValueError('invalid timestamp type')
            stamp = msg['timestamp']
            if stamp is not None:
                if type(stamp) is not int:
                    raise ValueError('timestamp string' if isinstance(stamp, str) else 'invalid timestamp type')
                if not 10**12 <= stamp < 10**13:
                    raise ValueError('invalid timestamp range')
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
            ext_ids.append(identity_digest(identifier))
        digest = hashlib.sha256(json.dumps([source, normalized], ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
        received = int(time.time() * 1000)
        undated_total = sum(1 for entry in normalized if entry[2] is None)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            existing = self.db.execute('SELECT id FROM batches WHERE tenant=? AND character=? AND digest=?', (tenant, character, digest)).fetchone()
            if existing:
                batch = existing[0]
                # A schema-1 batch has no mapping until the next full replay.
                if (self.db.execute('SELECT 1 FROM batch_items WHERE batch_id=? LIMIT 1', (batch,)).fetchone()
                        or self.db.execute('SELECT 1 FROM undated_messages WHERE batch_id=? LIMIT 1', (batch,)).fetchone()):
                    return self._receipt(batch, received, 0, sum(anonymous), True, undated_total, 0)
            else:
                batch = self.db.execute(
                    'INSERT INTO batches(tenant,character,digest,source,received_ms) VALUES(?,?,?,?,?)',
                    (tenant, character, digest, source, received)).lastrowid
            inserted = ambiguous = undated_inserted = 0
            room = identity_digest(conversation)
            for index, entry in enumerate(normalized):
                role, content, stamp = entry[:3]
                fingerprint = hashlib.sha256(json.dumps([source, *entry], ensure_ascii=False).encode()).hexdigest()
                if stamp is None:
                    result = self.db.execute(
                        'INSERT OR IGNORE INTO undated_messages(batch_id,tenant,character,ordinal,role,content,received_ms,source,fingerprint) VALUES(?,?,?,?,?,?,?,?,?)',
                        (batch, tenant, character, index, role, content, received, source, fingerprint))
                    undated_inserted += result.rowcount
                    if not result.rowcount:
                        ambiguous += int(anonymous[index])
                    continue
                result = self.db.execute('INSERT OR IGNORE INTO messages(batch_id,tenant,character,ordinal,role,content,timestamp_ms,source,fingerprint) VALUES(?,?,?,?,?,?,?,?,?)', (batch, tenant, character, index, role, content, stamp, source, fingerprint))
                inserted += result.rowcount
                if result.rowcount:
                    mid = result.lastrowid
                else:
                    ambiguous += int(anonymous[index])
                    mid, = self.db.execute(
                        'SELECT id FROM messages WHERE tenant=? AND character=? AND fingerprint=?',
                        (tenant, character, fingerprint)).fetchone()
                self.db.execute(
                    'INSERT INTO batch_items(batch_id,ordinal,message_id,anonymous,conversation_digest,external_id_digest) '
                    'VALUES(?,?,?,?,?,?)',
                    (batch, index, mid, anonymous[index], room, ext_ids[index]))
            return self._receipt(batch, received, inserted, ambiguous, bool(existing), undated_total, undated_inserted)

    def _receipt(self, batch, received, inserted, ambiguous, duplicate, undated=0, undated_inserted=0):
        receipt = self.db.execute(
            'INSERT INTO receipts(batch_id,received_ms,inserted,ambiguous) VALUES(?,?,?,?)',
            (batch, received, inserted, ambiguous)).lastrowid
        return {'batch_id': batch, 'inserted': inserted, 'duplicate': duplicate,
                'receipt_id': receipt, 'ambiguous': ambiguous,
                'undated': undated, 'undated_inserted': undated_inserted}

    def _record_in_tx(self, tenant, character, text, source_message_id=None, *, request_id=None, status='active'):
        self.scope(tenant, character)
        if not isinstance(text, str) or not text.strip() or len(text) > 100000:
            raise ValueError('invalid memory text')
        if status not in VALID_STATUSES:
            raise ValueError('invalid memory status')
        now = int(time.time() * 1000)
        request = identity_digest(optional_id({'request_id': request_id}, 'request_id'))
        if request is not None:
            previous = self.db.execute(
                'SELECT r.memory_id,v.text,v.source_message_id FROM record_requests r '
                'JOIN memory_versions v ON v.memory_id=r.memory_id AND v.version=1 '
                'WHERE r.tenant=? AND r.character=? AND r.request_digest=?',
                (tenant, character, request)).fetchone()
            if previous:
                if previous[1:] != (text, source_message_id):
                    raise ValueError('request_id reused with different content')
                return f'mem-{previous[0]}'
        cursor = self.db.execute(
            'INSERT INTO memories(tenant,character,text,created_ms,status) VALUES(?,?,?,?,?)',
            (tenant, character, text, now, status))
        self.db.execute(
            'INSERT INTO memory_versions(memory_id,version,text,created_ms,source_message_id) VALUES(?,1,?,?,?)',
            (cursor.lastrowid, text, now, source_message_id))
        if request is not None:
            self.db.execute('INSERT INTO record_requests VALUES(?,?,?,?)',
                            (tenant, character, request, cursor.lastrowid))
        return f'mem-{cursor.lastrowid}'

    def record(self, tenant, character, text, source_message_id=None, *, request_id=None, status='active'):
        self.scope(tenant, character)
        if not isinstance(text, str) or not text.strip() or len(text) > 100000:
            raise ValueError('invalid memory text')
        if status not in VALID_STATUSES:
            raise ValueError('invalid memory status')
        with self.db:
            if request_id is not None:
                self.db.execute('BEGIN IMMEDIATE')
            return self._record_in_tx(
                tenant, character, text, source_message_id,
                request_id=request_id, status=status)

    def _parse_memory_id(self, memory_id):
        if not isinstance(memory_id, str) or not memory_id.startswith('mem-') or not memory_id[4:].isdigit():
            raise ValueError('invalid memory id')
        return int(memory_id[4:])

    def read(self, tenant, character, memory_id):
        self.scope(tenant, character)
        mid = self._parse_memory_id(memory_id)
        return self.db.execute(
            'SELECT text FROM memories WHERE id=? AND tenant=? AND character=?',
            (mid, tenant, character)).fetchone()

    def _set_status_in_tx(self, tenant, character, memory_id, status):
        self.scope(tenant, character)
        if status not in VALID_STATUSES:
            raise ValueError('invalid memory status')
        mid = self._parse_memory_id(memory_id)
        cur = self.db.execute(
            'UPDATE memories SET status=? WHERE id=? AND tenant=? AND character=?',
            (status, mid, tenant, character))
        if cur.rowcount == 0:
            raise LookupError('memory not found')
        return status

    def set_status(self, tenant, character, memory_id, status):
        self.scope(tenant, character)
        if status not in VALID_STATUSES:
            raise ValueError('invalid memory status')
        self._parse_memory_id(memory_id)
        with self.db:
            return self._set_status_in_tx(tenant, character, memory_id, status)

    def get_status(self, tenant, character, memory_id):
        self.scope(tenant, character)
        mid = self._parse_memory_id(memory_id)
        row = self.db.execute(
            'SELECT status FROM memories WHERE id=? AND tenant=? AND character=?',
            (mid, tenant, character)).fetchone()
        if row is None:
            raise LookupError('memory not found')
        return row[0]

    def _update_memory_in_tx(self, tenant, character, memory_id, text, source_message_id=None, *, allow_locked=False):
        self.scope(tenant, character)
        if not isinstance(text, str) or not text.strip() or len(text) > 100000:
            raise ValueError('invalid memory text')
        mid = self._parse_memory_id(memory_id)
        now = int(time.time() * 1000)
        row = self.db.execute(
            'SELECT version, status FROM memories WHERE id=? AND tenant=? AND character=?',
            (mid, tenant, character)).fetchone()
        if row is None:
            raise LookupError('memory not found')
        version, status = row
        if status == 'locked' and not allow_locked:
            raise PermissionError('memory is locked')
        new_version = version + 1
        self.db.execute(
            'UPDATE memories SET text=?, version=? WHERE id=? AND tenant=? AND character=?',
            (text, new_version, mid, tenant, character))
        self.db.execute(
            'INSERT INTO memory_versions(memory_id,version,text,created_ms,source_message_id) VALUES(?,?,?,?,?)',
            (mid, new_version, text, now, source_message_id))
        # Invalidate stale embeddings so old semantics never match the updated text.
        self.db.execute(
            "DELETE FROM embeddings WHERE owner_type='memory' AND owner_id=? AND tenant=? AND character=?",
            (mid, tenant, character))
        return new_version

    def update_memory(self, tenant, character, memory_id, text, source_message_id=None, *, allow_locked=False):
        self.scope(tenant, character)
        if not isinstance(text, str) or not text.strip() or len(text) > 100000:
            raise ValueError('invalid memory text')
        self._parse_memory_id(memory_id)
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            return self._update_memory_in_tx(
                tenant, character, memory_id, text, source_message_id,
                allow_locked=allow_locked)

    def fts_search_memories(self, tenant, character, query, limit=10, *, include_cold=False):
        self.scope(tenant, character)
        statuses = VALID_STATUSES if include_cold else ('active', 'locked')
        placeholders = ','.join('?' for _ in statuses)
        cleaned = query.strip()
        exprs = []
        if len(cleaned) >= 3:
            exprs.append(_fts_quote(cleaned))
        tokens = _fts_tokens(cleaned)
        if len(tokens) >= 2:
            and_expr = ' AND '.join(_fts_quote(tok) for tok in tokens)
            if and_expr not in exprs:
                exprs.append(and_expr)
        elif len(tokens) == 1:
            single_expr = _fts_quote(tokens[0])
            if single_expr not in exprs:
                exprs.append(single_expr)
        seen = set()
        results = []
        for expr in exprs:
            if len(results) >= limit:
                break
            try:
                rows = self.db.execute(
                    f'SELECT m.id, m.text, m.created_ms FROM memories_fts f '
                    f'JOIN memories m ON m.id = f.rowid '
                    f'WHERE memories_fts MATCH ? AND m.tenant=? AND m.character=? '
                    f'AND m.status IN ({placeholders}) '
                    f'ORDER BY bm25(memories_fts), m.created_ms DESC, m.id DESC LIMIT ?',
                    (expr, tenant, character, *statuses, limit)).fetchall()
            except sqlite3.OperationalError:
                continue
            for mid, text, created_ms in rows:
                if mid not in seen:
                    seen.add(mid)
                    results.append((mid, text, created_ms))
                    if len(results) >= limit:
                        break
        return results

    def fts_search_messages(self, tenant, character, query, limit=10, *, min_id=0, min_timestamp_ms=0):
        self.scope(tenant, character)
        cleaned = query.strip()
        exprs = []
        if len(cleaned) >= 3:
            exprs.append(_fts_quote(cleaned))
        tokens = _fts_tokens(cleaned)
        if tokens:
            expr = ' OR '.join(_fts_quote(tok) for tok in tokens)
            if expr not in exprs:
                exprs.append(expr)
        seen = set()
        results = []
        for expr in exprs:
            if len(results) >= limit:
                break
            try:
                rows = self.db.execute(
                    'SELECT m.id, m.role, m.content, m.timestamp_ms FROM messages_fts f '
                    'JOIN messages m ON m.id = f.rowid '
                    'WHERE messages_fts MATCH ? AND m.tenant=? AND m.character=? '
                    'AND m.id > ? AND m.timestamp_ms >= ? '
                    'ORDER BY bm25(messages_fts), m.timestamp_ms DESC, m.id DESC LIMIT ?',
                    (expr, tenant, character, min_id, min_timestamp_ms, limit)).fetchall()
            except sqlite3.OperationalError:
                continue
            for row in rows:
                if row[0] not in seen:
                    seen.add(row[0])
                    results.append(row)
                    if len(results) >= limit:
                        break
        return results

    def upsert_embedding(self, tenant, character, owner_type, owner_id, model, vector, *, expected_version=None):
        self.scope(tenant, character)
        if owner_type not in ('memory', 'message'):
            raise ValueError('invalid embedding owner_type')
        if not isinstance(model, str) or not 0 < len(model) <= 128:
            raise ValueError('invalid embedding model')
        blob, dim, norm = _pack_vector(vector)
        now = int(time.time() * 1000)
        oid = int(owner_id)
        with self.db:
            if owner_type == 'memory' and expected_version is not None:
                row = self.db.execute(
                    'SELECT version FROM memories WHERE id=? AND tenant=? AND character=?',
                    (oid, tenant, character)).fetchone()
                if row is None or row[0] != expected_version:
                    return False
            self.db.execute(
                'INSERT INTO embeddings(owner_type,owner_id,tenant,character,model,dim,vector,norm,updated_ms) '
                'VALUES(?,?,?,?,?,?,?,?,?) '
                'ON CONFLICT(owner_type,owner_id,model) DO UPDATE SET '
                'dim=excluded.dim, vector=excluded.vector, norm=excluded.norm, updated_ms=excluded.updated_ms',
                (owner_type, oid, tenant, character, model, dim, blob, norm, now))
            return True

    def missing_embeddings(self, tenant, character, model):
        return self.db.execute("""
            SELECT m.id,m.text,m.version FROM memories m
            LEFT JOIN embeddings e ON e.owner_type='memory' AND e.owner_id=m.id AND e.model=?
            WHERE m.tenant=? AND m.character=? AND e.owner_id IS NULL ORDER BY m.id LIMIT 16
        """, (model, tenant, character)).fetchall()

    def vector_search_memories(self, tenant, character, model, query_vector, limit=10, *, include_cold=False, min_score=0.55):
        self.scope(tenant, character)
        qblob, qdim, qnorm = _pack_vector(query_vector)
        qarr = array('f')
        qarr.frombytes(qblob)
        statuses = VALID_STATUSES if include_cold else ('active', 'locked')
        placeholders = ','.join('?' for _ in statuses)
        rows = self.db.execute(
            f'SELECT m.id, m.text, e.vector, e.norm FROM embeddings e '
            f'JOIN memories m ON m.id = e.owner_id '
            f"WHERE e.owner_type='memory' AND e.tenant=? AND e.character=? AND e.model=? AND e.dim=? "
            f'AND m.tenant=? AND m.character=? AND m.status IN ({placeholders}) '
            'ORDER BY e.owner_id DESC LIMIT ?',
            (tenant, character, model, qdim, tenant, character, *statuses, self.scan_limit))

        # At most one vector per memory/model. On ties the newer ID wins.
        best = []
        with closing(rows):
            if limit <= 0:
                return []
            for mid, text, blob, norm in rows:
                score = _cosine_blob(qarr, qnorm, blob, norm)
                if score >= min_score:
                    hit = (score, mid, text)
                    if len(best) < limit:
                        heapq.heappush(best, hit)
                    elif hit > best[0]:
                        heapq.heapreplace(best, hit)
        return [(mid, text, score) for score, mid, text in sorted(best, reverse=True)]

    def search_rows(self, tenant, character, query, limit=5, *, include_cold=False):
        self.scope(tenant, character)
        if not isinstance(query, str) or not 0 < len(query) <= 500 or isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 30:
            raise ValueError('invalid search')
        statuses = VALID_STATUSES if include_cold else ('active', 'locked')
        placeholders = ','.join('?' for _ in statuses)
        term = '%' + query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        rows = self.db.execute(
            f'SELECT id,text,created_ms FROM memories WHERE tenant=? AND character=? '
            f'AND status IN ({placeholders}) '
            f"AND (text LIKE ? ESCAPE '\\' OR date(created_ms/1000 + ?, 'unixepoch') LIKE ? ESCAPE '\\') "
            f'ORDER BY created_ms DESC,id DESC LIMIT ?',
            (tenant, character, *statuses, term, self.offset_minutes * 60, term, limit)).fetchall()
        # NJJ sends the whole message. Only relax sentence punctuation on a
        # literal miss. Never change stored text, widen scope or match empty terms.
        if not rows and any(ord(c) in SENTENCE_MARKS for c in query):
            normalized = sentence_form(query).rstrip('，')
            if sum(c.isalnum() for c in normalized) >= 4:
                rows = self.db.execute(
                    f'SELECT id,text,created_ms FROM memories WHERE tenant=? AND character=? '
                    f'AND status IN ({placeholders}) '
                    f'AND instr(lower(sentence_form(text)),lower(?))>0 '
                    f'ORDER BY created_ms DESC,id DESC LIMIT ?',
                    (tenant, character, *statuses, normalized, limit)).fetchall()
        if not rows:
            rows = self.fts_search_memories(
                tenant, character, query, limit=limit, include_cold=include_cold)
        return rows

    def search(self, tenant, character, query, limit=5, *, include_cold=False):
        rows = self.search_rows(tenant, character, query, limit, include_cold=include_cold)
        return [f'mem-{id} {text}' for id, text, _ in rows]

    def backup(self, target):
        copy_database(self.db, target)

    # ── Public organizer storage boundary (keeps organizer.py decoupled from SQLite internals) ──

    def organizer_daily_usage(self, tenant, character, day):
        self.scope(tenant, character)
        return self.db.execute(
            'SELECT count(*), coalesce(sum(prompt_tokens + completion_tokens), 0) '
            'FROM organizer_runs WHERE tenant=? AND character=? AND day=?',
            (tenant, character, day)).fetchone()

    def fetch_organizer_batch(self, tenant, character, *, batch_size):
        self.scope(tenant, character)
        prog = self.db.execute(
            'SELECT last_message_id FROM organizer_progress WHERE tenant=? AND character=?',
            (tenant, character)).fetchone()
        cursor = prog[0] if prog else 0
        rows = self.db.execute(
            'SELECT m.id, m.role, m.content, m.timestamp_ms, '
            "m.source || ':' || coalesce(b.conversation_digest, 'batch:' || m.batch_id), "
            'b.external_id_digest '
            'FROM messages m '
            'LEFT JOIN batch_items b ON b.batch_id = m.batch_id '
            'AND b.ordinal = m.ordinal AND b.message_id = m.id '
            'WHERE m.tenant=? AND m.character=? AND m.id>? '
            'ORDER BY m.id ASC LIMIT ?',
            (tenant, character, cursor, int(batch_size))).fetchall()
        edited_mids = set()
        if rows and cursor > 0:
            batch_ext_ids = {r[5] for r in rows if r[5] is not None}
            if batch_ext_ids:
                ph = ','.join('?' for _ in batch_ext_ids)
                prior_ext_ids = {
                    r[0] for r in self.db.execute(
                        f'SELECT DISTINCT b.external_id_digest FROM messages m '
                        f'JOIN batch_items b ON b.batch_id=m.batch_id AND b.ordinal=m.ordinal AND b.message_id=m.id '
                        f'WHERE m.tenant=? AND m.character=? AND m.id<=? AND b.external_id_digest IN ({ph})',
                        (tenant, character, cursor, *batch_ext_ids)).fetchall()
                }
                edited_mids = {r[0] for r in rows if r[5] in prior_ext_ids}
        return rows, edited_mids

    def advance_organizer_progress(self, tenant, character, last_message_id, now_ms):
        self.scope(tenant, character)
        with self.db:
            self.db.execute(
                'INSERT INTO organizer_progress(tenant,character,last_message_id,updated_ms) '
                'VALUES(?,?,?,?) ON CONFLICT(tenant,character) DO UPDATE SET '
                'last_message_id=excluded.last_message_id, updated_ms=excluded.updated_ms',
                (tenant, character, int(last_message_id), int(now_ms)))

    def list_active_memories_for_organizer(self, tenant, character, *, limit=20):
        self.scope(tenant, character)
        return self.db.execute(
            'SELECT id, text, status FROM memories WHERE tenant=? AND character=? '
            "AND status IN ('active', 'locked') ORDER BY id DESC LIMIT ?",
            (tenant, character, int(limit))).fetchall()

    def begin_organizer_run(self, tenant, character, day, started_ms, input_messages):
        self.scope(tenant, character)
        with self.db:
            return self.db.execute(
                'INSERT INTO organizer_runs(tenant,character,day,started_ms,status,input_messages) '
                'VALUES(?,?,?,?,?,?)',
                (tenant, character, day, int(started_ms), 'running', int(input_messages))).lastrowid

    def commit_organizer_run(
        self, tenant, character, *, run_id, last_message_id, valid_ids,
        memories, updates, prompt_tokens, completion_tokens,
    ):
        self.scope(tenant, character)
        created_items = []
        updated_items = []
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            for item in memories[:self.item_limit]:
                if not isinstance(item, dict):
                    raise TypeError('invalid memory item')
                raw_text = item.get('text')
                if raw_text is not None and not isinstance(raw_text, str):
                    raise TypeError('invalid memory text type')
                text = (raw_text or '').strip()
                src_id = item.get('source_message_id')
                status = item.get('status', 'active')
                if not text or type(src_id) is not int or src_id not in valid_ids:
                    continue
                if status not in ('active', 'finished_cold'):
                    status = 'active'
                req_id = f'org:{src_id}:{hashlib.sha256(text.encode()).hexdigest()[:32]}'
                if self.db.execute('SELECT 1 FROM record_requests WHERE tenant=? AND character=? AND request_digest=?',
                                   (tenant, character, identity_digest(req_id))).fetchone():
                    continue
                mid = self._record_in_tx(
                    tenant, character, text, source_message_id=src_id,
                    request_id=req_id, status=status)
                created_items.append((mid, text, 1))

            for item in updates[:self.item_limit]:
                if not isinstance(item, dict):
                    raise TypeError('invalid update item')
                mem_id = item.get('memory_id')
                raw_text = item.get('text')
                if raw_text is not None and not isinstance(raw_text, str):
                    raise TypeError('invalid update text type')
                text = (raw_text or '').strip()
                src_id = item.get('source_message_id')
                status = item.get('status')
                if not isinstance(mem_id, str) or type(src_id) is not int or src_id not in valid_ids:
                    continue
                try:
                    cur_status = self.get_status(tenant, character, mem_id)
                except (ValueError, LookupError):
                    continue
                if cur_status == 'locked':
                    continue
                if text and self.read(tenant, character, mem_id) != (text,):
                    try:
                        new_ver = self._update_memory_in_tx(
                            tenant, character, mem_id, text,
                            source_message_id=src_id, allow_locked=False)
                        updated_items.append((mem_id, text, new_ver))
                    except (PermissionError, ValueError, LookupError):
                        continue
                if status in ('active', 'finished_cold') and status != cur_status:
                    try:
                        self._set_status_in_tx(tenant, character, mem_id, status)
                    except (ValueError, LookupError):
                        pass

            done_ms = int(time.time() * 1000)
            self.db.execute(
                'INSERT INTO organizer_progress(tenant,character,last_message_id,updated_ms) '
                'VALUES(?,?,?,?) ON CONFLICT(tenant,character) DO UPDATE SET '
                'last_message_id=excluded.last_message_id, updated_ms=excluded.updated_ms',
                (tenant, character, int(last_message_id), done_ms))
            self.db.execute(
                "UPDATE organizer_runs SET finished_ms=?, status='ok', "
                'memories_created=?, memories_updated=?, prompt_tokens=?, completion_tokens=?, dropped=? '
                'WHERE id=?',
                (done_ms, len(created_items), len(updated_items),
                 int(prompt_tokens), int(completion_tokens), sum(max(0, len(items)-self.item_limit) for items in (memories, updates)), int(run_id)))
        return created_items, updated_items

    def fail_organizer_run(self, run_id, finished_ms):
        with self.db:
            self.db.execute(
                "UPDATE organizer_runs SET finished_ms=?, status='error' WHERE id=?",
                (int(finished_ms), int(run_id)))


def copy_database(source, target):
    """Take a complete SQLite snapshot, including committed WAL pages."""
    target = Path(target)
    version = source.execute("PRAGMA user_version").fetchone()[0]
    if version not in (1, 2, 3, 4, 5, 6):
        raise ValueError("unsupported Black Box schema")
    required = {"messages", "batches", "memories", "memory_versions"}
    if version >= 2:
        required.update({'batch_items', 'receipts', 'record_requests'})
    if version >= 3:
        required.add('undated_messages')
    if version >= 6:
        required.add('external_memories')
    if version >= 4:
        required.update({'embeddings', 'organizer_progress', 'organizer_runs', 'memories_fts', 'messages_fts'})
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
