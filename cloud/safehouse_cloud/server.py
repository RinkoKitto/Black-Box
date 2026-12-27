"""Safehouse Cloud HTTP + SSE Real-Time Push Server (stdlib only, zero third-party deps)."""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import queue
import secrets
import threading
import urllib.parse
from pathlib import Path
from typing import Any

from .engine import HeartbeatBusy, HeartbeatEngine
from .store import CloudStore

SERVICE = {"service": "safehouse-cloud", "version": "0.1.2", "capabilities": ["world-v1"]}


class SSEBroker:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._clients: list[queue.Queue[dict[str, Any]]] = []

    def subscribe(self) -> queue.Queue[dict[str, Any]]:
        q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=100)
        with self._lock:
            self._clients.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[dict[str, Any]]) -> None:
        with self._lock:
            if q in self._clients:
                self._clients.remove(q)

    def publish(self, event: dict[str, Any]) -> None:
        with self._lock:
            clients = list(self._clients)
        for q in clients:
            try:
                q.put_nowait(event)
            except queue.Full:
                pass


def create_server(
    host: str,
    port: int,
    *,
    db_path: str | Path,
    token: str,
    push_webhook_url: str = "",
    start_heartbeat: bool = True,
) -> tuple[ThreadingHTTPServer, CloudStore, HeartbeatEngine, SSEBroker]:
    store = CloudStore(db_path)
    broker = SSEBroker()
    engine = HeartbeatEngine(
        store,
        on_new_message=broker.publish,
        push_webhook_url=push_webhook_url,
    )

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # 保持日志简洁，绝不打印请求体或 Token
            pass

        def _send_cors(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

        def _send_json(self, status: int, data: dict[str, Any]) -> None:
            raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._send_cors()
            if status in (401, 413):
                # Rejected POST bodies have not been read from this keep-alive connection.
                self.send_header("Connection", "close")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _check_auth(self) -> bool:
            if not token:
                return True
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer ") and secrets.compare_digest(auth[7:].strip(), token):
                return True
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            q_tok = (qs.get("token") or [""])[0]
            if q_tok and secrets.compare_digest(q_tok, token):
                return True
            self._send_json(401, {"error": "unauthorized"})
            return False

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/health":
                self._send_json(200, {"ok": True, **SERVICE})
                return

            if not self._check_auth():
                return

            if path == "/sync/pull":
                # At-least-once delivery: do NOT mark delivered until client persists and calls POST /sync/ack.
                items = store.pull_undelivered(mark_delivered=False)
                self._send_json(200, {"messages": items})
                return

            if path == "/events":
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                q = broker.subscribe()
                try:
                    # 刚连上时立刻补推未确认消息（等客户端落盘后调用 /sync/ack 再标记已送达）
                    for item in store.pull_undelivered(mark_delivered=False):
                        line = f"event: message\ndata: {json.dumps(item, ensure_ascii=False)}\n\n".encode("utf-8")
                        self.wfile.write(line)
                    self.wfile.flush()
                    while True:
                        try:
                            event = q.get(timeout=25)
                            line = f"event: message\ndata: {json.dumps(event, ensure_ascii=False)}\n\n".encode("utf-8")
                            self.wfile.write(line)
                            self.wfile.flush()
                        except queue.Empty:
                            self.wfile.write(b": keepalive\n\n")
                            self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass
                finally:
                    broker.unsubscribe(q)
                return

            self._send_json(404, {"error": "not_found"})

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            if not self._check_auth():
                return

            length = int(self.headers.get("Content-Length") or "0")
            if length > 2 * 1024 * 1024:
                self._send_json(413, {"error": "payload_too_large"})
                return
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                body = json.loads(raw.decode("utf-8")) if raw else {}
            except Exception:
                self._send_json(400, {"error": "invalid_json"})
                return

            if path == "/sync/pause":
                if not isinstance(body, dict) or ("characterId" in body and not (isinstance(body["characterId"], str) and body["characterId"])):
                    self._send_json(400, {"error": "invalid_character"})
                    return
                store.pause(body.get("characterId"))
                self._send_json(200, {"ok": True, **SERVICE})
                return

            if path in ("/sync/state", "/sync/world"):
                try:
                    if not isinstance(body, dict):
                        raise ValueError("invalid state")
                    if path == "/sync/world":
                        updated_ms = store.update_world(body.get("characterId", ""), body.get("world"), body.get("languagePrompt"))
                    else:
                        updated_ms = store.save_state(body)
                except ValueError:
                    self._send_json(400, {"error": "invalid_settings"})
                    return
                except LookupError:
                    self._send_json(409, {"error": "sync_rules_first"})
                    return
                self._send_json(200, {"ok": True, "updatedAtMs": updated_ms, **SERVICE})
                return

            if path == "/sync/ack":
                raw_ids = body.get("ids") if isinstance(body, dict) else None
                if not isinstance(raw_ids, list):
                    self._send_json(400, {"error": "ids_must_be_list"})
                    return
                acked = store.ack_messages(raw_ids)
                self._send_json(200, {"ok": True, "acked": acked})
                return

            if path == "/trigger/once":
                try:
                    results = engine.tick(force=True)
                except HeartbeatBusy:
                    self._send_json(409, {"ok": False, "error": "heartbeat_busy"})
                    return
                self._send_json(200, {"ok": True, "results": results})
                return

            self._send_json(404, {"error": "not_found"})

    server = ThreadingHTTPServer((host, port), Handler)
    if start_heartbeat:
        engine.start()
    return server, store, engine, broker


def main() -> None:
    host = os.environ.get("SAFEHOUSE_CLOUD_HOST", "0.0.0.0")
    port = int(os.environ.get("SAFEHOUSE_CLOUD_PORT", "18765"))
    db_path = os.environ.get("SAFEHOUSE_CLOUD_DB", "./data/safehouse_cloud.sqlite")
    token = os.environ.get("SAFEHOUSE_CLOUD_TOKEN", "safehouse-local-dev")
    webhook = os.environ.get("SAFEHOUSE_PUSH_WEBHOOK", "")
    server, _store, engine, _broker = create_server(
        host, port, db_path=db_path, token=token, push_webhook_url=webhook
    )
    print(f"[safehouse-cloud] listening on http://{host}:{port} (db={db_path})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        engine.stop()
        server.server_close()


if __name__ == "__main__":
    main()
