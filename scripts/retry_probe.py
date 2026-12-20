"""Temporary NJJ retry experiment. Run only with an isolated fictional actor."""
import hmac
import ipaddress
import json
import secrets
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from deploy.haos.blackbox_probe.probe import Probe, Handler
from compare_retry import MESSAGE, SESSION, compare, index


class RetryHandler(Handler):
    def reply(self, status, body=None):
        if status == 200 and getattr(self.server.local, "reject", False):
            return super().reply(403)
        return super().reply(status, body)


class RetryProbe(Probe):
    def __init__(self, address, credential, actor, marker):
        self.local = threading.local()
        self.lock = threading.Lock()
        self.actor, self.marker = actor, marker
        self.first = None
        self.unseen = set()
        self.started = time.monotonic()
        super().__init__(address, dict(bearer_a=credential, raw_tool="ingest_raw"))
        self.RequestHandlerClass = RetryHandler
        self.names = {"ingest_raw", "search_memory"}
        self.tools = [t for t in self.tools if t["name"] in self.names]
        for t in self.tools:
            t["description"] = "Temporary synthetic retry check only. Nothing is saved."

    @property
    def fault(self):
        return getattr(self.local, "mode", "empty")

    @fault.setter
    def fault(self, value):
        self.local.mode = value

    def tag(self, value):
        return hmac.digest(self.salt, json.dumps(value).encode(), "sha256").hex()

    def fields(self, row, names):
        def masked(v):
            if type(v) is int:
                return int(self.tag(v), 16)
            if isinstance(v, str) and v.strip():
                return self.tag(v)
            return None
        return {n: masked(row[n]) for n in names if n in row}

    def sample(self, args):
        if args.get("_actor", {}).get("characterId") != self.actor:
            raise PermissionError
        rows = list(index(args).values())
        data = self.fields(args, SESSION)
        data["source"] = self.tag(args.get("source", "njj"))
        data["messages"] = [
            dict(self.fields(row, MESSAGE + SESSION), role=self.tag(row["role"]),
                 content=self.tag(row["content"]), timestamp=int(self.tag(row["timestamp"]), 16))
            for row in rows]
        return data, any(self.marker in r["content"] for r in rows)

    def emit(self, event, **details):
        print(json.dumps(dict(event=event, seconds=int(time.monotonic()-self.started),
                              **details)), flush=True)

    def observe(self, method, params, slot, name, args):
        self.local.reject = False
        self.fault = "empty"
        if method != "tools/call" or name != "ingest_raw":
            if method in ("initialize", "tools/list"):
                self.emit(method)
            return
        with self.lock:
            try:
                data, marked = self.sample(args)
                if self.first is None:
                    if not marked:
                        self.emit("waiting_for_marker")
                        return
                    self.first = data
                    self.unseen = set(index(data))
                    self.fault = "unavailable"
                    self.emit("first_503", count=len(data["messages"]),
                              fields=sorted(compare(data, data)["fields"]))
                else:
                    try:
                        report = compare(self.first, data)
                    except ValueError:
                        self.emit("no_overlap_or_source_changed")
                        return
                    self.unseen.difference_update(index(data))
                    self.emit("overlap", **report, first_not_seen_again=len(self.unseen),
                              first_seen_again=len(self.first["messages"])-len(self.unseen))
            except PermissionError:
                self.local.reject = True
                self.emit("actor_denied")
            except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
                self.local.reject = True
                self.emit("invalid_sample")


def main():
    import tkinter as tk
    ip = ipaddress.IPv4Address(sys.argv[1])
    actor = sys.argv[2]
    if not actor or not any(ip in ipaddress.ip_network(n) for n in
                            ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")):
        raise SystemExit("Use one private LAN address and a test actor")
    credential = secrets.token_hex(16)
    marker = "BBX" + secrets.token_hex(3)
    window = tk.Tk()
    window.title("Black Box · NJJ 临时重试测试")
    with RetryProbe((str(ip), 18766), credential, actor, marker) as app:
        for line in ["仅限虚构测试角色，20 分钟自动关闭，关窗提前停止",
                     f"http://{ip}:18766/mcp", "临时 Bearer（不要截图或发送）",
                     credential, "第一条测试消息", marker]:
            tk.Label(window, text=line, font=("Consolas", 16), pady=5).pack()
        threading.Thread(target=app.serve_forever, daemon=True).start()
        app.emit("ready")
        window.after(1199000, window.destroy)
        try:
            window.mainloop()
        finally:
            app.shutdown()
            app.emit("stopped")


if __name__ == "__main__":
    main()
