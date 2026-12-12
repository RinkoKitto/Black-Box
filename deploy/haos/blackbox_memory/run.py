import json
from pathlib import Path
from blackbox.server import Server

config = json.loads(Path('/data/options.json').read_text())
identities = [
    {'token': config['raw_token'], 'tenant': config['tenant'], 'character': config['character'], 'permission': 'raw'},
    {'token': config['actor_token'], 'tenant': config['tenant'], 'character': config['character'], 'permission': 'actor'},
]
server = Server(('0.0.0.0', 18764), '/data/blackbox/memory.sqlite', identities, config.get('origin', ''))
print('Black Box Memory ready on /mcp', flush=True)
server.serve_forever()
