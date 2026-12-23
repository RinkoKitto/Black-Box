"""Async lightweight memory organizer with Turn grouping, budget caps, and strict guardrails."""
from datetime import datetime, timedelta, timezone
import json
import socket
import threading
import time
import urllib.error
import urllib.request

from .embed import _validate_endpoint

TZ_SHANGHAI = timezone(timedelta(hours=8))
PLACEHOLDERS = frozenset({'[图片]', '[image]', '[视频]', '[语音]', '[表情]', '[sticker]', '[file]'})

SYSTEM_PROMPT = (
    "你是长期记忆整理助手。根据给定的对话片段与已有相关记忆，提取值得长期记住的事实、经历、约定或进展。\n"
    "规则：\n"
    "1. 只依据给出的消息，绝不编造动机、细节或未发生的结局；没有值得记录的新信息时返回空列表。\n"
    "2. 保持原语言，使用简洁第一人称或清晰事件陈述，每条不超过 200 字。\n"
    "3. 每条记忆必须附带来自输入消息的 source_message_id（整数）。\n"
    "4. 若某条新进展属于已有记忆的延续或完结，放到 updates 中，并可在明确完结时将 status 设为 finished_cold。\n"
    "5. 仅输出严格 JSON："
    '{"memories":[{"text":"...","source_message_id":123,"status":"active"}],'
    '"updates":[{"memory_id":"mem-1","text":"...","source_message_id":124,"status":"active"}]}\n'
)


def _today_str(now_ms=None):
    ts = (time.time() if now_ms is None else now_ms / 1000.0)
    return datetime.fromtimestamp(ts, tz=TZ_SHANGHAI).strftime('%Y-%m-%d')


def group_turns(rows, *, merge_window_ms=180_000):
    """Filter empty/placeholder rows and merge consecutive same-speaker messages within 3 minutes."""
    turns = []
    for mid, role, content, stamp in rows:
        if role not in ('user', 'assistant'):
            continue
        text = (content or '').strip()
        if not text or text.casefold() in PLACEHOLDERS:
            continue
        if (turns
                and turns[-1]['role'] == role
                and 0 <= stamp - turns[-1]['end_ms'] <= merge_window_ms
                and len(turns[-1]['text']) + len(text) + 1 <= 2000):
            turns[-1]['text'] += '\n' + text
            turns[-1]['end_ms'] = stamp
            turns[-1]['ids'].append(mid)
        else:
            turns.append({
                'role': role,
                'text': text,
                'start_ms': stamp,
                'end_ms': stamp,
                'ids': [mid],
            })
    return turns


def _extract_json(text):
    raw = (text or '').strip()
    if raw.startswith('```'):
        lines = raw.splitlines()
        if lines and lines[0].startswith('```'):
            lines = lines[1:]
        if lines and lines[-1].strip() == '```':
            lines = lines[:-1]
        raw = '\n'.join(lines).strip()
    start = raw.find('{')
    end = raw.rfind('}')
    if start == -1 or end == -1 or end < start:
        raise ValueError('no json object in organizer response')
    return json.loads(raw[start:end + 1])


class ChatClient:
    """Minimal OpenAI-compatible /v1/chat/completions client (stdlib only)."""

    def __init__(self, url, api_key, model, *, timeout_sec=30):
        self.url = _validate_endpoint(url)
        if not isinstance(api_key, str) or not api_key.strip():
            raise ValueError('invalid llm api_key')
        if not isinstance(model, str) or not 0 < len(model.strip()) <= 128:
            raise ValueError('invalid llm model')
        self.api_key = api_key.strip()
        self.model = model.strip()
        self.timeout_sec = max(5, min(int(timeout_sec), 120))

    def complete_json(self, system_prompt, user_prompt):
        payload = json.dumps({
            'model': self.model,
            'temperature': 0.2,
            'response_format': {'type': 'json_object'},
            'messages': [
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': user_prompt},
            ],
        }, ensure_ascii=False).encode('utf-8')
        req = urllib.request.Request(
            self.url,
            data=payload,
            headers={
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {self.api_key}',
            },
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                raw = resp.read()
        except (TimeoutError, socket.timeout) as exc:
            raise TimeoutError('llm request timed out') from exc
        except (urllib.error.URLError, OSError) as exc:
            raise RuntimeError('llm transport error') from exc
        data = json.loads(raw.decode('utf-8'))
        content = data['choices'][0]['message']['content']
        usage = data.get('usage') or {}
        return (
            _extract_json(content),
            int(usage.get('prompt_tokens') or 0),
            int(usage.get('completion_tokens') or 0),
        )


class Organizer:
    """Incremental, budget-capped memory organizer with strict scope & lock guardrails."""

    def __init__(self, store, store_lock, client, *, embedder=None,
                 batch_size=40, daily_max_calls=30, daily_max_tokens=60000,
                 merge_window_ms=180_000):
        self.store = store
        self.store_lock = store_lock
        self.client = client
        self.embedder = embedder
        self.batch_size = max(5, min(int(batch_size), 200))
        self.daily_max_calls = max(1, int(daily_max_calls))
        self.daily_max_tokens = max(1000, int(daily_max_tokens))
        self.merge_window_ms = max(0, int(merge_window_ms))
        self._failures = {}
        self._cooldown_until = {}

    def _within_budget(self, tenant, character, day):
        calls, tokens = self.store.db.execute(
            'SELECT count(*), coalesce(sum(prompt_tokens + completion_tokens), 0) '
            'FROM organizer_runs WHERE tenant=? AND character=? AND day=? AND status IN ("ok", "error")',
            (tenant, character, day)).fetchone()
        return calls < self.daily_max_calls and tokens < self.daily_max_tokens

    def run_once(self, tenant, character, *, now_ms=None):
        self.store.scope(tenant, character)
        now = int(time.time() * 1000) if now_ms is None else int(now_ms)
        scope = (tenant, character)
        if now < self._cooldown_until.get(scope, 0):
            return {'status': 'cooldown', 'created': 0, 'updated': 0}
        day = _today_str(now)
        with self.store_lock:
            if not self._within_budget(tenant, character, day):
                return {'status': 'budget_exhausted', 'created': 0, 'updated': 0}
            prog = self.store.db.execute(
                'SELECT last_message_id FROM organizer_progress WHERE tenant=? AND character=?',
                scope).fetchone()
            cursor = prog[0] if prog else 0
            rows = self.store.db.execute(
                'SELECT id, role, content, timestamp_ms FROM messages '
                'WHERE tenant=? AND character=? AND id>? '
                'ORDER BY id ASC LIMIT ?',
                (tenant, character, cursor, self.batch_size)).fetchall()
            if not rows:
                return {'status': 'idle', 'created': 0, 'updated': 0}
            last_id = rows[-1][0]
            turns = group_turns(rows, merge_window_ms=self.merge_window_ms)
            if not turns:
                with self.store.db:
                    self.store.db.execute(
                        'INSERT INTO organizer_progress(tenant,character,last_message_id,updated_ms) '
                        'VALUES(?,?,?,?) ON CONFLICT(tenant,character) DO UPDATE SET '
                        'last_message_id=excluded.last_message_id, updated_ms=excluded.updated_ms',
                        (tenant, character, last_id, now))
                return {'status': 'skipped_empty', 'created': 0, 'updated': 0}
            existing = self.store.db.execute(
                'SELECT id, text, status FROM memories WHERE tenant=? AND character=? '
                'AND status IN ("active", "locked") ORDER BY id DESC LIMIT 20',
                scope).fetchall()
            run_id = self.store.db.execute(
                'INSERT INTO organizer_runs(tenant,character,day,started_ms,status,input_messages) '
                'VALUES(?,?,?,?,?,?)',
                (tenant, character, day, now, 'running', len(rows))).lastrowid
            self.store.db.commit()

        valid_ids = {mid for turn in turns for mid in turn['ids']}
        user_lines = ['【已有活跃记忆】']
        if existing:
            for mid, text, status in existing:
                tag = ' [locked]' if status == 'locked' else ''
                user_lines.append(f'- mem-{mid}{tag}: {text}')
        else:
            user_lines.append('（无）')
        user_lines.append('\n【新增对话片段】')
        for turn in turns:
            t_day = _today_str(turn['start_ms'])
            id_tag = ','.join(str(i) for i in turn['ids'])
            user_lines.append(f'[{t_day} ids={id_tag}] {turn["role"]}: {turn["text"]}')
        user_prompt = '\n'.join(user_lines)

        try:
            result, prompt_tok, comp_tok = self.client.complete_json(SYSTEM_PROMPT, user_prompt)
        except Exception:
            fails = self._failures.get(scope, 0) + 1
            self._failures[scope] = fails
            backoff_ms = min(60_000 * (2 ** (fails - 1)), 3_600_000)
            self._cooldown_until[scope] = now + backoff_ms
            with self.store_lock:
                with self.store.db:
                    self.store.db.execute(
                        'UPDATE organizer_runs SET finished_ms=?, status="error" WHERE id=?',
                        (int(time.time() * 1000), run_id))
            return {'status': 'error', 'created': 0, 'updated': 0}

        self._failures[scope] = 0
        self._cooldown_until[scope] = 0
        created_items = []
        updated_items = []
        memories = result.get('memories') if isinstance(result, dict) else []
        updates = result.get('updates') if isinstance(result, dict) else []
        if not isinstance(memories, list):
            memories = []
        if not isinstance(updates, list):
            updates = []

        with self.store_lock:
            for item in memories[:10]:
                if not isinstance(item, dict):
                    continue
                text = (item.get('text') or '').strip()
                src_id = item.get('source_message_id')
                status = item.get('status', 'active')
                if not text or not isinstance(src_id, int) or src_id not in valid_ids:
                    continue
                if status not in ('active', 'finished_cold'):
                    status = 'active'
                req_id = f'org:{run_id}:{src_id}:{len(created_items)}'
                mid = self.store.record(
                    tenant, character, text, source_message_id=src_id,
                    request_id=req_id, status=status)
                created_items.append((mid, text))

            for item in updates[:10]:
                if not isinstance(item, dict):
                    continue
                mem_id = item.get('memory_id')
                text = (item.get('text') or '').strip()
                src_id = item.get('source_message_id')
                status = item.get('status')
                if not isinstance(mem_id, str) or not isinstance(src_id, int) or src_id not in valid_ids:
                    continue
                try:
                    cur_status = self.store.get_status(tenant, character, mem_id)
                except (ValueError, LookupError):
                    continue
                if cur_status == 'locked':
                    continue
                if text:
                    try:
                        self.store.update_memory(
                            tenant, character, mem_id, text,
                            source_message_id=src_id, allow_locked=False)
                        updated_items.append((mem_id, text))
                    except (PermissionError, ValueError, LookupError):
                        continue
                if status in ('active', 'finished_cold') and status != cur_status:
                    try:
                        self.store.set_status(tenant, character, mem_id, status)
                    except (ValueError, LookupError):
                        pass

            with self.store.db:
                self.store.db.execute(
                    'INSERT INTO organizer_progress(tenant,character,last_message_id,updated_ms) '
                    'VALUES(?,?,?,?) ON CONFLICT(tenant,character) DO UPDATE SET '
                    'last_message_id=excluded.last_message_id, updated_ms=excluded.updated_ms',
                    (tenant, character, last_id, int(time.time() * 1000)))
                self.store.db.execute(
                    'UPDATE organizer_runs SET finished_ms=?, status="ok", '
                    'memories_created=?, memories_updated=?, prompt_tokens=?, completion_tokens=? '
                    'WHERE id=?',
                    (int(time.time() * 1000), len(created_items), len(updated_items),
                     prompt_tok, comp_tok, run_id))

        if self.embedder is not None and (created_items or updated_items):
            to_embed = created_items + updated_items
            try:
                vecs = self.embedder.embed_batch([t for _, t in to_embed])
                with self.store_lock:
                    for (mid, _), vec in zip(to_embed, vecs):
                        num_id = int(mid[4:])
                        self.store.upsert_embedding(
                            tenant, character, 'memory', num_id, self.embedder.model, vec)
            except Exception:
                pass

        return {
            'status': 'ok',
            'created': len(created_items),
            'updated': len(updated_items),
            'last_message_id': last_id,
        }


class OrganizerLoop:
    """Gentle background daemon thread that periodically runs Organizer for configured scopes."""

    def __init__(self, organizer, scopes, *, interval_sec=1800):
        self.organizer = organizer
        self.scopes = list(dict.fromkeys(scopes))
        self.interval_sec = max(10, int(interval_sec))
        self._stop = threading.Event()
        self._thread = None

    def start(self):
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name='blackbox-organizer')
        self._thread.start()

    def stop(self):
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2)

    def _run(self):
        while not self._stop.wait(self.interval_sec):
            for tenant, character in self.scopes:
                if self._stop.is_set():
                    break
                try:
                    self.organizer.run_once(tenant, character)
                except Exception:
                    pass
