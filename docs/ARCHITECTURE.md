# Safehouse 与 Black Box 架构边界 · V2.0

## 一、三层物理边界（严禁越界）

| 子系统 | 职责 | 通信边界 |
| --- | --- | --- |
| `blackbox/` | 独立长期记忆内核（Python / SQLite FTS5 / 向量混合检索 / MCP HTTP） | 仅暴露标准 MCP HTTP 接口，零外部依赖 |
| `cloud/` | 轻量后台主动消息与同步服务（Python / SQLite / HAOS） | 唯一源码在 `cloud/safehouse_cloud/`，部署通过 `stage_addon.py` 打包，**禁止手工复制副本** |
| `safehouse/` | 安卓优先交互前端（Vite + React + Capacitor 7） | 通过 HTTP / MCP 与 `blackbox/`、`cloud/` 通信，不互相引用内部文件 |

---

## 二、Safehouse 的依赖方向

应用入口负责组装，功能模块负责业务，公共层只提供通用能力。以下路径相对 `safehouse/`。

| 入口或模块 | 负责 | 不应承担 |
| --- | --- | --- |
| `lib/core/builtin-apps.ts` | 启动时注册应用及系统工具 | 具体业务和页面实现 |
| `features/<id>/index.ts` | 用 `defineApp` 声明页面、可选初始化、只读快照及工具 | 修改其他 App 的私有状态 |
| `desktop-shell.tsx` | 组合桌面、承载应用 | 为新 App 增加渲染分支 |
| `chat-room.tsx`、`message-bubble.tsx` | 组合聊天、分发消息渲染 | 执行其他 App 的业务 |
| `chat-engine.ts`、`group-chat-engine.ts` | 协调模型调用和会话流程 | 访问具体 App 的私有存储 |
| `llm-prompt-assembler.ts` | 组装上下文 | 导入业务页面或触发写入 |
| `tool-executor.ts` | 调度工具、传递执行上下文 | 新增应用专属处理分支 |

公共 `lib/` 不反向引用页面。应用组装入口和功能入口可加载对应组件。功能之间仅通过公开契约协作。确需改公共接口时，说明通用需求、调用方、影响以及回退方法。

## 三、选择现有接口

- 打开页面、只读感知、执行工具分别走 `app-navigation`、`app-chat-context`、`tool-registry`。授权策略在 `app-permissions`，详见 [App 接入指南](APP_DEVELOPMENT.md)。
- App 快照由系统桥接到 `prompt-pipeline`。其他提示词贡献通过 `registerPromptContributor` 注册，避免重复注入。
- 跨模块通知在 `event-bus.ts` 的 `SafehouseEventMap` 声明类型。社交互动优先复用 `interaction-engine`，检查实际触发、状态变化和展示，不以注册成功代替验收。
- 简单偏好用 `kv-store`。消息、回执和关联状态用 Dexie 事务。手动、模型和后台入口共用业务校验及写入方法，持久化成功后再发通知。
- 监听、连接和定时器由创建者负责清理。重复启动不产生多份实例，关闭和切换目标后隔离在途响应，回执绑定原请求。

## 四、变更验收

遵守 [代码与验收规则](CODE_RULES.md) 和 [功能移除清单](FEATURE_REMOVAL.md)。修改服务端时在对应目录运行 `python -B -X utf8 -m unittest discover -s tests`，Black Box 按 [根目录说明](../AGENTS.md) 设置 `PYTHONPATH`。跨服务改动还要验证接口兼容、离线与恢复。
