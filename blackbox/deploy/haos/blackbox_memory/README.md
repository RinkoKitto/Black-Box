# Black Box Memory 0.4.4 · schema 6

服务端接收手机按需上传的记忆宫殿副本，默认以本机为主。actor_token 用于模型，raw_token 供用户手动备份。ingest_raw 为可选 NJJ 兼容来源。部署时复制完整 src/blackbox 包到加载项的 blackbox 子目录，不能只复制旧模块。升级前保留旧包并备份数据库。支持 vector_scan_limit、organizer_item_limit 和 timezone_minutes，默认值分别为 3000、10、480。

## 历史安装步骤（版本号和行为以文首为准）


Samba ZIP 解压得到 blackbox_memory 目录，复制到 HAOS 的 本机 /addons 下（或该 HAOS 实例识别的本地应用目录），独立于 blackbox_probe。刷新本地应用、安装后填独立的 raw_token 与 actor_token，每个至少 32 位随机字符。tenant 与 character 为测试专用标识，character 必须与 NJJ _actor.characterId 一致。NJJ 原文模块使用 raw_token，测试角色的主动工具模块使用 actor_token。NJJ 自动召回可能使用同一模块凭据，建议给测试角色的记忆模式配置 actor_token，上传原文另建仅限该角色的模块。不得把 raw_token 开放给角色主动调用。

现有配置无需增加字段。可选隔离测试默认关闭。仅获授权后使用 test_character、test_character_actor、test_character_raw 为同租户另一虚构角色设置独立凭据。test_tenant、test_tenant_actor、test_tenant_raw 用于另一测试租户下的同名角色。每组三项一起填或一起留空，所有凭据必须互不相同。切勿用正式角色。

默认宿主端口关闭，可在应用的网络设置中单独映射容器 18764/tcp 至空闲端口。只在受信局域网使用 HTTP，不启用公网转发。URL 为 `http://盒子局域网地址:宿主端口/mcp`，跳过 Worker proxy。保持原 Probe 和其他应用配置。数据保存在本应用的 `/data/blackbox/memory.sqlite`，由 HAOS 负责应用私有持久目录。首次安装只使用软糯糯和虚构内容，先诊断 tools/list，再测试 ingest_raw、record_memory、read_memory、search_memory。

升级前停止本应用，对其数据做一致性备份，并保留当前安装包。代码的迁移版本在数据库 PRAGMA user_version，旧版为 2，首次启动在事务中增加批次明细、接收记录及主动写入重试映射，旧程序不支持打开新版库。升级失败时停用本应用，恢复旧包及升级前的独立数据备份。卸载先停止并删除本应用的 NJJ 测试模块，按 HAOS 应用界面卸载。卸载可能连同应用私有数据一起移除，先备份。

备份脚本在仓库 `scripts/backup_memory.py`。在有 Python 的可信设备读取本应用数据副本后执行 `PYTHONPATH=src python scripts/backup_memory.py backup memory.sqlite archive.sqlite`。恢复时确保应用停止，目标文件不存在，再执行 `PYTHONPATH=src python scripts/backup_memory.py restore memory.sqlite archive.sqlite`。脚本检查 SQLite 完整性。备份路径存仓库外，避免传播私人原文。

此 ZIP 包内含 `config.yaml`、`Dockerfile`、`run.py` 和 `blackbox/` 源码。Supervisor 构建需要获取 Python 官方多架构镜像。旧版 0.2.4 升级时保留原端口、绑定与认证配置。恢复使用全新目标，保持应用停止，保留旧库和备份。

### 接收与重试

ingest_raw 响应中的 receipt_id 对应一次成功提交，batch_id 表示同一批内容，inserted 表示新增的不同原文条数，ambiguous 表示未带消息 ID 且与已有行重合的条数。匿名重复只能确认再次收到，不能据此断言再次发生。每次接收仅保存引用，不复制正文。外部程序可提供稳定的 messages[].id 和 conversation_id，保持类型一致。record_memory 可传 request_id，重试沿用同一个值，新的主动记录须另给新值。不要用时间或文字自动推断 request_id。

## 0.3.0 · NJJ 优先

recent_character 默认空，仅等于主角色字符串时启用。只返回首次启用后新入库、十四天内的同角色配对原话。停用期间上传的内容在重新启用后也可能返回。只用于虚构私聊。原文上传用 raw，记忆查询用 actor，禁止把 raw 开放给模型。查询至少三个字母、数字或汉字，按连续片段匹配，历史对话最多 1500 字符。

## 0.3.1 · NJJ 两条连接

原查询连接保持 /mcp 和 actor 凭据，发现三个角色工具。独立上传连接改为 /raw/mcp 和 raw 凭据，重新发现后只列 ingest_raw。不要授权模型主动调用上传工具。旧 /mcp 仍接受 raw 凭据且只列上传工具。路径分开便于定位客户端故障，不能保证客户端按完整 URL 区分熔断状态。

## 0.3.2 诊断

已认证的 JSON-RPC 方法 `blackbox/diagnostics` 只返回当前凭据自启动以来的计数，不列入角色工具。listed 为工具发现，added 和 no_new_rows 按上传批次计，hit 和 empty 按查询计，denied、invalid 和 internal 为调用拒绝、参数或查找失败、内部错误。缺项为零。计数不含认证前、网络层或客户端拦截的请求。重启清零。
