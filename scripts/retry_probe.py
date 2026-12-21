"""Temporary NJJ retry experiment. Run only with an isolated fictional actor."""
import argparse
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
    WINDOW = 60

    def __init__(self, address, credential, actor, marker, second=None):
        self.second = second
        self.phase = "A" if second else "B"
        self.until = None
        self.repeats = 0
        self.marked_rows = set()
        self.local = threading.local()
        self.lock = threading.Lock()
        self.actor, self.marker = actor, marker
        self.first = None
        self.unseen = set()
        self.prior = set()
        self.was_known = set()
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
        def scope(obj):
            return {k: obj[k] for k in SESSION if k in obj}

        batch_scope = scope(args)
        data = self.fields(args, SESSION)
        data["source"] = self.tag(args.get("source", "njj"))
        data["messages"] = [
            dict(self.fields(row, MESSAGE + SESSION), role=self.tag([batch_scope, scope(row), row["role"]]),
                 content=self.tag(row["content"]), timestamp=int(self.tag(row["timestamp"]), 16))
            for row in rows]
        marked = {signature for signature, row in zip(index(data), rows)
                  if self.marker in row["content"]}
        return data, marked

    def advance(self, now):
        # Called with the lock held by both the GUI and incoming requests.
        if self.until is None or now < self.until:
            return
        summary = {}
        if self.phase == "B":
            missing = self.unseen - self.was_known
            summary = dict(prior_matches=len(self.was_known),
                           new_to_probe=len(self.first["messages"])-len(self.was_known),
                           unseen_but_prior=len(self.unseen & self.was_known),
                           new_not_repeated=len(missing),
                           marker_uncovered=len(self.marked_rows & missing))
        self.emit("window_end", **summary, count=len(self.first["messages"]), repeats=self.repeats,
                  unseen=len(self.unseen), marker_repeated=not self.marked_rows.isdisjoint(
                      set(index(self.first)) - self.unseen))
        self.phase = "B" if self.phase == "A" else "done"
        self.marker = self.second
        self.first = self.until = None
        self.unseen.clear()
        self.was_known.clear()
        if self.phase == "done":
            self.prior.clear()
        self.marked_rows.clear()
        self.repeats = 0

    def display(self):
        with self.lock:
            now = time.monotonic()
            self.advance(now)
            if self.phase == "done":
                return "两轮结束，请停用手机临时连接"
            if self.until is not None:
                return f"{self.phase} 已收到，请勿发消息，剩余 {int(self.until-now)+1} 秒"
            return f"{self.phase} 轮，请只发送下方一行\n{self.marker}"

    def emit(self, event, **details):
        print(json.dumps(dict(event=event, phase=self.phase, seconds=int(time.monotonic()-self.started),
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
                now = time.monotonic()
                self.advance(now)
                if self.phase == "done":
                    return
                data, marked = self.sample(args)
                signatures = set(index(data))
                if self.phase == "A" or (self.first is None and not marked):
                    # Only earlier valid batches, never the deliberately failed batch.
                    if len(self.prior) + len(signatures) > 20000:
                        self.local.reject = True
                        self.emit("coverage_limit")
                        self.phase = "done"
                        self.prior.clear()
                        return
                    self.prior.update((data["source"], sig) for sig in signatures)
                if self.first is None:
                    if not marked:
                        self.emit("waiting_for_marker")
                        return
                    self.first = data
                    self.unseen = signatures
                    self.marked_rows = marked
                    self.until = now + self.WINDOW
                    if self.phase == "B":
                        self.was_known = {sig for sig in signatures
                                          if (data["source"], sig) in self.prior}
                        self.fault = "unavailable"
                    self.emit("first_503" if self.phase == "B" else "first_200", count=len(data["messages"]),
                              fields=sorted(compare(data, data)["fields"]))
                else:
                    self.repeats += 1
                    try:
                        report = compare(self.first, data)
                    except ValueError:
                        self.emit("no_overlap_or_source_changed")
                        return
                    self.unseen.difference_update(signatures)
                    self.emit("overlap", **report, marker_match=bool(self.marked_rows.intersection(signatures)),
                              first_not_seen_again=len(self.unseen),
                              first_seen_again=len(self.first["messages"])-len(self.unseen))
            except PermissionError:
                self.local.reject = True
                self.emit("actor_denied")
            except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
                self.local.reject = True
                self.emit("invalid_sample")


def main():
    import tkinter as tk
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ip", type=ipaddress.IPv4Address)
    parser.add_argument("actor")
    parser.add_argument("--b-only", action="store_true", help="Run only the 503 observation")
    args = parser.parse_args()
    ip, actor = args.ip, args.actor
    if not actor or not any(ip in ipaddress.ip_network(n) for n in
                            ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")):
        raise SystemExit("Use one private LAN address and a test actor")
    credential = secrets.token_hex(16)
    marker, second = "BBXA" + secrets.token_hex(3), "BBXB" + secrets.token_hex(3)
    if args.b_only:
        marker, second = second, None
    window = tk.Tk()
    window.title("Black Box · NJJ 临时重试测试")
    with RetryProbe((str(ip), 18766), credential, actor, marker, second) as app:
        for line in ["仅限虚构测试角色，20 分钟自动关闭，关窗提前停止",
                     f"http://{ip}:18766/mcp", "临时 Bearer（不要截图或发送）",
                     credential]:
            tk.Label(window, text=line, font=("Consolas", 16), pady=5).pack()
        label = tk.Label(window, font=("Consolas", 18), pady=12, fg="#065f46")
        label.pack()

        def refresh():
            status = app.display()
            label.configure(text=status)
            window.title("Black Box · " + status.splitlines()[0])
            if app.phase == "done":
                window.after(5000, window.destroy)
            else:
                window.after(250, refresh)

        refresh()
        threading.Thread(target=app.serve_forever, daemon=True).start()
        app.emit("ready")
        window.after(max(1, 1198000-int((time.monotonic()-app.started)*1000)), window.destroy)
        try:
            window.mainloop()
        finally:
            app.shutdown()
            app.emit("stopped")


if __name__ == "__main__":
    main()
