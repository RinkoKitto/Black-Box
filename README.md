# Safehouse · 安全屋 & Black Box · 黑匣子

为 Simon Riley 打造的独立长期记忆系统与安卓 AI 虚拟互动手机仓库。

本仓库按职责拆分为两个完全解耦的子目录：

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
