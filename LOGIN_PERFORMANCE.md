# 登录速度优化

> 2026-11-11。目标：从搜索结果点进来的第一次访问，在手机弱网下不要长时间白屏 / 转圈。
> 主要改动在 `app/src/Root.tsx`、`app/index.html`、`scripts/build.mjs`、`server/src/http.ts`、`server/src/password.ts`。

## 优化前后

用 `scripts/bench-login.mjs` 模拟手机网络 + 4 倍 CPU 降速（缓存关闭、冷启动）：

| 场景 | 首屏 FCP | 登录页可交互 | 首屏下载 |
|---|---|---|---|
| 优化前 · Slow 4G（1.6Mbps / 150ms） | 5.14s | 5.16s | 899KB |
| 优化后 · Slow 4G | **0.82s** | **1.35s** | **118KB** |
| 优化前 · Fast 3G（1Mbps / 300ms） | 8.18s | 8.20s | 899KB |
| 优化后 · Fast 3G | **1.38s** | **2.17s** | **118KB** |
| 优化前 · 本机 | 120ms | 117ms | 899KB |
| 优化后 · 本机 | **36ms** | **102ms** | 118KB（不含后台预取） |

点演示账号「进入泡泡」到聊天界面出现（登录页对普通访客已不展示演示账号卡片，基准脚本在自动化浏览器里仍点得到；`?demo=1` 是内部演示开关）：停留 2.5 秒让后台预取完成后，
Slow 4G 约 0.9s（优化前 0.89s）、Fast 3G 约 1.0s（优化前 1.0s）；
如果打开页面后立刻点，Slow 4G 约 1.4s、Fast 3G 约 2.0s（要现场下载聊天主包）。
登录页首屏下载量少 7.6 倍，是这次最大的收益。

## 做了什么

### 1. 静态资源预压缩（收益最大）

原来 `app.js` 约 600KB、`app.css` 约 260KB，服务端直接明文发送，手机下完要很久。

- `scripts/build.mjs` 构建时同时写出 `.br`（Brotli）和 `.gz`（Gzip），只有确实变小才保留。
- `server/src/http.ts` 读取 `Accept-Encoding`，浏览器支持就发 Brotli，否则 Gzip；带 `Vary: Accept-Encoding`，
  不会把压缩版缓存错发给不支持的客户端。
- 优先读构建产物；watch 重建后预压缩文件过期，会在运行期压缩一次并缓存，绝不发旧内容。
- `?v=` / `chunk-<hash>` 的 `immutable` 长缓存保持不变；`index.html` 仍然 `no-store`，部署后能立刻拿到新版本号。

效果：首屏字节从 899KB 降到 118KB。

### 2. 登录页和聊天主包拆开

原来 `main.tsx` 直接 `import App`，浏览器为了显示一个登录框，也要先下载整个聊天应用
（聊天、朋友圈、附近、文件预览……）。现在：

- `app/src/Root.tsx` 只带登录页需要的 React + 表单 + 图标；
- 聊天主包用动态 `import("./App")`，登录成功后才加载；
- 登录页 `load` 之后（或用户第一次点输入框 / 按 Tab）在后台预取主包，真正点「进入泡泡」时基本已经就绪；
- 主包加载失败（断网、部署刚好换包）会显示「重新加载」，不会永远停在启动页。

首屏需要下载的 JS（入口 + 共享 chunk）从约 640KB 降到约 265KB（Brotli 后约 70KB），
聊天主包（约 480KB，Brotli 后约 108KB）改成登录后才加载。

### 3. 首屏启动画面

`app/index.html` 内联了一个很轻的「泡泡 · 正在打开…」启动画面和深浅色判断：

- CSS/JS 还没到时不再是一片白色；
- 深色模式在页面渲染前就套用，不闪白；
- React 挂载后自动替换，不需要额外资源。

![登录页启动画面（浅色）](shots/login-perf-splash.png)
![登录页启动画面（深色）](shots/login-perf-splash-dark.png)

### 4. 登录密码哈希不再阻塞事件循环

`scrypt` 单次约 40ms。原来的 `scryptSync` 在主线程里算，几个人同时登录就会把
静态资源请求、其他人的接口一起卡住。现在登录、注册、重置密码、改密码都走异步
`scrypt`（libuv 线程池），Node 主线程继续服务其他请求。

实测 12 个密码登录并发：最慢 131ms；同时下载 `app.js` 的请求稳定在 19ms。

## 怎么验证

```bash
pnpm build
pnpm start                  # 或 pnpm dev
pnpm bench:login            # 另开终端；需要已安装 Playwright 浏览器
```

没有装在默认缓存目录时：

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/bench-login.mjs
```

也可以直接看响应头：`curl -H 'Accept-Encoding: br' -I 'http://127.0.0.1:8787/assets/app.js'`，
应当看到 `Content-Encoding: br` 和 `Vary: Origin, Accept-Encoding`。

## 注意

- 服务端代码有改动（压缩、异步哈希），部署后需要重启进程；只替换 `dist/` 不够。
- 浏览器缓存了旧 `app.js` 的访客不受影响：URL 带 `?v=`，新构建会换新地址。
- 如果以后给登录页再加首屏依赖，尽量放进 `Root.tsx` 这条入口，不要把聊天功能重新静态 import 进来。

---

# 第二轮：首访再加速（2026-11-11 15:20，公网实测）

> 背景：第一轮之后应用又长大了一轮 —— `app.css` 变成 720KB 原始 / 88KB br（登录页只用到 4.8%），
> 聊天主包 884KB / 185KB br；加上部署频繁，线上首访实测要 **4.1–4.6s** 才能点登录框，
> 同一浏览器第二次进只要 0.85–1.8s。这一轮只动「首访关键路径」，不改业务逻辑。

## 改了什么

| # | 改动 | 文件 |
|---|---|---|
| 1 | **`app.css` 改成非阻塞加载**：`preload` + `media="print" onload="this.media='all'"`，`noscript` 兜底。原来它是 render-blocking，把内联启动画面的首屏绘制也一起卡住（FCP ≈ CSS 下载完） | `scripts/build.mjs` |
| 2 | **入口 chunk 加 `modulepreload`**：构建时解析 `app.js` 的静态 import 写进 HTML，4 个共享 chunk 与 app.js 并行下载，不再多等一个跨洋 RTT | `scripts/build.mjs` |
| 3 | **HTML 可被 CDN 缓存**：`Cache-Control` 从 `no-store` 改为 `public, max-age=0, s-maxage=30, stale-while-revalidate=60`；浏览器端仍每次校验。未配 Cache Rule 时行为与原来一致 | `server/src/http.ts` |
| 4 | **静态资源 ETag / Last-Modified + 304**；图标和 manifest 缓存 1 天 | `server/src/http.ts` |
| 5 | **缺失的 hashed 资源返回 404**，不再回退 `index.html`（否则部署换 hash 后旧页面拿到 HTML 当 ES module 执行失败，卡在「主界面加载失败」） | `server/src/http.ts` |
| 6 | **部署保留上一版资源 + 保留 mtime**：不再 `rm -rf dist-release`，改 `cp -Rp` 原地覆盖 + 清 24h 前的旧文件。顺带修了 `cp -R` 破坏 `.br` mtime、服务端误判过期后运行期重压变大（app.js 62.0KB → 57.4KB） | `scripts/deploy.sh` |
| 7 | **favicon 瘦身**：首访 21KB 的 `icon-192` 换成 1.8KB 的 `favicon-32`；192/512 只留给 manifest 安装用 | `app/index.html`、`app/public/icons/` |

## 公网实测（iPhone 模拟、缓存关闭，与本机同一条出口，2026-11-11 15:07–15:24）

| 场景 | HTML TTFB | 首屏 FCP | 登录框可点 | 首访下载 |
|---|---|---|---|---|
| 改前 · 公网首访 | 1.9–2.4s | 2.8–3.5s | 4.1–4.6s | 367–393KB |
| **改后 · 公网首访** | 1.0–1.8s* | **1.1–2.3s** | **2.6–3.5s** | 364KB |
| 改前 · 公网复访（热缓存） | 0.46–0.8s | 0.74s | 0.85–1.8s | ≈0.7KB |
| **改后 · 公网复访** | 0.52–0.81s | **0.52s** | **0.56–0.86s** | 0 |

\* TTFB 受跨境链路抖动影响很大（同一时段采样 0.93–5.57s），单看它不能直接比较。
更稳的结构性收益：**FCP 比 TTFB 只晚 0.04–0.13s**（改前要晚 0.87–1.11s，因为被 CSS 卡住）；
登录框可点比 TTFB 晚 1.67–1.76s（改前 2.2s+，请求瀑布少一跳）；首访 JS 少 4.6KB、favicon 少 19KB。

## 还需要在 Cloudflare 后台点三下（免费，收益最大）

1. **Caching → Cache Rules → Create rule**
   表达式 `(http.request.uri.path eq "/") or (http.request.uri.path eq "/index.html")`，
   Cache eligibility = **Eligible for cache**，
   Edge TTL = **Ignore cache-control header and use this TTL = 30 seconds**。
   → `/` 会从 `cf-cache-status: DYNAMIC` 变 `HIT`，HTML TTFB 预计降到 0.3–0.8s。
2. **Caching → Tiered Cache → Smart**：部署后各边缘 colo 冷缓存时只让上层回源一次。
3. **Speed → Optimization 关 Web Analytics / Speed Brain；Security → Bots 关 Bot Fight Mode**
   （现在每个首访都会被注入 challenge 脚本，还有一个在中国基本连不上的 beacon 请求）。
   顺手开 **SSL/TLS → Edge Certificates → 0-RTT**（回访 TLS 少一个 RTT）。

## 怎么验证

```bash
# 1) FCP / 瀑布：本机跑脚本（真实公网 + 冷缓存）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node dsh-scratchpad/perf-first-visit.mjs
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node dsh-scratchpad/perf-warm.mjs          # 首访 vs 复访对比

# 2) 头部：HTML 应带 s-maxage，资源带 ETag/immutable
curl -s -D - -o /dev/null https://paopao0515.com/ | grep -iE 'cache-control|etag|cf-cache-status'
curl -s -D - -o /dev/null https://paopao0515.com/assets/app.js | grep -iE 'content-length|etag'

# 3) 部署后旧页面不再 404→HTML：随机旧 chunk 应 404，旧版本 chunk 应 200
curl -s -o /dev/null -w '%{http_code}\n' https://paopao0515.com/assets/chunk-DOESNOTEXIST.js

# 4) 本地回归
pnpm test
```

> 下一步（可选，收益递减）：拆 / 内联登录关键 CSS（app.css 720KB → 约 366KB；登录页只用到 4.8%）、
> 首访不自动预取 185KB 聊天主包、把 `BUILD_ID` 从主包抽出去（老用户部署后不用重下主包）。
> 真正的根因仍是「中国家宽源站 + Cloudflare 免费版无大陆节点」，迁香港/新加坡 VPS 或国内备案 + CDN 才算根治。

---

# 第三轮：内联登录关键 CSS + 延后完整样式（2026-11-11 16:10 上线）

> 第二轮之后，首访的第一个资源仍然是 88KB br 的 `app.css`（登录页只用到其中 4.8%）。
> 它和登录页需要的那 90KB br JS 抢同一条跨境带宽：登录框出现时首屏实际传输 **176KB**。

## 改了什么

| # | 改动 | 文件 |
|---|---|---|
| 1 | **抽出登录关键 CSS**：`scripts/extract-critical-css.mjs` 用 Playwright + CDP CSS coverage，遍历「手机/桌面 × 浅色/深色 × 登录/注册/忘记密码/验证码登录」全部界面状态，把命中的规则（含外层 `@media`）按原顺序抽成 `app/src/critical-login.css`。当前 **41KB 原始 / 2.6%**（2026-11-12 登录页换 logo 头图后重新抽取；抽取时按真实访客界面取，不把只有内部演示才出现的演示账号区块算进首屏） | `scripts/extract-critical-css.mjs`、`app/src/critical-login.css` |
| 2 | **关键 CSS 内联进 HTML，完整 app.css 延后到 load 之后才下载**（内联脚本注入，`noscript` 兜底；用户先点输入框/演示账号会提前触发）。首屏不再请求 88KB br 样式，也不再和 JS 抢带宽 | `scripts/build.mjs`、`app/index.html` |
| 3 | **聊天主包的静态依赖 chunk 提前 modulepreload（低优先级）**：登录→聊天少一跳 RTT | `scripts/build.mjs` |
| 4 | 重新生成关键 CSS 的命令：`pnpm perf:critical-css`（改完登录页样式 / app.css 后跑一次） | `package.json` |

## 验证

- **计算样式 A/B**：屏蔽 `app.css`（只剩内联关键 CSS）后，手机/桌面 × 浅色/深色下登录页关键元素的计算样式与完整样式**完全一致**，无 console 错误；
- **本地慢网**（100KB/s、400ms RTT、4x CPU）登录→聊天：聊天界面挂载时 `app.css` 已生效，无无样式闪烁；
- **生产**：登录页 / 登录后聊天页截图正常，无报错。

## 公网实测（同一台 Mac、冷缓存、真实网络）

| 指标 | 第二轮 | 第三轮 |
|---|---|---|
| 登录框出现时首屏传输 | 176KB | **88–94KB（-48%）** |
| 登录框 − TTFB（中位，n=3→7） | 2.6s | **1.9s** |
| 登录框可点（样本区间） | 3.9–6.6s | 2.4–4.6s |
| 首屏是否请求 app.css | 是（与 JS 抢带宽） | **否**（load 后后台加载） |

> TTFB 跨境抖动很大（同批样本 1.2–4.6s），绝对值看中位；相对指标「登录框 − TTFB」更稳。
> 代价：HTML br 从 2.6KB 涨到 9.9KB（内联关键 CSS），回访多下约 7KB；换来首访关键路径少 80KB br。
> 注意：**app.css / 登录页样式改了要重新跑 `pnpm perf:critical-css`**，否则登录页在完整样式到达前可能少几条新样式（只影响这一小段时间，不会坏功能）。

## 2026-11-12 登录页换 logo 头图后的复测

登录页撤掉「演示账号 · 一键进入」、改成泡泡的 logo 头图（见 [BUGFIXES.md](BUGFIXES.md) 同日条目），
首屏关键 CSS 重新抽取为 **41KB 原始**（HTML br 从 9.9KB 涨到约 10.8KB），
桌面/手机结构基本不变，演示账号卡片对普通访客不再渲染：

| 场景（`scripts/bench-login.mjs`，390×844、4× CPU） | 首屏 FCP | 登录页可交互 | 首屏下载 |
|---|---|---|---|
| Slow 4G | 404ms | 1.45s | 97KB |
| Slow 4G（停留 2.5s 让后台预取） | 452ms | 1.50s | 97KB |
| Fast 3G | 620ms | 2.34s | 97KB |
| Fast 3G（停留 2.5s） | 520ms | 1.83s | 97KB |
| 本机 | 20ms | 69ms | 285KB（未模拟弱网，不受限速） |

> 基准脚本在自动化浏览器里运行，登录页会显示演示账号卡片（回归兼容）；真实访客没有这块，
> 首屏字节只会更少。改登录页样式后仍要重新跑 `pnpm perf:critical-css`。
