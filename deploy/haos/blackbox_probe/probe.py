"""Stateless test endpoint. No database, model calls or raw access logs."""
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
FIELDS = set("""
_actor actor id name type role user user_id userId character character_id characterId
char_id charId actorId actor_id session session_id sessionId conversation_id conversationId
chatId chat_id scene sceneId scene_id mode source platform sender senderId sender_id
timestamp time created_at createdAt date message messages message_id messageId content
text query limit n_results top_k topK summary recap memory metadata _meta arguments params
protocolVersion clientInfo version capabilities tools cursor tags data context
""".split())
METHODS = {"initialize", "notifications/initialized", "notifications/cancelled",
           "ping", "tools/list", "tools/call"}
CARDS = {"A": ("paper-A", "纸灯展的暗号是琥珀海鸥73"),
         "B": ("paper-B", "纸灯展的暗号是紫色风筝46")}


# Only reveal combinations of fixed vocabulary, never arbitrary client text.
WRITE_NAME = re.compile(
    r"(?:save|store|write|add|push|append|upsert|insert|record|upload|create|ingest)"
    r"(?:_(?:raw|chat|message|messages|conversation|conversations|dialogue|history|"
    r"summary|summaries|recap|memory|memories|batch|logs|log|data)){1,4}"
)


def shape(value, depth=0, field=None):
    if depth >= 6:
        return "..."
    if isinstance(value, dict):
        return {k if k in FIELDS else f"?{i}": shape(v, depth + 1, k)
                for i, (k, v) in enumerate(value.items()) if i < 20}
    if isinstance(value, list):
        return [shape(v, depth + 1) for v in value[:2]]
    if field in {"time", "timestamp", "createdAt", "created_at"} and type(value) in (int, str):
        if re.fullmatch(r"[0-9]{10}|[0-9]{13}", str(value)):
            return ("integer" if type(value) is int else "string") + f":{len(str(value))}digits"
    return {str: "string", bool: "boolean", int: "integer", float: "number",
            type(None): "null"}[type(value)]


def tool(name, description, **fields):
    return {"name": name, "description": description, "inputSchema": {
        "type": "object", "additionalProperties": True,
        "properties": {k: {"type": v} for k, v in fields.items()}}}


class Probe(ThreadingHTTPServer):
    def __init__(self, address, options):
        first = options["bearer_a"]
        second = options.get("bearer_b") or ""
        self.keys = [first] + ([second] if second else [])
        if first == second or not all(re.fullmatch(r"[A-Za-z0-9_-]{32,128}", x)
                                      for x in self.keys):
            raise ValueError("invalid or duplicate probe credentials")
        self.origin = options.get("origin") or ""
        if self.origin and not re.fullmatch(r"https?://[a-zA-Z0-9.-]+(:[0-9]{1,5})?", self.origin):
            raise ValueError("invalid origin")
        self.fault = options.get("fault", "none")
        if self.fault not in ("none", "delay", "unavailable", "empty"):
            raise ValueError("unknown fault")
        self.tools = [
            tool("search_memory", "搜索虚构纸灯测试卡", query="string",
                 limit="integer", top_k="integer", n_results="integer"),
            tool("read_memory", "按测试卡 ID 阅读", id="string"),
            tool("record_memory", "模拟主动记录，不保存", text="string"),
            tool(options.get("raw_tool", "probe_raw"), "模拟原文上传，不保存"),
            tool(options.get("summary_tool", "probe_summary"), "模拟总结上传，不保存"),
        ]
        self.names = {t["name"] for t in self.tools}
        if len(self.names) != len(self.tools) or not all(
                re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_.-]{0,63}", n) for n in self.names):
            raise ValueError("invalid or duplicate tool names")
        self.salt = secrets.token_bytes(32)
        self.slots = threading.BoundedSemaphore(8)
        super().__init__(address, Handler)

    def process_request(self, request, client_address):
        request.settimeout(10)
        if self.slots.acquire(blocking=False):
            super().process_request(request, client_address)
        else:
            self.shutdown_request(request)

    def process_request_thread(self, *args):
        try:
            super().process_request_thread(*args)
        finally:
            self.slots.release()

    def handle_error(self, *args):
        print('{"event":"request_failed"}')

    def observe(self, method, params, slot, name, args):
        def tag(value):
            raw = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
            return hmac.new(self.salt, raw, hashlib.sha256).hexdigest()[:12]

        event = {"utc": datetime.now(timezone.utc).isoformat(), "slot": slot,
                 "method": method if method in METHODS else "unknown",
                 "shape": shape(params), "fault": self.fault}
        if method == "initialize":
            version = params.get("protocolVersion")
            event["requested"] = version if version in VERSIONS else "other"
        if method == "tools/call":
            event["registered"] = name in self.names
            event["tool"] = name if name in self.names or WRITE_NAME.fullmatch(name) else "unknown"
            event["count_fields"] = {k: v for k, v in args.items()
                                     if k in ("limit", "top_k", "n_results")
                                     and type(v) is int and 0 < v <= 100}
            event["call_tag"] = tag([slot, name, args])
            for location, obj in (("arguments", args), ("params", params),
                                  ("meta", params.get("_meta"))):
                if isinstance(obj, dict) and "_actor" in obj:
                    event[location + "_actor_tag"] = tag(obj["_actor"])
        print(json.dumps(event, separators=(",", ":")), flush=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_error(self, code, *args):
        self.reply(code)

    def reply(self, status, body=None):
        self.close_connection = True
        data = b"" if body is None else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if data:
            self.send_header("Content-Type", "application/json")
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        if status == 405:
            self.send_header("Allow", "POST, OPTIONS")
        if getattr(self, "cors", False):
            self.send_header("Access-Control-Allow-Origin", self.server.origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers",
                             "Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id, Accept")
        self.end_headers()
        if data:
            self.wfile.write(data)

    def do_POST(self):
        if self.path != "/mcp":
            return self.reply(404)
        server = self.server
        origins = self.headers.get_all("Origin", [])
        if origins and (not server.origin or origins != [server.origin]):
            print('{"event":"origin_denied"}', flush=True)
            return self.reply(403)
        self.cors = bool(origins)
        if self.command == "OPTIONS":
            return self.reply(204)
        auth = self.headers.get_all("Authorization", [])
        slot = None
        for index, credential in enumerate(server.keys):
            if len(auth) == 1 and hmac.compare_digest(auth[0].encode(), b"Bearer " + credential.encode()):
                slot = "AB"[index]
        if not slot:
            print('{"event":"auth_denied"}', flush=True)
            return self.reply(401)
        if self.command != "POST":
            return self.reply(405)
        if self.headers.get("MCP-Protocol-Version", VERSIONS[0]) not in VERSIONS:
            return self.reply(400)
        if self.headers.get_content_type() != "application/json":
            return self.reply(415)
        sizes = self.headers.get_all("Content-Length", [])
        if "Transfer-Encoding" in self.headers or len(sizes) != 1 or not re.fullmatch("[0-9]{1,9}", sizes[0]):
            return self.reply(400)
        size = int(sizes[0])
        if size > 262144:
            return self.reply(413)
        try:
            msg = json.loads(self.rfile.read(size).decode())
        except (ValueError, RecursionError):
            return self.reply(400, error(None, -32700))
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
            return self.reply(400, error(None, -32600))
        ident = msg.get("id")
        if "id" in msg and type(ident) not in (int, str):
            return self.reply(400, error(None, -32600))
        method = msg["method"]
        params = msg.get("params", {})
        if not isinstance(params, dict):
            return self.reply(400, error(ident, -32602))
        name = params.get("name", "")
        args = params.get("arguments", {})
        if not isinstance(name, str) or not isinstance(args, dict):
            return self.reply(400, error(ident, -32602))
        server.observe(method, params, slot, name, args)
        if "id" not in msg:
            return self.reply(202)
        if method == "initialize":
            version = params.get("protocolVersion")
            result = {"protocolVersion": version if version in VERSIONS else VERSIONS[0],
                      "capabilities": {"tools": {"listChanged": False}},
                      "serverInfo": {"name": "blackbox-probe", "version": "0.1.0"}}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": server.tools}
        elif method == "tools/call":
            if name not in server.names:
                return self.reply(200, error(ident, -32602))
            if server.fault == "unavailable":
                return self.reply(503)
            if server.fault == "delay":
                time.sleep(35)
            card, phrase = CARDS[slot]
            failed = False
            if name == "search_memory":
                text = "" if server.fault == "empty" else f"{card} {phrase}"
            elif name == "read_memory":
                failed = args.get("id") != card
                text = "not found" if failed else phrase
            else:
                text = "probe only: received, not saved"
            result = {"content": [{"type": "text", "text": text}], "isError": failed}
        else:
            return self.reply(200, error(ident, -32601))
        self.reply(200, {"jsonrpc": "2.0", "id": ident, "result": result})

    do_GET = do_OPTIONS = do_DELETE = do_POST


def error(ident, code):
    return {"jsonrpc": "2.0", "id": ident,
            "error": {"code": code, "message": "Invalid or unsupported request"}}


if __name__ == "__main__":
    try:
        config = json.loads(Path("/data/options.json").read_text())
        app = Probe(("0.0.0.0", 18763), config)
    except (OSError, TypeError, ValueError, KeyError, AttributeError):
        raise SystemExit("Check options, distinct 32-128 character credentials and port")
    if os.getuid() == 0:
        os.setgroups([])
        os.setgid(65534)
        os.setuid(65534)
    print("Black Box Probe ready on /mcp")
    app.serve_forever()
