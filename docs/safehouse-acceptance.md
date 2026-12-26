# Safehouse 桌面、聊天与世界感知验收

工单起点为 `519bfc2`。上游在开发期间加入了情侣空间，合入测试基线为 `9326401`。以下界面使用桌面 Chrome 移动视口和虚构数据。原始参考图片、用户聊天和数据库均未随附。

## 验收结果

| 项目 | 在哪里复验 | 本次结果 |
| --- | --- | --- |
| 01 首页与小组件 | 长按桌面，拖边角或打开尺寸面板 | 首页九个入口和四个 Dock 图标可见。两个时钟各自保存尺寸，跨页、取消、重开通过 |
| 02 表情包 | 聊天设置 → 表情包库 → 表情包管理 | 两角色同名不同图，检查实际候选与最终发送。模拟识图并发合并、换图失效、清缓存保留手写内容通过。[权限与复验](safehouse-stickers.md) |
| 03 本机记录 | 聊天设置 → 搜索对话、导入聊天记录 | 10 万条合成记录，991 个唯一命中，25 页逐页抽查。缺失和非法时间可导出修正。[迁移、性能表和复现命令](safehouse-history.md) |
| 04 互动标识 | 点击标题的火花 → 查看今天 | 跨年样例依次为 3 天待续、4 天、2 天、4 天。阈值设为 100 时，第 101 条点亮，回落到 100 条熄灭。保留关系提供接口，未生成模拟绑定 |
| 05 翻译 | 聊天设置 → 翻译设定，长按消息 → 翻译 | 四种开关组合、双语去重、提示词方向、失败重试和深浅背景检查通过。请求由模拟接口响应 |
| 06 世界与感知 | 选择双方映射城市 → 测试天气获取 → 同步设定 | 西安与伦敦真实天气，本地鉴权服务 0.1.2 与模拟模型联调，丢失首次 ACK 后重连只落库一次。[实测记录、HAOS 安装与回滚](safehouse-world.md) |

在 `safehouse/` 执行 `npm test` 通过 58 项，`npx --no-install tsc --noEmit` 和 `npm run build` 通过。生产构建实测打开聊天和情侣空间。Vite 仍报告部分压缩后分块大于 500 kB。在 `cloud/` 执行 `python -B -X utf8 -m unittest discover -s tests` 通过 11 项。Windows 测试使用独立的 IANA 时区数据。

**尚未验证** 安卓 APK 构建与真机手势、外链和媒体权限，真实付费翻译与识图，Docker 镜像构建，正式 H618 的当前版本、更新和离线收发。未连接正式设备。10 万条下冷启动仍需分批读取完整旧缓存，纯文本的桌面中位耗时为 2.246 秒，另含 1,000 条内联媒体时为 3.126 秒。

## 01 首页对照

同一浏览器、默认壁纸和空白资料，左侧为上游 `9326401`，右侧为本次构建。大字体使用应用字号倍率 1.45。

| 视口 | 改动前 | 改动后 |
| --- | --- | --- |
| 320 × 640 | ![窄屏原版](safehouse-evidence/before-320.png) | ![窄屏新版](safehouse-evidence/after-320.png) |
| 390 × 844 | ![常规原版](safehouse-evidence/before-390.png) | ![常规新版](safehouse-evidence/after-390.png) |
| 360 × 740，大字体 | ![大字体原版](safehouse-evidence/before-360.png) | ![大字体新版](safehouse-evidence/after-360.png) |

原版每个组件下方都输出相同的 `widgets` 标签。固定尺寸样式和网格各自计算边距，行距变量缺少回退值。大时钟随字号放大后越过卡片，心情条与标签重叠。图标颜色固定为白色，浅色底下几乎看不清。默认图标从第 5 行起排，加入第九个入口后会多出第 7 行。

新版在 `safehouse/components/widgets/widget-frame.tsx` 和 `safehouse/lib/widget-geometry.ts` 统一计算预览和边界，桌面外壳处理拖放与完成、取消。`styles/phone-shell.css` 和 `styles/widgets.css` 统一格距并按实际组件宽高排版。默认布局按图标数确定起始行，已保存布局保留原位置。主题预设和导入导出都保留实例边界。

1. 旧图标布局包含空位、日历与消息，第二页保留音乐。旧组件使用两只 2 × 2 时钟。首次读取旧格子时保留原尺寸，图标新布局写入成功后才移除旧键。连续刷新两次，顺序、数量与定位不变。实际点击消息能打开应用。
2. 尝试让上方时钟与另一只重叠，应用按钮禁用。挪到图标时提示图标将移位。试用吸附和边缘调整后取消，存储值保持不变。
3. 输入小数宽高并拖动右下角，完成后分别约为 3.36 × 1.40 格和 1.23 × 1.94 格。把竖卡移到第二页，改为 320 像素宽再重开两次，两个实例的位置和尺寸均保留。最小边长为一格。

[编辑中的两只时钟](safehouse-evidence/desktop-edit.png) · [保存后重开](safehouse-evidence/desktop-two.png)

## 05 翻译请求与气泡

旧版开关和生成请求读取不同字段，用户消息旧开关仍在预设中。现在单聊、群聊和主动消息读取输出语言与第二语言设置。选择「跟随人设」或第二语言「无」时，省略相应指令。中文目标沿用已有双语输出，其他方向由辅助翻译请求指定目标。旧配置或备份中的 `autoTranslateMyMsg` 在读取和保存时丢弃，原文和已有译文保留。未指定展开偏好时默认展开，保留原有明确折叠设置。

| 自动翻译 | 自动展开 | 收到缺译文的外语角色消息 | 已有双语内容 |
| --- | --- | --- | --- |
| 开 | 开 | 自动补译，直接显示 | 展开，不重复请求 |
| 开 | 关 | 自动补译，可逐条展开 | 折叠，不重复请求 |
| 关 | 开 | 可长按手动翻译 | 展开，保留译文 |
| 关 | 关 | 可长按手动翻译 | 折叠，保留译文 |

浏览器打开含一条用户原文、一条双语和一条待译回复的会话，仅待译回复请求 1 次。关闭两项开关，选择英语原文、可混用日语、英语译文，完成后重开，设置回显和实际生成提示词一致。逐条收展未增加请求。长按用户原文手动翻译后累计 2 次，第二次请求目标为英语。单测另覆盖网络失败保留原文、重绘不重试、手动重试成功。

重开仅检查当前窗口末尾 12 条，避免遍历整库。逻辑在 `safehouse/lib/chat-language.ts`、`chat-auto-translate.ts` 和 `message-translate.ts`，气泡和长按入口在 `safehouse/components/chat/`，回归用例在 `safehouse/tests/chat-translation.test.mjs`。

[设置回显](safehouse-evidence/translation-settings.png) · [浅色气泡](safehouse-evidence/translation-light.png) · [自定义深色背景](safehouse-evidence/translation-dark.png)

## 其他界面

- [表情包权限](safehouse-evidence/stickers-settings.png) · [单图编辑](safehouse-evidence/stickers-detail.png)
- [月历](safehouse-evidence/history-calendar.png) · [关键字第二页](safehouse-evidence/history-keyword.png) · [定位并高亮](safehouse-evidence/history-jump.png) · [导入修复](safehouse-evidence/history-repair.png) · [互动详情](safehouse-evidence/history-badge.png)
- [两地天气及本地云端同步回执](safehouse-evidence/world.png)
