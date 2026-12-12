# 阶段验收

## Phase 00

- GitHub 账号与项目名称正确，描述与需求一致，创建和推送前后均为 private。
- 本地 main 分支有首次提交，远端 main 与本地 HEAD 的完整提交 ID 相同，工作树干净。
- README、七份 docs 文档、STATUS、HANDOFF 和 AGENTS 均可阅读，链接有效，五个目标目录均有实际用途。
- 模板凭证为空，Git 忽略测试、暂存区扫描、空白检查及人工全文复核通过。
- 未使用真实历史、调用模型或改变现有 HAOS。进度和交接列出未确认项。

核验时运行 README 中的命令，再比较 git rev-parse HEAD 与 git ls-remote origin refs/heads/main。通过已登录账号查询仓库 visibility，不能根据匿名访问失败推断私有。

## Phase 01 建议门槛

给出带版本和来源的 NJJ 协议对照表，未知项明确列出。用虚构样本覆盖中英混合、同 ID 不同正文、秒与毫秒、错位说话人、缺失引用和重试。写明预期保留数量、冲突归属、拒绝越权及失败回退行为。只在另行确定范围后开始实现。
