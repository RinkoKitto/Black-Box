# Safehouse Cloud · H618 HAOS 安装说明

与你的 Black Box Memory 安装方式完全一致，复用同一份 Python 基础镜像，端口独立为 **18765**（绝不与黑匣子的 18764 冲突）：

1. 先在电脑端运行 `python cloud/deploy/haos/stage_addon.py`，从唯一源码 `cloud/safehouse_cloud/` 自动生成可部署目录 `cloud/deploy/haos/dist/safehouse_cloud/`；
2. 通过 Windows Samba 把生成的 `dist/safehouse_cloud` 文件夹复制到 H618 盒子的 `/addons/safehouse_cloud`（或 `/local_apps/safehouse_cloud`）；
2. 在 HAOS 网页端 **设置 → 加载项 → 加载项商店 → 右上角刷新**，找到 **Safehouse Cloud** 点安装；
3. 在「配置」里填好你自己设的 **`cloud_token`**（访问密码），保存后点 **启动**；
4. 在 Safehouse 的「设置 → 通知、云端中继与跨设备同步」里：
   - 地址填：`http://你的H618局域网IP:18765`
   - 令牌填：刚才设的 `cloud_token`
   - 点 **「测试连通」→「同步规则到盒子」** 即可 24 小时挂机运行！
