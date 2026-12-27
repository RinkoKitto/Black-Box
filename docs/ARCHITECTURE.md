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

## Safehouse 核心文件维护索引

以下路径相对 safehouse。原有入口继续导出公共接口，已有调用方无需批量迁移。新增代码优先依赖最小模块。

| 修改内容 | 维护位置 | 边界 |
| --- | --- | --- |
| 桌面聊天横幅 | components/desktop/chat-notice.tsx | 组件持有事件监听、计时器与手势。桌面只负责提供当前会话和打开回调 |
| 音乐浮层 | features/music/shell-overlays.tsx | 通过 defineApp 的 ShellOverlay 注册，监听 collapse-app-overlays 收起播放器。浮层负责样式及监听清理 |
| 旧应用卡片 | components/chat/app-card-bubble.tsx | 历史内容只读。保留沙箱与可读标签，不恢复旧启动协议 |
| 会话与联系人合并 | lib/chat/normalize.ts | 通过参数读取最后可见消息，返回最终会话映射，不写库 |
| 聊天流式解析 | lib/chat/stream.ts | SSE 分帧、时间戳处理、文本和推理增量。工具调用编排仍在 chat-engine |
| 旧表升级 | lib/chat-db.ts | 同一事务导入三个旧表，提交成功后标记。原始数据损坏时保留旧键，排查后再重试 |
| 聊天记录、会话、提示音类型 | lib/chat/types.ts | 只声明类型。数据库读写和迁移仍留在 chat-storage 与 chat-db |
| 视觉上下文限额 | lib/chat/vision-policy.ts | 纯规则，不访问数据库和网络。会替换传入数组中的元素，传入提示词专用数组 |
| 图片读取与转换 | lib/chat/vision.ts | 负责 Blob、远程图片、GIF 和压缩。请求编排留在 chat-engine |
| 正则处理 | lib/prompt/regex.ts | 输入、输出、显示、编辑和预览共享规则。私聊和群聊继续使用同一实现 |

在 safehouse 下运行 `node --test tests/core-modules.test.mjs` 做快速回归。发布前仍需完整测试、类型检查及生产构建。真机重点验证音乐悬浮窗、迷你聊天、连续通知上滑、历史卡片和大图发送。后续拆分存储事务前先验证历史库迁移与失败回滚。

### 本地应用与剧情

| 修改内容 | 维护位置 | 边界 |
| --- | --- | --- |
| 邀请卡片 | components/chat/meeting-invite-bubble.tsx | 私聊通过 openApp 传入会话和消息编号。未安装线下时只展示历史标签 |
| 见面与剧情 | features/stories/link.ts、store.ts | 线下核对原会话并按邀请编号去重。异世界用独立数据库，只从所选分支构建上下文 |
| 共读导入 | features/reader/index.ts、store.ts | 从应用注册表取得 importText。用户确认后仅导入选中的正文，不附带记忆与人设，不自动指定共读角色 |
| 本地 HTML | features/workshop/index.tsx | 启动时恢复固定应用；注销时由 dispose 一并移除子图标，保留源文件。默认禁用脚本 |
| 聊天记录 | lib/chat/types.ts | 群聊联动、系统提示类别、线下记录编号均为可选字段，旧记录无需重写 |

在 safehouse 下用 `node --test tests/batch2.test.mjs` 验证分支隔离、共读权限和应用移除。删除故事、工坊或共读模块时同步移除其 builtin-apps 导入与注册。不要删除用户数据库。
