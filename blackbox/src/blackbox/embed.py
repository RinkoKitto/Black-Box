"""Stdlib-only OpenAI-compatible embedding client and hot-path hybrid RRF search."""
import json
import socket
import threading
import urllib.error
import urllib.request


class EmbedError(RuntimeError):
    """Non-timeout embedding API or transport error."""


def _validate_endpoint(url, *, default_suffix=''):
    if not isinstance(url, str) or not url.strip():
        raise ValueError('invalid endpoint url')
    cleaned = url.strip().rstrip('/')
    from urllib.parse import urlsplit
    from ipaddress import ip_address, ip_network
    parts = urlsplit(cleaned)
    host = parts.hostname
    if not host or parts.username is not None or parts.query or parts.fragment or parts.port == 0:
        raise ValueError('invalid endpoint url')
    if parts.scheme != 'https':
        try:
            ip = ip_address(host)
            local = ip.is_loopback or any(ip in ip_network(net) for net in
                                         ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'))
        except ValueError:
            local = host == 'localhost'
        if parts.scheme != 'http' or not local:
            raise ValueError('endpoint must be https or local/LAN http')
    if default_suffix and not cleaned.endswith(default_suffix):
        if cleaned.endswith('/v1'):
            cleaned = cleaned + default_suffix
        elif not cleaned.endswith('/v1' + default_suffix):
            cleaned = cleaned + '/v1' + default_suffix
    return cleaned


class Embedder:
    """Minimal OpenAI-compatible /v1/embeddings client with strict hot-path timeout."""

    def __init__(self, url, api_key, model, *, timeout_ms=650, index_timeout_ms=5000):
        self.url = _validate_endpoint(url, default_suffix='/embeddings')
        if not isinstance(api_key, str):
            raise ValueError('invalid embedding api_key')
        if not isinstance(model, str) or not 0 < len(model.strip()) <= 128:
            raise ValueError('invalid embedding model')
        self.api_key = api_key.strip()
        self.model = model.strip()
        self.timeout_ms = max(100, min(int(timeout_ms), 5000))
        self.index_timeout_ms = max(500, min(int(index_timeout_ms), 30000))

    def embed_batch(self, texts, *, timeout_ms=None):
        if not texts:
            return []
        timeout_sec = (self.index_timeout_ms if timeout_ms is None else timeout_ms) / 1000.0
        payload = json.dumps({'model': self.model, 'input': list(texts)}, ensure_ascii=False).encode('utf-8')
        req = urllib.request.Request(
            self.url,
            data=payload,
            headers={
                'Content-Type': 'application/json',
                **({'Authorization': f'Bearer {self.api_key}'} if self.api_key else {}),
            },
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                raw = resp.read()
        except (TimeoutError, socket.timeout) as exc:
            raise TimeoutError('embedding request timed out') from exc
        except urllib.error.URLError as exc:
            if isinstance(exc.reason, (TimeoutError, socket.timeout)):
                raise TimeoutError('embedding request timed out') from exc
            raise EmbedError('embedding transport error') from exc
        except OSError as exc:
            raise EmbedError('embedding io error') from exc
        try:
            data = json.loads(raw.decode('utf-8'))
            items = data['data']
            if not isinstance(items, list) or len(items) != len(texts):
                raise EmbedError('embedding count mismatch')
            items = sorted(items, key=lambda x: x.get('index', 0))
            vectors = [item['embedding'] for item in items]
            if not all(isinstance(v, list) and v for v in vectors):
                raise EmbedError('invalid embedding payload')
            return vectors
        except EmbedError:
            raise
        except Exception as exc:
            raise EmbedError('invalid embedding response') from exc

    def embed_one(self, text, *, timeout_ms=None):
        ms = self.timeout_ms if timeout_ms is None else timeout_ms
        return self.embed_batch([text], timeout_ms=ms)[0]


def rrf_fuse(local_rows, vector_rows, limit, *, k=60):
    """Reciprocal Rank Fusion over [(id, text, ...)] lists."""
    scores = {}
    texts = {}
    for rank, row in enumerate(local_rows, start=1):
        mid, text = row[0], row[1]
        scores[mid] = scores.get(mid, 0.0) + 1.0 / (k + rank)
        texts[mid] = text
    for rank, row in enumerate(vector_rows, start=1):
        mid, text = row[0], row[1]
        scores[mid] = scores.get(mid, 0.0) + 1.0 / (k + rank)
        texts[mid] = text
    ordered = sorted(scores.items(), key=lambda item: (-item[1], -item[0]))
    return [f'mem-{mid} {texts[mid]}' for mid, _ in ordered[:limit]]


def hybrid_search(store, tenant, character, query, limit=5, *, embedder=None, include_cold=False, min_score=0.55):
    """Run local FTS5/LIKE search + optional short-timeout Query Embedding with automatic fallback."""
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 30:
        raise ValueError('invalid search')
    pool = min(max(limit * 3, 15), 30)
    local_rows = store.search_rows(tenant, character, query, limit=pool, include_cold=include_cold)
    if embedder is None:
        return [f'mem-{mid} {text}' for mid, text, _ in local_rows[:limit]], 'local'
    try:
        qvec = embedder.embed_one(query, timeout_ms=embedder.timeout_ms)
    except TimeoutError:
        return [f'mem-{mid} {text}' for mid, text, _ in local_rows[:limit]], 'timeout'
    except Exception:
        return [f'mem-{mid} {text}' for mid, text, _ in local_rows[:limit]], 'error'
    vec_rows = store.vector_search_memories(
        tenant, character, embedder.model, qvec,
        limit=pool, include_cold=include_cold, min_score=min_score,
    )
    if not vec_rows:
        return [f'mem-{mid} {text}' for mid, text, _ in local_rows[:limit]], 'ok'
    return rrf_fuse(local_rows, vec_rows, limit), 'ok'


def schedule_memory_embedding(store, store_lock, embedder, tenant, character, memory_id, text, *, expected_version=None):
    """Fire-and-forget background embedding computation so record_memory stays instant."""
    if embedder is None:
        return None
    numeric_id = int(memory_id[4:]) if isinstance(memory_id, str) and memory_id.startswith('mem-') else int(memory_id)

    def _worker():
        try:
            vec = embedder.embed_one(text, timeout_ms=embedder.index_timeout_ms)
            with store_lock:
                store.upsert_embedding(
                    tenant, character, 'memory', numeric_id, embedder.model, vec,
                    expected_version=expected_version)
        except Exception:
            with store_lock:
                store.embed_failed(tenant, character)

    thread = threading.Thread(target=_worker, daemon=True)
    thread.start()
    return thread
