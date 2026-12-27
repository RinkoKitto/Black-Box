"""Async lightweight memory organizer with Turn grouping, budget caps, and strict guardrails."""
from datetime import datetime, timedelta, timezone
import json
import socket
import threading
import time
import urllib.error
import urllib.request

from .embed import _validate_endpoint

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


def _today_str(now_ms=None, offset=480):
    ts = (time.time() if now_ms is None else now_ms / 1000.0)
    return datetime.fromtimestamp(ts, tz=timezone(timedelta(minutes=offset))).strftime('%Y-%m-%d')


def group_turns(rows, *, merge_window_ms=180_000):
    """Filter empty/placeholder rows, deduplicate edited external message IDs,
    isolate by session boundary, and merge consecutive same-speaker messages within 3 minutes."""
    # Support 4-tuples (mid, role, content, stamp), 5-tuples (+session), or 6-tuples (+session, +ext_id).
    normalized = []
    for row in rows:
        mid, role, content, stamp = row[0], row[1], row[2], row[3]
        session = row[4] if len(row) >= 5 else None
        ext_id = row[5] if len(row) >= 6 else None
        normalized.append((mid, role, content, stamp, session, ext_id))

    # Deduplicate same external message ID within the same session: keep latest revision (highest mid).
    latest_by_ext = {}
    for mid, _, _, _, session, ext_id in normalized:
        if ext_id is not None:
            key = (session, ext_id)
            prev = latest_by_ext.get(key)
            if prev is None or mid > prev:
                latest_by_ext[key] = mid

    # Group rows by session in order of first appearance so distinct conversations never bleed together.
    sessions_order = []
    by_session = {}
    for item in normalized:
        mid, role, content, stamp, session, ext_id = item
        if ext_id is not None and latest_by_ext.get((session, ext_id)) != mid:
            continue
        if session not in by_session:
            sessions_order.append(session)
            by_session[session] = []
        by_session[session].append((mid, role, content, stamp, session, ext_id))

    turns = []
    for session in sessions_order:
        session_turns = []
        for mid, role, content, stamp, sess, ext_id in by_session[session]:
            if role not in ('user', 'assistant'):
                continue
            text = (content or '').strip()
            if not text or text.casefold() in PLACEHOLDERS:
                continue
            if (session_turns
                    and session_turns[-1]['role'] == role
                    and 0 <= stamp - session_turns[-1]['end_ms'] <= merge_window_ms
                    and len(session_turns[-1]['text']) + len(text) + 1 <= 2000):
                session_turns[-1]['text'] += '\n' + text
                session_turns[-1]['end_ms'] = stamp
                session_turns[-1]['ids'].append(mid)
            else:
                turn = {
                    'role': role,
                    'text': text,
                    'start_ms': stamp,
                    'end_ms': stamp,
                    'ids': [mid],
                }
                if sess is not None:
                    turn['session'] = sess
                session_turns.append(turn)
        turns.extend(session_turns)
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
        self.url = _validate_endpoint(url, default_suffix='/chat/completions')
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
        calls, tokens = self.store.organizer_daily_usage(tenant, character, day)
        return calls < self.daily_max_calls and tokens < self.daily_max_tokens

    def run_once(self, tenant, character, *, now_ms=None):
        self.store.scope(tenant, character)
        now = int(time.time() * 1000) if now_ms is None else int(now_ms)
        scope = (tenant, character)
        if now < self._cooldown_until.get(scope, 0):
            return {'status': 'cooldown', 'created': 0, 'updated': 0}
        day = _today_str(now, self.store.offset_minutes)
        if self.embedder is not None:
            self._repair_embeddings(tenant, character)
        with self.store_lock:
            if not self._within_budget(tenant, character, day):
                return {'status': 'budget_exhausted', 'created': 0, 'updated': 0}
            rows, edited_mids = self.store.fetch_organizer_batch(
                tenant, character, batch_size=self.batch_size)
            if not rows:
                return {'status': 'idle', 'created': 0, 'updated': 0}
            last_id = rows[-1][0]
            turns = group_turns(rows, merge_window_ms=self.merge_window_ms)
            if not turns:
                self.store.advance_organizer_progress(tenant, character, last_id, now)
                return {'status': 'skipped_empty', 'created': 0, 'updated': 0}
            existing = self.store.list_active_memories_for_organizer(tenant, character, limit=20)
            run_id = self.store.begin_organizer_run(tenant, character, day, now, len(rows))

        valid_ids = {mid for turn in turns for mid in turn['ids']}
        user_lines = ['【已有活跃记忆】']
        if existing:
            for mid, text, status in existing:
                tag = ' [locked]' if status == 'locked' else ''
                user_lines.append(f'- mem-{mid}{tag}: {text}')
        else:
            user_lines.append('（无）')
        user_lines.append('\n【新增对话片段】')
        distinct_sessions = list(dict.fromkeys(t.get('session') for t in turns))
        show_session_sep = len(distinct_sessions) > 1
        current_session = object()
        session_idx = 0
        for turn in turns:
            if show_session_sep and turn.get('session') != current_session:
                current_session = turn.get('session')
                session_idx += 1
                user_lines.append(f'--- 会话 {session_idx} ---')
            t_day = _today_str(turn['start_ms'], self.store.offset_minutes)
            id_tag = ','.join(str(i) for i in turn['ids'])
            edit_tag = ' [更正]' if any(i in edited_mids for i in turn['ids']) else ''
            user_lines.append(f'[{t_day} ids={id_tag}{edit_tag}] {turn["role"]}: {turn["text"]}')
        user_prompt = '\n'.join(user_lines)

        try:
            result, prompt_tok, comp_tok = self.client.complete_json(SYSTEM_PROMPT, user_prompt)
        except Exception:
            self._record_failure(scope, run_id, now)
            return {'status': 'error', 'created': 0, 'updated': 0}

        if not isinstance(result, dict):
            self._record_failure(scope, run_id, now)
            return {'status': 'error', 'created': 0, 'updated': 0}
        memories = result.get('memories', [])
        updates = result.get('updates', [])
        if not isinstance(memories, list) or not isinstance(updates, list):
            self._record_failure(scope, run_id, now)
            return {'status': 'error', 'created': 0, 'updated': 0}

        try:
            with self.store_lock:
                created_items, updated_items = self.store.commit_organizer_run(
                    tenant,
                    character,
                    run_id=run_id,
                    last_message_id=last_id,
                    valid_ids=valid_ids,
                    memories=memories,
                    updates=updates,
                    prompt_tokens=prompt_tok,
                    completion_tokens=comp_tok,
                )
        except Exception:
            self._record_failure(scope, run_id, now)
            return {'status': 'error', 'created': 0, 'updated': 0}

        self._failures[scope] = 0
        self._cooldown_until[scope] = 0

        if self.embedder is not None and (created_items or updated_items):
            to_embed = created_items + updated_items
            try:
                vecs = self.embedder.embed_batch([t for _, t, _ in to_embed])
                with self.store_lock:
                    for (mid, _, ver), vec in zip(to_embed, vecs):
                        num_id = int(mid[4:])
                        self.store.upsert_embedding(
                            tenant, character, 'memory', num_id, self.embedder.model, vec,
                            expected_version=ver)
            except Exception:
                with self.store_lock:
                    self.store.embed_failed(tenant, character)

        return {
            'status': 'ok',
            'created': len(created_items),
            'updated': len(updated_items),
            'last_message_id': last_id,
        }

    def _repair_embeddings(self, tenant, character):
        with self.store_lock:
            missing = self.store.missing_embeddings(tenant, character, self.embedder.model)
        if not missing:
            return
        try:
            vectors = self.embedder.embed_batch([row[1] for row in missing])
            with self.store_lock:
                for (mid, _, version), vector in zip(missing, vectors, strict=True):
                    self.store.upsert_embedding(tenant, character, 'memory', mid, self.embedder.model,
                                                vector, expected_version=version)
        except Exception:
            with self.store_lock:
                self.store.embed_failed(tenant, character)

    def _record_failure(self, scope, run_id, now):
        fails = self._failures.get(scope, 0) + 1
        self._failures[scope] = fails
        backoff_ms = min(60_000 * (2 ** (fails - 1)), 3_600_000)
        self._cooldown_until[scope] = now + backoff_ms
        with self.store_lock:
            self.store.fail_organizer_run(run_id, int(time.time() * 1000))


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
