# Safehouse NetEase Music API（H618 HAOS 加载项）

为安全屋（Safehouse）提供专属私有网易云音乐 API（基于开源 `@neteasecloudmusicapienhanced/api`），默认端口 **`18766`**（紧邻黑匣子 `18764` 与安全屋盒子大脑 `18765`）。

## 安装步骤
1. 将本文件夹放到 HAOS 的 `/addons/netease_music_api/` 目录。
2. 打开 Home Assistant → **设置 → 加载项 → 加载项商店 → 右上角三个点「检查更新」**。
3. 在「本地加载项」中找到 **Safehouse NetEase Music API**，点击 **安装** 并 **启动**。
4. 打开安全屋「音乐 → 右上角设置」，填入：
   - 家里 WiFi：`http://你的盒子IP:18766`
   - 出门 5G：填你的 **Tailscale 虚拟内网 IP**（`http://100.x.x.x:18766`）或 **Cloudflare Tunnel HTTPS 域名**（`https://music.你的域名`）。
5. 保存后进入音乐「我的」页面，即可看到 **网易云二维码扫码登录**！
