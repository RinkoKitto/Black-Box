"""HAOS add-on entrypoint for Safehouse Cloud."""
from __future__ import annotations

import json
import sys
from pathlib import Path

from safehouse_cloud.server import create_server

OPTIONS_PATH = Path("/data/options.json")
DB_PATH = Path("/data/safehouse_cloud.sqlite")


def main() -> None:
    opts = {}
    if OPTIONS_PATH.exists():
        opts = json.loads(OPTIONS_PATH.read_text(encoding="utf-8"))

    token = str(opts.get("cloud_token") or "").strip()
    if not token:
        print("[safehouse-cloud] ERROR: 请先在 HAOS 应用配置里填写 cloud_token（访问令牌）再启动！", file=sys.stderr, flush=True)
        sys.exit(1)

    push_webhook = str(opts.get("push_webhook") or "").strip()
    server, _store, engine, _broker = create_server(
        "0.0.0.0",
        18765,
        db_path=DB_PATH,
        token=token,
        push_webhook_url=push_webhook,
        start_heartbeat=True,
    )
    print(f"[safehouse-cloud] HAOS add-on listening on 0.0.0.0:18765 (db={DB_PATH})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        engine.stop()
        server.server_close()


if __name__ == "__main__":
    main()
