"""Read-only probe for a verified private LAN test endpoint. Never prints responses."""
import argparse
import getpass
import warnings
import ipaddress
import secrets
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
from test_phase02_http import Client, connected, loopback


def verify_mobile_fixture(client):
    # Only send the record ID. Compare the synthetic reference locally.
    client.initialize()
    value = client.call("read_memory", id="mem-2")
    if value != "紫杉车站842的钟停在六点，站长养了一只白色猫头鹰。":
        raise ValueError("fixture mismatch")


def check(host, port, authenticated=False, mobile_fixture=False):
    for credential in (None, secrets.token_urlsafe(32)):
        Client(port, credential, host).rpc("initialize", {}, 401)
    print("POST /mcp missing and invalid credentials: 401")
    if not (authenticated or mobile_fixture):
        return
    if not sys.stdin.isatty():
        raise RuntimeError("interactive terminal required")
    warnings.simplefilter("error", getpass.GetPassWarning)
    credential = getpass.getpass("Test actor credential (hidden): ")
    client = Client(port, credential, host)
    if mobile_fixture:
        verify_mobile_fixture(client)
        print("PASS: fresh MCP client matched mem-2 exactly")
        return
    version = client.initialize()
    print("initialize OK; version:", version if version in ("0.2.0", "0.2.3", "0.2.4", "0.2.5", "0.3.0", "0.3.1", "0.3.2", "0.3.3", "0.3.4", "0.3.5", "0.3.6") else "other")
    tools = client.rpc("tools/list", {})["result"]["tools"]
    if not {"record_memory", "search_memory", "read_memory"} <= {t["name"] for t in tools}:
        raise AssertionError("missing actor tools")
    result = client.call("search_memory", query="phase02-" + secrets.token_hex(16))
    print("tools/list and search_memory OK; tool count:", len(tools), "empty result:", result == "")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("host", type=ipaddress.IPv4Address)
    parser.add_argument("port", type=int)
    parser.add_argument("--test-actor", action="store_true")
    parser.add_argument("--mobile-fixture", action="store_true")
    args = parser.parse_args()
    if not any(args.host in ipaddress.ip_network(n) for n in
               ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8")):
        parser.error("private IPv4 required")
    try:
        check(str(args.host), args.port, args.test_actor, args.mobile_fixture)
    except Exception as exc:
        sys.exit("Probe failed: " + type(exc).__name__)
