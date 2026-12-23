# Black Box 记忆库交接 · 2026-12-23 21:58

**从这里继续。Stage 1（NJJ 手机自动上传 → H618 落库 → 同角色新会话自动召回）已全线验收通过。H618 正在运行 `0.3.6`（Schema 3）。下一阶段按新 [ROADMAP.md](ROADMAP.md) 进入 Stage 2。**

## 新窗口首条提示

> 请先读 NEXT_SESSION.md、ROADMAP.md 和 STATUS.md 最新段落，按 AGENTS.md 继续。H618 已运行 0.3.6，Stage 1 手机新会话闭环已通过。下一步按精简路线图进入 Stage 2：先做 SQLite FTS5（trigram）本地极速检索 + 预计算 Embedding（热路径 500–800ms 短超时降级防 NJJ 熔断），再做异步轻量模型整理与冷存状态（active / finished_cold / locked）。部署前说明变更并单独备份 Memory。

## 哪份代码可用

- Windows 工作区：`C:\Users\ASUS\Documents\Codex\2026-12-18\new-chat-2\outputs\Black-Box-main`（当前代码为 `0.3.6`，本地 76 项非 git 单测全部通过）。
- 上一级目录已保留各版本安装包：`Black-Box-Memory-0.3.4.zip`、`Black-Box-Memory-0.3.5.zip`、`Black-Box-Memory-0.3.6.zip`。
- 本地回归（PowerShell）：
  ```powershell
  $env:PYTHONPATH='src;tests'
  $mods = (Get-ChildItem tests\test_*.py | Where-Object { $_.Name -ne 'test_privacy.py' } | ForEach-Object { $_.BaseName })
  python -X utf8 -m unittest $mods
  ```

## 手机与设备现状

仅使用软糯糯虚构私聊。两条连接均为 MCP 标准、独立 Bearer、局域网直连（端口 18764）：
- **Black Box (`/mcp`)**：记忆模式，actor 凭据列出 `search_memory`、`read_memory`、`record_memory`，自动查询 `search_memory`。
- **Black Box Raw (`/raw/mcp`)**：工具模式，raw 凭据只列 `ingest_raw`，开启自动储存原文对话（每 1 轮，私聊，仅测试角色）。

H618 应用标识为 `local_blackbox_memory`，当前运行 **`0.3.6`**（`state: started`，`Black Box Memory ready on /mcp`，Schema `user_version = 3`）：
- `0.3.4` 升级前单应用备份：`00870e6d`，旧版 `0.3.3` 在 `/share/bbm034-XXNhGfEJ/old`。
- `0.3.5` 升级前单应用备份：`3d6cf105`，旧版 `0.3.4` 在 `/share/bbm035-XXBnnFnb/old`。
- `0.3.6` 升级前单应用备份：`a9af8ce8`，旧版 `0.3.5` 在 `/share/bbm036-XXDMKeGA/old`。

## Stage 1 验收证据（2026-12-23）

1. **`0.3.4` 白名单诊断**：实测 `raw` 诊断为 `{"listed":1,"invalid":6,"ingest_raw.timestamp_type":6,"ingest_raw.timestamp_type.null":6,"ingest_raw.timestamp_type.partial":6}`，证实 NJJ 上传批次中混有合法 13 位整数时间戳与 `"timestamp": null`。
2. **`0.3.5` 无损承接（Schema 3）**：新增 `undated_messages` 表原样保存 `timestamp: null` 行（不伪造时间、不静默丢弃），实测 `raw` 诊断达到 `{"listed":1,"added":3,"no_new_rows":1}`，0 `invalid`、0 `denied`。
3. **`0.3.6` 召回闭环**：在 `Recent.context()` 增加近 14 天 `messages` 原文兜底与自然问句片段匹配（保留 `self.floor`、1500 字预算、防注入包裹与去重），电脑侧关键词与自然问句均命中（`len: 56`）；**手机端新开同角色（软糯糯）空白会话提问一次准确答出**，最终设备诊断 `actor: {"hit":3}`、`raw: {"added":2,"no_new_rows":1}`，零错误。

## 下一步（Stage 2）

按精简修订版 [ROADMAP.md](ROADMAP.md) 推进：
1. **本地极速检索基线**：为 `messages` 与 `memories` 启用 SQLite FTS5（trigram），替换纯 `LIKE`。
2. **预计算 Embedding + 热路径保护**：写入/后台预计算向量存本地；`search_memory` 同步热路径并发单次 Query Embedding（500–800ms 超时直接降级返回本地 FTS5 结果），热路径绝不串行跑 Reranker 或 LLM 判官。
3. **异步轻量模型整理 + 冷存状态**：停止往 `recent.py` 叠中文硬规则，引入带预算上限与失败退避的异步轻量模型整理，并为记忆/事件加入 `active` / `finished_cold` / `locked` 状态。
