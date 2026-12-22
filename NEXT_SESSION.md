# Black Box 记忆库交接 · 2026-12-23 03:19

**从这里继续。H618 正在运行 0.3.3。当前卡在 NJJ 自动上传原文的消息时间戳类型校验。先不要让用户重发上一题，也不要降级设备。**

## 新窗口首条提示

> 请先读 NEXT_SESSION.md、HANDOFF.md 和 STATUS.md 的最新段落，按 AGENTS.md、CODEX.md 继续。优先解决软糯糯私聊 ingest_raw.timestamp_type，先确认本地是 0.3.3，再用虚构数据验证。不要重复前几轮盲测。需要我操作手机时只给一条新消息。部署前说明变更并单独备份 Memory。

## 哪份代码可用

- Windows 工作区为 Codex 下的 `2026-12-18/new-chat-2/outputs/Black-Box-main`。先查 `git status -sb` 和 `git log -3 --oneline`。本地 `recovery/github-zip` 的 0.3.3 代码提交为 `75fc334031b4e2859e35e4c853179ba201710826`，已包含诊断，直接继续。上一级有 0.3.3 安装包和恢复 bundle。此分支源自 ZIP，不能强推覆盖 main。
- GitHub 私有库 RinkoKitto/Black-Box 此次交接前的 main 为 `da260887a51cfca777fb3b4f260d0eea75c3f104`。此次上传交接文档和[六文件源码补丁](memory-031-to-033.patch)，未直接替换 main 的运行源码。补丁包含 0.3.2、0.3.3 的服务、测试、检查脚本和部署变更。
- 仅当从 GitHub 新检出且应用清单仍为 0.3.1 时，在干净分支先执行 `git apply --check memory-031-to-033.patch`，通过才执行 `git apply memory-031-to-033.patch`。若版本已是 0.3.3 或更高，不要重复应用。检查失败先比较文件，不强制覆盖。补丁应用只改变本地文件，无须重装 H618。
- 本地回归用 PowerShell，先执行 `$env:PYTHONPATH='src'`，再执行 `python -X utf8 -m unittest discover -s tests`。0.3.3 已通过 75 项。提交前按文件暂存并运行 `git diff --cached --check`、`python -X utf8 scripts/check_stage.py`。

## 手机与设备现状

仅使用软糯糯虚构私聊。两条连接均为 MCP 标准、独立 Bearer、局域网直连。不要交换凭据。地址以设备当前局域网地址为准，端口 18764。

| 连接 | 路径和模式 | 权限和开关 |
| --- | --- | --- |
| Black Box | /mcp，记忆 | actor 凭据列出 search_memory、read_memory、record_memory。自动查询 search_memory。普通连接的自动储存原文已由用户关闭 |
| Black Box Raw | /raw/mcp，工具 | raw 凭据只列 ingest_raw。自动储存原文对话开启，每 1 轮，私聊，仅测试角色。不要将上传工具开放给模型主动调用 |

H618 应用标识为 local_blackbox_memory。升级前单应用备份 c946fb7c，旧版 0.3.2 源码在 `/share/bbm033-XXLkbLpb/old`。03:15 两路径 initialize 均返回 0.3.3。恢复前保留后续数据，不能直接覆盖数据库。上轮授权仅覆盖已完成的 0.3.3 升级。不要动 Ghost、Probe、其他服务或防火墙。不上传私聊、令牌、数据库、备份、终端截图，不发给整理模型。

## 证据与边界

- 已验收角色与租户隔离、主动记忆写读、原私聊自动查询和回答。预置历史片段的船票盲测只发生一次记忆查询且答对。没有验证同角色新会话。设备模拟原文两句首次新增 2，重传新增 0，可检索。匿名消息缺稳定 ID 时不能证明真实发送次数。
- 0.3.1 花店样本未找到，第二次查询被 NJJ 以 0ms 熔断。0.3.2 邮局测试普通连接 denied=6、empty=1，Raw invalid=8。普通连接当时也开着自动上传，用户已关。无法从旧计数反推每次拒绝的具体原因。
- 0.3.3 云杉车站一轮发送前两边均仅 listed=1。03:19 在电脑读回前，普通连接 listed=1、empty=1，未再出现 denied。Raw 为 listed=1、invalid=4、ingest_raw.timestamp_type=4，无 added 或 no_new_rows。后两项失败计数是同四次调用，可能含重试。电脑随后查车站未命中车站、长椅和黄色雨伞。该额外查询会改变普通连接计数。
- 诊断使用两条连接各自的已授权凭据，在设备内调用 JSON-RPC 方法 `blackbox/diagnostics`，params 为空对象。只看计数，缺项视为零，重启后清零。每次先看增量，再做读回。不要用助手聊天回答代替工具证据。

## 下一步按顺序执行

1. 先看 `src/blackbox/core.py` 的 Store.ingest 和 `src/blackbox/server.py` 的 failure_key、observed_call。当前逐条检查 messages 内的 timestamp。非整数且非字符串才进入 timestamp_type。缺键、null、浮点、布尔、数组或对象都可能，现有证据无法区分。字符串与整数范围错误另有分类。不能把这四次认定为秒级时间戳，也不知道是哪一行。批次校验先于写库。
2. 用合成样本补测试。若需真机观测，只按固定白名单统计缺失、空值、布尔、有限整数值浮点、带小数浮点、其他容器和批内混合情况。不要记录字段原值。查明实际格式后才做无歧义转换。不要用接收时间替代原始时间，不截断小数，不默默丢弃坏行。验证重试去重、来源、说话人、时间顺序和权限不变。
3. 变更并测试后再安排一次手机验收。先取两端计数基线，只发一条新虚构细节，等角色回复。通过标准为 Raw 有新增、没有新增拒绝或格式错误，电脑从角色路径检索能看到对应原文，再用手机仅记忆模式提问，核对自动查询返回历史片段和答案。若有写入但查不到，检查 recent.py 的角色配对、时间间隔、跨日、长度和检索匹配。不要重复旧题。
4. 手机闭环后再按 [路线图](ROADMAP.md) 和 [第一人称样例](docs/FIRST_PERSON.md) 推进。借鉴 [Veil](https://github.com/yecays-ai/veil-agent) 的记忆分层，保留原文、带来源的第一人称经历，再做跨日事件关联、认知和召回。区分对方说的、我回应的与推测，不能编造情绪或回写原文。历史迁移、Dream、淡忘和其他扩展排后。
