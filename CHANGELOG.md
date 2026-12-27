## 黑匣子 · 本地优先开发版

本地自动召回与摘录，手动分片备份、锁定保护及离线提示预览。服务新增 Windows 入口和 schema 6，见 [验收与恢复](blackbox/docs/ACCEPTANCE.md)。尚未部署，正式升级前请备份原库。

# 变更记录

## 2026-12-27 · [Prompt Studio](docs/prompt-studio/README.md)

清理内置私聊和群聊的固定长度、强制分享、讨好和复读限制。新增独立覆盖、历史折叠开关、版本对照和分轮脱敏请求查看。新聊天调试正文仅驻留内存。

## 2026-12-24 · 仓库升级为 Safehouse（安全屋）+ Black Box（黑匣子）

- **结构解耦**：将原有 Black Box 记忆服务端完整收纳至 `blackbox/` 目录（84 项单元测试全部通过，保留 H618 HAOS 部署结构与独立隐私 `.gitignore`）。
- **Safehouse 0.1.0 起步**：在 `safehouse/` 目录引入 `shiaho777/pneuma-android` 作为安卓 App 底座（Vite + React + Capacitor 7），完成应用名与包名改名（`Safehouse` / `app.safehouse.app`），保留 `AGPL-3.0-only` 协议与上游致谢。
- **建立总施工规则**：参考 `yecays-ai/veil-agent` 的模块化与反过度设计原则，重写根目录 `AGENTS.md` 与 `README.md`，明确模块分家、先想后改、程序硬边界与真机验收规则。
- **工单 M1（黑匣子记忆宫殿本地底座）**：新增独立模块 `safehouse/lib/memory-palace/` 与界面 `memory-palace-panel.tsx`，落地三态管理（`active`/`finished_cold`/`locked`）、五层分类、不丢旧版的修订历史与一键恢复、溯源原话显示、以及 650ms 向量检索超时熔断。
- **工单 UI-1（仿 NJJ 桌面重排 + 毛玻璃分组设置）**：重排默认桌面与底部 4 图标 Dock（`记忆宫殿` / `角色` / `外观` / `设置`），点「记忆宫殿」直达记忆库并默认进入「宫殿」页；设置页升级为 NJJ 风格顶部搜索框 + 半透明毛玻璃分组卡片，新增一键恢复默认桌面排版入口。
- **工单 M2（第一人称经历整理器）**：新增独立模块 `safehouse/lib/memory-palace/organizer.ts`，实现 3 分钟连发消息聚合、断点增量扫描、角色第一人称口吻 JSON 提炼、原话 ID 硬校验、`locked` 记忆硬拦截，以及宫殿内可勾选审阅单。
- **工单 M3（黑匣子记忆宫殿收官）**：新增独立模块 `dream.ts`（Dream 合并/冷存/一跳联想审阅单）与 `transfer.ts`（`safehouse-blackbox-v1` 搬家包导出导入）；删除资源库中多余的「漫卷资源」入口，底部 Dock 一键直达「黑匣子」。
- **工单 UI-2（设置页精简重构 + 独立桌面 App + 11labs）**：拆分独立桌面 App「设定」（世界书/预设/正则三标签）与「MCP 工具」；移除「角色电脑」；语音 API 原生接入 ElevenLabs (11labs)；设置页重排并改名「API 绑定」「悬浮控制台」，新增「自动重试」开关与「内存诊断」页。
- **工单 UI-3（设置页完全对齐 NJJ）**：改名「API 预设」，新增独立「识图 API」「自动重试」「角色/群聊后台活动」「通知与云端中继」「API 调用日志」子页；ElevenLabs 新增 `eleven_v4`/`eleven_v3` 及手填模型并支持角色独立 `voiceId`；移除全局「真实时间感知」，将「流畅模式」迁入「外观」。
- **工单 BG-1（安全屋云端/盒子后台大脑）**：新增纯 Python 零依赖服务 `cloud/`（随机抖动心跳 + 真人自主判断 + 勿扰与每日上限 + SSE 实时推送 + 可选手机推送 Webhook + `Dockerfile`）与前端 `safehouse/lib/cloud-sync.ts`，支持角色在半夜等随机时刻直接实时推消息进聊天窗并保留真实发送时间。
- **工单 IH-1（独立图床系统与生图分离）**：新增独立核心模块 `safehouse/lib/image-host.ts` 与设置页 `image-hosting-settings.tsx`，支持 Supabase Storage（测试连接自动建公开桶）、ImgBB 与自定义接口，提供新图自动上传、上传后删除本机字节、存量图片一键搬运与搬回本机；设置页将「图像生成 API」独立排在识图/语音下方，「图床」独立归入备份与存储组。
- **盒子聊后自动同步**：`safehouse/lib/cloud-sync.ts` 新增聊天更新监听（3 秒防抖、忽略盒子自推消息），聊完后自动把最新聊天记录同步到 H618 盒子，无需手动点同步。
- **黑匣子（`blackbox/`）5 项可靠性修复 + 安全文档更新**：
  1. 整理器原子事务与状态收尾（`organizer.py` + `core.py`）：单批新增/更新记忆、断点与运行记录合并进同一个数据库事务，中途异常自动整批回滚且把 `organizer_runs` 标为 `error`，不再重复写记忆或卡在 `running`。
  2. 修改记忆清理旧向量 + 版本防覆盖（`core.py` + `embed.py` + `server.py`）：`update_memory` 同步删除该记忆旧向量；`upsert_embedding` 支持 `expected_version` 校验，迟到的旧版异步回执不会覆盖新版向量。
  3. 同外部消息 ID 编辑去重（`core.py` Schema v5 + `organizer.py`）：`batch_items` 记录 `external_id_digest`，原文表保留历史版本，整理器同批自动取最新编辑版，跨批编辑附带 `[更正]` 标记。
  4. 召回数量上限统一（`embed.py`）：`hybrid_search` 候选池限制在 `min(max(limit * 3, 15), 30)`，修复 `limit=11..30` 触发 `invalid search` 报错。
  5. 整理器会话边界隔离（`organizer.py`）：复用 `batch_items` 会话标识分组拼接对话，不同聊天窗口不再混成同一段经历。
  6. 更新 `blackbox/docs/SECURITY.md`：同步仓库已公开说明，并明确外网访问原生 HTTP 服务必须经过 HTTPS 反向代理。全套 88 项单元测试通过，已升级部署至 `0.4.4`。
- **工单 MCP-1（独立 MCP / REST 工具管理 + API 绑定精简）**：
  - 新增独立模块 `safehouse/components/settings/mcp-manager.tsx` 接管「MCP 工具」入口，隐藏冗余内置工具；支持标准 MCP 与 REST API 多子工具（含一键填入 Jina Reader `read_url`）、Bearer/Header 鉴权、单次回复调用上限、结果字数截断、工具勾选白名单、指定角色隔离、场景与触发词、5 分钟结果缓存及网页端本地 CORS 开发代理（`/__mcp_proxy`）。
  - 「API 绑定」移除重复的预设/世界书/正则项，新增「MCP 工具专属 API」（`mcpApiConfigId`）。
- **体验打磨与开机动画**：
  - MCP 服务列表支持手机长按/电脑拖动排序，MCP Token 与「API 预设」密钥框新增小眼睛显示/隐藏切换，修复普通 Bearer 401 误报 OAuth 提示。
  - 新增独立开机动画模块 `safehouse/components/boot-splash.tsx`（战术安全屋暗号解密风，约 2 秒自动进桌面、轻触秒跳过），保留经典原版并在「外观」中支持自由切换与重播预览。
- **工单 CINEMA-1（私人放映厅 · 一起看电影）**：
  - 新增独立模块 `safehouse/lib/watch-together/` 与 `safehouse/components/phone-cinema-app.tsx`，支持本地影片（自动截帧识图）与 B站/YouTube/直链播放、多选角色陪看、防剧透开关、`.srt/.vtt` 字幕同步、弹幕与自动陪看，并支持一键生成「观影记忆卡」写入黑匣子记忆宫殿。
- **工单 MUSIC-1（网易云黑胶水波涟漪 + 一起听歌感知 + H618 私有音乐源）**：
  - 新增 H618 HAOS 加载项 `cloud/deploy/haos/netease_music_api/`（端口 `18766`，基于 `@neteasecloudmusicapienhanced/api`，支持二维码扫码登录与自定义歌单）。
  - 新增独立模块 `safehouse/lib/listen-together.ts` 与 `safehouse/components/music/listen-together-sheet.tsx`，并升级 `music-player.tsx` / `music.css` 为仿网易云黑胶水波涟漪质感（粉金 SVIP 徽章、柔红双头像光晕、半透明红晕时长胶囊、3 层水波涟漪+贝塞尔光环、星环进度条）；聊天引擎（`chat-engine.ts`）实时感知当前播放歌曲、进度、累计一起听时长与当前/附近歌词。
  - 将退出音乐后的悬浮球重构为顶部居中「灵动岛（带实时歌词与动态声波柱）」（`music-float.tsx`），并在音乐设置中新增「一起听组件展示」四档切换。
- **工单 ROSTER-1（蓝灰简约「档案」+ 桌面成组修复 + Studio 美化规范）**：
  - 修复桌面长按编辑时两个图标叠在中心无法自动合并成文件夹的问题（`desktop-shell.tsx`）。
  - 新增独立蓝灰简约档案模块 `safehouse/components/character/roster-app.tsx`（底部 Dock 改名「档案」），支持主角/NPC 视图分离、NPC 绑定专属主角硬隔离、身份/职位、仅自己可见备注、线上/线下开场白、头像缩放偏移、过往时间线、角色专属 11labs 音色与世界书绑定。
  - 新增 `STUDIO_GUIDE.md` 明确 Studio 美化协作边界与红线规则。
- **工单 HC-1（仿 iOS Liquid Glass 健康 App + 日历时间轴/双向待办/全局边缘滑返回）**：
  - 新增独立模块 `safehouse/lib/life-hub/` 与 `safehouse/components/life-hub/`，采用原生仿 Apple Health 液态玻璃默认皮肤（今天 / 月历统计 / 快捷记录 / 目标 / 设置）：支持 Health Connect 同步（安卓原生/盒子接口/手动）、经期圆环与健康搭子、饮食热量、用药打卡、护眼统计、步数/体重/睡眠图表、症状统计、本月心情罐子，以及 9 项「让角色知道」精细开关。
  - 日历新增「今日时间轴」视图（提前生成全天、到点自动解锁防剧透）、双向待办清单（我的/TA 的）及聊天工具 `添加待办`/`完成待办`/`打卡吃药`。
  - 修复健康页顶部安全区遮挡返回按钮的问题，并在 `PageShell` 与健康页新增左边缘右滑 / 右边缘左滑返回上一级手势。

## 未发布 · 0.2.3 基线之上

- 协商版本与包版本一致，验证 13 位时间边界，备份目标独占创建并关闭连接。
- 新增进程级 HTTP 验收和只读局域网检查。保留同毫秒不同模拟 ID 的碰撞用例。

## 0.2.3

本机安装包与设备共享目录的 Python 文件匹配。HAOS 已运行。原提交 12eb609 尚未取得。

## 0.2.2

原仓库 a6d03c1 记录了 Python 隔离模式导致的导入问题修复。

另修复 Windows 隐私测试的换行误判。命令行备份与恢复共用只读来源的 SQLite 快照，拒绝空库、残缺表集、已有目标和残留旁文件。

### 2026-12-18 · H618 客户端验收

新增仅用于独立测试库的交互验收脚本。记录正向认证、写读、去重、权限和重启后复查证据。原设备包保持不变。

新增 Phase 02 独立测试库恢复核对程序与 4 项回归测试。记录用户确认的跨客户端读回。

新增 HAOS Memory 单应用归档的独立恢复与回环 MCP 隔离演练，补充三项归档测试。设备仍为原版。
