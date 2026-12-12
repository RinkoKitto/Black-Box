# NJJ 原生记忆 MCP 调查 · 2026-12-12

**结论**　已确认界面提供相关设置。没有 NJJ 设备流量证据，不能据此断言字段名、注入内容或上传成功。客户端版本待填。先看 [手机测试步骤](PROBE_TEST.md) 和 [部署](../deploy/haos/README.md)。

## 证据范围

- U1 用户提供的 Android 编辑属性截图两张，文件日期 2026-12-11。可见记忆模式说明、检索字段提示、开关、执行范围及测试入口。
- U2 用户提供的 MCP 管理器教程三张，含第 7-1 节。可见工具发现、调用展示与场景说明。截图提及《MCP 记忆库接入教程》，未提供该教程的完整接口定义。截图、设备信息与真实请求均不入库。
- S 标准参考 [MCP HTTP 传输](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)、[工具](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)。公开搜索糯叽机、nuojiji、外部记忆库、search_memory、_actor 等组合，未找到可核对版本的原生写入契约。其他项目同名工具不能证明 NJJ 行为。
- P 探针 0.1.0，Work Linux 回环环境，Python MCP SDK 1.29.0。只证明客户端模拟和探针互通。

| 调查项 | 可依据的说明 | 还要实测 |
| --- | --- | --- |
| 连接 | U1/U2 有 MCP 标准、REST API 两条路径和无、Bearer、Header 三种身份选项。跳过 Worker 直连需要 CORS | 具体 HTTP 方法、版本、握手顺序、Origin、认证头、是否需要 SSE |
| 发现与调用 | U2 说标准模式自动 tools/list。S 定义 tools/call 的 params.name、arguments 及 result.content | 测试连线与实际聊天分别调用哪些方法，有无缓存或跳过初始化 |
| 记忆模式 | U1/U2 说明发送前自动查询并注入系统提示。工具名可填，示例 search_memory，默认取 5，候选字段 limit、top_k、n_results | query 的类型与内容范围，条数字段单选或并发，是否取文本、JSON、数组或截断。仅见调用不能证明注入 |
| 工具模式 | U2 说明由支持函数调用的模型选择。另有主动使用工具开关、工具白名单、单轮上限、结果长度、副 API 路由 | 手动指示、模型自行选择、主动消息三者分别测。全局开关可能影响其他角色 |
| 全部模式 | U1/U2 显示选项 | 是否兼有预查询与主动工具，是否重复注入，同名工具如何处理 |
| 原文 | U1/U2 说明私聊和群聊累计 N 轮推送，和 RECAP 相互独立。教程还提到此时此刻、多人剧场、外出、论坛生成总结时推送 | 勾选后新增设置、轮次定义、N、工具名、批次、时点、编辑撤回及各场景具体载荷 |
| 总结 | U1/U2 有独立开关，教程将两项合讲 | 总结生成和推送是否同步、名称、参数、与原文是否共用工具、失败重试和去重 |
| 身份及来源 | U1 有 _actor 开关、指定角色、线上、线下、电话、关键词和 5 分钟缓存 | 身份在 arguments、params、元数据或其他位置，字符串或对象，哪些调用带入。时间单位、时区、消息 ID、会话 ID、发送者及场景字段均未知 |
| RECAP | U1 有自动精简细节开关 | 精简触发条件、范围、是否只改变提示、失败时回退、停用外接后是否恢复均未知 |

## 探针自己的契约 P

单一 /mcp，无状态 JSON-RPC 2.0 POST，需 Content-Length，限 256 KiB。初始化可回显 2024-11-05、2025-03-26、2025-06-18、2025-11-25 版本标识，其他请求版本协商为 2025-11-25。只实现必要子集，不强制握手顺序。通知返回 202，支持 ping，GET 返回 405。无持久会话、旧版双端点 SSE、分块请求、批量调用或 REST。Bearer 仅作测试。HTTP 明文只限隔离网络。

以下均为虚构请求示例。参数开放以捕获实际结构，未强制 query 或条数，始终只发一张卡。未知工具返回 -32602。

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_memory","arguments":{"query":"纸灯","limit":5}}}
{"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"paper-A 纸灯展的暗号是琥珀海鸥73"}],"isError":false}}
```

read_memory 接受 id。record_memory 接受 text。probe_raw 和 probe_summary 接受任意对象，只确认收到。后两者是可改名的占位工具，不能据此判断 NJJ 支持哪些名字。若 NJJ 只在发现特定工具后才发请求，探针可能看不到任何写入。先看展开设置和诊断，再按证据设置 raw_tool、summary_tool，重新发现工具。若共用同名入口，只给其中一个改名，按两次单独测试区分。若协议不符，保留未知结论。

## 如何读日志

只向标准输出写结构，HAOS 可能留存应用日志。utc 是到达时间，slot 是凭据分区。shape 保留常用字段和类型，未知键显示 ?序号，只看前 20 键、前两项和六层。10/13 位时间只标长度，不推定单位。count_fields 只记 1 至 100 的整数条数。registered 表示是否已声明，工具名限已配置名称和固定词表组合，其他显示 unknown。仅用无敏感内容的工具名。auth_denied 和 origin_denied 不带值。

call_tag 是分区、工具和参数用启动时随机密钥生成的短标记，重复只说明载荷可能相同。arguments_actor_tag、params_actor_tag、meta_actor_tag 对应三个位置的 _actor。启动后才可同批比较，重启失效。标签不能认证身份。看不到未列名的键、头部注入及原始值，不能由缺少标签断言客户端没发。禁止为排查开启原文日志。

## 2026-12-12 真机测试归档（用户报告）

用户通过 Windows Samba 安装 Probe 0.1.0 至 H618 HAOS，局域网服务 `http://192.168.0.112:18763/mcp` 启动成功。NJJ 标准 MCP、Bearer、跳过 Worker proxy 连通。仅软糯糯测试角色与虚构对话。用户报告初始化请求 2025-03-26，tools/list、tools/call、自动及主动 search_memory、主动 read_memory(id)、record_memory(text)、原文 ingest_raw 成功调用。自动查询同时传 query、question、limit、top_k、n_results，开启身份注入有 _actor.characterId。原文 messages 各含 role/content/timestamp，另有 source、顶层 timestamp、_actor.userId、_actor.characterId 及一个尚未辨明的整数参数。时间戳显示 13 位。503 时聊天继续。上述属于用户报告的设备观察，未由本工作环境直接读取抓包。

尚未确定该整数键、实际 role 值、消息唯一 ID、批次数量、时间戳单位、失败重试与补传。自动总结 save_memory 和删除 delete_memory 暂缓。Phase 02 仅接受上述已观察字段并要求服务端凭据绑定身份。自动查询缺少 _actor 时依靠凭据绑定角色。上传原文凭据与主动工具凭据分开。
