"""Atomic, credential-scoped, user-initiated phone snapshots."""
import hashlib
import json
import time
from datetime import datetime, timezone

SCHEMA = 'safehouse-blackbox-v1'
MAX_BYTES = 200 * 1024


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def transfer(store, tenant, character, name, args):
    cursor = args.get('cursor', 0)
    if type(cursor) is not int or cursor < 0 or cursor > 2**63 - 1:
        raise ValueError('invalid cursor')
    if name == 'export_bundle':
        records = []
        used = 0
        rows = store.db.execute(
            'SELECT memory_id, payload, character_name FROM external_memories '
            'WHERE tenant=? AND character=? AND memory_id>? ORDER BY memory_id LIMIT 101',
            (tenant, character, cursor))
        title = character
        more = None
        for mid, payload, title in rows:
            used += len(payload.encode()) + 1
            if len(records) == 100 or used > MAX_BYTES and records:
                more = cursor
                break
            records.append(json.loads(payload))
            cursor = mid
        return dict(schema=SCHEMA, records=records, characterId=character, characterName=title,
                    exportedAt=datetime.now(timezone.utc).isoformat(), next_cursor=more)
    if args.get('characterId', character) != character:
        raise PermissionError('actor mismatch')
    records = args.get('records')
    title = args.get('characterName', character)
    if (args.get('schema', SCHEMA) != SCHEMA or not isinstance(records, list)
            or not 1 <= len(records) <= 100 or not isinstance(title, str) or len(title) > 256
            or len(encode(args).encode()) > MAX_BYTES):
        raise ValueError('invalid bundle or batch exceeds 100 records / 200 KiB')
    result = dict(added=0, updated=0, skipped=0, mapping=[], next_cursor=cursor + len(records))
    seen = set()
    with store.db:
        store.db.execute('BEGIN IMMEDIATE')
        for item in records:
            if not isinstance(item, dict):
                raise ValueError('invalid record')
            key, text, status = item.get('id'), item.get('content'), item.get('status', 'active')
            if (not isinstance(key, str) or not key.strip() or len(key) > 256 or key in seen
                    or not isinstance(text, str) or not text.strip()
                    or status not in ('active', 'finished_cold', 'locked')
                    or any(not isinstance(item.get(k, []), list) for k in ('versions', 'links', 'sourceMessageIds'))):
                raise ValueError('invalid or duplicate bundle record')
            seen.add(key)
            payload = encode(item)
            digest = hashlib.sha256(payload.encode()).hexdigest()
            scope = (tenant, character, key)
            previous = store.db.execute(
                'SELECT memory_id, content_digest FROM external_memories '
                'WHERE tenant=? AND character=? AND local_id=?', scope).fetchone()
            locked = False
            if not previous:
                mid = store._record_in_tx(tenant, character, text, status=status)
                action = 'added'
            else:
                mid = f'mem-{previous[0]}'
                locked = previous[1] != digest and store.get_status(tenant, character, mid) == 'locked'
                action = 'skipped' if locked or previous[1] == digest else 'updated'
                if action == 'updated':
                    store._update_memory_in_tx(tenant, character, mid, text)
                    store._set_status_in_tx(tenant, character, mid, status)
            if action != 'skipped':
                store.db.execute('INSERT OR REPLACE INTO external_memories '
                                 '(tenant,character,local_id,memory_id,content_digest,updated_ms,payload,character_name) '
                                 'VALUES(?,?,?,?,?,?,?,?)',
                                 (*scope, int(mid[4:]), digest, int(time.time()*1000), payload, title))
            result[action] += 1
            result['mapping'].append(dict(local_id=key, memory_id=mid, locked=locked))
    return result
