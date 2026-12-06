# 泡泡 · 小程序玩小游戏满 1 小时奖励（每满 1 小时 +10 泡泡币，每天最多 3 小时）

> 需求原话：「添加当用户每在小程序区域玩一小时小游戏就奖励10泡泡币的功能」
>
> 状态：**已实现**（2026-11-12）。共享契约在 `shared/coins.ts`；服务端 `server/src/db.ts`
> （`mini_game_usage` 表 + `reportMiniGameUsage` / `readMiniGameUsageSeconds`）+
> `server/src/http.ts`（`POST /api/coins/minigame-usage`）；客户端 `app/src/App.tsx`（30 秒上报）+
> `app/src/components/miniapps/MiniAppsView.tsx`（上报当前打开的小游戏）+
> `app/src/components/CoinCenter.tsx`（进度文案）。单测 `server/test/coins.test.ts`；
> 端到端 `scripts/test-miniapp-hour.mjs`（截图在 `shots/miniapp-hour/`）。

## 一、一句话说清

用户在小程序里**打开一款小游戏、停在游戏页、页面可见**时开始计时（客户端每 30 秒上报一次），
服务端按两次上报的时间差累计秒数：**每累计满 1 小时发 10 泡泡币，每天最多领 3 小时（30 币）**。
切到小程序首页 / 别的页面 / 切后台 / 关掉游戏的时间都不算；进度显示在金币中心
「玩一玩」组：「已累计 X 分钟 / 60 分钟 · 今日 +10/30」→「已完成 30/30」。

> 和已有的「玩一局小程序 +3 币（每天最多 5 局）」是两套独立奖励：
> 前者按**完成对局**发币，本规则按**在小游戏里的真实在线时长**发币，可以同时累计。

## 二、计时口径（什么算玩，什么不算）

只认一个事实：**用户正停在小程序的某一款小游戏页里，而且页面可见**。
客户端每 30 秒上报一次「我在玩」（`POST /api/coins/minigame-usage`，带上当前游戏的 `gameId`），
**累计秒数由服务端按两次上报的时间差计算**，客户端不提交「玩了多久」。

| 场景 | 算不算 | 判定 / 落点 |
|---|---|---|
| 在小程序里打开一款游戏（单机 / 联机 / 派对都算），停在游戏页 | ✅ | `view === "mini"` 且 `activeGame` 存在；`MiniAppsView` 通过 `onActiveGameChange` 把游戏 id 告诉 App |
| 桌面双栏 / 手机单栏 | ✅ | 只看 `view === "mini"` + 游戏页是否打开，不分设备 |
| 游戏页上叠着帮助 / 规则 / 挑战弹窗 | ✅ | `activeGame` 还没关，游戏页仍然是当前页面 |
| 停在小程序首页（游戏列表 / 商店 / 排行 / 搜索） | ❌ | `activeId` 为 null → 心跳停止 |
| 从游戏页退回小程序首页 / 返回聊天 / 切到朋友圈 / 附近 | ❌ | `activeId` 变 null 或 `view !== "mini"` |
| 切后台、锁屏、切到别的标签页 | ❌ | `document.visibilityState !== "visible"` 时不发请求；回来先 `resume` 重建基线 |
| 离开 10 分钟后回到同一款游戏 | ❌（只有离开时段不计） | `resume: true` 只重置基线（`delta = 0`），离开的时间不会被补计 |
| 断网 / 睡眠很久后的第一拍 | 最多计 60 秒 | 单次上报封顶 `MINI_GAME_PING_CAP_MS`（默认 60000） |
| 在一款游戏玩 40 分钟、换另一款再玩 20 分钟 | ✅ 累计 60 分钟 | 计时按「用户」不按游戏，换游戏不清零；`gameId` 只做合法性校验 |
| 跨过北京时间 0 点 | 新的一天从 0 开始 | 按 `day`（北京时间 `YYYY-MM-DD`）分行；新一天首拍只建基线 |
| 两台设备同时挂着小游戏 | 不翻倍 | 每用户每天只有一条记录，按「上次上报时间」累计真实时间；奖励按小时数发，最多 3 次 |
| 直接 POST 一个不存在的游戏 id | ❌ 400 | `findMiniGame` 校验失败，不写任何时长 |

补充：秒数按 `floor(毫秒 / 1000)` 只记整秒，单日累计封顶 `maxHours × goalSeconds`
（默认 3 × 3600 = 10800 秒）。30 秒一拍通常记 30 秒；定时器抖动时按实际间隔记
（29 秒就记 29 秒，不会多给）。

## 三、赚币规则与每日上限

唯一事实来源：`shared/coins.ts` 的 `COIN_EARN_RULES` 里 `id: "mini_game_hour"` 这一条：

| 字段 | 值 |
|---|---|
| id | `mini_game_hour` |
| label | 小程序玩满 1 小时 |
| description | 在小程序里玩小游戏每满 1 小时 +10 币（每天最多 3 小时） |
| amount / dailyCap | 10 / 30 |
| group | `fun`（金币中心「玩一玩」组） |
| icon | ⏱️ |
| oncePerDay | 不设置（**可重复**：每小时一次，每天最多 3 次） |

相关常量（`shared/coins.ts`）：

| 常量 | 值 | 含义 |
|---|---|---|
| `COIN_MINI_GAME_HOUR_GOAL_SECONDS` | `3600` | 每满 1 小时需要的秒数 |
| `COIN_MINI_GAME_HOUR_AMOUNT` | `10` | 每满 1 小时发的币数 |
| `COIN_MINI_GAME_HOUR_MAX_PER_DAY` | `3` | 每天最多领几小时（30 币） |
| `COIN_MINI_GAME_HOUR_PING_INTERVAL_MS` | `30000` | 客户端在小游戏页可见时的上报节奏 |

- 发币记录进 `coin_daily(reason='mini_game_hour')`：每次 +10，`dailyCap = 30` 兜底，
  两重保证**一天最多 30 币**；「今天已领几小时」直接用 `coin_daily` 的 `count` 判断。
- 明细：`coin_transactions` 每条 `amount=10`、`reason='mini_game_hour'`、
  `detail='在小程序玩小游戏满 60 分钟'`（目标秒数被环境变量调小时文案按分钟四舍五入，至少「满 1 分钟」）。
- 金币中心「玩一玩」组原本 15 币/天（完成一局 +3，最多 5 局），加上本规则后为 45 币/天。
- 全部规则每天理论最大值从约 120–130 币变为约 **150–160 币**（游戏 45 + 功能 21 + 聊天 49 +
  分享 24 = 139，加签到 10–20）。

## 四、接口契约

### 4.1 `POST /api/coins/minigame-usage`

需要登录（`Authorization: Bearer <token>`，沿用统一鉴权）。请求体：

```json
{ "gameId": "snake", "resume": false }
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `gameId` | 是 | 当前打开的小游戏 id（`shared/miniapps.ts` 的 `MINI_GAMES` 之一）；非空且必须真实存在 |
| `resume` | 否 | `true` = 刚进游戏页 / 页面刚变可见，只重置基线、不计离开时间；服务端只认严格布尔 `true` |

成功响应 `200`：

```json
{
  "awarded": true, "amount": 10, "balance": 160,
  "secondsToday": 3600, "secondsThisHour": 0,
  "goalSeconds": 3600, "hoursToday": 1, "maxHoursToday": 3, "complete": false
}
```

| 字段 | 含义 |
|---|---|
| `awarded` | 这一拍是否发币（一次上报可能跨多个整点，测试环境把目标调很小时可能连发多次，`amount` 是本次合计） |
| `amount` | 这一拍实际到账的币数（没发是 0） |
| `balance` | 发放后的余额 |
| `secondsToday` | 今天累计在玩秒数（已封顶到 `maxHoursToday × goalSeconds`） |
| `secondsThisHour` | **当前这一小时**已经累计的秒数（0–`goalSeconds`；今天已领满 3 小时后返回 0，此时 `complete=true`，进度条按 100% 展示） |
| `goalSeconds` | 每满 1 小时需要的秒数（默认 3600） |
| `hoursToday` | 今天已经领到几小时的奖励（0–`maxHoursToday`） |
| `maxHoursToday` | 今天最多能领几小时（默认 3，测试环境可调小） |
| `complete` | 今天这个奖励是否已经领满（`hoursToday >= maxHoursToday`） |

错误：

| HTTP | 文案 | 触发 |
|---|---|---|
| 400 | 缺少游戏 id | `gameId` 为空 / 只有空白 |
| 400 | 这不是一个小游戏 | `gameId` 不在 `MINI_GAMES` 里（瞎传 / 拼错 / 拿别的 id） |
| 429 | 上报太频繁了，休息一下 | 同一用户超过 20 次/分钟 |
| 401 | 登录已失效，请重新登录 | 没带 token / token 失效 / 账号被注销或被禁用（统一鉴权） |

限流：`allowRate("coin-minigame-usage:<userId>", 20, 60_000)`。正常节奏 2 次/分钟
（两台设备同时也就 4 次/分钟），不挡真实使用，只挡脚本狂刷。

### 4.2 WebSocket 广播

发币成功时通过 `broadcastCoinsSafe` 给本人所有设备推（和 `COIN_SPEC.md` §6.8 同一套事件）：

```json
{ "type": "coins:updated", "balance": 160, "delta": 10,
  "reason": "mini_game_hour", "label": "小程序玩满 1 小时" }
```

客户端收到后更新余额、刷新任务进度，并弹轻提示「小程序玩满 1 小时 +10 泡泡币」。

## 五、数据模型（`server/src/db.ts`）

```sql
-- ── 在小程序里玩小游戏的时长（每满 1 小时 → +10 币，每天最多 3 小时）──
-- 客户端在游戏页可见时每 30 秒上报一次，服务端按两次上报的时间差累计秒数：
-- last_ping_at 只用来算「这次上报离上次多久」，离开游戏 / 切后台的时间差会被
-- 服务端封顶（见 reportMiniGameUsage），不能靠一次上报刷满 1 小时。
CREATE TABLE IF NOT EXISTS mini_game_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                       -- 北京时间 YYYY-MM-DD（和金币一致）
  seconds INTEGER NOT NULL DEFAULT 0,
  last_ping_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
```

db 层函数：

- `reportMiniGameUsage(db, userId, gameId, { resume?, now? })`：校验 `gameId`（`findMiniGame`，非法 400）
  → 按上报间隔累计今日秒数（单次封顶 60 秒；`resume` 只重置基线）→ 每满 1 小时发 10 币
  （最多 `maxHours` 次/天）→ 返回 `CoinMiniGameUsageResult`；
- `readMiniGameUsageSeconds(db, userId, now?)`：今日累计秒数（`getCoinSummary` 用它算进度）；
- 私有 env 覆盖：`coinMiniGameHourGoalSeconds()` / `coinMiniGameHourMaxHours()` /
  `coinMiniGamePingCapMs()`（只给测试 / 演示，正式环境不设置）；
- `getCoinSummary` 对该规则额外返回 `progressSeconds`（当前这一小时进度）/ `goalSeconds`；
  其它规则的进度字段行为不变。

## 六、前端入口与交互

**小游戏页（`app/src/components/miniapps/MiniAppsView.tsx`）**：

- 新增可选 prop `onActiveGameChange(gameId | null)`：`activeId` 变化时上报当前打开的游戏，
  退出游戏 / 组件卸载时上报 `null`；
- App 只在 `view === "mini" && activeGameId` 时启动心跳，所以**浏览小程序首页不算在玩**。

**App 心跳（`app/src/App.tsx`）**：

- 进入游戏页立即发一拍 `resume: true`（建基线）；
- 之后 `setInterval` 每 `COIN_MINI_GAME_HOUR_PING_INTERVAL_MS`（30 秒）发一拍 `resume: false`；
- `visibilitychange` 变可见：再发一拍 `resume: true`（离开的这段时间不计）；
- 页面不可见时 `beat()` 直接 return，不发请求；
- 请求失败 `.catch(() => undefined)` 静默，**不影响游戏本身**；
- 返回 `awarded` 时用响应里的 `balance` 立即同步余额，并防抖刷新一次 summary（`refreshCoinSummary(900)`）；
- 发币的 toast / 多端同步由 WS `coins:updated` 统一处理（和所有金币规则共用一套）。

**金币中心（`app/src/components/CoinCenter.tsx`）**：

| 状态 | 任务卡文案 | 进度条 |
|---|---|---|
| 未完成、还没领过 | `已累计 X 分钟 / 60 分钟`（不足 1 分钟显示「N 秒」；分钟向下取整） | 当前这一小时进度 / 3600 |
| 未完成、已领过 | `已累计 X 分钟 / 60 分钟 · 今日 +10/30` | 当前这一小时进度 / 3600 |
| 已领满 3 小时 | `已完成 30/30`（打勾、卡片降饱和） | 100% |

任务卡 testid：`coin-task-mini_game_hour`、`coin-task-progress-mini_game_hour`。
toast：本机或其它设备发币都会收到 `coins:updated`，弹「小程序玩满 1 小时 +10 泡泡币」，
余额与进度状态在多端实时同步。

## 七、防刷与边界

- **服务端权威**：客户端只上报「我在玩」，秒数、发不发币、发多少全部由服务端算；
  改前端参数最多让某一拍不被计入，改不出更快的时间。
- **游戏 id 校验**：`findMiniGame(gameId)` 不存在直接 400，且不写任何数据（校验放在事务外）。
- **resume 不是加时间**：`resume: true` 只把 `last_ping_at` 重置为当前时间，`delta` 记 0；
  离开 / 切后台的时长不会被补计。
- **单次封顶 60 秒**：`delta = min(now - last_ping_at, MINI_GAME_PING_CAP_MS)`；
  断网一小时再回来也只算 60 秒，不能靠一次上报补满。
- **每天最多 3 小时**：`seconds` 封顶 10800，`coin_daily` 的 `dailyCap = 30` 再兜底；
  即使把时间挂满一整天也不会超过 30 币。
- **跨天重置**：`day` 按北京时间；新一天没有记录 → 首拍 `delta = 0`，跨夜时间不计，
  与签到 / 每日上限的口径一致。
- **多设备**：同一用户每天一条记录、`last_ping_at` 全局共享，两台设备同时开着也按真实时间累计，
  不会翻倍；其中一台 `resume` 会重置基线，最多让累计略少于真实时长；发币按整天累计的小时数算。
- **与在线奖励 / 完成对局奖励的区别**：
  `online_minutes` 看「任意页面可见」每 10 分钟 +2（每天上限 12）；
  `mini_game` 看「完成一局」每次 +3（每天上限 15）；
  本规则只看「小游戏页可见」的时长，每满 1 小时 +10（每天上限 3 小时）。三套奖励独立，可以同时累计。
- **余额上限**：发币仍走 `awardCoinsInTx`，受 `COIN_MAX_BALANCE = 9,999,999` 保护。

## 八、环境变量（只给测试 / 演示）

| 变量 | 默认 | 作用 | 注意 |
|---|---|---|---|
| `MINI_GAME_HOUR_GOAL_SECONDS` | `3600` | 「每满 1 小时」的目标秒数；调小后 e2e 不用真等 1 小时 | 只接受 ≥1 的整数，其它值回落 3600；**只给测试 / 演示，正式环境不要设置** |
| `MINI_GAME_HOUR_MAX_HOURS` | `3` | 每天最多领几小时；调小后单测 / e2e 能更快验证「每天上限」 | ≥1 的整数，且被规则 `dailyCap / amount`（=3）夹住；**只给测试 / 演示** |
| `MINI_GAME_PING_CAP_MS` | `60000` | 单次上报最多计入的毫秒数 | 接受 ≥0 的整数（`0` = 不累计，调试用）；**只给测试 / 演示** |

三个变量都只影响本规则，不影响其它金币规则；服务端单测在 `finally` 里删除它们，避免污染其它用例。

## 九、文件清单

| 文件 | 内容 |
|---|---|
| `shared/coins.ts` | 规则 `mini_game_hour`（amount / dailyCap / icon）+ 4 个常量 + 响应类型 `CoinMiniGameUsageResult` |
| `server/src/db.ts` | `mini_game_usage` 表、`reportMiniGameUsage`、`readMiniGameUsageSeconds`、3 个 env 覆盖函数、`getCoinSummary` 的 `progressSeconds` / `goalSeconds` |
| `server/src/http.ts` | `POST /api/coins/minigame-usage`：鉴权 + 限流 + 校验 + 发币后 WS 广播 |
| `app/src/api.ts` | `reportMiniGameUsage(gameId, resume)` |
| `app/src/App.tsx` | `activeMiniGameId` 状态 + 30 秒心跳 effect + `visibilitychange` 重建基线 |
| `app/src/components/miniapps/MiniAppsView.tsx` | `onActiveGameChange` prop：上报当前打开 / 关闭的小游戏 |
| `app/src/components/CoinCenter.tsx` | 时长任务进度文案（`formatUsageDuration` + 今日已领） |
| `server/test/coins.test.ts` | 2 条单测（见 §十） |
| `scripts/test-miniapp-hour.mjs` | Playwright e2e（独立构建 / 独立端口 / 全新临时库，截图 `shots/miniapp-hour/`） |
| `MINIAPP_HOUR_COIN_SPEC.md` / `COIN_SPEC.md` / `APP_README.md` / `features.json` / `package.json` | 本文 + 文档与公告同步 |

## 十、验收

### 10.1 服务端单测（`server/test/coins.test.ts`）

1. **「小程序玩小游戏时长：按上报间隔累计、resume 不计离开、每满 1 小时 +10（每天最多 3 小时）、跨天重置」**
   - 非法游戏 id → 400；首拍 `resume` 只建基线（`secondsToday=0`）；
   - 30 秒后 +30、再 60 秒 +60（按上报间隔累计）；离开 10 分钟 `resume` 后仍是 90 秒；
   - 继续每 60 秒一拍：到 3600 秒发 10、到 7200 秒再发 10、到 10800 秒发第 3 次；
   - 再上报不重复发；summary 里 `earnedToday=30`、`countToday=3`、`complete=true`；
   - 明细有 3 条 `reason='mini_game_hour'` 的 10 币；第二个自然日从 0 重新累计并可再发。
2. **「小程序玩小游戏时长接口：游戏校验、按上报累计发 10 币并广播 coins:updated」**
   - 缺游戏 id / 非法游戏 id → 400；`MINI_GAME_HOUR_GOAL_SECONDS=2`、`MINI_GAME_HOUR_MAX_HOURS=2` 时
     两拍后发 10 币；
   - WebSocket 收到 `reason='mini_game_hour'`、`label='小程序玩满 1 小时'`、`delta=10`；
   - 继续上报到第 2 小时再发 10、`complete=true`；再上报不重复发。

```bash
node --test server/test/coins.test.ts
```

### 10.2 浏览器端到端（`scripts/test-miniapp-hour.mjs`，截图 `shots/miniapp-hour/`）

脚本自带独立构建 / 独立端口（默认 8833）/ 全新临时库，断言口径：

- 登录后从小程序首页打开一款免费小游戏，金币中心「玩一玩」出现「小程序玩满 1 小时」任务卡，
  初始进度为 0、余额是新手礼 50（没提前发币）；
- 停留约 30 秒后任务卡文案变成「已累计 30 秒 / …」，仍未发币；
- 满第 1 个小时 → 余额 50 → 60、收到 WebSocket `coins:updated` 的 toast
  「小程序玩满 1 小时 +10 泡泡币」、任务卡出现「今日 +10/30」；
- 满第 2 个小时 → 余额 60 → 70、文案「今日 +20/30」（证明**每满 1 小时可重复**，不是每天一次）；
- 退出游戏页后 `secondsToday` 不再增长（等一个上报周期后复查），刷新页面进度 / 余额仍来自服务端；
- 桌面 1440×900 与手机 390×844 各留截图，全程 0 pageerror / console.error；
- 不覆盖 `dist/`、不用 8787 / 8788 等既有端口，只写 `.data/miniapp-hour-e2e.db` 临时库。

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-miniapp-hour.mjs
```

> 本轮实测（2026-11-12）：`scripts/test-miniapp-hour.mjs` 退出码 0，**65/65 项检查通过、0 失败、
> 0 pageerror / console error**，10 张截图（桌面 8 + 手机 2），总耗时约 210 秒。关键实测数据：
> 第 2 拍（30.3s）`progressSeconds=30`、任务卡「已累计 30 秒 / 1 分钟」、余额仍 50；
> 满第 1 小时（59.6s）收到 toast「小程序玩满 1 小时 +10 泡泡币」、余额 50→60、任务卡「今日 +10/30」；
> 满第 2 小时余额 60→70、任务卡「今日 +20/30」；退出小游戏后 `secondsToday=149s`，等 40 秒仍是 149s
> （停止计时）；刷新页面后仍「今日 +20/30」、余额 70。报告在
> `dsh-scratchpad/miniapp-hour/logs/e2e-report.json`，截图在 `shots/miniapp-hour/`。

### 10.3 验收清单

| # | 检查 | 覆盖方式 |
|---|---|---|
| 1 | 只在「小游戏页 + 页面可见」计时（首页 / 切走 / 后台 / 关游戏停止） | 代码 `onActiveGameChange` + `miniGamePlayingId` + e2e（退出后秒数不再增长） |
| 2 | `resume` 不计离开时间 | 单测（离开 10 分钟后仍 90 秒）+ e2e（首拍基线 0） |
| 3 | 单次上报封顶 60 秒，不能一次刷满 | 单测（60 秒间隔） |
| 4 | 每满 3600 秒发 10 币，一天最多 3 次 | 单测 + e2e（第 1 / 第 2 小时各发一次） |
| 5 | 金币中心进度文案 / 完成态 / 进度条 | e2e |
| 6 | WS `coins:updated(reason=mini_game_hour)` + toast | 单测 + e2e |
| 7 | 跨天重置（北京时间 0 点） | 单测 |
| 8 | 非法游戏 id 校验 400，且不写数据 | 单测 + 接口测 |

## 十一、状态清单

- [x] 共享契约：`mini_game_hour` 规则与 4 个常量（2026-11-12）
- [x] 服务端：`mini_game_usage` 表 + 累计 / 每小时发币 / 每日 3 次上限 + summary 进度（2026-11-12）
- [x] 接口：`POST /api/coins/minigame-usage`（鉴权 / 限流 / 校验 / WS 广播）（2026-11-12）
- [x] 前端：小游戏页打开即上报 + 30 秒心跳 + resume 基线 + 金币中心进度文案（2026-11-12）
- [x] 单测 2 条（`server/test/coins.test.ts`）（2026-11-12，21/21 通过）
- [x] e2e `scripts/test-miniapp-hour.mjs`（2026-11-12，65/65 通过，截图 `shots/miniapp-hour/`）
- [x] 文档 / 公告同步：`COIN_SPEC.md`、`APP_README.md`、`features.json`、`package.json`（2026-11-12）
