# Black Box Memory 0.2.2 测试安装

Samba ZIP 解压得到 blackbox_memory 目录，复制到 HAOS 的 本机 /addons 下（或该 HAOS 实例识别的本地应用目录），独立于 blackbox_probe。刷新本地应用、安装后填独立的 raw_token 与 actor_token，每个至少 32 位随机字符。tenant 与 character 为测试专用标识，character 必须与 NJJ _actor.characterId 一致。NJJ 原文模块使用 raw_token，测试角色的主动工具模块使用 actor_token。NJJ 自动召回可能使用同一模块凭据，建议给测试角色的记忆模式配置 actor_token，上传原文另建仅限该角色的模块。不得把 raw_token 开放给角色主动调用。

默认宿主端口关闭，可在应用的网络设置中单独映射容器 18764/tcp 至空闲端口。只在受信局域网使用 HTTP，不启用公网转发。URL 为 `http://盒子局域网地址:宿主端口/mcp`，跳过 Worker proxy。保持原 Probe 和其他应用配置。数据保存在本应用的 `/data/blackbox/memory.sqlite`，由 HAOS 负责应用私有持久目录。首次安装只使用软糯糯和虚构内容，先诊断 tools/list，再测试 ingest_raw、record_memory、read_memory、search_memory。

升级前停止本应用，对其数据做一致性备份，并保留当前安装包。代码的迁移版本在数据库 PRAGMA user_version，当前为 1。升级失败时停用本应用，恢复旧包及升级前的独立数据备份。卸载先停止并删除本应用的 NJJ 测试模块，按 HAOS 应用界面卸载。卸载可能连同应用私有数据一起移除，先备份。

备份脚本在仓库 `scripts/backup_memory.py`。在有 Python 的可信设备读取本应用数据副本后执行 `PYTHONPATH=src python scripts/backup_memory.py backup memory.sqlite archive.sqlite`。恢复时确保应用停止，目标文件不存在，再执行 `PYTHONPATH=src python scripts/backup_memory.py restore memory.sqlite archive.sqlite`。脚本检查 SQLite 完整性。备份路径存仓库外，避免传播私人原文。

此 ZIP 包内含 `config.yaml`、`Dockerfile`、`run.py` 和 `blackbox/` 源码。Supervisor 构建需要获取 Python 官方多架构镜像。本版仅在 Work 用解压后的构建上下文模拟 Docker COPY，并从目标工作目录验证导入。Work 尚无 Docker/Podman，H618 镜像内部结构需由安装日志或盒子上的容器检查补充确认。
