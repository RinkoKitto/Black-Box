from blackbox.embed import Embedder
from blackbox.organizer import ChatClient, Organizer
from blackbox.server import Server


def bindings(config):
    tenant, character = config['tenant'], config['character']
    scopes = [(tenant, character, config['actor_token'], config.get('raw_token'))]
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
            for index, permission in ((2, 'actor'), (3, 'raw')) for item in scopes if index == 2 or item[index]]
    if config.get('recent_character') == character:
        identities[0]['recent'] = True
    if config.get('memory_mode_ingest') is True:
        for item in identities:
            if item['permission'] == 'actor':
                item['allow_ingest'] = True
    return identities


def build_embedder(config):
    url = (config.get('embed_url') or '').strip()
    key = (config.get('embed_api_key') or '').strip()
    model = (config.get('embed_model') or '').strip()
    if not (url and model):
        return None
    return Embedder(url, key, model, timeout_ms=config.get('embed_timeout_ms', 650))


def build_organizer(server, config):
    url = (config.get('llm_url') or '').strip()
    key = (config.get('llm_api_key') or '').strip()
    model = (config.get('llm_model') or '').strip()
    if not (url and key and model):
        return None
    client = ChatClient(url, key, model)
    return Organizer(
        server.store,
        server.store_lock,
        client,
        embedder=server.embedder,
        daily_max_calls=config.get('organizer_daily_max_calls', 30),
        daily_max_tokens=config.get('organizer_daily_max_tokens', 60000),
    )


def serve(config):
    with Server((config['host'], config['port']), config['db'], bindings(config),
                config.get('origin', ''), embedder=build_embedder(config)) as server:
        server.store.scan_limit = max(1, int(config.get('vector_scan_limit', 3000)))
        server.store.item_limit = max(1, int(config.get('organizer_item_limit', 10)))
        server.store.offset_minutes = int(config.get('timezone_minutes', 480))
        if not -720 <= server.store.offset_minutes <= 840:
            raise ValueError('timezone_minutes outside -720..840')
        organizer = build_organizer(server, config)
        if organizer is not None:
            from blackbox.organizer import OrganizerLoop
            scopes = [(i['tenant'], i['character']) for i in server.identities if i['permission'] == 'actor']
            server.organizer = organizer
            server.organizer_loop = OrganizerLoop(
                organizer, scopes, interval_sec=config.get('organizer_interval_sec', 1800))
            server.organizer_loop.start()
        print('Black Box Memory ready on /mcp', server.server_port, flush=True)
        server.serve_forever()
