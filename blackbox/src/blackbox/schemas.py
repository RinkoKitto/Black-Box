"""Public MCP contracts. Raw tools are never provided to the chat model."""


def field(kind, description, **extra):
    return dict(type=kind, description=description, **extra)


def tool(name, description, fields, *required):
    return dict(name=name, description=description, inputSchema=dict(
        type='object', properties=fields, required=list(required), additionalProperties=False))


ident = ['string', 'integer', 'null']
cursor = field('integer', '上次返回的 next_cursor，首次传 0', minimum=0, default=0)
RAW_TOOLS = [
    tool('ingest_raw', '可选 NJJ 消息归档，缺失时间以接收时间排序。', {
        'messages': field('array', '按原顺序的 1 至 500 条消息', items=dict(type='object',
            required=['role', 'content', 'timestamp'], properties={
                'role': field('string', '消息角色 user、assistant 或 system'),
                'content': field('string', '原始消息正文'),
                'timestamp': field(['integer', 'null'], '毫秒时间戳，未知时传 null'),
                'id': field(ident, '来源消息唯一编号，用于去重')})),
        'source': field('string', '来源名称，默认 njj'),
        'conversation_id': field(ident, '原会话唯一编号')}, 'messages'),
    tool('import_bundle', '手动备份本地记忆，单批最多 100 条、200 KiB。', {
        'records': field('array', 'safehouse-blackbox-v1 的 records', items={'type': 'object'}),
        'schema': field('string', 'safehouse-blackbox-v1'),
        'characterId': field('string', '本地角色编号，须与凭据绑定一致'),
        'characterName': field('string', '角色名'), 'exportedAt': field('string', '导出时间'),
        'cursor': cursor}, 'records'),
    tool('export_bundle', '导出本角色的手机备份，按 next_cursor 翻页至 null。', {'cursor': cursor}),
]
ACTOR_TOOLS = [
    tool('record_memory', '记录本角色的长期记忆，返回 mem-编号。', {
        'text': field('string', '要记住的完整事实或经历'),
        'status': field('string', '默认 active，冷藏 finished_cold，保护 locked',
                        enum=['active', 'finished_cold', 'locked']),
        'request_id': field(ident, '每次新写入用新编号，同一次重试复用原编号')}, 'text'),
    tool('read_memory', '读取指定编号的本角色记忆原文。', {
        'id': field('string', '搜索返回的 mem-编号')}, 'id'),
    tool('search_memory', '按关键词、日期或语义检索本角色长期记忆，返回 mem-编号和正文。优先只传 query 和 limit。', {
        'query': field('string', '关键词、问题或 YYYY-MM-DD 日期'),
        'question': field('string', '兼容旧版 query 别名'),
        'limit': field('integer', '返回条数，默认 5，范围 1 至 30', default=5),
        'top_k': field('integer', '兼容旧版 limit 别名'),
        'n_results': field('integer', '兼容旧版 limit 别名'),
        'include_cold': field('boolean', '是否包含已冷藏记忆，默认否')}, 'query'),
]
