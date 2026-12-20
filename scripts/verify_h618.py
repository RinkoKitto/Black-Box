"""One synthetic actor record and optional raw tests on the approved H618 fixture."""
import getpass
import re
import secrets
import sys
import time
import warnings
from pathlib import Path

from check_memory_http import Client

import ipaddress
PORT = 18764


def verify(actor, marker, mid, text):
    if actor.call("search_memory", query=marker) != mid + " " + text:
        raise ValueError("search mismatch")
    if actor.call("read_memory", id=mid) != text:
        raise ValueError("read mismatch")


def run(actor, raw, wait_for_restart, report):
    marker = "bbm-fixture-" + secrets.token_hex(10)
    text = marker + " 蓝鲸灯塔 🐋\n  完整原文  "
    actor.initialize()
    if actor.call("search_memory", query=marker):
        raise ValueError("unexpected match")
    if raw is not None:
        raw.initialize()
        raw.call("search_memory", denied=True, query=marker)
    mid = actor.record(text)
    if not re.fullmatch(r"mem-[0-9]{1,18}", mid):
        raise ValueError("invalid ID")
    report("record " + mid + " " + marker)
    verify(actor, marker, mid, text)
    report("before: exact search and read OK")
    actor.call("read_memory", id=mid, denied=True, _actor={"characterId": marker})
    report("mismatched actor rejected")
    if raw is not None:
        raw.call("read_memory", id=mid, denied=True)
        stamp = time.time_ns() // 1000000
        actor.call("ingest_raw", denied=True, messages=[
            dict(role="user", content=text, timestamp=stamp)], source=marker)
        results = [raw.ingest(t, src) for t, src in (
            (stamp, marker), (stamp, marker), (stamp, marker),
            (stamp+1, marker), (stamp, marker+"-b"))]
        if results != [1, 0, 0, 1, 1]:
            raise ValueError("dedup mismatch")
        report("raw/actor separation OK; raw inserted 1/0/0/1/1")
    report("waiting for confirmed restart")
    wait_for_restart()
    actor.initialize()
    verify(actor, marker, mid, text)
    report("after: exact search and read OK " + mid)


def main():
    if not sys.stdin.isatty() or sys.argv[1:] != ["--test-only"]:
        raise RuntimeError("interactive test only")
    warnings.simplefilter("error", getpass.GetPassWarning)
    host = ipaddress.IPv4Address(input("Isolated test device IPv4: ").strip())
    if not any(host in ipaddress.ip_network(n) for n in
               ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise ValueError("private LAN address required")
    HOST = str(host)
    print("Only for the isolated test instance at", HOST, PORT, flush=True)
    actor = Client(PORT, getpass.getpass("Test actor_token (hidden): "), HOST)
    value = getpass.getpass("Test raw_token (hidden, Enter to skip): ")
    raw = Client(PORT, value, HOST) if value else None
    folder = Path(__file__).resolve().parents[2]
    run_id = secrets.token_hex(6)
    signal = folder / ("restart-" + run_id + ".ok")

    def wait():
        for _ in range(1800):
            if signal.is_file():
                return
            time.sleep(1)
        raise TimeoutError("no restart confirmation")

    with (folder / ("H618-" + run_id + ".log")).open("x", encoding="ascii") as log:
        def report(message):
            print(message, flush=True)
            print(time.strftime("%Y-%m-%d %H:%M:%S"), message, file=log, flush=True)
        try:
            run(actor, raw, wait, report)
        except Exception as exc:
            report("FAILED " + type(exc).__name__)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
