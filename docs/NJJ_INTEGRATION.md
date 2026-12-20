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

## 2026-12-18 · NJJ 协议补记

原仓 Probe 用户报告涉及 query、question、limit、top_k、n_results，及 _actor.characterId。当前 Memory 在 arguments 检查 characterId，权限来自服务端凭据，未传 _actor 时仍受绑定范围限制。_actor.userId 不参与认证。原文 source 与 messages 内 role、content、timestamp 用于指纹。模拟 id 不参与。不能把未知整数当消息 ID。用测试角色核对消息和批次字段类型、时戳单位、同批重试与部分重发，禁止记录真实载荷或请求头。

### Memory 0.2.3 手机验收起点

Windows 已于 2026-12-18 验证设备端 MCP。手机必须在同一受信局域网。新建独立测试角色专用模块，选标准 MCP、Bearer、跳过 Worker，地址 http://盒子局域网地址:18764/mcp 。只在手机输入测试 actor 凭据，禁用历史、原文、总结和共享范围。先运行诊断，记录客户端版本、发现工具名及是否报错。发现 ingest_raw 不代表 actor 具有上传权限。

确认测试角色 ID 与服务端绑定匹配后再测试身份注入。若不匹配，保留拒绝结果，不为绕过检查关闭身份。仅使用虚构会话，先以测试标记查询，空结果也可成功。仅在新空间写入虚构标记后，用该次返回的 ID 验证读取，旧空间 mem-1 不适用。若涉及外发或收费须先确认。单凭据不能证明跨角色隔离，禁止与第二个角色共享凭据。不要上传含凭据的截图。

执行范围截图只显示所选角色名称。已提供 scripts/njj-character-check.html，在糯叽机 App Store → Apps 中以空白应用运行，读取 Nuojiji.getCharList()，只核对测试角色 ID 和类型。四项模拟测试通过，手机端接口和 MCP 注入值对应关系待验证。不要自动绑定。

用户实测名册可返回数字形和 UUID 形字符串。保留原始类型，不将数字形 ID 当时间戳。设备已切换测试角色绑定，尚待验证 MCP 注入。

### 2026-12-19 · 02.7 查询复测（部分验证）

23:14 手机截图显示 search_memory 返回空，未见 actor mismatch。后续用户报告主动写入成功。截图汇总仍有红叉，展开卡显示无结果，无法确认请求中是否注入 _actor 或由模型主动调用。query 和 question 均为整句，limit、top_k、n_results 均为 5。本地 test_07_njj_full_message_and_keyword 验证 0.2.3 的连续子串匹配行为，整句未命中返回空文本且 isError 为 false，单独标记可命中，错角色报错。未修改线上检索逻辑。

23:26 手机两次 search_memory 均返回 mem-2 和完整虚构正文，自动查询及主动工具检索通过。23:36 展开卡证明 read_memory(id="mem-2") 成功，正文与两次检索一致。不要重复写入。

用户确认 23:36 仍在原会话，测试角色无法新建对话。NJJ 同角色跨会话未测，不清空聊天、不复制角色。用户确认 Read-Mem2.cmd 显示 PASS。Windows 新进程仅传 mem-2 即读回 NJJ 写入的虚构原文并在本机逐字比对通过。跨客户端读取通过（用户报告），NJJ 跨会话仍未测。无需重复运行。

## 02.3 · 离线对照工具

私有 main 的 0508867 已记录前一轮 35 项快照。新增 scripts/compare_retry.py 后本地共 38 项，37 通过、1 项预期失败。工具只用于同一隔离测试角色、同一会话的两次虚构上传。在标准输入传入由两个 ingest_raw arguments 对象组成的 JSON 数组，最大 2 MB。仅比较重合部分，以角色、毫秒时间和正文配对，配对有歧义则拒绝。只输出计数、固定字段类型与相等关系。缺失字段不推断，发现会话变化或类型异常时整组不能作为稳定 ID 证据。不得传入凭据、真实聊天或原探针的类型占位符。未接入设备。待核对真实客户端重发行为。

## 02.3 · 临时重传实验

只在已批准的隔离测试中运行。电脑需 Python 3.11+ 和 Tk。执行 python scripts/retry_probe.py <本机私网IPv4> <虚构角色字符串ID>。窗口仅本机显示本次临时凭据与随机标记，关窗停止，默认约 20 分钟。指定 IPv4 的 18766 端口提供明文 HTTP。勿复用密钥、开公网、修改防火墙或扩大来源。复用 Probe 的请求处理及鉴权，原探针文件和运行实例均无需更改。

1. NJJ 新建独立 MCP，直连 /mcp，临时 Bearer，记忆模式，自动查询 search_memory（返回空），原文 ingest_raw，注入角色身份，关闭总结与缓存。仅勾选虚构角色线上私聊，按允许的最小轮数上传。测试聊天中只能有虚构材料。
2. 只在该角色发送窗口标记并完成一轮。服务拒绝缺失或不匹配的 arguments._actor.characterId，首批含标记的合格消息返回 503。基准仅保留内存中临时密钥生成的比较标记。日志不含正文、原始标识、凭据或消息时间。
3. 先静候 30 秒，再按需要发送不同的虚构消息。区分静候期自动重试与下一批捎带补传。overlap 仅说明有配对项，matched 与 only_first、only_retry 区分全量重试和部分补传。无重合不能推断 ID 改变。首批没有 message.id、message.messageId、message.message_id 只说明未观察到这些字段。消息签名相同导致配对歧义时拒绝。
4. 结束时停用手机临时连接，关窗或等自动退出，确认端口关闭。一次重合不能证明全局唯一性。未核实作用域和重试稳定性前不得改去重指纹。

## 2026-12-21 · 已观察到重叠上传

手机向独立临时服务的原文请求通过角色校验。首次 503 后出现三批部分重合上传，见 ACCEPTANCE.md。首批及后续配对消息未出现 id、messageId、message_id，批次和配对消息也未见 SESSION 白名单中的会话字段。未检查其他别名、嵌套元数据或未配对新消息的 ID。保留现行指纹与已知冲突用例。

本轮运行的是初版服务。后续 first_seen_again 和 first_not_seen_again 两项按首批不同签名累计覆盖，反复发送同一条只计一次。它们仅表示服务收到的消息，不能证明持久化或发送端确认。
