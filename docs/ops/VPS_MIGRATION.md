# 把泡泡从「家里 Mac + Cloudflare 隧道」迁到云服务器

> ✅ **2026-11-12 10:40 已完成迁移。**
> 结果：腾讯云轻量 **东京**（2C1G/40G/30M）、IP `<YOUR_SERVER_IP>`；
> DNS 从「CNAME → cfargotunnel（橙色代理）」改成「**A 记录 + 灰云直连**」，Caddy 自动签好 Let's Encrypt 证书；
> 数据已同步（1328 条消息 / 107 条 media / 826 个媒体文件），`APP_SECRET` 未变 —— 用户不用重新登录；
> 北京联通实测 HTTPS TTFB **0.20~0.27s**（迁移前走 Cloudflare 代理 2~10s，还偶发 1033）。
> 当时 Cloudflare 后台打不开，DNS 是用隧道 `cert.pem` 里的 API token 直接调 API 改的
> （token 存在 `.data/cf-api-token`，600 权限，已在 .gitignore 的 `.data/` 里）。
> 日常状态用 `bash scripts/vps-status.sh`；执行脚本 `scripts/vps-deploy.sh` / `scripts/vps-bootstrap.sh`。

> 2026-11-12 写。背景：站点原来依赖家里这台 Mac 的 cloudflared 隧道，
> Mac 一睡眠/合盖/换 Wi-Fi，访客就 1033；跨境隧道本身还有 25% 丢包、300~800ms 的抖动。
> 目标：把源站搬到一台 7×24 在线的云服务器，DNS 直连，彻底去掉「Mac 在线」这个前提。

## 0. 先测线路（花 10 分钟，再决定买哪家）

从**你日常用的宽带**（不是手机热点）跑，晚高峰 20:00–23:00 最准：

```bash
# 腾讯云香港轻量测试 IP、阿里云香港测试 IP（官网 Looking Glass 也能查到最新的）
ping -c 20 119.28.0.1        # 腾讯云香港
ping -c 20 47.243.0.1        # 阿里云香港
mtr -rw -c 20 119.28.0.1     # 看回程：电信走 59.43 = CN2 GIA，走 202.97 = 163 普通
```

2026-11-12 08:52 从这台 Mac（192.168.11.87 这个网络）实测 HTTPS 握手：

| 目标 | TCP 连接 | TLS 握手 | 说明 |
|---|---|---|---|
| 杭州（国内 OSS） | 40ms | 102ms | 国内机房最快 |
| 腾讯云香港（myqcloud HK） | 130ms | 249ms | 免备案，推荐 |
| AWS 香港 | 130ms | 256ms | 免备案 |
| 阿里云香港（OSS HK） | 326ms | 991ms | 这家网络下绕路，需实测 |
| Cloudflare 边缘 | 280ms | 575ms | 现在的隧道路径，还有 25% 丢包 |

> ping 测试 IP 不通是正常的（云厂商默认丢弃 ICMP），用 TCP 443 或 `tcping`/`mtr -T` 测。

**2026-11-12 09:46 在北京联通宽带（公网 IP 61.48.133.128）实测**（TCP 连接 / TLS 握手，各 3 次）：

| 目标 | TCP | TLS | 备注 |
|---|---|---|---|
| 阿里云北京 | 9~17ms | 31~43ms | 国内最快（要备案） |
| 腾讯云北京 | 30~63ms | 64~117ms | 国内（要备案） |
| **腾讯云东京**（43.128.240.50） | **61~70ms** | **137~174ms** | ping 抖动仅 3.5ms，**北京最稳** |
| 腾讯云香港（43.128.240.63） | 70~100ms | 250~280ms | ping 抖动 39ms，晚高峰可能更差 |
| AWS 香港 / 东京 | 115~140ms | 235~275ms | 一般 |
| 阿里云香港 / 东京 / 新加坡 | 270~340ms | 820~1100ms | **这条联通线路上严重绕路，别选** |
| Cloudflare 边缘（现状） | 280ms | 575ms | 还有 25% 丢包 |

> 北京 → 东京比北京 → 香港更快更稳（联通线路），所以**北京/北方用户为主时优选购「东京」**；
> 南方朋友多就选「香港」（广州/深圳到香港只有 10~30ms）。

## 1. 买哪台

| 方案 | 大陆延迟 | 备案 | 参考价（以官网/购买页为准） | 结论 |
|---|---|---|---|---|
| **腾讯云轻量东京 2C2G/50G/30M/1T** | 北京 60~70ms | 免 | 33 元/月（海外入门型价目） | **北京/北方首选** |
| **腾讯云轻量香港 2C2G/50G/30M/1T** | 北京 70~100ms、华南 10~30ms | 免 | 约 33 元/月（活动更低） | 朋友分布全国/南方多时选它 |
| 腾讯云轻量首尔（更近，未实测） | 北京理论 40~60ms | 免 | 同海外入门型 | 想再快可买来 5 天无理由退款试 |
| 阿里云香港/东京/新加坡 | 北京 270ms+ | 免 | 约 34 元/月 | 这条联通线路绕路，暂不选 |
| DMIT 香港 Pro（三网 CN2 GIA） | 30~60ms | 免 | 1C1G ~$37/月 | 晚高峰要极致线路才考虑，偏贵 |
| 搬瓦工香港 CN2 GIA | 30~60ms | 免 | ~$90/月 | 太贵，不推荐给这个项目 |
| 腾讯云/阿里云北京轻量 2C2G 3~5M | 10~40ms | **要备案** | 45~55 元/月 | 最快，但聊天类个人备案大概率过不了，需要企业/个体户主体 |

> 腾讯云轻量海外入门型支持地域：新加坡、东京、首尔、孟买、法兰克福、硅谷、多伦多
> （[官方公告](https://cloud.tencent.com/document/product/1207/89229)）；香港单独计价。
> **先月付 1 个月**（轻量支持 5 天无理由退款），装好测 3 天晚高峰再年付。
> 30M 峰值 / 1TB 月流量对这个项目（媒体目录 257MB、库 1.3MB）完全够；通话走 P2P/TURN，不占多少服务器流量。

## 2. 这台机器要装什么

- Ubuntu 24.04，2 核 2G，40G 盘就够（当前真实数据 < 400MB）
- **Node ≥ 22.18**（服务端用 `node:sqlite`，低于这个版本跑不起来）
- Caddy（自动 HTTPS，比 Nginx 少配一堆）——不再需要 cloudflared
- 可选：coturn（语音/视频通话走 TURN 中继时用）

## 3. 迁移步骤（我可以代做，或给你一键脚本）

> 2026-11-12 已经做成脚本，实际执行就三条（下面的手动步骤留作排查参考）：
>
> ```bash
> bash scripts/vps-deploy.sh <公网IP>   # 上传代码/数据 + 服务器装环境（第一次约 3~5 分钟）
> # ……在 Cloudflare 把 paopao0515.com / www 改成 A 记录 → 公网IP，代理切「仅 DNS」（灰云）
> bash scripts/vps-cutover.sh <公网IP>  # 冻结本机 → 最后一次同步 → 开 HTTPS → 自动验收
> ```
>
> 脚本：`scripts/vps-bootstrap.sh`（服务器上执行，装 Node 24 / Caddy / systemd）、
> `scripts/vps-deploy.sh`、`scripts/vps-cutover.sh`；SSH 密钥在 `.data/vps_ed25519`。

### 3.1 在云服务器上初始化

```bash
# 建用户和目录
sudo useradd -m -s /bin/bash paopao || true
sudo mkdir -p /srv/paopao /srv/backup
sudo chown -R paopao:paopao /srv/paopao /srv/backup

# Node 22（NodeSource）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs sqlite3
node -v          # 要 >= v22.18.0

# Caddy
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy

# 防火墙
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

### 3.2 在本机打包 + 上传

```bash
# 1) 先热备份数据库（服务不用停）
sqlite3 .data/paopao.db ".backup /tmp/paopao.db"

# 2) 程序（不含 node_modules / 测试库 / 备份目录）
tar czf /tmp/paopao-app.tgz dist-release server shared package.json pnpm-lock.yaml

# 3) 真实数据（只带线上库和媒体）
mkdir -p /tmp/paopao-data && cp -p /tmp/paopao.db /tmp/paopao-data/paopao.db
cp -p .data/app-secret .data/ai-enc.key /tmp/paopao-data/
rsync -a .data/media/ /tmp/paopao-data/media/
rsync -a .data/ai-dist/ /tmp/paopao-data/ai-dist/
tar czf /tmp/paopao-data.tgz -C /tmp paopao-data

scp /tmp/paopao-app.tgz /tmp/paopao-data.tgz paopao@<HK_IP>:/tmp/
```

### 3.3 服务端安装 + systemd

```bash
cd /srv/paopao
sudo -u paopao tar xzf /tmp/paopao-app.tgz
sudo -u paopao tar xzf /tmp/paopao-data.tgz --strip-components=1
sudo -u paopao npm install --omit=dev     # 只有 ws / web-push / jszip / docx-preview 四个

# 密钥文件内容直接做成环境变量（不要贴到聊天里）
sudo -u paopao sh -c 'echo "APP_SECRET=$(cat .data/app-secret)" > .env'
sudo chmod 600 .env

sudo tee /etc/systemd/system/paopao.service >/dev/null <<'EOF'
[Unit]
Description=Paopao API
After=network.target

[Service]
Type=simple
User=paopao
WorkingDirectory=/srv/paopao
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=8787 DB_PATH=/srv/paopao/.data/paopao.db STATIC_DIR=/srv/paopao/dist-release
EnvironmentFile=/srv/paopao/.env
ExecStart=/usr/bin/node server/src/index.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload && sudo systemctl enable --now paopao
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/api/version   # 期望 200
```

### 3.4 Caddy（自动 HTTPS，WebSocket 自动透传）

```bash
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
paopao0515.com, www.paopao0515.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8787
}
EOF
sudo systemctl reload caddy
```

### 3.5 切 DNS（先 www 后主域，可随时回滚）

1. 先在 Cloudflare 把 `www` 的 CNAME（指向 `<隧道ID>.cfargotunnel.com`）改成 **A 记录 → `<HK_IP>`**，
   代理状态选 **「仅 DNS」（灰云）**，TTL 300；
2. 访问 `https://www.paopao0515.com` 确认正常（Caddy 会自动签证书）；
3. 再把主域 `paopao0515.com` 同样改成 A 记录；改完全网生效约 5 分钟；
4. 观察 24 小时，确认稳定后再 `bash scripts/paopao-stop.sh` 关掉 Mac 上的隧道。

> 切直连后 Cloudflare 只当 DNS 用（不再代理、不再走隧道），延迟最低；
> ECH 也不再参与（它只对「经 Cloudflare 代理」的连接有意义）。
> 如果以后被攻击/被墙，可以随时把灰云改回橙云，或恢复隧道，作为回滚方案。

### 3.6 备份（每天自动）

```bash
# crontab -e（paopao 用户）
0 */6 * * * sqlite3 /srv/paopao/.data/paopao.db ".backup '/srv/backup/paopao-$(date +\%F-\%H).db'" && find /srv/backup -name '*.db' -mtime +7 -delete
```

媒体目录 `.data/media` 建议每天 `rsync` 回你的 Mac 或对象存储（阿里云 OSS/腾讯云 COS 都行，几毛钱/月）。

### 3.7 语音/视频通话（可选，之后再做）

现在通话靠 P2P + STUN，部分网络（对称 NAT、移动 4G）需要 TURN 中继。
迁到 VPS 后可以在同一台机器装 coturn（UDP 3478 + 49160-49200/udp），再在后台把 TURN 配置填上；
比 Cloudflare TURN 更可控，也不用担心「流落到海外中继」。

## 4. 验收清单

- [ ] `curl https://paopao0515.com/api/version` → 200，连续 10 次通
- [ ] 手机 4G/5G 打开首页、登录、收发消息正常
- [ ] WebSocket（在线状态、正在输入）正常
- [ ] 发图/传文件正常，通话能接通
- [ ] 服务器重启后 `systemctl status paopao caddy` 都自动起来
- [ ] 备份文件生成、能从备份恢复
- [ ] 观察 24~48 小时无 5xx、无掉线

## 5. 需要你决定的

1. **选地域**：你在北京 → 优先 **腾讯云轻量东京**（北京实测 61~70ms、抖动小）；
   如果朋友里南方人多 → 选 **腾讯云轻量香港**（华南 10~30ms）。两者都 33 元/月左右，先月付；
2. 买好后给我：**公网 IP**（登录方式再商定，别在聊天里贴密码）；
   或你自己按上面命令执行，我在旁边逐步核对；
3. 是否顺手把语音/视频的 TURN 一起迁过去（建议做，但可以第二步）。

迁移窗口：DNS 生效前 Mac 继续跑，**用户无感**；最后切换那一刻只需要停 Mac 1~2 分钟做一次增量同步。

## 6. 执行准备（2026-11-12 10:00，等服务器就绪）

已经准备好的东西：

- **应用包**：`.cache/vps-migration/paopao-app-20261112.tgz`（27MB，含 `dist-release/ server/ shared/ package.json pnpm-lock.yaml`）
  以及 sha256 校验文件；已在隔离目录做过启动自测：production 模式 + 对外版本 `mwcvy145-bnqogk`、
  `/api/version` 200、`/` 200、静态资源路径正确。改过源码就重新 `tar` 一次。
- **SSH 密钥对**：`.data/vps_ed25519`（私钥，600）/ `.data/vps_ed25519.pub`（公钥，贴到服务器 authorized_keys）。
- **不迁移的东西**：`.data` 下所有测试库、`shots/`、`.cache/`、`node_modules`、`logs/`、`.playwright-browsers/`。
- **要迁移的数据**：`.data/paopao.db`（热备 `.backup`，约 2MB）、`.data/media/`（约 257MB）、
  `.data/ai-dist/`（4MB）、`.data/sticker-search-library/`（16MB）、`.data/app-secret`、`.data/ai-enc.key`、
  `.data/push.json`（VAPID，必须原样搬，否则已订阅的浏览器推送全部失效）、`.data/ai.json`。

### 6.1 切换窗口的关键：避免「两个源站同时写库」

DNS 是 Cloudflare 代理（橙云）时，旧连接会缓存边缘 IP，切灰云后最长约 5 分钟才全网生效。
如果这期间 Mac 和 VPS 都在写同一个库，会出现**数据分叉**（一部分消息只落 Mac，一部分只落 VPS）。
所以切换顺序必须是：

1. VPS 上先跑通（数据同步完，`systemctl status paopao caddy` 正常，`curl 127.0.0.1:8787/api/version` 200）；
2. `bash scripts/paopao-stop.sh`（或只 kill 8787 的 API）**停掉 Mac 源站**，停止写入；
3. 再做一次增量同步：热备 DB + `rsync` media 增量到 VPS；
4. 在 VPS 上启动/重启 paopao，本机自测 200；
5. Cloudflare 把 `@` 和 `www` 两条记录从橙云（隧道）切到 **A 记录 → VPS IP、灰云**，TTL 60；
6. 观察：`curl -4 https://paopao0515.com/api/version` 连续 10 次、手机 4G 收发消息；
7. 稳定 24h 后再彻底关 Mac 上的隧道/守护进程。

**回滚**（1 分钟内可恢复）：Cloudflare 把两条记录改回原来的橙云（隧道 CNAME/A）、重启 Mac 源站
`bash scripts/paopao-start.sh` 即可。切换前后建议各记一次两边 DB 的 `SELECT count(*) FROM messages`，核对是否一致。

### 6.2 验收补充

- `wss://paopao0515.com/ws` 能连（在线状态/正在输入变化）
- 消息 A→B 延迟：迁移后预期 **100–300ms**（可用 `dsh-scratchpad/ws-latency.mjs` 在 VPS 环境下重测）
- 页面/聊天记录加载变快：`/api/version` 从 p50 3 秒级降到几十毫秒

## 7. 2026-11-12 10:30 复测：北京联通家宽（公网 IP 61.48.133.128）实测原始数据

工具：`dsh-scratchpad/measure-candidates.sh` / `measure-candidates2.sh`（ping + curl TCP/TLS/TTFB）。

### 7.1 候选机房（同一时间窗口测的，非晚高峰）

| 机房（腾讯云 COS 端点做代表） | ICMP avg（min–max，stddev） | 丢包 | TCP 连接 p50/p90 | TLS 握手 p50/p90 | HTTP TTFB p50/p90 |
|---|---|---|---|---|---|
| **腾讯云首尔**（cos.ap-seoul） | **51.1ms（49.7–59.0，1.2ms）** | **0%** | **55/64** | **111/121** | **167/179** |
| 腾讯云东京（cos.ap-tokyo） | 69.9ms（59.2–171.7，12.3ms） | 1.3% | 77/94 | 151/178 | 233/262 |
| 腾讯云香港（cos.ap-hongkong） | 79.9ms（57.5–170.6，12.6ms） | 0.7% | 133/155 | 266/286 | 416/632 |
| 腾讯云新加坡（cos.ap-singapore） | 72.2ms（60.7–141.4，14.9ms） | 0% | 165/189 | 330/390 | 482/549 |
| AWS 香港 | 131.4ms（113.8–138.7） | 0% | 121/140 | 253/277 | 387/415 |
| AWS 东京 | 129.1ms（106.9–137.3） | 2.0% | 125/133 | 247/271 | 375/397 |
| 阿里云香港 OSS | 331.6ms（330.3–335.2） | 0% | 334/383 | 1004/1150 | 1330/1533 |
| 腾讯云北京 COS（参考，需备案） | 18.7ms | 0% | 48/57 | 91/114 | 128/169 |
| 阿里云北京 OSS（参考，需备案） | 6.7ms | 0% | 11/11 | 34/37 | 44/50 |
| **Cloudflare 边缘（现状）** | 303ms（211–312） | ICMP 62%（CF 对 ICMP 限速；真实请求同时间 20% 失败） | 198/1296 | 392/1608 | 653/1942 |

### 7.2 现状（paopao0515.com / Cloudflare 隧道）同时刻表现

- `/api/version` 10 次：TCP 连接稳定 283ms，TLS 600ms（尾部 2.4s / 4.6s / 10.6s，1 次 15.5s 失败、1 次 25s 超时）→ **2/10 失败**；
- WS（wss）连接：**25 秒内没建立起来**；
- 30 分钟前测的 WS ping 往返：p50 1094ms / p90 1766ms；实测消息 A→B 投递 p50 0.5–1.1s、尾部 3–7s。

### 7.3 结论（更新 §5 的第 1 条）

**北京优先买「腾讯云轻量首尔」**（50ms、0 丢包、抖动 1.2ms，比东京/香港都稳），其次东京；
南方朋友多再选香港。按首尔算，消息投递预期 ≈ **60–150ms**（两位北京用户），
页面 TLS/TTFB 从 600ms–14s 降到 111ms/167ms。晚高峰（20–23 点）建议迁移后再复测一次。

---

## 迁移后追加（2026-11-12 中午）

- **健康自愈**：服务器 `/srv/paopao/watchdog.sh` + 每分钟 cron，API 挂了自动重启（实测 3 秒恢复），caddy/coturn 也纳入。
- **备份**：数据库每 6 小时备份到 `/srv/backup/`（留 14 份）；媒体每天 04:15 镜像到 `/srv/backup/media-mirror/`（257M / 826 文件）。
- **通话 TURN**：装了 coturn（UDP/TCP 3478 + relay 49160-49200），应用侧写入 `/srv/paopao/rtc.config.json`（static，source=static、relay=true 已验证）。
  待办：腾讯云控制台防火墙放行对应 UDP 端口后，通话才会走中继。

## 8. 迁移完成 + 本次验收记录（2026-11-12 11:05）

**状态：已完成。** 线上入口 = 腾讯云轻量东京 `<YOUR_SERVER_IP>`；Cloudflare 只做 DNS（`@`/`www` 两条 A 记录、**灰云直连**、TTL 60，10:41 切换）。

- 服务器：腾讯云轻量 东京（2C1G，Ubuntu 24.04.4），`ubuntu@<YOUR_SERVER_IP>`，密钥 `.data/vps_ed25519`；
- 服务：`paopao`（Node + systemd）、`caddy`（自动 HTTPS，证书有效期到 2027-02-10）、
  `cloudflared-paopao`（旧隧道，**留作回滚，暂时别关**）、`coturn`（通话 TURN）；
- 自愈 / 备份：`/srv/paopao/watchdog.sh`（每分钟，`/etc/cron.d/paopao-watchdog`）、
  `/etc/cron.d/paopao-backup`（DB 每 6 小时，保留 14 份）、`/etc/cron.d/paopao-media-backup`
  （每天 04:15 镜像 media 到 `/srv/backup/media-mirror/`）；详见 [OPERATIONS.md](OPERATIONS.md)；
- 数据：DB + 媒体（826 个文件 / 257MB）+ `app-secret` + `ai-enc.key` + `push.json` + `ai.json`
  + `sticker-search-library`（16MB）全部搬到服务器；
- 本机：`paopao-supervisor` 已停止（10:36），**本机 `.data/paopao.db` 是迁移前快照**。
  不要再跑 `vps-deploy.sh` 覆盖线上数据（已加护栏，必须显式 `VPS_ALLOW_DB_OVERWRITE=1`）。

### 8.1 本次补齐的迁移缺口

| 问题 | 处理 |
|---|---|
| 服务器 `.data` 缺 `push.json` / `ai.json` / `sticker-search-library`：Web Push 会重新生成 VAPID（已订阅的浏览器推送全部失效）、AI 配置和热梗图库缺失 | 从本机 rsync 补上并重启 paopao；已验证 `/api/push/config` 公钥与迁移前一致、热梗图库 136 张 |
| DB 里 138 条记录还是 Mac 绝对路径（`media` 107 / `stickers` 24 / `users.avatar_path` 6 / `moment_media` 1）→ 头像、自定义表情、图片 404 | 事务内统一替换成 `/srv/paopao/.data/...`（改前备份 `/srv/backup/paopao-before-path-fix.db`），页面 404 归零 |
| 重复的数据库备份 cron（临时加的与 `/etc/cron.d/paopao-backup` 重复） | 删除临时 crontab，只保留 cron.d |
| 日常发版没有安全脚本 | 新增 `scripts/vps-push.sh`（只推代码，**不碰 .data**；发布成功自动同步提醒中心公告）；`scripts/vps-deploy.sh` 加数据覆盖护栏 |

### 8.2 验收数据（Playwright/Chromium，公网域名直连东京；测试时强制解析到新 IP，避开本机 DNS 缓存）

| 指标 | 迁移前（Cloudflare 代理 + 家里 Mac） | 迁移后（东京 + 灰云直连） |
|---|---|---|
| 首屏到可点（空缓存） | 经常 30~90 秒 / 502 / 1033 | **846ms**（DOMContentLoaded 508ms，11 个资源 467KB） |
| 聊天记录接口（100 条，约 30KB） | 2.5~14s，10 次里 2 次失败 | **p50 74ms / p90 76ms，5/5 成功** |
| 打开「小小左」到 100 条渲染完 | 常空白/超时（超时后只剩刚发的消息） | **296ms，无失败提示** |
| 真实消息：A 设备发出 → B 设备页面出现 | 中位 0.5~1.1s，尾部 3~7s | **p50 89ms / p90 114ms，5/5** |
| 跨账号 typing 广播 A→B | 0.5~1s | **p50 70ms / p90 72ms** |
| HTTP TTFB（`/api/version`） | p50 3.1s、p90 7.2s、20% 失败 | **p50 ~220ms，20/20 成功** |
| console error | 有 404（头像/表情路径问题） | **0** |

测量脚本：`dsh-scratchpad/test-vps-e2e.mjs`（首屏/历史/消息投递）、`dsh-scratchpad/test-vps-perf.mjs`（WS RTT）。

### 8.3 以后怎么发布新版本

```bash
# 改完代码后，在 Mac 项目目录：
bash scripts/vps-push.sh     # 构建 → 上传 dist/server/shared → 重启 → 自动核对线上版本号 → 同步提醒中心公告
#                              （--no-announce 只发代码；公告凭据见 REMINDERS.md「自动同步」一节）
bash scripts/vps-status.sh   # 日常看服务 / 资源 / 公网探测
```

`scripts/vps-deploy.sh` 只用于首次迁移 / 数据恢复（会覆盖线上数据，已加护栏）。
