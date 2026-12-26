# AGENTS.md

Instructions for coding agents working in `safehouse/`.

> **小手机开发守则 V2.0** · 开工先读 [仓库规则](../AGENTS.md) 与 [架构边界](../docs/ARCHITECTURE.md)。新增应用按 [App 接入](../docs/APP_DEVELOPMENT.md)，改动与交付按 [代码与验收](../docs/CODE_RULES.md)，下线按 [功能移除](../docs/FEATURE_REMOVAL.md)。下文 Pneuma 的发布流程仅用于明确向上游贡献，不适用于本仓库日常提交。

## 新功能开发常驻守则

1. **先定义用户能验证的结果。** 开工前用三句话写清入口与结果、会读写或发送什么、关闭或移除后保留什么。小改动直接写在任务里，不新建方案文件。
2. **每项业务有唯一归属。** 独立应用放在 `features/<id>/`，既有功能就近修改。模块负责自己的界面、业务、数据、样式及清理；应用组装入口（`lib/core/builtin-apps.ts`）负责注册。外部只使用公开接口，`lib/` 公共层不反向导入具体业务页面。
3. **为具体需求选择最小接入面。** 桌面用 `defineApp`，跳转用 `app-navigation`，权限用 `app-permissions`，聊天读取用 `app-chat-context` 只读快照，操作用 `tool-registry`，提示词用 `prompt-pipeline`。只接用到的接口；纯界面功能不需要工具、全局事件或存储。避免在 `chat-room.tsx`、`desktop-shell.tsx` 或 `tool-executor.ts` 增加应用专属分支。
4. **每条业务规则只维护一次。** 手动操作、AI 工具和后台任务共用权限判断及写入规则。新增抽象前指出真实重复点。文件超过 600 行或跨三个以上外部文件时，评审职责和依赖方向；行数本身不作为拆分或拒绝合并的唯一理由。
5. **读写分开，默认最小权限。** 上下文提供者只读、无副作用。敏感写入在真正执行的位置校验；主线记忆写入要求明确的 `memoryWriteScope === "main"` 且非隔离分支，隔离、只读、缺失或冲突时一律拒绝。私聊/群聊可见范围与主线写权限分开命名（`MemoryWriteScope`）。普通同步不得夹带 API Key，发送凭据前必须明确触发条件。
6. **存储按一致性需求选择。** 简单偏好用 KV（`lib/core/kv-store.ts`）；消息、回执和关联状态使用事务（Dexie IndexedDB）。持久化成功后才确认和通知；热路径避免无理由读取全部历史；删除功能不默认清除用户数据。
7. **启动必须能停止。** 监听器、连接、定时器和后台任务由同一模块管理；重复启动不得产生多个实例；关闭、卸载或切换服务器时取消或隔离在途任务，ACK/去重绑定原请求目标；地址和令牌先编辑草稿，确认保存后再启用。
8. **验证用户入口和退出路径。** 修复重要缺陷时补能复现旧问题的最小回归测试（`npm test`）；权限测试经过真实调用方；仅使用虚构数据与模拟外部服务。
9. **旧路径随迁移收尾。** 删除失效入口、工具声明、提示词、订阅、定时器、样式及空壳函数（禁止留 `() => null` / `(..._a: any[]) => {}` 假实现）；保留必要的历史只读渲染。新增独立应用至少做一次禁用或临时移除演练，确认桌面、聊天和旧数据仍可用。
10. **按风险交付。** 单次变更聚焦一项可回退的用户结果；功能开发与无关重构分开提交；交付时分别说明 `npm test`、`tsc --noEmit`、`vite build`、APK、安卓真机及 H618 联调的实际状态。

### 每次开工复制这五行
- 用户从哪里进入，完成后能看到什么？
- 谁负责实现，需要哪些现有公开接口？
- 会读取、写入、上传哪些数据，按谁的权限执行？
- 如果失败、重复操作、关闭或移除，用户会看到什么？
- 哪个场景可以证明功能正常，哪个场景可以证明边界有效？

### 交付前按需勾选
- [ ] 在 `safehouse/` 运行 `npm test`、`npx --no-install tsc --noEmit` 和 `npm run build`（只改文档可跳过并说明）。
- [ ] 涉及 Cloud 时在 `cloud/` 运行 `python -B -m unittest discover -s tests`。
- [ ] 涉及数据时用旧版虚构样本验证升级、失败恢复和重复操作；涉及同步时验证关闭、切换服务端和迟到响应。
- [ ] 涉及 AI 时验证关闭能力后不再提供相关工具或上下文，越权实际写入次数为零。
- [ ] 交付说明写清修改范围、验证证据、剩余风险与回退方法（未做真机测试就标明未测）。

## Code style

- Do what you believe is right. Make the change complete and correct, not the smallest possible diff. If a fix calls for refactoring, renaming, or touching multiple files, do it.
- Fix root causes, not symptoms. Do not paper over a defect with catch-and-swallow, degraded fallbacks, or UI workarounds that leave the underlying behavior broken. Trace the failure to where it originates and repair it there — even when that is harder.
- Match the patterns and conventions already in the surrounding code.
- Do not add copyright or license headers unless asked.

## Project layout

| Path | Role |
|------|------|
| `entries/` | Vite multi-page entry points: `main.tsx` (phone), `characters.tsx` (standalone character page). |
| `lib/core/` | **Generic foundation**: `app-registry.ts`, `app-navigation.ts`, `app-permissions.ts`, `app-chat-context.ts`, `builtin-apps.ts`, `interaction-engine.ts`, `tool-registry.ts`, `prompt-pipeline.ts`, `kv-store.ts`, `event-bus.ts`. |
| `components/` | React UI tree — chat, desktop, settings, character (`roster-app.tsx`), theme (`appearance-home.tsx`), life-hub/calendar, memory-palace, music, reading, diary, cinema. |
| `lib/` | Business logic layer: Dexie/IndexedDB stores, LLM adapter, prompt assembler, engines (chat/group-chat/memory-palace/music/reading/calendar), importer, backup. |
| `styles/` | Design tokens (`tokens.css`), shared component styles (`components.css`), and per-feature styles. Prefer scoped classes / CSS Modules for new features. |
| `android/` | Capacitor Android project. Native plugins/services live in `android/app/src/main/java/app/pneuma/app/`. |
| `ios/` | Capacitor iOS project (Xcode). Android-only plugins degrade gracefully via `lib/` wrappers. |
| `docs/` | Specs and plans. |

User-facing product doc: `README.md` (Chinese-first). The upstream project this repo is built from is `xiaolongbao0709/ai-virtual-phone` — see the README acknowledgement section.

## How the main pieces connect

```text
Vite multi-page build (vite.config.ts)
  index.html / characters/index.html
  → entries/*.tsx → components/* + lib/*
  → out/ → capacitor.config.ts (webDir: out, scheme: https)
  → npx cap sync android → Android WebView shell (MainActivity)

WebView page
  → Capacitor bridge → native plugins (Java/Kotlin under android/app/.../app/pneuma/app/)
  → Dexie/IndexedDB (all app data, per-entity tables)
  → user-configured third-party APIs (LLM / image / voice / music / map tiles)

Static host (Netlify / Cloudflare Pages / Vercel / any server of out/)
  → the same pages in the browser
  → fetch to the user-configured APIs
  → IndexedDB
  → optional directory-handle auto-backup (lib/web-backup-directory.ts)
```

Mental model:

- **Everything is client-side.** There is no project backend. Data lives in IndexedDB (via Dexie stores in `lib/`), app-private native media storage, and localStorage. Supabase-dependent modules from upstream were removed in this branch; direct third-party connectivity (LLM, image gen, music, map tiles) remains.
- **Two shipping shapes share `out/`.** The Android and iOS shells load it through Capacitor. A static host serves the same directory as the website (`netlify.toml`, `vercel.json`, publish directory `out`, domain root). Browser code has to keep working when no native plugin is registered.
- **A feature that must survive screen-off / app-switch** must route through the keep-alive service (`GenerationKeepAliveService` + plugin) and use native HTTP/SSE (`NativeHttpPlugin` via `lib/native-http.ts`) instead of `fetch`, so streaming survives WebView throttling.
- **Large media must not travel over the bridge as base64.** Import/export writes chunks via `Filesystem` (`lib/download-utils.ts`); media blobs are stored natively and referenced as `media-store://<id>` (`NativeMediaPlugin`, `lib/native-media.ts`).

## Platform constraints

- **CORS:** GitHub release assets, some API endpoints, and arbitrary user-hosted files lack CORS headers — WebView `fetch`/`XHR` fails on them even though the network is fine. Inside the Android shell, route such requests through `httpFetch`/`nativeHttp` (OkHttp). A hosted website has no OkHttp: the page calls the user's API with `fetch`, so that API must allow the site origin. An `http://` LAN endpoint fails on an `https` page because of mixed content.
- **Memory:** never accumulate large base64 strings in JS for import/export; the bridge serializes every call. Use the chunked `writeFile`/`appendFile` pattern in `lib/download-utils.ts` (16 MB chunks).
- **Bridge payloads:** Capacitor bridge messages are JSON — sending MB-scale progress/blob data per event floods it. Native plugins emit throttled progress events only; bytes stay native-side.
- **`targetSdk` 35 storage:** public-Documents access requires `MANAGE_EXTERNAL_STORAGE` via `StorageAccessPlugin` → system settings grant → app restart. `lib/storage-access.ts` drives the prompt flow; Android auto-backup and exporters must go through `StorageAccessPlugin.requirePermission()` before touching `/storage/emulated/0/`. Browser auto-backup does not use that plugin. It stores a `FileSystemDirectoryHandle` in `lib/web-backup-directory.ts` and writes the same zip names. Browsers without `showDirectoryPicker` keep the manual export.
- **Self-update:** `lib/app-updater.ts` + `AppUpdaterPlugin` implement check/download/install against GitHub Releases. Downloads are native OkHttp streams with Range-resume; the JS layer is a state machine only. Progress events are only accepted while state is `downloading` (pause-race guard) — keep that invariant when touching it.
- **Version alignment:** `package.json` version, `android/app/build.gradle` `versionName`, and the release tag must agree (`1.0.0` ↔ `v1.0.0`). The updater compares `versionName` against tag names.
- Avoid new third-party dependencies unless strongly justified; prefer existing modules in `lib/` and platform APIs.

## Dual-platform contract (Android + iOS)

The web core (`components/`, `lib/`, `entries/`, `styles/`) is shared and must stay **platform-agnostic**; `android/` and `ios/` are thin native shells that `npx cap sync` feeds the same `out/` build into. Features land for both platforms in one change — never ship an update that only accounts for one platform.

**Rules:**

1. **Every capability must have defined behavior on both platforms** — either a real implementation or a deliberate, documented graceful degradation. "Silently does nothing" or "throws `not implemented`" is not a degradation path.
2. **Platform gates live inside the `lib/` wrapper modules** (`native-http`, `native-media`, `keep-alive`, `storage-access`, `media-permissions`, `app-updater`). Callers stay platform-agnostic; never scatter `getPlatform()` checks through business code, and never call an Android-only plugin unguarded.
3. **Gate with `Capacitor.getPlatform()`, never `Capacitor.isNativePlatform()`** — iOS is also "native", so `isNativePlatform()` is always wrong as an Android check. On iOS an unregistered plugin returns a proxy whose calls reject with "not implemented"; the correct pattern is `getPlatform() === "android"` so iOS falls through to the wrapper's web fallback.
4. **When you touch a plugin contract, update the matrix below** and state the iOS behavior in the PR.

**Capability matrix:**

| Wrapper / plugin | Android | iOS | Hosted website |
|---|---|---|---|
| `native-http` (`NativeHttp`) | OkHttp SSE streaming | `fetch` fallback | `fetch`. The API must allow the site origin |
| `native-media` (`NativeMedia`) | Native disk store, `media-store://` refs | IndexedDB blob fallback | IndexedDB blob fallback |
| `keep-alive` (`GenerationKeepAlive`) | Foreground service + WakeLock | No-op — iOS suspends background tasks; generation requires the app in the foreground | No-op — generation runs while the tab is open |
| `storage-access` (`StorageAccess`) | MANAGE_EXTERNAL_STORAGE → public Documents | Always "granted"; exports live in the app sandbox / share sheet | Unused. Exports use a download or the system share sheet |
| `auto-backup` | Public Documents, keep 3 zips | App Documents via Capacitor Filesystem, keep 3 zips | Directory handle when the browser has one; otherwise manual export |
| `media-permissions` (`MediaPermissions`) | Runtime permission prompts | Always "granted"; iOS prompts are driven by `Info.plist` usage descriptions + WKWebView getUserMedia | Browser permission prompts |
| `app-updater` (`AppUpdater`) | Check/download/install GitHub APK | **Removed** — Apple 2.5.2 forbids in-app binary install; updates ship via App Store/TestFlight | Hidden. The site updates when the host rebuilds |

**iOS hard constraints:**

- No in-app self-update or binary download/install — the About page gates the whole update center to Android (`isAndroidPlatform()`).
- No reliable background execution — keep-alive degrade path is "generation pauses while backgrounded"; do not fake it with silent audio or other review-bait hacks.
- HTTP endpoints: `NSAppTransportSecurity/NSAllowsArbitraryLoads` is set in `ios/App/App/Info.plist` because users configure arbitrary `http://` LLM endpoints (e.g. LAN Ollama).
- WKWebView IndexedDB is evictable under storage pressure — iOS exports/backups are more important, not less. Keep export paths working there.
- Permission prompts come from `Info.plist` usage-description strings (microphone/camera/photo library) — add one when introducing a new protected API.

**Backward compatibility (every update must honor):**

- Dexie schema changes go through `version(n).stores(...)` upgrades — never leave data written by an older release unreadable.
- New `localStorage`/settings keys ship with defaults; importing a backup from an older version must not break.
- Export format changes must keep older exports importable (or provide migration on import).
- Native plugin interface changes keep old call sites working or gate by availability — an APK built on an older web bundle must not crash on a newer native shell, and vice versa.

**Verification:** for changes that touch native code or the wrappers, verify on both platforms — minimum `npx tsc --noEmit` + `npm run build` + `npx cap sync` for `android` and `ios`, plus an honest note in the PR about which platform was device-tested.

## Workflow

- Do not commit secrets, `local.properties`, `android/keystore.properties`, release keystores (`*.jks` and any release `*.keystore`), or IDE/cache junk. The one exception is `android/app/debug.keystore`: a public debug certificate so **Build Android Shell APK** artifacts share a signature and can upgrade each other. Never commit the release key.
- Do not create commits, push, open PRs, or file Issues unless the user asks to deliver / ship / push / open a PR (or equivalent).
- Verify before handing off: `npx tsc --noEmit` (strict; repo should stay at 0 errors), `npm run build`, and `./gradlew assembleDebug` or `assembleRelease` inside `android/` when native code changed. Emulator verification is preferred for bridge-level changes.

### Delivery (Issue + PR + CI)

Default target (Pneuma): [shiaho777/pneuma-android](https://github.com/shiaho777/pneuma-android). Prefer a pull request over direct pushes to `main` when delivering code.

**Language (required):** GitHub **Issues and PRs must be written in English** — titles, bodies, labels text you author, and delivery comments on the Issue/PR. Local chat with the user may be Chinese or any language; do not copy that language into Issue/PR text.

When the user asks to deliver a change, run the Issue → branch → PR → CI → merge loop end-to-end. Do not close the Issue until the PR is merged and CI is green.

**Branch naming:** use plain `type/slug` names — `fix/…`, `feat/…`, `refactor/…`, `docs/…`, `perf/…`, `chore/…`. Do not use tool/agent namespaces (`codex/…`, `devin/…`, etc.); the branch belongs to the repo, not the agent.

PR bodies follow `.github/pull_request_template.md` and must include `Fixes #N` (or `Closes #N`) so the Issue closes on merge — never on PR open, never while checks are red.

### Releases

Releases are GitHub Releases built from `main`:

1. Bump `versionName` in `android/app/build.gradle` and `version` in `package.json` to the new `X.Y.Z`; bump `versionCode` by 1 (Android treats upgrades by `versionCode`; a debug build can replace the previous one only when this number goes up and the debug certificate matches).
2. Build the release APK from that `main` commit (run **Build Android Shell APK** and unzip the artifact, or `npm run build:apk && cd android && ./gradlew assembleRelease`). The file is named `pneuma-android-<versionName>.apk`, from `versionName` in `android/app/build.gradle`. Without `android/keystore.properties` it is signed with the shared `android/app/debug.keystore`; keep every published APK on the same certificate so each release can replace the previous one.
3. Publish the release with the APK attached: `gh release create vX.Y.Z pneuma-android-X.Y.Z.apk --repo shiaho777/pneuma-android --target main --title "Pneuma vX.Y.Z" --notes "…"`. Pneuma ships APKs directly; users download them from Releases. The other shipping path is the static website: hosts serve `out/` (see README).
4. To re-spin the same version, delete and recreate the release and tag at the new commit: `gh release delete vX.Y.Z --cleanup-tag`, rebuild the APK, then the same `gh release create` line.

The in-app updater (设置 → 关于与声明) only lists a release that has an `.apk` asset, so every release must carry one.

iOS distribution is separate: Xcode Archive → TestFlight → App Store. There is no in-app updater on iOS (Apple Guideline 2.5.2); the About page hides the update center there. Keep `ios/` version (`MARKETING_VERSION`/`CURRENT_PROJECT_VERSION`) in step with the same `X.Y.Z` bump when shipping.
