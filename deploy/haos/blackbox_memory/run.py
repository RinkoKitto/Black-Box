import json
from pathlib import Path
from blackbox.server import Server


def bindings(config):
    tenant, character = config['tenant'], config['character']
    scopes = [(tenant, character, config['actor_token'], config['raw_token'])]
    for field, original in [('test_character', character), ('test_tenant', tenant)]:
        target = config.get(field)
        actor = config.get(field + '_actor')
        raw = config.get(field + '_raw')
        if not any((target, actor, raw)):
            continue
        if (not all(isinstance(v, str) and v.strip() for v in (target, actor, raw))
                or target.strip() == original.strip() or target != target.strip()):
            raise ValueError('incomplete or overlapping test scope')
        if field == 'test_character':
            scopes.append((tenant, target, actor, raw))
        else:
            scopes.append((target, character, actor, raw))
    identities = [{'token': item[index], 'tenant': item[0], 'character': item[1], 'permission': permission}
            for index, permission in ((2, 'actor'), (3, 'raw')) for item in scopes]
    if config.get('recent_character') == character:
        identities[0]['recent'] = True
    return identities


if __name__ == '__main__':
    config = json.loads(Path('/data/options.json').read_text())
    with Server(('0.0.0.0', 18764), '/data/blackbox/memory.sqlite',
                bindings(config), config.get('origin', '')) as server:
        print('Black Box Memory ready on /mcp', flush=True)
        server.serve_forever()
