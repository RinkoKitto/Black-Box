# Safehouse & Black Box · 仓库协作与开发规则

本仓库包含两个**严格解耦**的子系统，共同服务于 Simon Riley 的独立陪伴生态：
- **`blackbox/`**：Black Box（黑匣子）独立长期记忆服务端（Python 3.11+ / SQLite / MCP HTTP / HAOS 盒子部署）。
- **`safehouse/`**：Safehouse（安全屋）安卓小手机客户端（基于 `shiaho777/pneuma-android` / Vite + React + Capacitor 7，遵循 AGPL-3.0-only）。

把每次改动都当成下个月还要你维护的代码：模块分家、有用的接到底、被替代的当场删、改到的地方自己收尾。

- 当前唯一进度：[STATUS.md](STATUS.md)
- 当前唯一交接：[HANDOFF.md](HANDOFF.md)（黑匣子近期明细见 [blackbox/NEXT_SESSION.md](blackbox/NEXT_SESSION.md)）
- 架构与通用底座规范：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)（**新增/修改/删除任何功能前必读**）
- 更新日志：[CHANGELOG.md](CHANGELOG.md)

---

## 0. 规则优先级

从高到低：
1. 用户当前的明确指令；
2. 本文件（仓库总施工规则）；
3. 子系统专属约定：`blackbox/CODEX.md`、`safehouse/AGENTS.md`。

冲突时以高优先级为准。**极简与模块解耦红线高于任何重型工程习惯。**

---

## 1. 核心工程原则（防绕晕、反过度设计）

1. **先讲人话再动手，不猜意图**
   - 需求模糊或有多种实质不同做法时，先问用户，不擅自补假设。
   - 动手前用**大白话**简短说明：要改哪几个文件、核心思路是什么、会不会新增文件或配置项、做完后用户在手机/电脑上怎么验收。遇到专业名词顺手用大白话解释。
   - 凡是要**新增独立模块、新增配置项、或改动范围明显扩大**，先停下来等用户同意。

2. **严格模块化分家，大文件不回潮（核心红线）**
   - **`blackbox/` 与 `safehouse/` 物理隔离**：两者仅通过标准 **MCP / HTTP 接口**通信，绝不互相直接引用内部文件，改记忆库绝不破坏小手机，改小手机绝不破坏 H618 盒子部署。
   - **`safehouse/` 必须走通用底座（`safehouse/lib/core/`），严禁新旧并存与硬编码耦合**：
     - 桌面 App 走 `lib/core/app-registry.ts` + `builtin-apps.ts` 注册，不改 `desktop-shell.tsx`；
     - 拍一拍/改昵称/双向拉黑/续火花/成就等社交互动走 `lib/core/interaction-engine.ts` 声明式注册，不硬塞进 `chat-room.tsx`；
     - LLM 工具走 `lib/core/tool-registry.ts`（内置 IF 线写隔离拦截），不膨胀 `tool-executor.ts`；
     - 上下文注入走 `lib/core/prompt-pipeline.ts`，存储走 `lib/core/kv-store.ts`，跨模块事件走 `lib/core/event-bus.ts`；
     - **新旧绝不并存**：新版上线当场删旧版，不留 `Legacy*` 死代码；**删任何功能只需删 1 个目录 + 删 1~2 行注册**。
     - 底座里原本就很大的文件**只准变瘦，不准继续长胖**；详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

3. **极简优先，走完整闭环**
   - 只用能稳定跑通闭环的最短路径实现，不为“以后可能用到”提前加开关、空壳或复杂抽象层。
   - **加功能走一条完整的路**：从用户的真实入口追到可见的结果；仅注册、写入或被测试调用不算做完。
   - **把判断权还给模型**：程序负责提供能力、权限、来源与硬边界；怎么回应、要不要调工具由 Simon（模型）自己判断，不用冗长提示词禁令或复杂规则替模型做决定。

4. **外科手术式改动**
   - 改前先搜全局调用方与共享状态，确保不破坏相邻功能。
   - 删掉本次替代的旧路、专属配置和失效测试，不留只倒手的包装。

5. **测试只保闭环，以真实体验为准**
   - 只写能验证真实主闭环与硬边界（权限、记忆隔离、去重、不丢数据）的测试，不为凑数堆砌琐碎测试。
   - 严格区分状态：**代码写完 ≠ 测试通过 ≠ 打出 APK ≠ 真机验收通过**。最终以用户在安卓手机上与 Simon 实际用顺手为准。

6. **文档只更新，不堆垃圾**
   - 进度只更新 `STATUS.md`，交接只更新 `HANDOFF.md`，版本更新只写入 `CHANGELOG.md`；不乱建零散审计或临时工单文档。

---

## 2. 安全、隐私与程序硬边界（不可妥协）

- **公开仓库零敏感信息**：绝不提交人设正文、API Key、真实聊天记录、真实记忆库、个人凭据（token/password）、本机绝对路径或正式签名的 keystore。
- **测试只用虚构数据**：自动化测试严禁使用真实聊天记录或付费模型接口。
- **关键边界必须由程序硬拦截（不靠提示词）**：
  1. **IF 线记忆硬隔离**：IF 线会话在程序层禁止向主线记忆写入（`ingest_raw` / `record_memory`），即使开启“只读偷看”也绝不回写主库。
  2. **真机权限最小化**：无障碍锁 App、通知读取、App 时长监控均须由用户显式开启，并提供随时一键关闭/逃生开关。
  3. **费用与重试上限**：自动重试、后台活动与模型调用必须有硬次数/预算上限。
- **不动现有 H618 正式环境**：未经明确授权，不改动 H618 盒子上的正式 HAOS 服务、健康 MCP、HTTPS 或正式记忆数据。
- **保留历史与人设尊严（Black Box 原则）**：保留早期人格、说话人、原文和来源，不按当前人设回写历史，禁止自动删除档案。
- **开源协议规范**：`safehouse/` 派生自 `shiaho777/pneuma-android`（上游 `xiaolongbao0709/ai-virtual-phone`），必须保留 `safehouse/LICENSE`（AGPL-3.0-only）与 `safehouse/NOTICE` 及上游致谢。

---

## 3. 仓库导航

| 目录 / 文件 | 职责 | 常用验证命令 |
| --- | --- | --- |
| `blackbox/src/blackbox/` | 黑匣子 SQLite 内核、MCP 服务端、混合检索与整理器 | `cd blackbox && $env:PYTHONPATH="src;." && python -X utf8 -m unittest discover -s tests` |
| `blackbox/deploy/haos/` | H618 HAOS 盒子打包与部署脚本 | 见 `blackbox/deploy/haos/README.md` |
| `safehouse/components/` & `safehouse/lib/` | 安全屋小手机前端界面与业务逻辑 | `cd safehouse && npx tsc --noEmit && npm run build` |
| `safehouse/android/` | Capacitor 7 安卓工程与原生特权插件 | `cd safehouse && npm run build:apk` |
| `safehouse/custom-apps/` | SDK 应用市场与自定义小 App | `cd safehouse && npm run check:sdk` |

---

## 4. 协作方式

- 用户没有编程背景，不要求用户读代码；架构把关、复杂度控制与闭环质量由 AI 主动负责。
- 汇报用中文、简短清晰、先说结论和需要用户确认的事；提到技术名词顺手给一句大白话解释。
- 涉及 Git 提交、推送或修改 GitHub 仓库设置前，先由用户确认，不擅自推送。
