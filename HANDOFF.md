# 开发交接 · Phase 01

先看 AGENTS.md、STATUS.md、docs/ACCEPTANCE.md。GitHub 临时授权可能已清除。推送前重新查私有状态和 main，禁止覆盖远端变更。

1. 按 README 在仓库根目录复测。探针源码仅在 deploy/haos/blackbox_probe。分发只取 Dockerfile、config.yaml 和 probe.py，禁止打包运行配置或日志。
2. 继续 [手机实测单](docs/PROBE_TEST.md)。先核对版本、架构、独立端口、来源和诊断。若用户有勾选原文或总结后展开的脱敏截图，优先确认写入名和 N。不得直接用真实角色或收费路由测试。
3. 按 [协议表](docs/NJJ_INTEGRATION.md) 追加证据日期、版本、场景和复现条件。未知字段默认隐藏，遇到 unknown 先查测试诊断，不能打开完整载荷日志。应用单独停用即可回退。
4. 保留早期人格与原文边界。待完成实测再评估正式接口和架构。不要把测试卡、模拟确认或客户端 UI 当成已持久化的记忆。
