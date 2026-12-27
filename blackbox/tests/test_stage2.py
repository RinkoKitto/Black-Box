"""Stage 2 tests: Schema 4, FTS5 trigram, cold/locked status, embedding timeout fallback, and organizer."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import sqlite3
import tempfile
import threading
import time
import unittest
from pathlib import Path

from blackbox.core import Store, copy_database
from blackbox.embed import Embedder, hybrid_search
from blackbox.organizer import ChatClient, Organizer, group_turns
from blackbox.server import Server


class MockOpenAIServer:
    """Local HTTP stub for /v1/embeddings and /v1/chat/completions."""

    def __init__(self, *, embed_map=None, embed_delay=0.0, embed_status=200,
                 chat_responses=None, chat_status=200):
        self.embed_map = embed_map or {}
        self.embed_delay = embed_delay
        self.embed_status = embed_status
        self.chat_responses = list(chat_responses or [])
        self.chat_status = chat_status
        self.chat_calls = 0
        self.embed_calls = 0
        parent = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get('Content-Length', '0'))
                body = json.loads(self.rfile.read(length).decode('utf-8'))
                if self.path == '/v1/embeddings':
                    parent.embed_calls += 1
                    if parent.embed_delay:
                        time.sleep(parent.embed_delay)
                    if parent.embed_status != 200:
                        self.send_response(parent.embed_status)
                        self.end_headers()
                        return
                    inputs = body['input']
                    data = []
                    for idx, text in enumerate(inputs):
                        vec = parent.embed_map.get(text)
                        if vec is None:
                            # Deterministic fallback vector by keyword family
                            if any(k in text for k in ('猫头鹰', '明信片', '那只鸟')):
                                vec = [0.95, 0.05, 0.0, 0.0]
                            elif any(k in text for k in ('灯塔', '雪貂')):
                                vec = [0.05, 0.95, 0.0, 0.0]
                            else:
                                vec = [0.0, 0.0, 1.0, 0.0]
                        data.append({'index': idx, 'embedding': vec})
                    out = json.dumps({'data': data}).encode('utf-8')
                    try:
                        self.send_response(200)
                        self.send_header('Content-Type', 'application/json')
                        self.send_header('Content-Length', str(len(out)))
                        self.end_headers()
                        self.wfile.write(out)
                    except OSError:
                        pass
                    return

                if self.path == '/v1/chat/completions':
                    parent.chat_calls += 1
                    if parent.chat_status != 200:
                        self.send_response(parent.chat_status)
                        self.end_headers()
                        return
                    resp_obj = parent.chat_responses.pop(0) if parent.chat_responses else {'memories': [], 'updates': []}
                    out = json.dumps({
                        'choices': [{'message': {'content': json.dumps(resp_obj, ensure_ascii=False)}}],
                        'usage': {'prompt_tokens': 120, 'completion_tokens': 60},
                    }).encode('utf-8')
                    try:
                        self.send_response(200)
                        self.send_header('Content-Type', 'application/json')
                        self.send_header('Content-Length', str(len(out)))
                        self.end_headers()
                        self.wfile.write(out)
                    except OSError:
                        pass
                    return

                self.send_response(404)
                self.end_headers()

        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.httpd.shutdown()
        self.httpd.server_close()

    @property
    def embed_url(self):
        return f'http://127.0.0.1:{self.port}/v1/embeddings'

    @property
    def chat_url(self):
        return f'http://127.0.0.1:{self.port}/v1/chat/completions'


class Stage2Test(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / 'stage2.sqlite'

    def tearDown(self):
        self.tmp.cleanup()

    def test_endpoint_url_normalization(self):
        self.assertEqual(
            Embedder('https://api.siliconflow.cn', 'sk-test', 'BAAI/bge-m3').url,
            'https://api.siliconflow.cn/v1/embeddings',
        )
        self.assertEqual(
            Embedder('https://api.siliconflow.cn/v1/', 'sk-test', 'BAAI/bge-m3').url,
            'https://api.siliconflow.cn/v1/embeddings',
        )
        self.assertEqual(
            ChatClient('https://api.example.com', 'sk-test', 'm').url,
            'https://api.example.com/v1/chat/completions',
        )
        self.assertEqual(
            ChatClient('https://api.example.com/v1', 'sk-test', 'm').url,
            'https://api.example.com/v1/chat/completions',
        )

    def test_memory_mode_single_connection_ingest(self):
        import urllib.request
        token = 'A' * 40
        identities = [{'token': token, 'tenant': 't1', 'character': 'simon', 'permission': 'actor', 'allow_ingest': True}]
        with Server(('127.0.0.1', 0), self.db_path, identities) as srv:
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                def rpc(method, params):
                    req = urllib.request.Request(
                        f'http://127.0.0.1:{port}/mcp',
                        data=json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode(),
                        headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'},
                        method='POST',
                    )
                    with urllib.request.urlopen(req, timeout=5) as resp:
                        return json.loads(resp.read().decode())

                listed = {tool['name'] for tool in rpc('tools/list', {})['result']['tools']}
                self.assertEqual(listed, {'record_memory', 'read_memory', 'search_memory', 'ingest_raw'})
                ing = rpc('tools/call', {'name': 'ingest_raw', 'arguments': {
                    'source': 'njj',
                    'messages': [{'role': 'user', 'content': '单连接测试消息', 'timestamp': 1766500000000}],
                }})
                self.assertFalse(ing['result']['isError'])
                self.assertEqual(json.loads(ing['result']['content'][0]['text'])['inserted'], 1)
                # Cross-character actor check still blocks
                denied = rpc('tools/call', {'name': 'ingest_raw', 'arguments': {
                    '_actor': {'characterId': 'other'},
                    'source': 'njj',
                    'messages': [{'role': 'user', 'content': '越权', 'timestamp': 1766500001000}],
                }})
                self.assertTrue(denied['result']['isError'])
            finally:
                srv.shutdown()

    def test_status_cold_and_locked(self):
        store = Store(self.db_path)
        try:
            active_id = store.record('t1', 'c1', '紫杉车站的明信片还差一只白猫头鹰。')
            cold_id = store.record('t1', 'c1', '去年买的旧雨伞已经扔掉了。', status='finished_cold')
            locked_id = store.record('t1', 'c1', 'Simon 的生日是秘密约定。', status='locked')

            # Default search excludes finished_cold, keeps active and locked
            self.assertEqual(len(store.search('t1', 'c1', '旧雨伞')), 0)
            self.assertEqual(len(store.search('t1', 'c1', '旧雨伞', include_cold=True)), 1)
            self.assertIsNotNone(store.read('t1', 'c1', cold_id))
            self.assertEqual(len(store.search('t1', 'c1', '白猫头鹰')), 1)
            self.assertEqual(len(store.search('t1', 'c1', '秘密约定')), 1)

            # Locked memory refuses background update unless allow_locked=True
            with self.assertRaises(PermissionError):
                store.update_memory('t1', 'c1', locked_id, '尝试覆盖')
            v2 = store.update_memory('t1', 'c1', active_id, '车站明信片背面已补上白猫头鹰。')
            self.assertEqual(v2, 2)
            self.assertEqual(store.read('t1', 'c1', active_id)[0], '车站明信片背面已补上白猫头鹰。')
            # FTS5 trigger updated automatically
            self.assertTrue(store.search('t1', 'c1', '背面已补上'))

            # Backup passes integrity check on Schema 4
            copy_database(store.db, Path(self.tmp.name) / 'backup.sqlite')
        finally:
            store.close()

    def test_vector_top_k_orders_ties_and_preserves_scope(self):
        store = Store(self.db_path)
        try:
            for i in range(8):
                character = "other" if i == 7 else "c"
                mid = int(store.record("t", character, f"fixture {i}")[4:])
                store.upsert_embedding("t", character, "memory", mid, "model", [1, 0] if i else [0, 1])
            for k in [0, 2, 20]:
                hits = store.vector_search_memories("t", "c", "model", [1, 0], limit=k)
                self.assertEqual([text for _, text, _ in hits], [f"fixture {i}" for i in range(6, 0, -1)][:k])
        finally:
            store.close()

    def test_hybrid_search_semantic_and_timeout_fallback(self):
        store = Store(self.db_path)
        try:
            m1 = store.record('t1', 'c1', '车站明信片背面补上了白猫头鹰。')
            m2 = store.record('t1', 'c1', '琥珀灯塔的管理员养了一只戴绿色围巾的雪貂。')
            store.upsert_embedding('t1', 'c1', 'memory', int(m1[4:]), 'test-embed', [0.95, 0.05, 0.0, 0.0])
            store.upsert_embedding('t1', 'c1', 'memory', int(m2[4:]), 'test-embed', [0.05, 0.95, 0.0, 0.0])

            # 1) Paraphrased / metaphorical query with zero literal overlap hits via vector + RRF
            with MockOpenAIServer() as mock:
                embedder = Embedder(mock.embed_url, 'sk-test-key', 'test-embed', timeout_ms=500)
                hits, state = hybrid_search(store, 't1', 'c1', '欠你的那只鸟画好了吗', limit=3, embedder=embedder)
                self.assertEqual(state, 'ok')
                self.assertEqual(len(hits), 1)
                self.assertIn(m1, hits[0])

            # 2) Slow embedding server triggers fast timeout fallback without blocking or failing
            with MockOpenAIServer(embed_delay=0.45) as slow_mock:
                embedder = Embedder(slow_mock.embed_url, 'sk-test-key', 'test-embed', timeout_ms=150)
                t0 = time.monotonic()
                hits, state = hybrid_search(store, 't1', 'c1', '琥珀灯塔', limit=3, embedder=embedder)
                elapsed = time.monotonic() - t0
                self.assertEqual(state, 'timeout')
                self.assertLess(elapsed, 0.40)
                self.assertEqual(len(hits), 1)
                self.assertIn(m2, hits[0])

            # 3) HTTP 500 error degrades cleanly to local FTS5
            with MockOpenAIServer(embed_status=500) as err_mock:
                embedder = Embedder(err_mock.embed_url, 'sk-test-key', 'test-embed', timeout_ms=500)
                hits, state = hybrid_search(store, 't1', 'c1', '琥珀灯塔', limit=3, embedder=embedder)
                self.assertEqual(state, 'error')
                self.assertEqual(len(hits), 1)
                self.assertIn(m2, hits[0])
        finally:
            store.close()

    def test_group_turns_consecutive_and_midnight(self):
        # Consecutive same-speaker messages within 3 minutes merge even across midnight
        base = 1766505540000  # 23:59:00 UTC+8
        rows = [
            (1, 'user', '车站那张明信片画完了。', base),
            (2, 'user', '[图片]', base + 10_000),
            (3, 'user', '钟停在六点。', base + 90_000),  # 00:00:30 next day, still within 3 min!
            (4, 'assistant', '站长那只白猫头鹰呢？', base + 120_000),
            (5, 'user', '挤不下了，下次补给你。', base + 150_000),
        ]
        turns = group_turns(rows, merge_window_ms=180_000)
        self.assertEqual(len(turns), 3)
        self.assertEqual(turns[0]['ids'], [1, 3])
        self.assertIn('钟停在六点', turns[0]['text'])
        self.assertEqual(turns[1]['role'], 'assistant')
        self.assertEqual(turns[2]['ids'], [5])

    def test_organizer_guardrails_budget_and_idempotency(self):
        store = Store(self.db_path)
        lock = threading.RLock()
        try:
            existing_active = store.record('t1', 'c1', '她说下次补上明信片上的白猫头鹰。')
            existing_locked = store.record('t1', 'c1', '绝对不能改的核心设定。', status='locked')
            base = 1766500000000
            store.ingest('t1', 'c1', {
                'source': 'njj',
                'messages': [
                    {'role': 'user', 'content': '翻到那张车站明信片背面。欠你的那只，补上了。', 'timestamp': base},
                    {'role': 'assistant', 'content': '我等了十二天。它倒好，连六点零一都没等到。', 'timestamp': base + 30_000},
                ],
            })
            # Grab inserted message IDs
            mids = [r[0] for r in store.db.execute('SELECT id FROM messages ORDER BY id').fetchall()]
            fake_response = {
                'memories': [
                    {'text': '十二天后她在明信片背面补上了白猫头鹰。', 'source_message_id': mids[0], 'status': 'active'},
                    {'text': '伪造证据 ID 应该被丢弃', 'source_message_id': 999999, 'status': 'active'},
                ],
                'updates': [
                    {'memory_id': existing_active, 'text': '白猫头鹰已补上，约定完结。', 'source_message_id': mids[0], 'status': 'finished_cold'},
                    {'memory_id': existing_locked, 'text': '试图篡改锁定记忆', 'source_message_id': mids[1], 'status': 'finished_cold'},
                ],
            }
            with MockOpenAIServer(chat_responses=[fake_response]) as mock:
                embedder = Embedder(mock.embed_url, 'sk-test-key', 'test-embed', timeout_ms=500)
                client = ChatClient(mock.chat_url, 'sk-test-key', 'test-llm')
                org = Organizer(store, lock, client, embedder=embedder, daily_max_calls=1)

                res = org.run_once('t1', 'c1', now_ms=base + 60_000)
                self.assertEqual(res['status'], 'ok')
                self.assertEqual(res['created'], 1)  # hallucinated ID dropped
                self.assertEqual(res['updated'], 1)  # locked memory untouched

                # Verify active transitioned to finished_cold
                self.assertEqual(store.get_status('t1', 'c1', existing_active), 'finished_cold')
                self.assertEqual(store.read('t1', 'c1', existing_active)[0], '白猫头鹰已补上，约定完结。')
                # Verify locked memory completely untouched
                self.assertEqual(store.get_status('t1', 'c1', existing_locked), 'locked')
                self.assertEqual(store.read('t1', 'c1', existing_locked)[0], '绝对不能改的核心设定。')
                # Verify embeddings were automatically stored for created + updated memories
                emb_count = store.db.execute('SELECT count(*) FROM embeddings').fetchone()[0]
                self.assertEqual(emb_count, 3)  # includes the previously unindexed memory

                # Daily budget cap (daily_max_calls=1) blocks second call on same day
                res2 = org.run_once('t1', 'c1', now_ms=base + 120_000)
                self.assertEqual(res2['status'], 'budget_exhausted')

                # Next day: cursor already advanced -> idle (idempotent, zero LLM calls)
                res3 = org.run_once('t1', 'c1', now_ms=base + 86_400_000)
                self.assertEqual(res3['status'], 'idle')
                self.assertEqual(mock.chat_calls, 1)
        finally:
            store.close()

    def test_organizer_mid_batch_failure_atomic_rollback_and_retry(self):
        store = Store(self.db_path)
        lock = threading.RLock()
        try:
            base = 1766600000000
            store.ingest('t1', 'c1', {
                'source': 'njj',
                'messages': [
                    {'role': 'user', 'content': '今天去买了焦糖布丁。', 'timestamp': base},
                    {'role': 'assistant', 'content': '记得留一口。', 'timestamp': base + 10_000},
                ],
            })
            mids = [r[0] for r in store.db.execute('SELECT id FROM messages ORDER BY id').fetchall()]
            bad_response = {
                'memories': [
                    {'text': '她今天买了焦糖布丁。', 'source_message_id': mids[0], 'status': 'active'},
                    {'text': ['wrong-type-should-fail'], 'source_message_id': mids[1], 'status': 'active'},
                ],
                'updates': [],
            }
            good_response = {
                'memories': [
                    {'text': '她今天买了焦糖布丁。', 'source_message_id': mids[0], 'status': 'active'},
                ],
                'updates': [],
            }
            with MockOpenAIServer(chat_responses=[bad_response, good_response]) as mock:
                client = ChatClient(mock.chat_url, 'sk-test-key', 'test-llm')
                org = Organizer(store, lock, client, daily_max_calls=5)

                # First run fails mid-batch: must roll back item 1 and mark run as "error", never "running"
                res1 = org.run_once('t1', 'c1', now_ms=base + 60_000)
                self.assertEqual(res1['status'], 'error')
                self.assertEqual(store.db.execute('SELECT count(*) FROM memories').fetchone()[0], 0)
                run_statuses = [r[0] for r in store.db.execute('SELECT status FROM organizer_runs ORDER BY id').fetchall()]
                self.assertEqual(run_statuses, ['error'])
                self.assertIsNone(store.db.execute('SELECT last_message_id FROM organizer_progress').fetchone())

                # Retry after cooldown: succeeds cleanly with exactly 1 memory (no duplicates)
                res2 = org.run_once('t1', 'c1', now_ms=base + 600_000)
                self.assertEqual(res2['status'], 'ok')
                self.assertEqual(res2['created'], 1)
                self.assertEqual(store.db.execute('SELECT count(*) FROM memories').fetchone()[0], 1)
                run_statuses = [r[0] for r in store.db.execute('SELECT status FROM organizer_runs ORDER BY id').fetchall()]
                self.assertEqual(run_statuses, ['error', 'ok'])
        finally:
            store.close()

    def test_update_memory_invalidates_stale_embedding_and_version_guard(self):
        store = Store(self.db_path)
        try:
            mid = store.record('t1', 'c1', '旧语义：喜欢吃草莓蛋糕。')
            num_id = int(mid[4:])
            old_vec = [1.0, 0.0, 0.0, 0.0]
            new_vec = [0.0, 1.0, 0.0, 0.0]

            self.assertTrue(store.upsert_embedding('t1', 'c1', 'memory', num_id, 'test-embed', old_vec, expected_version=1))
            hits_before = store.vector_search_memories('t1', 'c1', 'test-embed', old_vec, limit=5, min_score=0.8)
            self.assertEqual(len(hits_before), 1)

            # Updating memory text must immediately remove stale embeddings
            new_ver = store.update_memory('t1', 'c1', mid, '新语义：改吃抹茶慕斯。')
            self.assertEqual(new_ver, 2)
            hits_after = store.vector_search_memories('t1', 'c1', 'test-embed', old_vec, limit=5, min_score=0.8)
            self.assertEqual(hits_after, [])

            # Late async callback with stale version=1 must be rejected
            self.assertFalse(store.upsert_embedding('t1', 'c1', 'memory', num_id, 'test-embed', old_vec, expected_version=1))
            self.assertEqual(store.vector_search_memories('t1', 'c1', 'test-embed', old_vec, limit=5, min_score=0.8), [])

            # Current version=2 embedding succeeds
            self.assertTrue(store.upsert_embedding('t1', 'c1', 'memory', num_id, 'test-embed', new_vec, expected_version=2))
            hits_new = store.vector_search_memories('t1', 'c1', 'test-embed', new_vec, limit=5, min_score=0.8)
            self.assertEqual(len(hits_new), 1)
        finally:
            store.close()

    def test_hybrid_search_limit_over_10_up_to_30(self):
        store = Store(self.db_path)
        try:
            for idx in range(15):
                store.record('t1', 'c1', f'青花瓷书签记录编号 {idx}')
            hits11, state11 = hybrid_search(store, 't1', 'c1', '青花瓷书签', limit=11)
            self.assertEqual(state11, 'local')
            self.assertEqual(len(hits11), 11)
            hits30, state30 = hybrid_search(store, 't1', 'c1', '青花瓷书签', limit=30)
            self.assertEqual(state30, 'local')
            self.assertEqual(len(hits30), 15)
            with self.assertRaises(ValueError):
                hybrid_search(store, 't1', 'c1', '青花瓷书签', limit=31)
        finally:
            store.close()

    def test_organizer_deduplicates_edited_external_id_and_isolates_sessions(self):
        store = Store(self.db_path)
        lock = threading.RLock()
        try:
            base = 1766700000000
            # Same external message ID edited in room-A
            store.ingest('t1', 'c1', {
                'source': 'njj',
                'conversation_id': 'room-A',
                'messages': [
                    {'id': 'ext-1', 'role': 'user', 'content': '周三晚上七点见面。', 'timestamp': base},
                ],
            })
            store.ingest('t1', 'c1', {
                'source': 'njj',
                'conversation_id': 'room-A',
                'messages': [
                    {'id': 'ext-1', 'role': 'user', 'content': '改到周五晚上八点见面。', 'timestamp': base + 5_000},
                ],
            })
            # Different conversation room-B within 30 seconds by same speaker
            store.ingest('t1', 'c1', {
                'source': 'njj',
                'conversation_id': 'room-B',
                'messages': [
                    {'id': 'ext-b1', 'role': 'user', 'content': '另外那个窗口的话题：记得带伞。', 'timestamp': base + 15_000},
                ],
            })
            # Raw history keeps all 3 rows
            self.assertEqual(store.db.execute('SELECT count(*) FROM messages').fetchone()[0], 3)

            captured_prompts = []

            class CaptureClient:
                def complete_json(self, system_prompt, user_prompt):
                    captured_prompts.append(user_prompt)
                    return ({'memories': [], 'updates': []}, 10, 5)

            org = Organizer(store, lock, CaptureClient(), daily_max_calls=5)
            res = org.run_once('t1', 'c1', now_ms=base + 60_000)
            self.assertEqual(res['status'], 'ok')
            self.assertEqual(len(captured_prompts), 1)
            prompt = captured_prompts[0]
            # Superseded revision must NOT appear in organizer prompt; latest revision MUST appear
            self.assertNotIn('周三晚上七点见面', prompt)
            self.assertIn('改到周五晚上八点见面', prompt)
            # Distinct sessions must be separated
            self.assertIn('--- 会话 1 ---', prompt)
            self.assertIn('--- 会话 2 ---', prompt)
            self.assertIn('记得带伞', prompt)
        finally:
            store.close()


if __name__ == '__main__':
    unittest.main()
