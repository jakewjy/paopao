# 表情搜索加载慢：根因、修复与验证（2026-11-12）

> 用户反馈：「我搜索表情包时，加载特别慢，寻找这个bug，然后修复它」。
> 本文记录复现数据、根因链、修复内容、修复前后对比和验证命令。
> 相关：[OPERATIONS.md](OPERATIONS.md)（边缘缓存预热）、[VPS_MIGRATION.md](VPS_MIGRATION.md)（根治链路问题）。

## 1. 症状与复现

在公网 `https://paopao0515.com` 上走一遍「聊天 → 表情面板 → 搜索」：

| 观察点 | 修复前（2026-11-12 09:30 实测） |
|---|---|
| 整页首次加载 | 31s 才出现聊天界面（跨洋隧道 TTFB 1.4–16s） |
| 点「搜索」tab → 出现结果格 | **6.6s**（`/api/sticker-search` 一次请求 6.1s） |
| 24 张缩略图全部出图 | **>30s**，30 秒时只加载出 21/24 |
| 再点一个热梗 chip / 重开面板 / 重搜同一个词 | 每次都要再等一次 `/api/sticker-search`（6s 起） |

而在本机 `127.0.0.1:8787` 上做同样的事：搜索接口 **2–600ms**、缩略图 **3–15ms**、整个面板 308ms。
**所以不是服务端算得慢，是「请求要跨境走多少次」被这个功能放大了。**

## 2. 根因（两层叠加）

### 2.1 链路层：公网每个请求都要跨境

架构是「中国家庭宽带 → Cloudflare LAX 边缘 → cloudflared 隧道 → 本机 8787」。
同一时段实测：本机到 Cloudflare 直连下载 233KB/s、上传 486KB/s，但经隧道到源站
单次请求 TTFB 1.4–6s（坏的时候 8–16s，偶发超时）。这是既有的跨境链路问题，
彻底解决需要 [VPS_MIGRATION.md](VPS_MIGRATION.md) 里的香港/新加坡源站；但**功能层可以不再依赖
「每次搜索都跨境」**。

### 2.2 功能层：表情搜索是这个链路的「最坏乘数」

1. **打开搜索 tab 必须先等一次搜索接口**才能渲染任何结果：即使只是展示 24 张
   固定不变的热梗精选图（本地静态图库），也要先跨境一次。
2. **24 张缩略图各自成一个请求**，而且缩略图 URL 是 `/api/sticker-search/thumb/<id>`
   （没有扩展名）。Cloudflare 免费版默认只按「静态扩展名」（.jpg/.png/.css…）缓存，
   所以每张图都是 `cf-cache-status: DYNAMIC` → 每个用户、每次打开都要 24 次跨境回源。
   修复前实测响应头：

   ```
   cache-control: public, max-age=1800
   cf-cache-status: DYNAMIC        ← 边缘不缓存，每次都回源隧道
   ```

3. 前端没有结果缓存：关掉面板再开、重搜同一个词都要重新请求；即使服务端
   `/api/sticker-search` 有 10 分钟内存缓存，也省不掉那一次跨境往返。
4. 服务端在线搜索（图库没命中时）串行兜底 doutula → Bing，单次最坏 9s + 9s；
   已经有图库命中时也要等在线搜索结束才返回。

## 3. 修了什么

### 3.1 服务端

| 改动 | 文件 | 说明 |
|---|---|---|
| 缩略图 URL 统一带 `.jpg` 后缀 | `shared/stickerLibrarySearch.ts`、`server/src/stickerSearch.ts` | `/api/sticker-search/thumb/<id>.jpg`。带扩展名才能被 Cloudflare 免费版按默认规则缓存；路由同时兼容旧的无后缀 URL（老页面/缓存不会 404） |
| 缩略图长缓存 | `server/src/http.ts` | 图库图（`lk_`）`public, max-age=604800, immutable`；在线图 `public, max-age=86400`。实测从 `DYNAMIC` 变成 `HIT`（见 §4.3） |
| 图库索引接口 `GET /api/sticker-library?since=` | `server/src/http.ts`、`server/src/stickerLibrary.ts` | 下发 136 条「标题+关键词+热度」（不含本地路径），`fingerprint` 不变时只回 `changed:false`，客户端不用反复下载整份索引 |
| 同 query 并发去重 + 在线搜索预算 | `server/src/stickerSearch.ts` | 同一关键词并发搜索共享一个 Promise；图库已有命中时最多再等 3s 在线结果，纯在线最多等 8s（超时有图库图就返回图库，没有才 503） |
| 在线缩略图预取 | `server/src/stickerSearch.ts` | 在线结果返回后后台预取前 12 张缩略图（并发 4、失败吞掉），浏览器随后逐张取图时直接命中内存缓存 |
| 搜索响应可被浏览器缓存 | `server/src/http.ts` | `Cache-Control: private, max-age=60`，60 秒内重试/重开面板不必再跨境 |

### 3.2 前端

| 改动 | 文件 | 说明 |
|---|---|---|
| 本地图库快路径 | `app/src/stickerLibrary.ts`（新）、`app/src/api.ts` | 进聊天/开面板时后台把图库索引缓存进 localStorage（12h 刷新 + `since` 校验）。默认「热梗」视图、精确命中的热梗 chip 全在本地检索，**零网络** |
| 搜索结果缓存 | `app/src/components/StickerPicker.tsx` | module Map + sessionStorage，TTL 10 分钟、最多 20 条：重复搜同一个词**零请求** |
| 渐进增强 | `app/src/components/StickerPicker.tsx` | 本地有模糊命中时先把图渲染出来（不再骨架屏干等），在线结果返回后覆盖；在线失败保留本地结果 |
| 预热索引 | `app/src/components/ChatView.tsx` | 进聊天就 `primeStickerLibrary()`，打开表情面板时索引通常已就位 |

`shared/stickerLibrarySearch.ts` 是前后端共用的纯函数：服务端 `/api/sticker-search`
和浏览器本地检索用同一套打分规则，同一个关键词两边排出来的图一致。

### 3.3 运维（让边缘缓存真正生效）

- `scripts/warm-sticker-cdn.mjs`：用公网地址把图库 136 张缩略图各请求一遍，
  把 Cloudflare 边缘缓存「焐热」，并输出 `cf-cache-status` 分布。
- `scripts/deploy.sh`：每次发版成功后**后台自动预热**（`logs/warm-sticker-cdn.log`），
  可 `--no-warm` 跳过。
- `OPERATIONS.md` 增加「表情缩略图边缘缓存」一节：命令、原理、生效检查。

## 4. 修复前后对比

### 4.1 本机弱网 A/B（可复现，`scripts/bench-sticker-search.mjs`）

Chrome CDP 模拟 300ms RTT / 400KB/s，清空缓存从登录开始走：

| 阶段 | 指标 | 修复前 | 修复后 |
|---|---|---|---|
| 打开搜索 tab（默认热梗） | 首个结果格 | 359ms | **53ms** |
| | 24 张缩略图全部出图 | 2042ms | 1773ms |
| | `/api/sticker-search` 请求 | 1 次 | **0 次** |
| 点热梗精选 chip（图库精确命中） | 首个结果格 | 207ms | **2ms** |
| | 缩略图全部出图 | 666ms | 308ms |
| | 搜索请求 | 1 次 | **0 次** |
| 搜在线词（图库没有，如「晚安」） | 首个结果格 | 564ms | 358ms |
| | 缩略图全部出图 | 2181ms | 2183ms |
| | 搜索请求 | 1 次 | 1 次（首次在线搜索，符合预期） |
| 关掉面板重开 → 搜索 tab | 首个结果格 | 359ms | **51ms** |
| | 缩略图全部出图 | 362ms | **53ms** |
| | 搜索请求 | 1 次 | **0 次** |
| 再搜一次同一个在线词 | 首个结果格 | 53ms | **1ms** |
| | 搜索请求 | 1 次 | **0 次** |

在线搜索（本地图库确实没有的词）本来就必须联网，本次通过服务端预取 + 预算兜底
把等待时间压到 358ms（原 564ms）；它的缩略图仍然要回源第三方站点，属于外部依赖。

### 4.2 公网端到端（真实网络，无节流，2026-11-12 10:20 实测）

同一套流程走 `https://paopao0515.com`（Playwright，浏览器缓存全新）：

| 阶段 | 指标 | 修复前（09:30） | 修复后（10:20） |
|---|---|---|---|
| 打开搜索 tab（默认热梗） | 首个结果格 | 6.6s（等搜索接口） | **2.0s**（本次恰好索引还在后台拉取，回退一次接口；若索引已就绪为 ~0） |
| 关掉重开面板 → 搜索 tab（索引已缓存） | 首个结果格 | 每次 0.7~6s | **52ms** |
| | `/api/sticker-search` 请求 | 每次 1 次 | **0 次** |
| | 24 张缩略图出图 | >30s（跨洋回源） | **256ms**（浏览器 7 天缓存命中） |
| 再搜一次同一个在线词 | 首个结果格 | 392ms + 1 次请求 | **1ms，0 次请求** |
| 点热梗精选 chip | 首个结果格 | 798ms + 1 次请求 | **2ms，0 次请求** |
| 在线词首次搜索（如「晚安」） | 首个结果格 | 2.2s + 1 次请求 | 3.3s + 1 次请求（第三方图片仍受外部站点影响） |

公网第一次打开仍要下载 24 张缩略图（这次实测 16.6s，瓶颈是客户端↔Cloudflare 边
这段跨境链路的抖动，不是回源隧道）；**第二次打开就由浏览器缓存直接出图（256ms）**，
同设备之后 7 天内不再重复下载（`immutable`）。

### 4.3 浏览器端到端（Playwright 回归 `scripts/test-sticker-search.mjs`）

新增断言全部通过：默认热梗视图、图库精确命中 chip、「猫咪」搜索**只发出 0 次**
`/api/sticker-search`；在线词「晚安」第一次 1 次、第二次 0 次（结果缓存）。
原有 24 张全部带「热梗」角标、缩略图全部加载、点选导入并发送给对端、390px 手机端
24 格无溢出的断言继续通过；`consoleErrors=[] errors=[]`。

### 4.4 公网边缘缓存（修复生效的关键证据）

同一条缩略图 URL，修复前/后：

```
# 修复前
cache-control: public, max-age=1800
cf-cache-status: DYNAMIC          ← 边缘不缓存，每次都回源跨境隧道

# 修复后
cache-control: public, max-age=604800, immutable
cf-cache-status: HIT
age: 178                          ← 命中 Cloudflare 边缘缓存，不再回源
```

部署后自动预热 136 张：第一轮 134 张成功（131 张 MISS 回源、3 张已 HIT，2 张因当时链路抖动超时），
**第二轮 136/136 全部成功且全部 `cf-cache-status: HIT`**。
之后所有用户、所有设备打开表情搜索，缩略图都由 Cloudflare 边缘直接返回，
不再走「LAX → 家庭宽带 → 本机」这一跳。

## 5. 怎么验证

```bash
# 1) 服务端单测（图库索引、.jpg 缩略图、长缓存、旧 URL 兼容）
node --test server/test/sticker-library.test.ts
node --test server/test/*.test.ts          # 346/346

# 2) 类型检查 + 前端构建
node node_modules/typescript/bin/tsc -p app/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p server/tsconfig.json --noEmit
node scripts/build.mjs

# 3) 本机弱网 A/B（自己起一个隔离服务，别用 8787）
PORT=8901 DB_PATH=$PWD/dsh-scratchpad/sticker-bench.db STATIC_DIR=$PWD/dist \
  node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8901 node scripts/bench-sticker-search.mjs --label after

# 4) 浏览器回归（零请求断言 + 导入发送 + 手机端）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8901 node scripts/test-sticker-search.mjs

# 5) 公网边缘缓存检查（第二次请求应为 HIT）
curl -s -D - -o /dev/null 'https://paopao0515.com/api/sticker-search/thumb/lk_2d89af5e07b8.jpg' \
  | grep -iE 'cache-control|cf-cache-status'

# 6) 手动预热（发版脚本已自动跑；重建图库后可手动补）
node scripts/warm-sticker-cdn.mjs
```

## 6. 已知限制 / 后续

1. **第一次冷启动仍需一次网络**：新设备第一次打开会拉一次图库索引（136 条约十几 KB），
   首屏 24 张缩略图第一次也要下载（之后浏览器缓存 7 天、边缘缓存命中）。
   但这次请求发生在进聊天/开面板的后台，不再挡住用户点「搜索」后的首屏。
2. **在线搜索结果（本地图库没有的关键词）依然依赖服务端联网**：doutula/Bing 的
   图首次取用要回源第三方站点；服务端已做预算兜底（3s/8s）和预取，但第三方慢时
   仍可能等几秒——这是外部依赖，正式上线应换成有授权的表情服务。
3. **客户端↔Cloudflare 边缘这一段仍是中国 → LAX 的跨境链路**：边缘缓存去掉了
   「回源隧道」那一跳，但跨境 RTT/丢包本身还在。要根治仍建议按
   [VPS_MIGRATION.md](VPS_MIGRATION.md) 把源站迁到香港/新加坡，或在 Cloudflare
   后台开 Tiered Cache / Argo 并配置 Cache Rule。
4. 图库缩略图 `immutable` 7 天：如果以后**重建图库复用了同一个 id**，边缘最多会
   陈旧 7 天。重建图库时换新 id（harvest 脚本天然生成新 id）或手动清缓存即可。

## 7. 相关文件

- 服务端：`server/src/stickerSearch.ts`、`server/src/stickerLibrary.ts`、`server/src/http.ts`
- 共享：`shared/stickerLibrarySearch.ts`
- 前端：`app/src/stickerLibrary.ts`（新）、`app/src/components/StickerPicker.tsx`、
  `app/src/components/ChatView.tsx`、`app/src/api.ts`
- 脚本：`scripts/bench-sticker-search.mjs`（新）、`scripts/warm-sticker-cdn.mjs`（新）、
  `scripts/deploy.sh`、`scripts/test-sticker-search.mjs`
- 文档：`OPERATIONS.md`、`BUGFIXES.md`
