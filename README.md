# 我的私人互动空间

手机优先的私人互动 Web 应用：私密留言箱、公开寄语墙、名义匿名问答、日历日记、文字作品、「神的旨意」抽签。

## 一键部署（Render，免费档）

1. 把本文件夹推送到 GitHub（或直接在本目录 `git init` 并上传）。
2. 打开 https://dashboard.render.com → New → Blueprint → 选择仓库（根目录已有 `render.yaml`）。
3. 部署完成后得到一个 `https://xxx.onrender.com` 公网链接，手机浏览器直接打开即可。

也可部署到 Railway / Fly.io / 任何支持 Node ≥ 22.5 的主机：
```
npm install
node server.js   # 默认端口 3000，可用 PORT 环境变量覆盖
```

## 首次使用

- 打开链接后进入「首次初始化」页，设置管理员密码（≥6位）与访客密码（≥4位）。
- 之后访客凭访客密码进入访客端，管理员凭管理员密码进入管理端。
- 若跳过初始化，请先调用初始化页（应用自动检测并跳转）。

## 说明与限制

- 数据库为 Node 内置 SQLite（`data.db`），零外部依赖。
- Render 免费档磁盘不持久：服务休眠重启后 SQLite 文件会重置。数据重要时请在 Render 挂载 Disk（`/opt/render/project/src/data.db`）或改用托管 Postgres（见「平台限制」）。
- 密码以 scrypt 加盐哈希存储于后端，前端不硬编码任何密码；会话为 httpOnly Cookie。
- 公开问答墙接口只返回「匿名访客」语义字段，绝不返回访客 ID / UA；这些仅管理端接口可见。
- 抽签结果纯前端随机，不持久化。
