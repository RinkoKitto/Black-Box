import json
from pathlib import Path
from blackbox.config import bindings, serve


if __name__ == '__main__':
    config = json.loads(Path('/data/options.json').read_text())
    serve(dict(config, host='0.0.0.0', port=18764, db='/data/blackbox/memory.sqlite'))
