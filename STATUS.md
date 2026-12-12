# 项目状态 · 2026-12-12

Phase 01 用户报告 H618 安装并连接成功，MCP 版本和原文、召回、主动工具的参数见 [调查](docs/NJJ_INTEGRATION.md)。尚未确认消息 ID、重试与 13 位时间单位。

Phase 02 最小 SQLite 内核已实现。Work 本地测试覆盖写入、同批重试、重启、隔离、备份与恢复。HAOS 包已生成，真机部署和 NJJ 请求验收待执行。没有导入真实聊天、模型或 Dream。当前探针独立存在。下一步在测试角色上安装 Black Box Memory 并验证此前未知字段。

2026-12-13 · H618 上用户报告 Black Box Memory 0.2.1 启动时报 ModuleNotFoundError。根因是 Docker CMD 的 python -I 隔离模式未把 /opt/blackbox 纳入模块搜索路径。0.2.2 修正 Dockerfile 并增加从安装目录验证导入的测试。待 H618 重建镜像确认。
