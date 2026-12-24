# Black Box 记忆库交接 · 2026-12-23 23:20

**Stage 2（`0.4.0`，Schema 4）已完成本地开发、80 项单测与 H618 实机部署验证（升级前单应用备份 slug `d12dc33b`，旧版 `0.3.6` 留存于 `/share/bbm040-old/`）。**

## 0.4.0 变更总览

1. **Schema 4（[src/blackbox/core.py](src/blackbox/core.py)）**：
   - 外部内容表 SQLite **FTS5（`trigram`）** 索引（`memories_fts`、`messages_fts`）+ 增删改自动触发器，兼容 Stage 3 的 8.8 万条历史导入且不重复占磁盘。
   - `memories` 增加 `status` 状态位（`active` / `finished_cold` / `locked`）：默认自动召回跳过 `finished_cold`，传 `include_cold=true` 或按 ID 读仍可查回；`locked` 禁止后台覆盖。
   - 新增 `embeddings`、`organizer_progress`、`organizer_runs` 表，`copy_database` 同步支持 Schema 4 完整性校验。
2. **热路径混合检索与熔断保护（[src/blackbox/embed.py](src/blackbox/embed.py)）**：
   - 纯标准库 OpenAI 兼容 `/v1/embeddings` 客户端 + **RRF** 融合。
   - `search_memory` 同步热路径并发单次 Query Embedding，默认 **650ms 超时即刻降级**返回本地 FTS5 结果，绝不卡死 NJJ；`record_memory` 异步后台计算向量。
   - `blackbox/diagnostics` 仅增加白名单状态计数：`search_memory.embed_ok` / `embed_timeout` / `embed_error`。
3. **异步轻量整理器（[src/blackbox/organizer.py](src/blackbox/organizer.py)）**：
   - 按 `organizer_progress` 增量拉取新消息，过滤空行与媒体占位符，将 3 分钟内同说话人连发消息聚合为 Turn（支持跨零点）。
   - 调用 OpenAI 兼容轻量模型产出带 `source_message_id` 的记忆与状态更新；强制校验消息 ID 归属、遵守每日调用与 Token 预算上限、失败指数退避、绝不覆盖 `locked`。
4. **HAOS Add-on 可选配置（[deploy/haos/blackbox_memory/config.yaml](deploy/haos/blackbox_memory/config.yaml) & [run.py](deploy/haos/blackbox_memory/run.py)）**：
   - 新增可选字段：`embed_url`、`embed_api_key`、`embed_model`、`embed_timeout_ms`、`llm_url`、`llm_api_key`、`llm_model`、`organizer_interval_sec`、`organizer_daily_max_calls`、`organizer_daily_max_tokens`。
   - 未配置时保持零外网请求，纯本地 FTS5 + 近期窗口极速运行。

## 部署前提醒

按 `AGENTS.md` 规范，部署 `0.4.0` 到 H618 前需先单独备份 `local_blackbox_memory`，再更新本地应用并验证 `0.4.0` 启动与诊断接口。
