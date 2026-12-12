# Phase 02 交接

先读 AGENTS.md、STATUS.md、docs/NJJ_INTEGRATION.md 和 deploy/haos/blackbox_memory/README.md。开发包用仓库源码，Samba 包用独立 ZIP，启动配置在 Supervisor /data/options.json。当前只在 Work 本地运行测试。真机安装与请求兼容需实测，遇到新载荷时登记脱敏字段，再修改协议层。不得把真实记忆导入测试应用。

0.2.2 安装修复。旧 ZIP 含 blackbox 包，但 python -I 忽略脚本目录。解压后的目录需同时有 run.py 与 blackbox/{__init__,core,server}.py。使用 HAOS 应用重建功能确保 Dockerfile 变更进入镜像，观察 ready 日志。不要只重启旧容器。
