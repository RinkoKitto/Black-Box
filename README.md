# Safehouse · 安全屋 & Black Box · 黑匣子

为 Simon Riley 打造的独立长期记忆系统与安卓 AI 虚拟互动手机仓库。

本仓库按职责拆分为三个独立的子目录：

| 目录 | 名称 | 说明 |
| --- | --- | --- |
| [`blackbox/`](blackbox/) | **Black Box · 黑匣子** | 独立长期记忆服务端（Python 3.11+ / SQLite FTS5 / MCP HTTP / HAOS 盒子部署）。让记忆独立于任何单一客户端。 |
| [`cloud/`](cloud/) | **Safehouse Cloud · 后台中继** | 轻量后台主动消息与同步服务（Python 3.11+ / SQLite / HAOS 盒子部署），与黑匣子端口隔离。 |
| [`safehouse/`](safehouse/) | **Safehouse · 安全屋** | 安卓优先的 AI 虚拟互动手机 App（Vite + React + Capacitor 7，原生打包 APK），支持自定义 CSS 外观、SDK 应用市场、原生局域网直连黑匣子与安卓真机能力扩展。 |

---

## 快速入口

- **开发与协作规则**：[AGENTS.md](AGENTS.md)
- **当前进度**：[STATUS.md](STATUS.md)
- **最新交接**：[HANDOFF.md](HANDOFF.md)（黑匣子近期交接见 [blackbox/NEXT_SESSION.md](blackbox/NEXT_SESSION.md)）
- **更新日志**：[CHANGELOG.md](CHANGELOG.md)

---

## 本地运行 Black Box

手机 IndexedDB 是消息、摘录与记忆宫殿的主存储，也是自动召回的唯一来源。无需运行服务即可本地检索、生成摘录、审阅并导出。联网生成角色回复和主动选择的模型整理仍需模型服务。

Windows PowerShell 在仓库根目录运行以下示例。每次执行会生成两枚新的临时测试凭据，服务不会打印凭据。长期使用请通过进程环境配置稳定的独立凭据。

```powershell
cd blackbox
$env:PYTHONPATH="src"
$env:BLACKBOX_ACTOR_TOKEN=python -c "import secrets; print(secrets.token_urlsafe(32))"
$env:BLACKBOX_RAW_TOKEN=python -c "import secrets; print(secrets.token_urlsafe(32))"
python -m blackbox --db data/memory.sqlite --tenant test-only --character test-character --origin http://localhost:3001
```

默认监听 `127.0.0.1:18764/mcp`。`--actor-token` 必填，也可如上使用环境变量。`--raw-token` 可选，不配就没有备份入口。两者须不同，各为 32 至 128 位，字符范围 `[A-Za-z0-9_-]`。`--character` 填手机角色 ID，不能填昵称。其他选项见 `python -m blackbox --help`。环境变量均以 `BLACKBOX_` 开头，参数名转大写、连字符换成下划线。服务只读进程环境，不自动加载 .env 文件。

单实例只接受一个网页来源。网页开发用 `http://localhost:3001`，APK 用 `https://localhost`，按客户端二选一。未配置 origin 时，带 Origin 的请求和预检都返回 403；不带 Origin 的客户端仍需 Bearer 认证。电脑回环地址仅本机可用。HAOS 使用其独立的 options 配置。见 [手机与备份验收](blackbox/docs/ACCEPTANCE.md)。

## 快速验证

### 1. Black Box 记忆库（Python 3.11+，零第三方依赖）

```powershell
cd blackbox
$env:PYTHONPATH = "src;."
python -X utf8 -m unittest discover -s tests -v
```

### 2. Safehouse 安全屋安卓 App（Node.js 20+）

```powershell
cd safehouse
npm install
npm run dev       # 本地预览 (http://localhost:3001)
npm run build:apk # 构建前端并同步到 Capacitor 安卓工程
```

---

## 开源许可与致谢

- `blackbox/` 为独立原创的记忆服务端代码。
- `safehouse/` 基于开源项目 [shiaho777/pneuma-android](https://github.com/shiaho777/pneuma-android)（上游为 [xiaolongbao0709/ai-virtual-phone](https://github.com/xiaolongbao0709/ai-virtual-phone)）构建，遵循 **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**，详见 [`safehouse/LICENSE`](safehouse/LICENSE) 与 [`safehouse/NOTICE`](safehouse/NOTICE)。
- 仓库中**不包含任何真实聊天记录、人设正文、API Key 或私有凭据**，所有真实数据均保存在本地或用户自建设备中。
