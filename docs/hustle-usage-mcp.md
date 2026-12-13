# Hustle 个人用量

在 Codex 中使用「Hustle 用量同步」预览或同步 Codex 与 Antigravity 的每日 Token 数。个人上报记录保存在 `hustle_private_usage`。登录原看板后，首页 [AI Usage](https://hustle.myhustle.hk/#ai-usage) 和 [Analytics](https://hustle.myhustle.hk/analytics) 直接显示绑定账号的汇总。旧的上报接口、看板口令和原始记录保持不变。

## 在 Mac 上安装

将下面这段发给主力 Mac 上的 Codex，即可从[仓库目录](../skills/sync-hustle-tokens)安装。无需手动下载单个文件。

```text
请从 https://github.com/mark15213/life-okr/tree/main/skills/sync-hustle-tokens
安装 sync-hustle-tokens 到本机用户目录 ~/.agents/skills/sync-hustle-tokens/。
保留 SKILL.md、agents/openai.yaml 和 assets/icon.svg 的相对路径。
若已有同名技能，先比对并报告差异，不要覆盖。安装后检查文件是否齐全。
这次只安装技能，不连接 MCP、不读取或上传用量、不创建定时任务。
```

如果已经在本地检出了最新的 `main`，也可在仓库根目录用以下命令安装。目标路径已存在时会停止，保留原文件。

```sh
mkdir -p "$HOME/.agents/skills" &&
  mkdir "$HOME/.agents/skills/sync-hustle-tokens" &&
  cp -R skills/sync-hustle-tokens/. "$HOME/.agents/skills/sync-hustle-tokens/"
```

在本机 Codex 新开会话，输入 `$sync-hustle-tokens` 查看能否选中。可以先说「用 $sync-hustle-tokens 预览昨天的 Codex 账号和 Antigravity 本机 Token，缺失就跳过，不上报」。预览无需 Hustle 授权，读取 Antigravity 需要本机已有 CodexBar 和可用历史。

## 连接个人 MCP

准备好一次性邀请码后再发起授权。每次只保留一个登录进程和它打开的页面。若已有连接但登录中断，先停止旧进程，保留连接配置，再运行一次 `codex mcp login hustle-usage --scopes usage:read,usage:write`。不要循环执行添加或登录命令。浏览器出现错误时只记录错误名，不要转发完整授权网址。

1. 在主力电脑的 Codex 里要求它连接 Hustle。客户端需要支持预注册的 OAuth 客户端和 Streamable HTTP。若手动配置，先用 `codex mcp list` 检查，仅在尚未添加 `hustle-usage` 时运行下列命令。

   ```sh
   codex mcp add hustle-usage --url https://hustle.myhustle.hk/api/mcp --oauth-client-id hustle-codex --oauth-resource https://hustle.myhustle.hk/api/mcp
   ```

2. 只在自己刚发起的授权页面中填写管理员私下提供的一次性邀请码。默认只读。需要写入时，需有同步邀请码并主动勾选「允许写入」。若没有打开授权页，按需运行 `codex mcp login hustle-usage --scopes usage:read,usage:write`，只读时只请求 `usage:read`。
3. 先对 Codex 说「用 $sync-hustle-tokens 预览最近七天的 Token，不上报」。核对数据来源和日期，再说「用 $sync-hustle-tokens 同步最近七天的完整记录」。后续说「用 $sync-hustle-tokens 查看已同步的用量」即可。登录看板，在首页 AI Usage 点 Details 查看近 30 天的每日精确值。在完成授权的浏览器中可选择 Disconnect this Codex session 撤销本次授权，已有历史会保留。旧链接 `/usage` 会跳到原卡片。
4. 若要每天执行，在有本机读取能力的 Codex 客户端创建一条定时任务，指令用「每天用 $sync-hustle-tokens 同步今天及之前六天的可核实数据。缺失时跳过，报告实际更新数、来源和缺口」。未配置定时任务时仅按需运行。不要在另一台设备上重复上报同一工具的本机历史。

客户端不部署采集脚本、常驻进程或浏览器扩展。只有需要采集时才要求当前设备能访问已有数据。个人授权无法让云端任务直接读取电脑磁盘。

## 看板统计口径

- 同一天同一工具只算一次。已有 MCP 上报时使用同步值，其他日期和工具沿用 `token_usage`。覆盖只发生在查询结果中，不改动旧表，旧采集器再次写入也不会导致重复统计。
- 周、月均值取最近 7、30 个自然日内有记录的日期。明确上报的 0 计入均值，缺报显示为「—」。只有用量、没有生活打卡的日期也会进入 Analytics。
- 页面在重新获得焦点及前台每分钟刷新。手机和其他设备只需登录同一个看板。

## 统计范围

- 优先使用 Codex App Server 的 `account/usage/read` 返回的 `dailyUsageBuckets`，保留源日期。字段可能为空。账号统计的覆盖范围以厂商实际返回为准。
- 若明确接受本机数据，可用已安装的 CodexBar 读取本机 Codex 或 Antigravity 历史。使用 `codexbar cost --provider antigravity --format json --days 7`。不要把 `usage` 的额度比例或估价换算成 Token。没有本地历史、扫描不完整或只有估算时跳过，不能补零。
- `usage_summary` 只读取本人最近 1 至 365 天的记录。看板按来源原始日期显示，依据 APP_TZ 划定查询范围，默认 Asia/Shanghai。跨来源的日界线可能不同。
- `usage_sync` 最多接收 60 行当天及前 29 天的日累计值。每行只有 `date`、`tool`、`source`、`total_tokens`。身份由授权记录提供。同一用户、日期、工具只保留一行。账号优先于本机，同来源保留最大累计数。重复、过时、低优先级行计入 `unchanged_or_protected`。手工纠正偏高数字须由管理员核实处理。
- 服务器可验证授权归属、数据格式、日期和重复提交。客户端上报的来源及数值没有厂商签名，不能作为账单或绩效考核证据。

## 服务器启用

在可信服务器上执行。所有用户共用这一套服务。无需为个人托管厂商登录状态。

1. 在现有 Next.js 服务的环境里设置独立的 `HUSTLE_MCP_ORIGIN=https://hustle.myhustle.hk`（不带尾斜线或路径），继续使用项目的 `POSTGRES_URL`。没有合法 HTTPS origin 时新服务默认关闭。生产数据库连接要求 TLS。确认回调、API、看板和 `/.well-known/` 路径均通过 HTTPS 转发到本服务。反向代理应保留 Authorization、Origin 和 MCP 协议头，限制请求大小与请求频率，关闭请求体、授权头及含查询参数的日志。
2. 通过正常发布流程安装依赖。管理员命令需要开发依赖中的 tsx。在已配置环境的项目根目录执行 `npm run usage-admin -- init`，创建三张独立表，可重复执行。发布构建后，确认 `/.well-known/oauth-protected-resource/api/mcp` 与 `/.well-known/oauth-authorization-server` 的 origin 和资源地址正确。匿名 POST 到 `/api/mcp` 必须返回 401。
3. 管理员在私有交互式终端运行以下命令之一。为新用户发码时省略所有者 UUID。请妥善记录输出的 Owner 和 Grant 标识，使用可信渠道单独交付邀请码，避免粘贴到聊天、日志或工单。续期时必须先核实身份再沿用 Owner。误用他人的 Owner 会把新连接绑定到对方的数据。

   ```sh
   npm run usage-admin -- invite read
   npm run usage-admin -- invite sync
   npm run usage-admin -- invite sync "$OWNER_UUID"
   npm run usage-admin -- revoke "$GRANT_UUID"
   ```

4. 在服务端设置 `HUSTLE_DASHBOARD_OWNER_ID` 为看板所属用户的 Owner UUID，重启应用。仅限持有有效看板会话的设备读取该账户的用量。不要将 UUID 写入公开代码。未绑定时只显示旧表。私有部署继续设置 `HUSTLE_PRIVATE=1`，匿名访问 `GET /api/tokens` 返回 401。
5. 通过两个测试用户验证读写和撤销后，再邀请实际用户。出现问题先撤销涉事 Grant，或取消配置 HUSTLE_MCP_ORIGIN 后重启服务。全局停用不会删除数据或吊销未到期授权，需要永久失效时应撤销授权。

## 权限边界

预注册客户端为 `hustle-codex`，只接受 `http://127.0.0.1:<port>/callback`。采用授权码和 PKCE S256。邀请码有效 15 分钟，授权码有效 90 秒且只能兑换一次，访问凭据有效 15 分钟。刷新凭据每次轮换，重放已消费的刷新凭据会吊销该连接。连接最长 30 天。连接撤销使用独立的 Secure、HttpOnly、SameSite=Lax Cookie。访问凭据、浏览器凭据、授权码与邀请码分别校验，数据库只保存摘要。

没有全局管理员 MCP 工具。两个工具都不能指定所有者。MCP 读写与原来的用户界面、旧上报接口、旧密钥互不授权。旧采集任务如果仍在运行，仍会更新旧看板，建议切换时单独核对。新部署不会自动修改任何人的定时任务。

## 验证

```sh
node --import tsx --test lib/usage-mcp.test.ts
npx tsc --noEmit
npm run build -- --webpack
```

集成测试使用内存 PostgreSQL 和官方 MCP SDK 的客户端及服务端，通过进程内 HTTP 请求验证元数据发现、授权、凭据轮换、权限隔离、写入、查询及撤销，不连接生产数据库。
