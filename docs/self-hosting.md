# Hustle 自托管迁移

## 目标架构

iOS、Mac 桌面端和网页只通过同一台服务器的 HTTPS API 读写。Next.js API 在服务器本机连接 PostgreSQL；PostgreSQL 仅监听 loopback，防火墙不开放 5432。Mac 的 token 上报和提醒事项同步通过 HTTPS API 写入。客户端不保存数据库连接串。

## 当前状态（2026-12-30）

- `hustle.myhustle.hk` 是正式环境，运行在香港服务器上，使用服务器本机的 PostgreSQL。Mac 上 `.env.local` 里的 `POSTGRES_URL` 可能仍是旧库，在 Mac 上运行数据库脚本前先确认目标。
- 任务和番茄钟由 Hustle 自己保存，经 Mac 与苹果“提醒事项”同步，不再使用 TickTick。
- 旧 Vercel/Supabase 仅作保留，数据不再更新。推送 `main` 仍会触发 Vercel 部署，但那边没有任务表，任务面板不可用。
- 服务器上没有找到定时数据库备份，需要补上。

### 登录

Nginx 用 `auth_request` 拦下未登录的请求，子请求带 `X-Hustle-Check: session` 访问 `/api/auth/session`，已登录返回 204，否则 401；未登录的页面请求返回 `deploy/nginx/login.html`。口令的加盐校验值保存在 `HUSTLE_LOGIN_DIR`，首次可用旧站口令验证并绑定（`lib/first-login.ts`）。自带 Bearer 鉴权的接口（`/api/tokens`、`/api/reminders/sync`）需单独放行。

构建时设 `HUSTLE_LOW_MEMORY_BUILD=1`，以适应小内存服务器。

## 历史状态（2026-10-03）

- 大陆轻量服务器已安装 Node.js、PostgreSQL、Nginx 和 certbot。`main` 的网页/API 已构建并作为 systemd 服务运行，仅监听 `127.0.0.1:3000`。
- Supabase 的 `public` 数据已初次复制到服务器，并核对五张表的行数。此副本只用于自测；正式切换时必须重新导入最新数据。
- 服务器能连接 TickTick；数据库每日备份已启用，并已将首份备份复制到 Mac。
- 旧 Vercel/Supabase 仍是正式环境。尚未取得备案号，服务器不对公网提供网页/API。
- 新服务器缺少旧看板解锁码；持有人稍后输入。解锁和写入测试尚未完成。
- 公开部署版本要求现有看板 Cookie 才能读取个人记录；数据库诊断 HTTP 路由已移除。

## 正式切换前

1. 完成网站/App 备案。取得备案号后在网页页脚显示，并链接到工信部备案网站。
2. 在新服务器配置旧解锁码，通过 SSH 本机通道验证解锁、历史数据、记录写入和 TickTick 任务。自测记录只在副本中；正式重导会覆盖它。
3. 确认服务器的每日备份可读取，并准备一份服务器以外的备份。

## 备案通过后切换

1. 暂停旧地址上的写入和 Mac 的 TickTick 同步、token 上报，记录切换时间。
2. 备份目标库，停止新网页服务；从 Supabase 重新导出 `public` 并恢复到服务器 PostgreSQL。核对表及行数，再启动网页服务。
3. 将 `hustle.myhustle.hk` 解析到服务器。仅在备案生效后启用 `deploy/nginx/hustle.conf` 的 Nginx 站点，并用 certbot 配置有效 HTTPS 证书。PostgreSQL 保持本机监听，不开放 5432。
4. 将 iOS、Mac 桌面端和 Mac token 上报的服务器地址改为新 HTTPS 域名。当前 `main` 的 iOS 尚无服务器设置界面，需更新 `APIClient.defaultBaseURL` 后重新构建安装；Mac 桌面端可在设置中更换。把 TickTick 定时同步迁到服务器，然后停止 Mac 上的旧同步任务。逐端验证读取、写入和跨端刷新。
5. 保留 Vercel/Supabase 一段观察期。若需回退，先对账切换后在新库产生的记录，避免丢失。

## 待办（本次不实施）

- [ ] 自托管认证：替换开发中的多用户平台对 Supabase Auth 的依赖，设计登录、会话、密码重置与邮件验证。
- [ ] 用户数据隔离：为多用户数据建立用户归属和授权检查，并验证跨用户不能读取或修改数据。当前正式版的旧看板是单用户共享数据模型。
