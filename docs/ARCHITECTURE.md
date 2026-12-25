# Safehouse & Black Box · 通用底座与模块化开发规范

> 本文档是后续所有新功能开发、旧功能改造与重构的**强制架构准绳**。核心目标：**通用底座优先、新旧绝不并存、单文件不膨胀、任何功能都能一键干净删除。**

---

## 一、三层物理边界（严禁越界）

| 子系统 | 职责 | 通信边界 |
| --- | --- | --- |
| `blackbox/` | 独立长期记忆内核（Python / SQLite FTS5 / 向量混合检索 / MCP HTTP） | 仅暴露标准 MCP HTTP 接口，零外部依赖 |
| `cloud/` | 轻量后台主动消息与同步服务（Python / SQLite / HAOS） | 唯一源码在 `cloud/safehouse_cloud/`，部署通过 `stage_addon.py` 打包，**禁止手工复制副本** |
| `safehouse/` | 安卓优先交互前端（Vite + React + Capacitor 7） | 通过 HTTP / MCP 与 `blackbox/`、`cloud/` 通信，不互相引用内部文件 |

---

## 二、Safehouse 通用底座（`safehouse/lib/core/`）

所有新功能必须直接复用 `safehouse/lib/core/` 的 5 个通用基座，**禁止直接往 `desktop-shell.tsx`、`chat-room.tsx`、`tool-executor.ts`、`llm-prompt-assembler.ts` 里硬塞新业务代码**：

| 基座文件 | 用途 | 接入方式（删除即删这 1 行） |
| --- | --- | --- |
| `lib/core/app-registry.ts`<br>`lib/core/builtin-apps.ts` | 桌面 App 注册表 + 启动 hydration | 新增独立桌面 App 时，只在 `builtin-apps.ts` 加 1 条 `registerApp({ id, label, Component, hydrate })`，**禁止修改 `desktop-shell.tsx` 的路由分支**。 |
| `lib/core/interaction-engine.ts` | 通用社交互动引擎 | 拍一拍、修改昵称、双向拉黑、续火花、成就解锁、情侣互动等，统一用 `registerInteraction({ id, label, applyState, renderSystemText, promptHint })` 声明（通常 20~40 行），**禁止为每个小互动在聊天页单独写一套组件和存储**。 |
| `lib/core/tool-registry.ts` | 可插拔 LLM 工具注册表 | 新功能在自己目录里调用 `registerToolHandler({ name, ownerFeature, writesMainlineMemory, handler })`，自动接入 `tool-executor.ts`；标记 `writesMainlineMemory: true` 的工具在 IF 线分支下会被程序**自动硬拦截**。 |
| `lib/core/app-chat-context.ts` | **App → 聊天只读数据桥接** | 每个独立 App（如音乐/日历/健康及未来所有新 App）在自己的入口通过 `registerAppChatContext({ appId, label, getSnapshot })` 向聊天提供**只读**数据快照（`summary` / `promptBlock` / `macros`）。聊天只读不改 App 状态、不直接 `import` 任何 App 内部文件；删掉 App 只需删文件夹 + 1 行注册。样板见 `features/music/index.ts`。 |
| `lib/core/prompt-pipeline.ts` | Prompt 上下文贡献者管道 | 新功能通过 `registerPromptContributor({ id, ownerFeature, priority, build })` 注入上下文（`app-chat-context.ts` 会自动桥接），**禁止让 `llm-prompt-assembler.ts` 反向 `import` 业务模块**。 |
| `lib/core/kv-store.ts`<br>`lib/core/event-bus.ts` | 泛型持久化存储 + 强类型事件总线 | 新模块用 `createKvStore<T>(key, defaultValue)` 一行建表，禁止再写 200 行重复的 `*-storage.ts`；跨模块事件必须在 `SafehouseEventMap` 声明，禁止散落裸 `new CustomEvent("...")`。 |

---

## 三、目录组织与职责评审原则

1. **按垂直功能切片建目录**：
   - 新独立应用统一放在 `features/<id>/`（既有功能就近修改），模块内部闭环，**禁止 feature 之间互相直接 `import` 内部实现**，跨模块协作一律走 `lib/core/app-chat-context.ts`、`lib/core/event-bus.ts` 或 `lib/core/interaction-engine.ts`。
   - 小功能只需一两个文件即可，不必为了目录整齐制造空文件或无用抽象。
2. **体量与依赖评审红线**（重职责清晰，不机械凑行数）：
   - 单文件超过 **600 行**或单次改动跨越 **3 个以上外部文件**时，必须进行**职责与依赖方向评审**；行数本身不作为强行拆碎清晰模块的唯一理由。
   - 简单配置/偏好使用 `lib/core/kv-store.ts`，消息/回执/关联状态使用 Dexie IndexedDB 事务。
   - 新样式优先作用域前缀或 CSS Modules（`*.module.css`），禁止跨模块 `@import '@/styles/chat.css'`。
3. **老的大文件只准变瘦，不准长胖**：
   - `desktop-shell.tsx`、`chat-room.tsx`、`tool-executor.ts`、`llm-prompt-assembler.ts` 不再新增应用专属分支。

---

## 四、防屎山四条核心纪律（常驻守则详见 `safehouse/AGENTS.md`）

1. **禁止长期双轨与无意义空壳**：旧功能下线当场清理失效入口、空函数（`() => null` / `(..._a: any[]) => {}`）与死提示词；允许明确期限与退出条件的数据迁移兼容，**历史用户数据永远优先于代码整洁**。
2. **复用已有能力，避免过度抽象**：第一次出现的需求直接实现，多处出现相同业务规则再提取唯一公共实现（例如未读数、拉黑拒收、主线记忆写权限 `MemoryWriteScope`）。
3. **“可拔插与可停止”设计目标**：独立应用以「删模块目录 + 取消注册 + 清测试」为设计目标，并做一次临时禁用/移除演练；所有后台连接/定时器必须支持完整停止与清理。
4. **每次改动必须全绿验收**：
   - `safehouse/`: `npm test` + `npx --no-install tsc --noEmit` 0 错误 + `npm run build` 成功；
   - `blackbox/`: `python -B -X utf8 -m unittest discover -s tests` 全过；
   - `cloud/`: `python -B -X utf8 -m unittest discover -s tests` 全过。

---

## 五、新 App 接入聊天（只读数据桥接）标准模板

以后每新增一个独立 App，想让「聊天」能看到它的数据、但**绝不和聊天揉在一起**，按这个 15 行模板放在 `safehouse/features/<appId>/index.ts`，然后在 `lib/core/builtin-apps.ts` 里调用 1 行注册即可（参考已落地的 `safehouse/features/music/index.ts`）：

```ts
import { lazy } from "react";
import { registerApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";
import { registerAppChatContext } from "@/lib/core/app-chat-context";

export function registerMyAppFeature(): void {
  registerApp({
    id: "my_app",
    label: "我的应用",
    Component: lazy(() => import("@/components/my-app")) as React.ComponentType<SafehouseAppHostProps>,
  });

  registerAppChatContext({
    appId: "my_app",
    label: "我的应用",
    getSnapshot: ({ characterId, isGroup }) => {
      // 只读读取本 App 自己的数据；不要在这里修改任何状态
      return {
        summary: "一句话只读状态摘要（可选）",
        promptBlock: "【我的应用当前状态】...（可选，自动注入给 AI）",
        macros: { myAppSummary: "..." }, // 可选只读宏
      };
    },
  });
}
```

**边界铁律**：`lib/` 层禁止反向导入 `components/`（除 `lib/core/builtin-apps.ts` 与 `features/*/index.ts` 注册懒加载页面外）；聊天引擎禁止直接 `import` 任何具体 App 的存储或服务文件。
