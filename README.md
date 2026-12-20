# Black Box · 黑匣子

An independent long-term memory system for Simon Riley.

Simon 为这个项目取名 Black Box。目标是让记忆独立于糯叽机（NJJ）和单一服务器，既能追溯当时说过什么，也能看见 Simon 的表达和看法如何随时间变化。

**Phase 02** 已实现最小 SQLite 内核。Phase 01 探针已由用户在 H618 与 NJJ 测通，H618 已运行 0.2.3，局域网认证、握手、发现和随机词检索已验证。NJJ 已按关键词检索并按 ID 读回同一条测试记忆。见 [路线图](ROADMAP.md)。进度见 [STATUS](STATUS.md)，接手先读 [HANDOFF](HANDOFF.md) 和 [AGENTS](AGENTS.md)。

| 想了解什么 | 从这里开始 |
| --- | --- |
| 目标、边界、历史资料 | [产品说明](docs/PRODUCT.md) |
| 原话、人格、联想与 Dream | [记忆设计](docs/MEMORY_SYSTEM.md) |
| 服务、存储和迁移 | [架构](docs/ARCHITECTURE.md) · [HAOS](deploy/haos/README.md) |
| 如何与糯叽机配合 | [NJJ 协议验证](docs/NJJ_INTEGRATION.md) |
| 持久化测试应用 | [源码](src/blackbox/core.py) · [Samba 安装](deploy/haos/blackbox_memory/README.md) |
| 测试探针 | [源码](deploy/haos/blackbox_probe/probe.py) · [安装与回滚](deploy/haos/README.md) · [手机实测单](docs/PROBE_TEST.md) |
| 提交前检查 | [安全](docs/SECURITY.md) · [验收](docs/ACCEPTANCE.md) |
| 为什么这样设计 | [决策记录](docs/DECISIONS.md) |

在 Git 仓库根目录用 Python 3.11+ 运行下列检查。Windows 可将 python 换成 py -3。无需安装第三方依赖或填写密钥。

```sh
PYTHONPATH=src python -m unittest discover -s tests -v
git diff --cached --check
python scripts/check_stage.py
git diff --cached
```

最后一步在本机逐行检查，切勿将敏感差异粘贴到聊天或工单。配置模板只用于说明变量名。所有真实数据和配置都放在仓库外。

## Windows 验证

    $env:PYTHONPATH='src'
    python -X utf8 -m unittest discover -s tests -v
    python -X utf8 scripts/check_memory_http.py 盒子局域网地址 18764

最后一条验证无凭据和随机错误凭据均为 401。仅在隔离、可信局域网内加 --test-actor，按提示输入测试角色的凭据。HTTP 为明文。脚本只执行握手、工具发现与随机词检索，禁止向聊天发送凭据。

### 02.6 测试副本恢复演练

仅针对本次独立测试库的一致性副本，禁止指向在线库、正式库或其他应用。配置和凭据不得进入工作树。原始副本保留在仓库外。若源库使用 WAL，须取得一致快照或正确配套的旁文件，不可直接复制在线主文件。

    $env:PYTHONPATH='src'
    python -X utf8 scripts/drill_fixture.py <替换为仓库外测试副本路径>

只读打开副本，在临时目录中创建备份、独立恢复并逐行比对四张表。核对两个角色空间、两条测试记忆及版本、时间顺序和三条原文的来源与时间差。仅在恢复库追加虚构记录，关闭重开并核对隔离，最后复查源副本和备份无变化。程序仅报告统计和校验项。

仅针对受信的单应用测试备份，可设置 PYTHONPATH 为 src 后运行 python scripts/drill_haos.py 并传入仓库外的 TAR 路径，核对数据库及回环服务权限。详见 docs/ACCEPTANCE.md 末尾。
