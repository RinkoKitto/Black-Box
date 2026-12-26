# Safehouse · 开发守则

> 仓库总原则见 [`../AGENTS.md`](../AGENTS.md)，底座速查与新 App 模板见 [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)。

## 必须遵守的 7 条规则

1. **每个 App 独立归属**：新 App 放在 `features/<id>/`，用 `defineApp` 声明 UI、只读聊天感知（`chatContext`）和 AI 工具（`tools`），只在 `lib/core/builtin-apps.ts` 加 1 行注册。禁止往 `desktop-shell.tsx`、`chat-room.tsx`、`tool-executor.ts` 塞具体 App 业务。
2. **三种能力分开**：页面跳转走 `openApp`（`lib/core/app-navigation.ts`）；聊天读取走 `app-chat-context`（只读、无副作用）；AI 执行走 `tool-registry`（必须标 `effect: "read" | "write" | "delete"`，主线写记忆必须标 `writesMainlineMemory: true`）。
3. **统一权限与去重**：按 App/角色的感知与工具权限走 `lib/core/app-permissions.ts`；写/删工具依靠 `requestId` 做重放幂等保护；一条业务规则只维护一份实现。
4. **启动必能停止**：连接、监听器、定时器由同一模块管理，支持重复启动幂等与彻底停止清理；配置地址/令牌先改草稿再保存生效；普通同步不夹带 API Key。
5. **存储与兼容**：简单偏好用 `lib/core/kv-store.ts`，消息/回执等关联数据用 Dexie IndexedDB 事务（持久化成功后再 ACK/通知）；表结构升级走 Dexie `version(n)`，历史数据永远可读。
6. **不留空壳**：下线功能当场清理失效入口、工具和空函数，保留必要的历史只读展示；新独立 App 至少做一次移除演练（确认桌面和聊天正常）。
7. **补关键回归测试**：修重要 Bug 或加硬边界时，在 `safehouse/tests/` 补最小虚构数据测试。

---

## 平台硬约束（Android / Web / iOS）

- **全客户端运行**：无自建业务后端，Web 端在无原生插件时必须可降级运行。
- **跨平台判断**：判断安卓用 `Capacitor.getPlatform() === "android"`，不要用 `isNativePlatform()`；平台差异收口在 `lib/native-*.ts` 包装层内。
- **网络与大文件**：安卓无 CORS 限制的请求/保活流走 `lib/native-http.ts`；大媒体不经 Bridge 传 base64，走 `lib/native-media.ts` / 分块写入。
- **零敏感提交**：禁止提交 `local.properties`、`android/keystore.properties` 或正式 keystore（`android/app/debug.keystore` 为公共调试证书除外）。

---

## 交付前检查

- [ ] `cd safehouse && npm test && npx --no-install tsc --noEmit && npm run build`（并清理 `out/` 不入库）
- [ ] 涉及 `cloud/` 或 `blackbox/` 时跑对应单元测试
- [ ] 交付说明写清改动范围、验证结果、未测项（如真机/APK）
