# Safehouse（安全屋）· Studio 美化与视觉协作规则

本文档专门给负责 **界面美化、主题皮肤、动效与视觉排版** 的协作工具 / AI（Studio）阅读。核心原则：**美化只动皮囊，不动灵魂（逻辑、数据与记忆系统）**。

---

## 一、你可以自由修改的区域（视觉与美化区）

1. **样式文件**：`safehouse/styles/*.css`、`safehouse/app/globals.css`
2. **外观与皮肤组件**：
   - 桌面与主题：`safehouse/components/phone-theme-app.tsx`、`safehouse/components/theme/`
   - 开机动画：`safehouse/components/boot-splash.tsx`
   - 音乐播放器视觉：`safehouse/components/music/music-player.tsx`（仅样式/布局）、`safehouse/components/music/music-float.tsx`（灵动岛视觉）
   - 档案（角色名册）视觉：`safehouse/components/character/roster-app.tsx`（仅样式/布局）
   - 放映厅视觉：`safehouse/components/phone-cinema-app.tsx`（仅样式/布局）
   - 通用 UI 组件：`safehouse/components/ui/`

---

## 二、绝对禁止修改的红线区域（核心逻辑与数据区）

1. **`blackbox/` 目录**：黑匣子长期记忆服务端（Python + SQLite），**严禁任何改动**。
2. **`cloud/` 目录**：H618 盒子自主心跳后台与 HAOS 加载项，**严禁任何改动**。
3. **`safehouse/lib/` 目录下的全部核心引擎**：
   - `chat-engine.ts` / `group-chat-engine.ts` / `llm-prompt-assembler.ts`（聊天与提示词拼装）
   - `memory-palace/*` / `memory-service.ts` / `memory-storage.ts`（黑匣子记忆宫殿）
   - `cloud-sync.ts`（盒子自动同步与实时推送）
   - `tool-executor.ts` / `tool-storage.ts`（MCP / REST 工具执行与限流）
   - `listen-together.ts`（一起听歌时长与歌词感知）
   - `watch-together/*`（放映厅解析与记忆卡生成）
   - `image-host.ts`（图床搬运）
   - `character-types.ts` / `settings-types.ts`（数据结构定义）
4. **严禁改动任何存储键名（`localStorage` / `IndexedDB` / `kv-db`）**，否则会导致用户已有聊天记录、记忆、人设和配置丢失。

---

## 三、改 UI 时的 5 条铁律

1. **保留所有原有交互与按钮**：美化页面时，不得删除现有的按钮、开关、输入框、`onClick` / `onChange` 事件绑定（例如返回按钮、搜索、保存、删除、导入导出、MCP 测试连线、观影记忆卡、灵动岛展开等）。
2. **必须避开顶部状态栏**：独立 App 页面必须继续使用 `<PageShell>` 包裹，或留出顶部状态栏安全区（`env(safe-area-inset-top)`），避免返回按钮和右上角图标被手机外壳状态栏遮挡。
3. **不新增大型第三方依赖**：优先使用项目已有的 `Tailwind CSS`、`lucide-react` 和原生 CSS 动效；不随意修改 `package.json`。
4. **保持视觉统一与克制**：
   - 整体偏柔和清透毛玻璃 / 蓝灰简约（如档案主色 `#576b95`、浅蓝灰 `#eef1f7`、柔和白卡），音乐全屏与灵动岛保持深色黑胶质感；
   - 兼容用户自定义壁纸与背景图，不要写死不透明纯黑/纯白把用户壁纸盖死。
5. **改完必须自检**：
   - 在 `safehouse/` 目录下运行 `npx.cmd tsc --noEmit`（Windows）或 `npx tsc --noEmit`，确认 **0 报错**；
   - 严禁在代码中写入任何真实 API Key、Token、私人聊天记录或局域网固定 IP。

---

## 四、给用户的交接格式

每次 Studio 完成一轮美化后，请用简短中文汇报：
1. 改了哪几个文件（仅限视觉区）；
2. 视觉上具体优化了什么；
3. `tsc --noEmit` 是否 0 报错通过。
