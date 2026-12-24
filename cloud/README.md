# Safehouse Cloud · 安全屋后台大脑

纯 Python 3.11+ 标准库 + SQLite（零第三方依赖），可运行于：
- Windows / Mac 本地电脑
- H618 HAOS 24 小时小盒子
- Hugging Face Spaces（自带 `Dockerfile`）

## 本地快速启动

```powershell
cd D:\11我的\Safehouse\cloud
$env:SAFEHOUSE_CLOUD_TOKEN = "换成你的自定义密码"
python -X utf8 -m safehouse_cloud.server
```

默认监听 `http://0.0.0.0:18765`。

可选环境变量：
- `SAFEHOUSE_CLOUD_PORT`：监听端口（默认 `18765`，抱脸 Docker 默认 `7860`）
- `SAFEHOUSE_CLOUD_DB`：SQLite 数据库路径（默认 `./data/safehouse_cloud.sqlite`）
- `SAFEHOUSE_CLOUD_TOKEN`：访问令牌（Bearer Token）
- `SAFEHOUSE_PUSH_WEBHOOK`：可选的即时推送地址（如 ntfy / Gotify / Bark），角色半夜发消息时立刻往手机弹原生推送。

## 运行测试

```powershell
cd D:\11我的\Safehouse\cloud
python -X utf8 -m unittest discover -s tests -v
```
