# Black Box · 黑匣子

An independent long-term memory system for Simon Riley.

Simon 为这个项目取名 Black Box。目标是让记忆独立于糯叽机（NJJ）和单一服务器，既能追溯当时说过什么，也能看见 Simon 的表达和看法如何随时间变化。

**Phase 02** 已实现最小 SQLite 内核。Phase 01 探针已由用户在 H618 与 NJJ 测通，Phase 02 真机部署待验证。进度见 [STATUS](STATUS.md)，接手先读 [HANDOFF](HANDOFF.md) 和 [AGENTS](AGENTS.md)。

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
