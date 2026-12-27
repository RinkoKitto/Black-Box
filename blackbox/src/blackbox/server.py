"""Bearer-scoped JSON-RPC MCP endpoint. Standard-library-only production subset."""
from collections import Counter
from contextlib import closing, nullcontext
from copy import copy
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import sqlite3
import threading

from .bundle import transfer
from .core import Store, classify_timestamp_batch, sentence_form
from .embed import hybrid_search, schedule_memory_embedding
from .organizer import OrganizerLoop
from .recent import Recent
from .schemas import ACTOR_TOOLS, RAW_TOOLS

VERSIONS = ('2025-03-26', '2025-06-18', '2025-11-25')


def failure_key(name, error):
    tool_name = name if name in ('ingest_raw', 'search_memory', 'record_memory', 'read_memory') else 'other'
    reason = {
        'actor mismatch': 'actor',
        'raw capability required': 'permission',
        'actor capability required': 'permission',
        'messages must contain 1-500 entries': 'messages',
        'invalid source': 'source',
        'invalid role': 'role',
        'invalid content': 'content',
        'timestamp string': 'timestamp_string',
        'invalid timestamp type': 'timestamp_type',
        'invalid timestamp range': 'timestamp_range',
        'invalid message or conversation identifier': 'identifier',
        'invalid search': 'query_or_limit',
    }.get(str(error), 'other')
    return f'{tool_name}.{reason}'


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, db_path, identities, origin='', *,
                 embedder=None, organizer=None, organizer_interval_sec=1800):
        self.store_lock = threading.RLock()
        self.identities = identities
        self.embedder = embedder
        self.organizer = organizer
        self.organizer_loop = None
        self.outcomes = {id(item): Counter() for item in identities}
        if not identities or len({v['token'] for v in identities}) != len(identities):
            raise ValueError('credentials missing or duplicated')
        for item in identities:
            if not re.fullmatch(r'[A-Za-z0-9_-]{32,128}', item['token']):
                raise ValueError('invalid credential')
            Store.scope(item['tenant'], item['character'])
            if item['permission'] not in ('raw', 'actor'):
                raise ValueError('invalid permission')
        self.origin = origin
        if origin and not re.fullmatch(r'https?://[a-zA-Z0-9.-]+(:[0-9]{1,5})?', origin):
            raise ValueError('invalid origin')
        self.store = Store(db_path)
        self.recent = {}
        try:
            actor_scopes = []
            for item in identities:
                if item['permission'] == 'actor':
                    scope = item['tenant'], item['character']
                    actor_scopes.append(scope)
                    if item.get('recent') is True:
                        self.recent[scope] = Recent(self.store, *scope, new_only=True)
            for recent in self.recent.values():
                recent.run(force=True, bounded=True)
            super().__init__(address, Handler)
            self.store.recover_runs()
            if self.organizer is not None and actor_scopes:
                self.organizer_loop = OrganizerLoop(
                    self.organizer, actor_scopes, interval_sec=organizer_interval_sec)
                self.organizer_loop.start()
        except Exception:
            self.store.close()
            raise

    def server_close(self):
        if self.organizer_loop is not None:
            self.organizer_loop.stop()
        self.store.close()
        super().server_close()

    def observed_call(self, identity, name, args):
        # Only search may release the writer lock; counters are updated under it.
        counts = self.outcomes[id(identity)]
        try:
            value = self.dispatch(identity, name, args)
        except (PermissionError, ValueError, TypeError, KeyError, LookupError) as exc:
            key = failure_key(name, exc)
            with self.store_lock:
                counts['denied' if isinstance(exc, PermissionError) else 'invalid'] += 1
                counts[key] += 1
            if key == 'ingest_raw.timestamp_type' and isinstance(args.get('messages'), list):
                detail, partial = classify_timestamp_batch(args['messages'])
                counts[f'ingest_raw.timestamp_type.{detail}'] += 1
                if partial:
                    counts['ingest_raw.timestamp_type.partial'] += 1
            raise
        except Exception:
            with self.store_lock:
                counts['internal'] += 1
            raise
        if name == 'ingest_raw':
            counts['added' if (value['inserted'] or value.get('undated_inserted')) else 'no_new_rows'] += 1
            if value.get('undated'):
                counts['ingest_raw.undated_batches'] += 1
                counts['ingest_raw.undated_rows'] += value['undated']
                counts['ingest_raw.undated_inserted'] += value.get('undated_inserted', 0)
                for msg in args.get('messages', ()):
                    if isinstance(msg, dict) and 'timestamp' in msg and msg['timestamp'] is None:
                        role = msg.get('role')
                        tag = role if role in ('user', 'assistant', 'system') else 'other'
                        counts[f'ingest_raw.undated_role.{tag}'] += 1
        elif name == 'search_memory':
            with self.store_lock:
                counts['hit' if value else 'empty'] += 1
        return value

    def dispatch(self, identity, name, args):
        tenant, character = identity['tenant'], identity['character']
        actor = args.get('_actor')
        if '_actor' in args:
            if not isinstance(actor, dict) or not actor.get('characterId'):
                raise PermissionError('actor must be an object with characterId')
            if actor['characterId'] != character:
                raise PermissionError('actor mismatch')
        if name in ('import_bundle', 'export_bundle'):
            if identity['permission'] != 'raw':
                raise PermissionError('raw capability required')
            return transfer(self.store, tenant, character, name, args)
        if name == 'ingest_raw':
            if identity['permission'] != 'raw' and not identity.get('allow_ingest'):
                raise PermissionError('raw capability required')
            return self.store.ingest(tenant, character, args)
        if identity['permission'] != 'actor':
            raise PermissionError('actor capability required')
        if name == 'record_memory':
            status = args.get('status', 'active')
            text = args.get('text')
            mid = self.store.record(
                tenant, character, text,
                request_id=args.get('request_id'), status=status)
            if self.embedder is not None:
                schedule_memory_embedding(
                    self.store, self.store_lock, self.embedder,
                    tenant, character, mid, text, expected_version=1)
            return {'id': mid}
        if name == 'read_memory':
            row = self.store.read(tenant, character, args.get('id'))
            if row is None:
                raise LookupError('memory not found')
            return row[0]
        if name == 'search_memory':
            query = args.get('query', args.get('question'))
            limit = args.get('limit', args.get('top_k', args.get('n_results', 5)))
            include_cold = bool(args.get('include_cold', False))
            reader = copy(self.store)
            with closing(sqlite3.connect(self.store.path)) as reader.db:
                reader.db.execute('PRAGMA query_only=ON')
                reader.db.create_function('sentence_form', 1, sentence_form, deterministic=True)
                hits, embed_state = hybrid_search(
                    reader, tenant, character, query, limit,
                    embedder=self.embedder, include_cold=include_cold)
            with self.store_lock:
                if embed_state in ('ok', 'timeout', 'error'):
                    self.outcomes[id(identity)][f'search_memory.embed_{embed_state}'] += 1
                    if embed_state != 'ok':
                        self.store.embed_failed(tenant, character)
                recent = self.recent.get((tenant, character))
                if identity.get('recent') is True and recent and len(hits) < limit:
                    hits.extend(recent.context(query, limit - len(hits)))
            return '\n'.join(hits)
        raise ValueError('unknown tool')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, code, payload=None, origin=False):
        body = b'' if payload is None else json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.send_header('Cache-Control', 'no-store')
        if payload is not None:
            self.send_header('Content-Type', 'application/json')
        if code == 401:
            self.send_header('WWW-Authenticate', 'Bearer')
        if origin:
            self.send_header('Access-Control-Allow-Origin', self.server.origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version, Accept')
            self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_OPTIONS(self):
        origin = self.headers.get('Origin')
        self.respond(204 if origin == self.server.origin and origin else 403, origin=bool(origin and origin == self.server.origin))

    def do_POST(self):
        if self.path not in ('/mcp', '/raw/mcp'):
            return self.respond(404)
        origin = self.headers.get('Origin')
        if origin and origin != self.server.origin:
            return self.respond(403)
        cors = bool(origin)
        authorization = self.headers.get_all('Authorization', [])
        identity = next((item for item in self.server.identities if len(authorization) == 1 and hmac.compare_digest(authorization[0], 'Bearer ' + item['token'])), None)
        if identity is None:
            return self.respond(401, origin=cors)
        raw = identity['permission'] == 'raw'
        if self.path == '/raw/mcp' and not raw:
            return self.respond(403, origin=cors)
        length = self.headers.get_all('Content-Length', [])
        if len(length) != 1 or not length[0].isdigit() or int(length[0]) > 262144 or self.headers.get_content_type() != 'application/json':
            return self.respond(400, origin=cors)
        request = None
        code = -32600
        try:
            request = json.loads(self.rfile.read(int(length[0])))
            if not isinstance(request, dict) or request.get('jsonrpc') != '2.0' or not isinstance(request.get('method'), str):
                raise ValueError('invalid request')
            method, params = request['method'], request.get('params', {})
            code = -32602
            if not isinstance(params, dict):
                raise ValueError('invalid params')
            ident = request.get('id')
            if 'id' not in request:
                return self.respond(202, origin=cors)
            if method == 'initialize':
                result = {'protocolVersion': params.get('protocolVersion') if params.get('protocolVersion') in VERSIONS else VERSIONS[0], 'capabilities': {'tools': {}}, 'serverInfo': {'name': 'blackbox-raw' if raw else 'blackbox', 'version': '0.4.4'}}
            elif method == 'blackbox/diagnostics':
                with self.server.store_lock:
                    result = dict(self.server.outcomes[id(identity)])
                    scope = identity['tenant'], identity['character']
                    if self.server.embedder:
                        result['embed_fail'] = self.server.store.embed_fail.get(scope, 0)
                    dropped = self.server.store.db.execute(
                        'SELECT sum(dropped) FROM organizer_runs WHERE tenant=? AND character=?', scope).fetchone()[0]
                    if dropped:
                        result['dropped'] = dropped
            elif method == 'tools/list':
                with self.server.store_lock:
                    self.server.outcomes[id(identity)]['listed'] += 1
                if raw:
                    tools = RAW_TOOLS
                elif identity.get('allow_ingest'):
                    tools = ACTOR_TOOLS + RAW_TOOLS[:1]
                else:
                    tools = ACTOR_TOOLS
                result = {'tools': tools}
            elif method == 'ping':
                result = {}
            elif method == 'tools/call':
                name, args = params.get('name'), params.get('arguments', {})
                if not isinstance(args, dict) or not isinstance(name, str) or not name:
                    raise ValueError('invalid arguments')
                try:
                    with (nullcontext() if name == 'search_memory' else self.server.store_lock):
                        value = self.server.observed_call(identity, name, args)
                    failed = False
                except (ValueError, TypeError, LookupError, PermissionError) as exc:
                    value, failed = str(exc), True
                result = {'content': [{'type': 'text', 'text': value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)}], 'isError': failed}
            else:
                code = -32601
                raise ValueError('unsupported method')
            self.respond(200, {'jsonrpc': '2.0', 'id': ident, 'result': result}, cors)
        except (ValueError, TypeError, KeyError, PermissionError, LookupError) as exc:
            self.respond(200, {'jsonrpc': '2.0', 'id': request.get('id') if isinstance(request, dict) else None, 'error': {'code': code, 'message': str(exc)}}, cors)
        except Exception:
            self.respond(500, {'jsonrpc': '2.0', 'id': None, 'error': {'code': -32603, 'message': 'storage failure'}}, cors)

    def do_GET(self):
        self.respond(405)
