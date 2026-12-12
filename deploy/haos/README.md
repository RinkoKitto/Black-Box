# Black Box Probe 0.1.0 · H618 本地测试

本目录的 blackbox_probe 是独立应用。当前没有 H618 管理连接或现有 Health 应用的脱敏部署文件。沿用用户描述的 HAOS 本地自定义应用方式，未读取或改动其配置。依据 [本地应用教程](https://contributors.home-assistant.io/apps/first-app/) 和 [配置参考](https://contributors.home-assistant.io/apps/reference/configuration/) 编写。

## 安装

1. 在 HA 系统信息确认架构为 aarch64（或 amd64）。[官方镜像表](https://raw.githubusercontent.com/docker-library/official-images/master/library/python) 的 python:3.12.16-slim-bookworm 含 arm64v8 与 amd64。仅使用 Python 标准库。已核对声明，尚未构建镜像或验证盒子。构建需能拉取 Docker Hub 镜像。
2. 解压安装包，用之前安装健康应用时已有的文件通道，进入 Supervisor 本地应用目录 local_apps（旧环境可能显示 addons，以能看到本地应用目录的共享位置为准）。只新增 blackbox_probe 文件夹，直接包含 config.yaml、Dockerfile、probe.py 三个文件。不要放在健康应用内部，已有同名目录则先停下确认版本。无需更改保护模式或增加权限。
3. 设置 → 应用（旧称加载项）→ 应用商店 → 右上角检查更新或刷新，找到本地 Black Box Probe，安装。默认手动启动，宿主端口关闭。配置保存前不要启动。
4. 用密码管理器分别生成两个不同的 48 位随机英数字串，填 bearer_a、bearer_b。只测 A 可留空 B。仅允许 32–128 位英数字、下划线和短横线。凭据只放应用设置与测试模块，不复用健康服务凭据。配置和 HA 备份可能保存凭据。origin 默认留空，raw_tool 和 summary_tool 先保持 probe_raw、probe_summary，fault 设 none。
5. **仅在受信隔离局域网内启用**。确认路由器无端口转发、无公网入站或共享代理。HTTP 不加密，口令可能被监听。无法确认隔离则保持关闭。网络设置把容器 18763/tcp 映射到空闲宿主端口 18763。若占用，只改本应用宿主端口。不开 host_network、不挂其他卷、不接入现有 HTTPS、不启用自动启动或看门狗。
6. 启动后日志应有 Black Box Probe ready。手机连同一测试网，地址示例 `http://192.0.2.10:18763/mcp`，将示例 IP 换成盒子内网地址。回到仓库 docs/PROBE_TEST.md，先只测试连线。此应用没有网页。

## 排查与退出

- 无日志先查应用启动、端口、网络、直连和客户端是否拦截 HTTP。若必须 HTTPS，暂停，另行规划独立受信入口。不要关闭手机或 HAOS 安全防护。
- auth_denied 表示核对 Bearer 设置，凭据框仅填随机串。origin_denied 表示请求带来源，需从测试客户端确认准确 Origin 后填入 origin，例如 https://test.invalid（示意，不能照抄）。仅允许单个 http(s) 来源，含必要端口，无路径及尾斜线。无 Origin 的原生调用可直接认证。拒绝 null、通配和未知来源，勿随意放开。
- 测试结束先在 NJJ 停用并删除新增模块，停止探针，清空网络映射，移除测试凭据。卸载仅选 Black Box Probe，移除对应本地文件夹并刷新商店。检查健康服务和其他应用仍保持原配置。没有数据库需要迁移。
- 首装失败直接停用并按上一步清理。升级前在仓库外保存旧安装包和非敏感设置，回滚时仅卸载本探针，恢复旧目录，重新安装并换新凭据。日志随 HA 保留策略处理，不清理系统日志。
