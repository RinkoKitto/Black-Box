# Safehouse App 接入指南 · V2.0

先明确用户从哪里进入、完成后看到什么、需要哪些数据和权限，以及关闭后保留什么。只改既有页面时就近修改。只有独立应用才需要完整注册。

## 1. 最小接入路径

在 `safehouse/features/<id>/` 放置 `index.ts` 和实际页面。组件、Hook、存储、类型、样式、`chat-context.ts` 和 `tools.ts` 按需创建，不预建空壳。

参考 [日历入口](../safehouse/features/calendar/index.ts) 和 [音乐入口](../safehouse/features/music/index.ts)。以下是日历注册的简写，省略导入与懒加载，复用现有定义时不要再次注册。

```ts
export const calendarApp = defineApp({
  id: "calendar",
  label: "日历",
  Component: PhoneCalendarIos,
  chatContext: CALENDAR_CHAT_CONTEXT,
  tools: CALENDAR_TOOLS,
})
```

1. 在 [桌面配置](../safehouse/lib/desktop-config.ts) 检查 `IconId`、图标元数据和默认布局。新 ID 要补齐对应声明，升级时保留用户自定义布局。
2. 按 [defineApp 类型](../safehouse/lib/core/app-registry.ts) 声明页面。纯 UI 只需 `id`、`label` 和 `Component`。启动时确需恢复状态才提供 `hydrate`。
3. 在 [统一入口](../safehouse/lib/core/builtin-apps.ts) 导入并调用一次 `calendarApp.register()` 或对应新应用的注册方法。核对 App ID、工具名和提示词贡献 ID 唯一。
4. 从真实桌面入口打开、关闭、再打开。执行一次 [禁用演练](FEATURE_REMOVAL.md)，确认注册和卸载都有效。

## 2. 三种能力分别接入

| 用户意图 | 接口 | 验收重点 |
| --- | --- | --- |
| 打开某条记录 | [app-navigation](../safehouse/lib/core/app-navigation.ts) | 目标正确，取消离开后原页面和草稿仍在 |
| 让 Simon 知道当前状态 | [app-chat-context](../safehouse/lib/core/app-chat-context.ts) | 只提供获准的最小摘要，关闭后提示词中没有相关内容 |
| 让 Simon 改动记录 | [tool-registry](../safehouse/lib/core/tool-registry.ts) | 执行时重新校验，拒绝时实际写入次数为零 |

**导航。** 使用 `await openApp(appId, params)`，返回 `false` 时停止后续动作。返回用 `goBackApp()`，关闭用 `closeApp()`。有未保存状态时注册 `registerBeforeLeaveGuard` 并在卸载时取消。目标页必须从 `navigationParams` 读取和校验参数，处理记录不存在或已失去访问权的情况。传参成功不代表页面已实现定位。禁止新增裸跳转事件、直接设置桌面状态或模拟点击。导航不得隐式保存、删除或授权。

**感知。** 通过 `chatContext.getSnapshot` 只读提供必要摘要，按角色、会话、群聊与隔离分支筛选。无权或无内容时返回 `null`。禁止扫描全部历史、触发写入或把私聊内容默认发给群聊。检查最终发给模型的内容，不能只测试快照函数。

**操作。** 每个工具写清名称、参数校验、业务归属、执行方法、权限、失败结果及重试行为。`defineApp` 代填 `ownerFeature`，独立工具需自行声明。检查模型端工具定义与执行端名称、参数和开关一致，验证关闭后模型不可见且直接执行也被拒绝。

## 3. 权限和重试必须验证

- [权限实现](../safehouse/lib/core/app-permissions.ts) 按角色覆盖应用默认值。当前未配置规则时允许感知和三种操作，敏感数据要另行确认有效授权。可见、可读、可写分别判断。
- 明确标记 `effect` 为 `read`、`write` 或 `delete`。省略会按读取处理。破坏性操作要求明确确认或已授权策略，外部发送另查目标和授权。禁止依赖模型自行遵守限制。
- 写主线记忆的工具标记 `writesMainlineMemory: true`，最终写入处仍要确认 `memoryWriteScope === "main"` 且不在隔离分支。缺失、只读或冲突均拒绝。
- 同一请求重试保留 `requestId` 和调用标识，新操作使用新标识。按风险设置 `maxCallsPerRequest`。现有内存缓存依赖请求、工具、调用 ID 和参数，不能保证并发、重启或外部超时后只执行一次。有重复写入风险时用业务唯一键、事务或持久化回执。结果未知先查询状态，再决定是否重试。
- 用虚构数据从真实调用入口验证正常、拒绝、重复、取消和失败恢复。参考 [架构测试](../safehouse/tests/app-architecture.test.mjs)。涉及私聊和群聊时分开测试。
