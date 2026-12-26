# Safehouse & Black Box · 架构与底座速查

## 总体结构

```text
小手机桌面 (desktop-shell / desktop/app-host)
    │
App 注册与导航 (lib/core/builtin-apps + app-navigation)
    │
┌───┼───┬───┬───┐
聊天 音乐 日历 健康 放映厅   ← features/<app>/
    │
┌───┼───────┐
页面导航  只读感知   工具调用
          │          │
        Prompt    权限检查 + 重放保护
          └────┬─────┘
               │
             Simon
               │
       Black Box Memory (HTTP / MCP)
```

**核心原则**：每个 App 可以独立运行；聊天可以使用 App 提供的能力，但聊天不实现任何 App 的业务。

---

## `safehouse/lib/core/` 底座速查

| 文件 | 作用 |
| --- | --- |
| `app-registry.ts` / `builtin-apps.ts` | `defineApp(...)` 统一声明和注册/卸载 App（UI + 感知 + 工具） |
| `app-navigation.ts` | 统一跨 App 跳转 `openApp(appId, params)`、返回栈、离开守卫 |
| `app-chat-context.ts` | App → 聊天只读数据桥接（自动接入 Prompt，受权限控制） |
| `tool-registry.ts` | 统一 AI 工具目录（`effect` 分类、权限拦截、IF 线写隔离、重放幂等、次数上限） |
| `app-permissions.ts` | 按 App / 角色独立开关 `allowContext` 与 `allowedEffects`（`read`/`write`/`delete`） |
| `prompt-pipeline.ts` | 通用 Prompt 贡献者管道 |
| `interaction-engine.ts` | 通用社交互动注册（拍一拍、改昵称等） |
| `kv-store.ts` / `event-bus.ts` | 轻量 KV 建表与强类型事件总线 |

---

## 新 App 接入模板（参考 `features/calendar/`、`features/music/`）

在 `safehouse/features/<appId>/index.ts` 定义，再在 `lib/core/builtin-apps.ts` 加 1 行 `<name>App.register()`：

```ts
import { lazy, type ComponentType } from "react";
import { defineApp, type SafehouseAppHostProps } from "@/lib/core/app-registry";

export const demoApp = defineApp({
  id: "demo",
  label: "示例",
  Component: lazy(() => import("./DemoApp")) as ComponentType<SafehouseAppHostProps>,
  chatContext: {
    appId: "demo",
    label: "示例",
    getSnapshot: ({ characterId }) => ({
      summary: "一句话只读摘要",
      // promptBlock: "需要注入给 AI 时再填",
    }),
  },
  tools: [
    {
      name: "查看示例",
      ownerFeature: "demo",
      effect: "read", // read | write | delete
      handler: async (call, ctx) => ({ name: call.name, success: true, data: "ok" }),
    },
  ],
});
```

删除 App 时：删掉 `features/<appId>/` + 删掉 `builtin-apps.ts` 里那 1 行注册即可，桌面与聊天不受影响。
