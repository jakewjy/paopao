# 泡泡运维手册（公网入口）

> **2026-11-12 10:40 已迁移到东京服务器，公网入口不再依赖家里那台 Mac。** 现在的架构：

```
访客 → paopao0515.com（A 记录 <YOUR_SERVER_IP>，Cloudflare 只做 DNS，灰云直连）
      → 腾讯云轻量 东京（2C1G）· Caddy 自动 HTTPS :443
      → 127.0.0.1:8787 Node（systemd: paopao.service）
      → /srv/paopao/.data/paopao.db + media（每 6 小时自动备份到 /srv/backup）
```

- 服务器：`ubuntu@<YOUR_SERVER_IP>`，SSH 密钥 `.data/vps_ed25519`；
- 服务：`paopao`（Node API）、`caddy`（HTTPS）、`cloudflared-paopao`（旧隧道，**留作回滚，暂时别关**）；
- 从北京联通实测：HTTPS TTFB **0.20~0.27s**、5/5 成功（迁移前经 Cloudflare 代理要 2~10s，还会 1033）。

日常命令（都在 Mac 项目目录里跑）：

```bash
bash scripts/vps-status.sh                        # 远程看服务/资源/公网探测
bash scripts/vps-push.sh                          # 构建并发布新版本（只更新代码，不动数据库/媒体）
ssh -i .data/vps_ed25519 ubuntu@<YOUR_SERVER_IP>     # 登录服务器
# 服务器上：
sudo systemctl status paopao caddy                # 服务状态
sudo journalctl -u paopao -f                      # 实时日志
```

回滚：用 `.data/cf-api-token` 把 DNS 改回指向 `a4ddefae-….cfargotunnel.com` 的**代理 CNAME**
（隧道还在东京服务器上跑着，改完立即生效）；如果要退回家里 Mac，再
`nohup bash scripts/paopao-supervisor.sh >> logs/supervisor.log 2>&1 &` 并同步数据。

### 服务器上的自愈 / 备份 / TURN（2026-11-12 加）

- **健康自愈**：`/srv/paopao/watchdog.sh` 每分钟由 cron 跑一次（`/etc/cron.d/paopao-watchdog`）：
  API 不是 200 就重启 `paopao`；`caddy` / `coturn` 挂了也重启；日志 `/var/log/paopao-watchdog.log`（自动轮转）。
  实测手动停掉 API 后 3 秒内自动恢复。
- **备份**（都在服务器上，同盘，防误删/损坏；防整机故障还要再同步到对象存储或 Mac）：
  - 数据库：每 6 小时 `sqlite3 .backup` 到 `/srv/backup/`，保留 14 份（`/etc/cron.d/paopao-backup`）；
  - 媒体：每天 04:15 rsync 镜像到 `/srv/backup/media-mirror/`（`/etc/cron.d/paopao-media-backup`）。
- **通话 TURN（coturn）**：`/etc/turnserver.conf`（realm `paopao0515.com`、静态账号 `paopao`、
  UDP/TCP 3478、relay 端口 49160-49200、`external-ip=<YOUR_SERVER_IP>/10.7.0.10`）；
  应用侧凭证在 `/srv/paopao/rtc.config.json`（改完下一次请求自动生效，**不用重启**）。
  **腾讯云控制台防火墙还要额外放行 UDP 3478、TCP 3478、UDP 49160-49200**（ufw 已放行，控制台是独立一层）。
  验证：`sudo systemctl status coturn`；最准的是两台手机打一通电话看能否接通。

## AI 助手（泡泡 AI 助手）开关 / 额度 / 排查

「泡泡 AI 助手」是 `users` 表里 `is_ai = 1` 的系统账号（固定 id `u_ai_assistant`）：每个用户第一次登录后
前端拉 `/api/ai/user/status` 时懒创建一条 AI 单聊会话，侧栏固定在「文件传输助手」上方。它复用普通聊天链路
（消息 / 未读 / 撤回 / 清空 / 置顶 / 免打扰），但**不能**登录 / 注册 / 被按手机号搜索 / 拉群 / 通话 / 绑定关系。
详见 [AI_USER_ASSISTANT_SPEC.md](AI_USER_ASSISTANT_SPEC.md)。

| 变量 | 默认 | 说明 |
|---|---|---|
| `AI_USER_CHAT_DAILY` | `30` | 普通用户每日聊天额度（AI 回复条数）；`0` = 关闭 AI 助手入口 |
| `AI_USER_QUERY_DAILY` | `10` | 普通用户每日查询额度（查询同时占 1 条聊天额度） |
| `AI_USER_BYOK_MULTIPLIER` | `2` | 接入自己 API 用户的额度倍率 |
| `AI_USER_RATE_PER_MIN` | `12` | 每分钟最多处理多少条（超过丢弃不回复） |
| `AI_USER_MIN_GAP_MS` | `1200` | 相邻两条 AI 回复最小间隔 |
| `AI_USER_MAX_INPUT_CHARS` | `500` | 单条输入字符上限 |
| `AI_USER_REPLY_DELAY_MS` | `700` | 回复前「正在输入」延迟（测试可调小） |
| `AI_USER_LOCAL_TIMEOUT_MS` | `25000` | 等浏览器本地小模型回包的超时；超时后有服务端 AI 就回落、没有就固定提示（不扣额度） |
| `AI_SHARED_KEY` | `1`（代码默认；**生产固定 `0`**） | 平台默认 AI Key 是否给普通用户兜底。`0` = BYOK-only：没接入自己 Key 的用户不花平台 token（只收到接入引导，见下） |

- **关闭 AI 助手**（最干脆）：`AI_USER_CHAT_DAILY=0`，或去掉 `AI_API_KEY` / `.data/ai.json`；改完重启 API
  （服务器 `sudo systemctl restart paopao`；本机回滚环境重启 supervisor），前端入口自动隐藏，不影响原有聊天
  与 AI 帮写 / 自动回复。
- **调额度 / 节奏**：改上表环境变量后重启 API；`AI_USER_MAX_INPUT_CHARS` 同时影响前端输入截断。
- **额度存储**：`ai_user_usage` 表（`user_id, day, chat_count, query_count, chat_notice_at, query_notice_at`），
  `day` 是**服务器本地** `YYYY-MM-DD`，每天 0 点自然重置；重启不丢；管理员不限量、BYOK 用户 ×倍率；
  查询同时占 1 条聊天额度，额度用完每天只回一条固定提示。
- **平台额度开关（BYOK-only，2026-11-12 起生产生效）**：`AI_SHARED_KEY=0` 时，平台默认 Key 只用于
  「入口可见性 / 接入引导」，**不再替普通用户兜底**——没接入自己 Key 的用户发消息只收到固定引导
  （不调模型、不扣额度）；查询命令本来就不调模型，照常可用；AI 助手入口仍然可见，用户可在会话右上角
  「接入自己的 API」接自己的 Key（自动回复弹窗也会直接展开 BYOK 表单）。生产由 systemd drop-in
  `/etc/systemd/system/paopao.service.d/ai-byok.conf` 固定为 `0`，发版脚本不会覆盖它；
  检查：`systemctl show paopao -p Environment | grep AI_SHARED_KEY`；想恢复平台兜底改成 `1` 后重启。
- **用户接入自己的 API（BYOK）**：AI 助手聊天头部「接入自己的 API」弹窗写入 `ai_user_config` 表
  （与普通会话「⋯ → AI 自动回复 → 我的 API」同一份配置）；Key 用 AES-256-GCM 加密（`APP_SECRET`
  或 `.data/ai-enc.key`），前端只能看到尾号；保存后 AI 助手额度自动 ×`AI_USER_BYOK_MULTIPLIER`
  （默认 30→60、10→20），费用 / 限速走用户自己的 API 账号。清除自己的 Key（弹窗「改用平台额度」即
  `DELETE /api/ai/config`，或删掉该用户在 `ai_user_config` 的行）：**BYOK-only 模式下不会回落到平台额度**，
  只会收到「接入自己的 API」的固定引导（想恢复平台兜底见上一条）。
  备份时 `ai_user_config` 与 `.data/ai-enc.key` 要一起备，换机器丢了 Key 用户要重填。
- **本地小模型（浏览器直连）**：用户在自己电脑跑 Ollama / LM Studio / llama.cpp 等 OpenAI 兼容服务，
  浏览器直连 `http://127.0.0.1:11434/v1` 推理（服务器在公网 VPS，**不能**由服务端访问用户 localhost）。
  服务端只存 `ai_user_local_model` 表（`user_id, model, enabled, updated_at`）——**只有是否启用 + 模型名**，
  接口地址 / 可选 Key 永远只在用户浏览器 `localStorage["paopao-local-model"]`；启用后额度同样
  ×`AI_USER_BYOK_MULTIPLIER`。链路：WS `ai-user:local-request` → 浏览器直连本地服务 → `POST /api/ai/user/local-reply`
  → 服务端落库 + 广播 + 扣额度；超时 / 无设备 / 本地报错时，有平台 / 云 Key 会自动回落，否则固定提示不扣额度。
  - **CORS 是首位排查项**：本地服务与网页不同源，需要放开跨域 —— Ollama `OLLAMA_ORIGINS=* ollama serve`
    （生产换成 `https://paopao0515.com` 更安全）、LM Studio 在 Developer → Local Server 打开 CORS、
    llama.cpp 加 `--cors`；弹窗「检测连接」失败会显示 CORS 排查块。
  - **排查**：先确认装模型的设备浏览器（或桌面版）在线且标签页开着；`AI_USER_LOCAL_TIMEOUT_MS` 内没回包会
    回落 / 固定提示；停用走弹窗「停用」（`PUT /api/ai/user/local-mode {enabled:false}`）并清本机 localStorage；
    `ai_user_local_model` 与 `ai_user_usage` 同库，备份数据库即可。
  - **浏览器限制**：Safari 可能拦截 https 页面访问 http 本地服务，建议 Chrome / Edge / Firefox；手机端发起时
    由在线的电脑浏览器代为推理。
- **排查**：回复慢 / 不回复先看 `journalctl -u paopao -f`（本机回滚环境看 `logs/`）；模型失败会回固定兜底句、
  不把上游错误透给用户；查询命令不调模型、只查本人数据。E2E 用本地假模型、不消耗真实额度：
  `PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs`。
- **注意**：AI 账号是系统账号，不要用 `scripts/create-admin.mjs` 提升，也不要手动删（删了下次启动会补回）；
  平台默认 Key 在服务器 `/srv/paopao/.data/ai.json`（权限 600），也可以用 `AI_API_KEY` 环境变量覆盖。

### 性能实测与容量（2026-11-12）

- **网络栈调优**：`bbr` 拥塞控制 + `fq` 队列 + TCP Fast Open（配置在 `/etc/sysctl.d/99-paopao-net.conf`），
  跨境丢包时吞吐/重连更稳，视频和中继通话受益；
- **本机压测**（服务器访问 `127.0.0.1:8787`）：API **4,300~4,900 请求/秒**、首页 **1,300 页/秒**、
  **800 条 WebSocket 长连接 0 错误**（内存只多约 12MB）；
- **混合压测**：300 条 WebSocket 在线 **同时** 100 并发 API → **3,874 请求/秒、0 错误**，内存 463MB/961MB；
  （所以「一边视频通话、一边发消息」服务端完全扛得住）
- **公网实测**（北京联通直连东京）：TTFB **0.20~0.26s**，20 并发下约 66 次 API/秒、60 个首页/秒，首页 gzip 仅 9.6KB；
- **结论**：同时在线 **100~300 人无压力**；到 500 人左右建议升级 **2 核 2G**（控制台「升级套餐」，补差价不用重装）；
  1000+ 同时在线需要更大机器或拆分部署。

下面「架构 / 常用命令 / 错误码」是**迁移前（Mac + 隧道）的档案**，留作回滚参考。

> 2026-11-11 重建。之前公网入口直接挂在 `node --watch` 的开发进程上，
> 每保存一次服务端代码就有 ~20 秒 502；隧道跑在终端里、默认 QUIC + IPv6，
> 12 小时重连 150 次，访客看到 1033。现在改成下面这套。

## 架构

```
手机 / 浏览器
   │  HTTPS
   ▼
Cloudflare 边缘（当前是洛杉矶 LAX，免费版没有大陆节点）
   │  隧道：HTTP/2 over TCP 443，只走 IPv4
   ▼
cloudflared  ──►  127.0.0.1:8787（生产实例，不带 --watch）
                        │
                        └── .data/paopao.db
```

守护进程 `scripts/paopao-supervisor.sh` 每 5 秒检查一次：API 是否 200、隧道 `/ready` 的
`readyConnections` 是否 > 0、默认网络出口有没有换。任一异常都会自动重启对应进程，
不用等人上去手动 `kill`（细节见下面「自动恢复（看门狗）」）。

## 常用命令

```bash
# 状态：守护进程、本机 API、隧道连接数、公网 5 次探测
bash scripts/paopao-status.sh

# 启动（已经在跑的话会拒绝重复启动）
nohup bash scripts/paopao-supervisor.sh >> logs/supervisor.log 2>&1 &

# 停止 API + 隧道 + 守护
bash scripts/paopao-stop.sh

# 发布：构建前端 → 同步 dist-release → 重启 API（实测 2 秒恢复）
# 发布后会在后台自动预热表情缩略图的 Cloudflare 边缘缓存；--no-warm 可跳过
bash scripts/deploy.sh

# 手动预热 / 复查表情缩略图的边缘缓存（输出 cf-cache-status 分布）
node scripts/warm-sticker-cdn.mjs
node scripts/warm-sticker-cdn.mjs --hot-only   # 只热默认「热梗」视图用到的 24 张
```

## 表情缩略图边缘缓存（搜索表情不再每张图跨境回源）

2026-11-12 修复「搜索表情包加载特别慢」时引入。公网链路是「中国家庭宽带 → Cloudflare LAX →
本机隧道」，单次请求 1.5–6s；而表情搜索一次要取 24 张缩略图。修复前缩略图 URL 是
`/api/sticker-search/thumb/<id>`（没有扩展名），Cloudflare 免费版只按静态扩展名默认缓存，
于是每一张图、每一个用户、每一次搜索都要回源隧道，面板要 10–30s 才能把图铺满。

现在的做法：

- 缩略图 URL 统一带 `.jpg` 后缀（`/api/sticker-search/thumb/<id>.jpg`），服务端对该路由返回
  `Cache-Control: public, max-age=604800, immutable`（图库 id `lk_` 开头）或 1 天（在线搜索结果），
  Cloudflare 边缘就会按扩展名把它们缓存住 —— 一次回源，之后所有用户命中边缘。
- 每次 `bash scripts/deploy.sh` 成功后会在后台跑 `scripts/warm-sticker-cdn.mjs`，
  用公网地址把 `.data/sticker-search-library` 里的 136 张缩略图各请求一遍，
  把边缘缓存「焐热」（日志：`logs/warm-sticker-cdn.log`）。
- 怎么确认生效：`curl -s -D - -o /dev/null 'https://paopao0515.com/api/sticker-search/thumb/lk_2d89af5e07b8.jpg' | grep -iE 'cache-control|cf-cache-status'`，
  第二次请求应看到 `cf-cache-status: HIT`（边缘缓存）而不是 `DYNAMIC`。
- 新增/替换图库条目后（`scripts/harvest_sticker_library.py` 重建图库），重新跑一次预热命令即可。

## 端口约定

| 端口 | 用途 | 数据库 |
|---|---|---|
| 8787 | **公网生产**，隧道只连这个 | `.data/paopao.db`（真实用户数据） |
| 8788 | 本地开发（`pnpm dev` / `pnpm lan`） | `.data/dev.db`（测试数据） |

公网实例读的是 `dist-release/`，只有 `scripts/deploy.sh` 会更新它；
`pnpm dev` 里的 `build --watch` 只写 `dist/`，改到一半的前端不会漏到线上。

`pnpm dev:api` 和 `pnpm lan` 已经改到 8788，不会再把公网那份顶掉。
**注意：8788 是另一份库，本地看不到公网的真实聊天记录**；想看真实数据直接开
https://paopao0515.com。

## 日志

| 文件 | 内容 |
|---|---|
| `logs/supervisor.log` | 守护进程拉起/重启记录、健康检查、每 5 分钟一条心跳 |
| `logs/server.log` | API 启动、数据库路径 |
| `logs/tunnel.log` | 隧道连接、注册的节点（应该一直是 `protocol=http2`） |

## 自动恢复（看门狗）

`scripts/paopao-supervisor.sh` 除了「进程还在不在」，还检查这几种情况：

| 检查 | 判定 | 处理 |
|---|---|---|
| API | `/api/version` 连续 6 次（约 30 秒）不是 200 | 重启 API |
| 隧道 | `/ready` 的 `readyConnections` 连续 3 次为 0（新实例先给 45~180 秒宽限） | TERM / `kill -9` 掉 cloudflared 后重新拉起 |
| 网络出口 | 默认网卡 / 网关 / 本机 IP 变化（且新出口连续两轮稳定） | 主动重启隧道换新连接 |
| 短命退出 | cloudflared 拉起不到 20 秒就退出（断网 / 本机 DNS 还没恢复） | 按 5→10→20→40→60 秒退避重试，避免每 5 秒空转一次 |

为什么要查「连接数」而不是只看进程：2026-11-11 20:58 实测 cloudflared 进程活着、
metrics 端口也在，但 4 条边缘连接全断了，之后 **10 分钟没有发起任何重连**，访客一直吃 1033；
旧版守护只做 `kill -0`，于是永远不会重启它 —— **进程活着 ≠ 隧道能用**。
手动 kill 后 5 秒隧道就恢复，说明重启有效，缺的只是自动判定。

日志里出现这些行，说明守护自己处理过（不需要人动手）：

```
[supervisor] 隧道连续 3 次没有可用连接（readyConnections=0），重启 cloudflared (pid=...)
[supervisor] 隧道 (pid=...) 5s 内没退出，kill -9
[supervisor] 网络出口切换：en0|192.168.31.1|192.168.31.22 → en0|172.20.10.1|172.20.10.3，主动重启隧道
[supervisor] 隧道已恢复（readyConnections>0）
[supervisor] 心跳 api=ok tunnel=ready net=en0|...｜累计重启 api=0 tunnel=1
```

2026-11-11 实测：`kill -STOP` 把 cloudflared 按住（模拟卡死）→ 约 40 秒自动恢复；
网络从 iPhone 热点切回家用 Wi-Fi → 守护 5 秒识别、13 秒内注册好 4 条新连接恢复公网。

## 会话签名密钥（APP_SECRET）

登录 token 和大文件下载短链都用 `APP_SECRET` 做 HMAC。源码里的默认值 `dev-only-change-me` 是公开的，
等于没有签名（知道它的人可以伪造任意账号，包括审核员的 token），所以公网实例**必须**配置：

- `scripts/paopao-server.sh` 首次启动会自动生成 64 字符随机串到 `.data/app-secret`（权限 600），
  之后每次启动复用；也可以显式 `export APP_SECRET=...` 覆盖；
- `server/src/index.ts` 在 `NODE_ENV=production` 下检测到缺省 / 默认 / 不足 32 字符的密钥会直接拒绝启动；
- 启动日志只打印指纹（`会话密钥  已配置（指纹 04a43751）`），不打印密钥本身，可以拿它核对密钥没被换掉；
- 不要把 `.data/app-secret` 发给别人 / 提交到仓库；`.data/` 已经在 `.gitignore` 里。

轮换（所有用户需要重新登录，旧 token 和未过期的下载短链会立即失效）：

```bash
rm -f .data/app-secret
kill "$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t)"   # supervisor 5 秒内拉起并生成新密钥
bash scripts/paopao-status.sh                    # 确认指纹已变、API 200
```

## 安全响应头与限流

- 所有响应带 `X-Frame-Options: DENY`、CSP `frame-ancestors 'none'; base-uri 'self'; form-action 'self'`、
  `Permissions-Policy`、HSTS、`X-Content-Type-Options: nosniff`、`Referrer-Policy`；
- 公网请求按 `cf-connecting-ip` 做 IP 维度限流（注册 40/小时、登录 120/10 分钟、密保相关、
  头像、大文件上传）；本机回环请求不参与；
- 完整防线与剩余风险（Cloudflare WAF / 演示账号 / 无短信验证码等）见 [SECURITY.md](SECURITY.md)。

## 错误码对照

| 现象 | 含义 | 处理 |
|---|---|---|
| **1033** Cloudflare Tunnel error | 隧道没有任何可用连接 | 新版守护会在 15~25 秒内自动重启 cloudflared，通常不用手动处理：先 `bash scripts/paopao-status.sh` 看 `readyConnections`（应为 4）和 `logs/supervisor.log` 有没有「隧道连续 3 次没有可用连接」；超过 1 分钟还没恢复再手动重启：`kill "$(lsof -nP -iTCP:20242 -sTCP:LISTEN -t)"`。若本机 `curl -m 5 https://www.cloudflare.com` 也超时/抖动，说明是本机 → 边缘链路的问题（见下面「大陆访问不稳定」） |
| **502** Bad gateway（Host: Error） | 隧道在，但 8787 拒绝连接 | API 挂了或正在重启；`curl 127.0.0.1:8787/api/version` 自测 |
| **521** Web server is down | 隧道在，源站主动拒绝 | 同上 |
| **524** 超时 | 源站 100 秒没响应 | 一般是接口卡死，查 `logs/server.log` |

## ECH（Encrypted ClientHello）

ECH 会把 TLS 握手里的 SNI（域名）也加密，中间设备只能看到 `cloudflare-ech.com`，
看不到真实域名。2026-11-12 核对：**Cloudflare Free 套餐默认开启**（官方文档
[ECH Protocol](https://developers.cloudflare.com/ssl/edge-certificates/ech/)：「ECH is enabled by default on Free zones」），
`paopao0515.com` 已经生效，不需要再开。

验证（本机直接查 HTTPS(65) 记录，看到 `ech="..."` 就是已开启）：

```bash
curl -sS -H 'accept: application/dns-json' \
  "https://dns.alidns.com/resolve?name=paopao0515.com&type=HTTPS"
```

后台位置（想确认或改）：Cloudflare Dashboard → 选中 `paopao0515.com` → **SSL/TLS → Edge Certificates** →
**Encrypted ClientHello (ECH)** 应为 **Enabled**。

**它治不了什么**（别指望靠它「彻底稳定」）：

- 只隐藏 SNI，不解决**跨境丢包 / 高延迟**。2026-11-11 晚实测本机 → Cloudflare 边缘丢包 25%、
  RTT 322~810ms，问题在线路本身，ECH 无能为力；
- 浏览器要支持且**能安全拿到 HTTPS 记录**才会用：Chrome / Edge 需要开启「安全 DNS (DoH)」，
  Safari 目前不支持。国内 DoH 常被阻断，所以 iPhone 用户基本用不上；
- 它还是 Beta 功能，Cloudflare 可能随时调整。

## 已知限制

### 1. 开机自启装不上（macOS TCC）

`scripts/launchd/` 和 `scripts/install-autostart.sh` 已经写好并试装过，但**装不上**：
项目在 `~/Downloads` 下，macOS 会拒绝 launchd 启动的进程读取这个目录
（日志里是 `Operation not permitted`）。两个 plist 现在留在 `~/Library/LaunchAgents`
但状态是 disabled，避免每 10 秒重试一次刷日志。

所以现在用 `paopao-supervisor.sh` 兜底：进程崩了 5 秒内拉起，API 卡死约 30 秒、
隧道掉线 / 网络切换约 15~30 秒自动重启（见「自动恢复（看门狗）」）。
但 **Mac 重启（或这个守护进程被杀）后要手动执行一次启动命令**。

两种彻底解法，任选其一：

- 把项目挪出受保护目录（推荐）：`mv ~/Downloads/愿景软件开发 ~/Paopao`，
  然后改 `.cfhome/config.yml` 里的 `credentials-file` 路径，再跑
  `bash scripts/install-autostart.sh`；
- 或者给 `/bin/bash` 开「完全磁盘访问权限」（系统设置 → 隐私与安全性），
  安全上不推荐。

### 2. 大陆访问 Cloudflare 免费版不稳定

实测从北京联通到本域名：TLS 握手经常卡 8–10 秒后失败，20 次里挂 4 次；
而同样走 Cloudflare 的 `cloudflare.com` 是 8/8 成功。说明不是域名解析或源站问题，
是**这条「大陆 → Cloudflare 免费节点」的链路本身**（免费版没有大陆机房）。

补充证据（2026-11-11 09:30 实测）：

- `http://paopao0515.com`（80 端口，8 次）：**8/8 成功** —— TCP 通、Cloudflare 能到源站；
- `https://paopao0515.com`（443，20 次）：**挂 4 次**，失败的全部卡在 TLS 握手 8–10 秒；
- 换 `www` 子域、换解析 IP（`104.21.36.234` / `172.67.200.206`）失败率差不多。

TCP 能通、只有 TLS 被打断，是典型的按 SNI 干扰。可以先在 Cloudflare 后台试
**SSL/TLS → Edge Certificates → Encrypted Client Hello (ECH)**，把 ClientHello 里的域名也加密，
开完用 `bash scripts/paopao-status.sh` 对比失败率有没有降。

想真正解决只有两条路：

- 香港/新加坡小 VPS 直接跑服务、DNS 指过去（不走 Cloudflare 代理），RTT 从 200ms+ 降到 40ms 左右；
- 国内服务器 + ICP 备案，接国内 CDN。

### 3. 隧道出口在洛杉矶

`logs/tunnel.log` 里的 `location=lax01` 说明隧道落在洛杉矶节点。
免费版无法指定区域，这是北京联通的选路结果。

### 4. 网络出口会来回切（Wi-Fi ↔ iPhone 热点）

这台 Mac 同时开着家里 Wi-Fi 和 iPhone 热点时，macOS 会在两条默认路由之间来回切，
每次切换都会把 cloudflared 到边缘的 4 条 TCP 连接一起带走。2026-11-11 20:39–21:08 的
三次 1033 就是这种切换造成的（`logs/tunnel.log` 里成片的
`connect: network is unreachable`、`lookup ... on [::1]:53: connection refused`）。

守护进程现在会主动重启隧道，但切换瞬间仍会有约 10~30 秒不可用。
**想彻底避免：只留一个网络**（不用热点就把 iPhone 个人热点关掉，或先断掉 Wi-Fi），
`bash scripts/paopao-status.sh` 里的「网络出口」一行可以确认当前实际走哪个网。

### 5. Mac 合盖/睡眠时站点一定离线，唤醒时还可能空转重启

2026-11-12 凌晨实测：Mac 合盖睡眠，访客整晚看到 1033；08:07–08:21 系统只在 DarkWake
的几十秒间隙短暂联网，cloudflared 因本机 DNS 还没恢复
（`lookup ... on [::1]:53: connection refused`）启动就秒退，守护每 5 秒重拉一次，
一晚上累计 **112 次**（`logs/supervisor.log`）。现在加了退避（5→60 秒），日志不再刷屏，
但**睡眠期间访客一定打不开** —— 这是「用笔记本当公网服务器」的硬限制。

缓解（二选一）：

- 插电时禁止休眠：`sudo pmset -c sleep 0`（只影响接电源的情况，电池供电仍会休眠）；
- 或者按下面第 6 条把入口搬到一直开机的机器上。

### 6. 想「彻底稳定」：不要把公网入口放在家用笔记本上

现状是「访客 → Cloudflare → 家里这台 Mac 的隧道」，三段都不稳：
大陆 → Cloudflare（被干扰/丢包）、Cloudflare → 家里（跨境、晚高峰丢包）、
家里这台 Mac（会睡眠、换 Wi-Fi、断电、DNS 抖动）。守护进程只能缩短故障时间，治不了根。
三条路：

| 方案 | 效果 | 成本 / 代价 |
|---|---|---|
| **香港/新加坡小 VPS（推荐）** | 源站 24 小时在线，只剩「用户 → Cloudflare → VPS」两段，延迟/丢包明显下降；Mac 关机也不影响 | 约 ¥30~60/月（轻量 2C2G）；把 `server/`、`dist-release/`、`.data/paopao.db` 迁过去，DNS 指过去（可继续挂 Cloudflare） |
| 国内服务器 + ICP 备案 | 国内用户最快，RTT 可到 40ms 内 | 备案 2~3 周、需实名；适合用户基本都在国内 |
| 继续用这台 Mac | 只能加固：插电不休眠（`sudo pmset -c sleep 0`）、尽量插网线、只留一个网络、把项目挪出 `~/Downloads` 以便开机自启（见「已知限制 1」） | 仍会因休眠/断网/搬家掉线 |

迁移工作量不大（服务端就是 Node + SQLite，没有外部依赖）。顺序建议：
先在 VPS 起只读副本验证 → 同步 `.data/paopao.db` → DNS 切过去 → 观察 24 小时 → 关掉隧道。
具体选型、实测延迟、逐条命令和 DNS 切换/回滚步骤见 [VPS_MIGRATION.md](VPS_MIGRATION.md)。
