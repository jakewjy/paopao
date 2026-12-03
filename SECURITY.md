# 泡泡 · 公网安全说明

> 2026-11-11 建立。改动背景与取证记录见 [BUGFIXES.md](BUGFIXES.md)「公网安全加固」一节。
> 本文只写当前真实生效的防线、剩余风险和操作步骤；不构成合规意见。

## 1. 现在的防线

### 账号与会话

- 账号即手机号；注册必须自设密码（6–32 位、不能有空格），密码用 `node:crypto` 的 scrypt + 随机盐哈希，不落明文。
- 登录、改密、找回共用同一份失败计数：同一手机号 10 分钟错 8 次锁号；改密 / 重置成功后清零。
- 固定验证码 `123456` 只给「还没设置密码」的演示账号 / 老账号；账号一旦有密码，验证码登录返回 403。
  审核员账号的验证码入口额外限制为服务器本机，公网拿 `123456` 登录审核账号会被 403。
- 会话 token = `base64url(payload).HMAC-SHA256(payload, APP_SECRET)`，有效期 30 天，payload 带 `session_epoch`；
  改密 / 密保重置 / 管理员重置密码 / 封禁都会让旧 token 立即失效。
- **登录设备（多设备会话）**：每次登录在 `user_sessions` 落一行，token 里带 `sid`；鉴权时按行校验，
  所以可以**只下线某一台设备**，不用改密码把 iPad / 桌面版一起踢掉。已下线的设备下一次请求即 401，
  同时它的 WebSocket 会被立刻断开（不会出现「点了下线但还在收消息」）。
  - 列表按「标签 + IP」合成设备分组：同一台 Mac 开多个标签页只显示一行，下线时整组一起下线；
  - 设备名来自 UA 解析（iPhone · Safari / Mac · Chrome …），IP 回给前端前只保留前两段；
  - 一键「下线其它设备」会保留当前这台所在的整组；
  - 老 token（没有 `sid`）继续按 `epoch` 校验，升级不会把所有人踢下线。
- **生产会话密钥**：`.data/app-secret`（权限 600）由 `scripts/paopao-server.sh` 首次启动生成并复用，
  源码里没有；`server/src/index.ts` 在 `NODE_ENV=production` 下检测到缺省 / 默认 / 不足 32 字符的
  `APP_SECRET` 会直接拒绝启动（fail closed）。启动日志只打印 sha256 前 8 位指纹，不打印密钥。
- 忘记密码：公网走自己设的密保问题（每手机号 5 次 / 10 分钟）；没有密保的老账号走管理员发的
  一次性恢复码（10 位、24 小时、一次性、只存 scrypt 哈希、每手机号 5 次 / 10 分钟）；本机走演示验证码；
  管理员也可用审核中心「用户管理」或 `scripts/reset-password.mjs` 兜底。三条自助通道重置成功都会让旧会话作废。
- 管理员：只有 `is_admin = 1` 能用审核 / 用户管理接口（服务端二次校验）；管理员账号不能用注册接口获得，
  演示账号禁止提升为管理员；公网不能自助重置管理员密码。

### 请求面

- **网络边界**：生产 API 只监听 `127.0.0.1:8787`；公网只从 Cloudflare Tunnel（`paopao0515.com` / `www`）进来，
  Mac 的局域网 IP 上不暴露端口。开发用的 `pnpm lan` 是另一个端口（8788）+ 另一个数据库。
- **macOS 防火墙**：应用防火墙处于开启状态；`node` 与 `cloudflared` 的入站规则是允许。
  因为生产只监听回环地址，公网可达性与 macOS 防火墙无关，真正入口是隧道。
- **安全响应头**（所有响应）：`X-Frame-Options: DENY`、
  `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; form-action 'self'`、
  `Permissions-Policy`（摄像头 / 麦克风 / 定位 / 共享屏幕仅本站）、
  `Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、
  `Referrer-Policy: strict-origin-when-cross-origin`。
- **按访客 IP 限流**（公网 IP 取 Cloudflare 注入的 `cf-connecting-ip`，回环请求不参与）：
  注册 40 次/小时、登录 120 次/10 分钟、密保查询 120 次/10 分钟、密保重置 30 次/10 分钟、
  恢复码提交 30 次/10 分钟、头像 120 次/小时、大文件上传会话 600 次/小时；超限返回 429。
- **接口级限流 / 配额**：搜索 20 次/分钟、导入 20 次/5 分钟、朋友圈发布 10 次/分钟、附近的人 60 次/分钟、
  自定义表情最多 100 个 / 20 个包、单文件 200MB、单账号媒体配额 5GB。
- **上传与下载**：文件名清洗、大小校验、图片魔数校验、分片上传 24h TTL、
  大文件用 10 分钟 HMAC 签名短链、`/api/media/*` 支持 Range / 206 / 416。
  文件消息不按扩展名拦截（exe / dmg / pkg / msi / ps1 / 未知格式都收），安全性由下载侧保证：
  一律 `Content-Disposition: attachment` + `nosniff`，上传的文件响应额外带
  `Content-Security-Policy: default-src 'none'; sandbox`，浏览器不会就地渲染执行。
- **照片元数据剥离**（防止照片泄露位置 / 设备 / 拍摄时间）：发图前浏览器端字节级删掉
  JPEG 的 Exif / XMP / IPTC / 注释段、PNG 的 eXIf / tEXt / zTXt / iTXt、WebP 的 EXIF / XMP 块，
  只动元数据段、不动像素（`shared/imageMetadata.ts`）；头像另走 canvas 重新编码，天然不带元数据。
  服务端在 `/api/conversations/:id/media` 落盘前**再剥一遍**（纵深防御：客户端可被改、接口可被直接调），
  落库大小按剥离后计算。
- **多设备同步**：聊天记录、未读水位、置顶 / 免打扰、收藏、关系档案全部在服务端，换设备登录即恢复；
  「不显示该聊天」也落在服务端（`conversation_hidden`），多设备一致，且会话来新消息自动恢复显示。
- **隔离范围**：文件传输助手的文件只在本人该会话内可见，其他账号 404；
  媒体下载逐个校验会话成员身份，消息撤回后原图 / 原文件立即不可下载。
- **SSRF 防护**：链接预览与表情搜索拒绝 localhost / 内网域名 / 私有 IP（含 IPv4-mapped IPv6）。
- **静态资源**：`dist-release` 路径逃逸校验（`candidate === root || startsWith(root+sep)`）；
  `index.html` no-store，内容寻址资源长缓存。

### 数据与凭证

- `.data/`（数据库、media、`admin-credentials.txt`、`app-secret`）与 `logs/` 都在 `.gitignore` 里，不要提交、不要外发。
- 管理员密码是 24 位随机串，只存 scrypt 哈希；明文在 `.data/admin-credentials.txt`（600）。
  建议第一次登录后改成自己密码管理器里的强密码，然后更新或删除该文件。
- 数据库和媒体文件在磁盘上是明文（本机）；请给 Mac 开 FileVault 和登录密码，并保持系统更新。

## 2. 仍然存在的风险（需要你或 Cloudflare 后台处理）

| 风险 | 现状 | 建议 |
|---|---|---|
| 演示账号固定验证码 `123456` | 公网可以登录 4 个演示账号 + 28 个「附近的人」账号（已加 IP 限流，且这些账号没有管理员权限） | 演示结束后给它们设置密码，或公网只保留少量演示账号；详见 APP_README「演示账号」 |
| 没有真实短信 / 实名 / 人机验证 | 注册只校验 11 位手机号格式，批量注册受限流但真实身份不可验 | 正式上线前接短信验证码 + 实名 + 内容审核（上架合规要求），必要时加 Cloudflare Turnstile |
| Cloudflare 侧防护未开 | WAF / Bot Fight Mode / 速率限制规则需要 Cloudflare 账号权限，本机没有 API Token，无法代配 | 后台建议：Security → WAF 开 Managed Rules；Security → Bots 开 Bot Fight Mode；WAF → Rate limiting rules 对 `/api/auth/*` 加规则；SSL/TLS 开 Always Use HTTPS、Min TLS 1.2；Edge Certificates 可试 ECH 缓解大陆链路干扰 |
| CORS 反射任意 Origin | 当前 `Access-Control-Allow-Origin` 直接回显请求 Origin；token 在 localStorage、请求带 Bearer 而不是 cookie，恶意站点拿不到 token，但会放大 XSS 影响面 | 纯 Web 部署可改成同源白名单；桌面版用 `file://` 调本机 API，先给桌面版换自定义协议再收紧 |
| WebSocket token 放在 query string | 方便但可能进代理 / 日志；Cloudflare 不记录完整 URL，仍是卫生问题 | 后续改成 `Sec-WebSocket-Protocol` 或首帧认证 |
| token 存 localStorage | XSS 可读；当前 React 默认转义、没有把用户内容塞进 `innerHTML`，风险可控 | 保持不注入 HTML；后续可改 HttpOnly cookie + CSRF token |
| 限流是单进程内存滑窗 | 重启清零、多进程/多机不共享 | 用户量上来后换 Redis 或 Cloudflare 层限速 |
| 演示与真实数据共库 | 公网注册的用户也写同一份 `.data/paopao.db`，演示账号与真实用户混在一起 | 对外演示建议单独 DB / 单独实例；真实用户数据定期备份 |
| 大文件（>30MB）走分片，元数据不剥 | 分片是流式合并落盘，不做二次解析；能以文件形式发出几十 MB 的相机原图，EXIF 仍可能在 | 需要时可改为「合并后读回剥离」，代价是一次额外读写；普通照片（压缩后）不走这条路径 |
| 磁盘明文 | 服务端 media 与数据库未加密，靠系统权限 + FileVault | 高敏感场景改对象存储加密，或整盘加密 + 定期离线备份 |

## 3. 日常操作

```bash
# 状态：API、会话密钥、安全响应头、macOS 防火墙、隧道、公网 5 次探测
bash scripts/paopao-status.sh

# 轮换会话密钥（所有用户需要重新登录，旧 token / 下载短链立即失效）
rm -f .data/app-secret
kill "$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t)"   # supervisor 5 秒内拉起并生成新密钥

# 管理员忘记密码 / 轮换
node scripts/create-admin.mjs --phone 19900000001 --rotate
node scripts/create-admin.mjs --list

# 普通用户忘记密码兜底
#   - 有密保：登录页「忘记密码 → 密保问题」自助重置（公网可用）
#   - 没密保 / 忘了答案：审核中心 →「用户管理」→ 搜索用户 →「生成恢复码」，
#     把 10 位码发给对方，让对方在「忘记密码 → 恢复码」里自己设新密码（24h、一次性）
#   - 后台也开不了：服务器上直接重置（临时密码，需人工转告）
node scripts/reset-password.mjs <手机号>
```

### 怀疑被入侵时的处理顺序

1. 轮换 `APP_SECRET`（上面两条命令）——所有伪造 / 泄露的 token 立刻作废；
2. 重置管理员密码并核对管理员列表（`sqlite3 .data/paopao.db "SELECT phone, is_admin FROM users WHERE is_admin = 1;"`）；
3. 查 `logs/server.log` 有没有异常的本机重置记录，查 `users` 表有没有不认识的账号；
4. 确认 `.data/admin-credentials.txt`、`.data/app-secret`、`.cfhome/` 没有外泄；
5. 需要紧急停服：`bash scripts/paopao-stop.sh`。

### 回归「默认密钥伪造」这一条

```bash
# 1) 用源码里的默认密钥给任意 user id 签 token，请求必须是 401
node -e 'const {createHmac}=require("node:crypto");const e=s=>Buffer.from(s).toString("base64url");const p=e(JSON.stringify({sub:"u_lin",exp:Date.now()+3600e3,epoch:0}));console.log(p+"."+createHmac("sha256","dev-only-change-me").update(p).digest("base64url"))' > /tmp/forged.txt
curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $(cat /tmp/forged.txt)" http://127.0.0.1:8787/api/me
# 期望输出 401（修复前是 200）

# 2) 安全响应头（本机与公网都应看到）
curl -sS -D - -o /dev/null http://127.0.0.1:8787/api/health | grep -iE 'content-security-policy|x-frame-options|strict-transport-security|permissions-policy'
```

自动化回归：`node --test server/test/*.test.ts`，其中 `security-hardening.test.ts` 覆盖
「默认密钥伪造被拒 / 新密钥正例 / 生产缺密钥拒绝启动 / 响应头 / IP 限流 / 本机豁免」。

## 4. 关于「防火墙等安全验证」

- **macOS 应用防火墙**：状态是 `enabled`；`--listapps` 里 node 与 cloudflared 是
  `Allow incoming connections`。生产不监听局域网端口，所以不需要也不应该为公网去关防火墙。
- **浏览器 / 系统的安全提示**：第一次开摄像头、麦克风、定位，或安装 PWA 到桌面 / 主屏幕时，
  系统会弹权限确认——那是正常的系统权限，点「允许」即可，不是被拦截。
- **想让公网更安全**：优先在 Cloudflare 后台开 WAF、限速、Bot Fight Mode、Always Use HTTPS
  （见第 2 节表格），而不是关闭本机任何安全软件。
- **目前不需要给公网开放任何新端口**；如需局域网多人测试，用 `pnpm lan`（8788，独立测试库），
  并在 macOS 弹「是否允许 node 接受传入网络连接」时点允许。
