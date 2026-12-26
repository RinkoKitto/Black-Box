# Black Box & Safehouse · 开发守则

本仓库包含三个严格解耦的子系统：
- `blackbox/`：长期记忆内核（Python / SQLite / MCP HTTP）。
- `cloud/`：后台同步与主动消息服务（Python / SQLite / HAOS，唯一源码在 `cloud/safehouse_cloud/`）。
- `safehouse/`：安卓优先小手机前端（Vite + React + Capacitor 7，AGPL-3.0-only）。

---

## 核心原则

1. **先说人话再动手**：需求有歧义先问用户；动手前用大白话说明要改什么、怎么验收；新增独立模块或扩大改动范围前先确认。
2. **模块分家，不造屎山**：
   - `blackbox/`、`cloud/`、`safehouse/` 仅通过 HTTP / MCP 通信，不互相引用内部文件。
   - `safehouse/` 新功能一律走 `features/<app>/` + `lib/core/` 底座（见 [safehouse/AGENTS.md](safehouse/AGENTS.md) 和 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)），不往公共大文件硬塞具体业务。
   - 删功能 = 删目录 + 删 1 行注册；不留 `() => null` / `(..._a: any[]) => {}` 空壳。
3. **极简闭环，把判断权还给模型**：只写当前需要的最短路径，不为假想需求提前建抽象；程序管能力、权限和硬边界，怎么回复由 Simon（模型）自己决定。
4. **安全与历史数据优先**：
   - 严禁提交真实聊天记录、记忆库、人设正文、API Key、凭据、本机绝对路径或正式 keystore；测试只用虚构数据。
   - 关键边界必须程序硬拦截：IF 线禁止写主线记忆、权限可随时关闭、后台/重试有上限。
   - 绝不通过清空数据库解决升级问题；删除功能不默认删用户历史记录；保留 `safehouse/LICENSE` 与 `safehouse/NOTICE`。
   - 未经明确授权不动 H618 正式环境；未经确认不提交或推送 Git。
5. **诚实验收**：明确区分「写完 / 测试通过 / 构建通过 / APK / 真机体验」，未真机测试就直说未测。

---

## 常用验证命令

| 子系统 | 验证命令 |
| --- | --- |
| `safehouse/` | `cd safehouse && npm test && npx --no-install tsc --noEmit && npm run build` |
| `blackbox/` | `cd blackbox && $env:PYTHONPATH="src;." && python -B -X utf8 -m unittest discover -s tests` |
| `cloud/` | `cd cloud && python -B -m unittest discover -s tests` |

进度与交接见 [STATUS.md](STATUS.md)、[HANDOFF.md](HANDOFF.md)、[CHANGELOG.md](CHANGELOG.md)。
