# 小程序 · 新游上架、免费试玩与试玩任务

> 2026-11-13 上线。需求原话：「在小程序游戏页面加入最火的游戏/最多人玩的还有平均的游戏时长，
> 还有就是鼓励用户游玩新游戏，要弄一下新游戏上架排行榜，要是试玩新游戏并完成任务的话
> 可以获得泡泡币或其他作为奖励，新游戏上架前三天为免费游玩。」
>
> 共享契约：`shared/miniapps.ts`（上架状态 / 任务 / 类型）与 `shared/coins.ts`（奖励规则）；
> 服务端：`server/src/db.ts` + `server/src/http.ts`；前端：`MiniAppsView.tsx` + `miniapps.css` + `coin.css`。

## 一、一句话说清

小程序首页多了两个区块：**本周最火**（最近 7 天局数 / 人数 / 平均时长，三种排序）和
**新游上架榜**（上架 14 天内的游戏按试玩人数排名）。新游前 3 天付费游戏限免；
每款新游有 3 档试玩任务（完成 1 / 3 / 5 局分别 +3 / +8 / +15 泡泡币），
由服务端校验进度、按唯一 ref 永久去重发放。游戏页同时显示这款游戏的全站热度与试玩任务。

## 二、数据口径

### 2.1 本周最火（`MiniGameTrendStat`）

`GET /api/miniapps/overview` 的 `trending` 字段，窗口固定最近 7 天：

```sql
SELECT game_id,
       COUNT(*)                       AS plays,
       COUNT(DISTINCT user_id)        AS players,
       AVG(CASE WHEN duration_ms > 0 THEN duration_ms END) AS average_duration
FROM mini_game_records
WHERE created_at >= now - 7 天
GROUP BY game_id
```

- `plays`：完成局数（只有完成一局才会写记录）。
- `players`：不同玩家数。
- `averageDurationMs`：带 `duration_ms` 的完成局平均时长；没有时长数据时为 `null`，
  前端显示「—」，不拿 0 冒充。
- 首页三种排序只是同一份数据的排序切换：
  - **最火**：`plays` 降序 → `players` 降序；
  - **最多人玩**：`players` 降序 → `plays` 降序；
  - **平均时长**：`averageDurationMs` 降序 → `plays` 降序。
- 游戏页「全站热度」直接复用同一份，不额外查库，保证首页和游戏页不会出现两个数。

### 2.2 新游窗口

每个游戏可以在 `MiniGameDefinition` 上填 `launchedAt`（ISO 8601，带时区）：

```ts
{
  id: "unblock",
  // ...
  launchedAt: "2026-11-13T09:00:00+08:00",
}
```

- **新游窗口 = 上架后 14 天**：出现在新游上架榜，可做试玩任务。
- **免费试玩 = 上架后前 3 天**：付费游戏未购买也能进入并正常写战绩；免费游戏本来就免费。
- 不填 `launchedAt` 的老游戏没有新游资格，行为完全不变。
- 本期新游（6 款）：

| 游戏 | 上架时间 | 是否付费 | 免费试玩到 |
|---|---|---|---|
| 帝国反击 `empirestrikes` | 2026-11-12 10:00 | 免费 | — |
| 塔防 `towerdefense` | 2026-11-12 12:00 | 免费 | — |
| 水果忍者 `fruitninja` | 2026-11-12 15:00 | 免费 | — |
| 迷你高尔夫 `minigolf` | 2026-11-12 18:00 | 免费 | — |
| 华容道 `unblock` | 2026-11-13 09:00 | 付费 39 币 | 2026-11-16 09:00 |
| 麻将连连看 `mahjong` | 2026-11-13 11:00 | 付费 49 币 | 2026-11-16 11:00 |

> 以后加新游只需在目录里填 `launchedAt`，首页 / 游戏页 / 金币中心会自动识别，
> 不需要再改 UI 或另写一份日期表。

### 2.3 新游上架榜（`MiniGameTrialGame`）

`overview.trial.games` 只返回当前处于 14 天窗口的游戏，统计从 `launchedAt` 开始：

- `plays` / `players` / `averageDurationMs`：这款新游上架后的全站数据；
- `myPlays`：我自己上架后完成的局数（任务进度唯一依据）；
- `rank`：按 `players` 降序 → `plays` 降序 → `launchedAt` 升序；
- `freeTrial` / `freeTrialRemainingMs` / `newRemainingMs`：倒计时；
- `tasks`：3 档任务状态（`progress` / `completed` / `claimed` / `claimable`）；
- `claimedReward` / `claimableReward`：这款游戏已领 / 可领币数。

## 三、试玩任务与奖励

### 3.1 任务表（`MINI_GAME_TRIAL_TASKS`）

| 任务 id | 文案 | 目标 | 奖励 |
|---|---|---|---|
| `play_1` | 试玩一局 | 完成 1 局 | +3 币 |
| `play_3` | 连玩三局 | 累计 3 局 | +8 币 |
| `play_5` | 新游达人 | 累计 5 局 | +15 币 |

每款游戏最多 +26 币；每款每档**永久只发一次**，不是每日任务。

### 3.2 领取流程

`POST /api/miniapps/trial/claim`，请求体：

```json
{ "gameId": "unblock", "taskId": "play_3" }
```

服务端顺序校验：

1. 游戏存在；否则 404。
2. 还在 14 天新游窗口；否则 400「这款新游的试玩任务已经结束了」。
3. 任务 id 合法；否则 400。
4. 当前用户自 `launchedAt` 起的完成局数 ≥ 目标；否则 400「还差 N 局才能领取…」。
5. `coin_transactions` 里没有 `newgame:<gameId>:<taskId>`；否则 409「已经领过了」。
6. 通过 `grantCoinsSafe` 发币（`reason=new_game_trial`，带唯一 ref），
   失败只记日志、不影响战绩；成功后广播 `coins:updated`。

成功响应包含最新 `summary`（金币总览）和 `trial`（整份新游快照），
前端一次更新余额、任务状态和倒计时，不需要再拉一次。

### 3.3 金币规则

`shared/coins.ts` 新增：

```ts
{
  id: "new_game_trial",
  label: "新游试玩任务",
  description: "试玩上架 14 天内的新游戏，完成试玩任务领币（每款最多 26 币）",
  amount: 8,
  dailyCap: 200,
  group: "fun",
  icon: "🆕",
}
```

- 每日上限 200 只防异常；正常 6 款全领是 156 币，跨天也不会重复领（ref 永久去重）。
- 金币中心会显示这条任务；明细里的说明是「试玩《游戏名》· 任务名」。

## 四、免费试玩的边界

### 4.1 前端

- `isPremiumLocked` 先看是否已拥有，再看 `miniGameLaunchInfo(game, serverNow)?.freeTrial`。
- 限免期间：
  - 商店卡片显示「限免中 · 还剩 X」和「免费玩」，不显示锁；
  - 全部小程序卡片带 `NEW` 和「限免 · 还剩 X」，仍可收藏 / 分享；
  - 游戏页顶部显示「新游限免 剩余 X」，侧栏显示试玩任务卡。
- 所有上架 / 限免判断都用**服务端时间**（`overview.trial.now` + 本机流逝时间做偏移），
  设备时钟不准不会提前锁游戏；倒计时每 30 秒刷新。

### 4.2 服务端

- `POST /api/miniapps/records`：付费游戏未解锁时，若在免费试玩期则放行；否则 403。
- `POST /api/miniapps/:gameId/unlock`：仍允许购买（用户想提前买断 / 试玩后保留），
  但前端限免期不展示购买入口。
- 老数据兼容 `backfillCoinGameUnlocks`：只把 `created_at < launchedAt` 的战绩当作
  「付费墙之前」的老数据补 `price=0` 解锁；**试玩期内的战绩不会被永久白嫖**。

### 4.3 时间测试开关

服务端支持 `MINIAPP_NOW_MS` 环境变量固定「新游窗口的现在」，只给测试 / 演示用：

```bash
MINIAPP_NOW_MS=1794542400000 PORT=8831 DB_PATH=.data/newgames-e2e.db node server/src/index.ts
```

生产不要设置。前端不需要单独配置，`overview.trial.now` 会带回来并对齐。

## 五、接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/miniapps/overview` | 新增 `trending`（7 天热度）与 `trial`（新游榜 + 我的任务） |
| POST | `/api/miniapps/trial/claim` | 领取一档试玩奖励，返回 `summary` + 最新 `trial` |
| POST | `/api/miniapps/records` | 与以前相同；限免期内付费游戏也允许写战绩 |

`GET /api/miniapps/overview` 关键结构：

```json
{
  "overview": {
    "trending": [
      { "gameId": "gomoku", "plays": 27, "players": 7, "averageDurationMs": 316815 }
    ],
    "trial": {
      "games": [
        {
          "gameId": "unblock", "rank": 1,
          "launchedAt": 1794531600000, "freeTrialEndsAt": 1794790800000,
          "isNew": true, "freeTrial": true,
          "plays": 5, "players": 2, "averageDurationMs": 46000,
          "myPlays": 5,
          "tasks": [
            { "id": "play_1", "label": "试玩一局", "target": 1, "reward": 3,
              "progress": 1, "completed": true, "claimed": false, "claimable": true }
          ],
          "claimedReward": 0, "claimableReward": 26
        }
      ],
      "now": 1794542400000,
      "totalClaimableReward": 26, "totalClaimedReward": 0
    }
  }
}
```

## 六、界面

- **首页**（Hero 之后）：
  1. 本周最火：`mini-trending`，6 张卡片（名次 / 封面 / 局数 / 人数 / 平均时长），
     三个 tab 切换排序；没有数据时是「开一局」空状态。
  2. 新游上架榜：`mini-newgames`，每行 = 名次 + 封面 + 游戏名 + 上架时间 +
     试玩人数 / 局数 / 平均时长 + 3 个任务按钮 + 去试玩。
- **游戏页**：
  - `mini-game-heat`：全站热度（完成局数 / 玩过的人 / 平均每局）；
  - `mini-game-trial`：新游试玩任务（限免倒计时、已领 X/26、三档领取按钮）；
  - 头部副标题显示「新游限免 剩余 X」。
- **商店 / 全部小程序卡片**：限免与新游标识，见 §4.1。
- 响应式：桌面 6 列热度卡 / 新游行；≤1024 三列热度卡；≤720 两列 + 新游卡换行；
  ≤430 单列。手机 390×844 无横向溢出。

## 七、边界与后续

- 新游窗口结束后：游戏仍可从全部小程序进入，但不再出现在新游榜，试玩任务不可领；
  付费游戏恢复原价。
- 试玩期内的战绩保留；试玩结束后未购买会重新上锁，已购买永久可玩。
- 以后每加一款新游，在 `shared/miniapps.ts` 填 `launchedAt` 即可；如果旧游戏要重新上架，
  改 `launchedAt` 会重新开启 14 天窗口（需要产品确认）。
- 后续可以扩展：新游体验官称号、全站新游试玩人数里程碑、按周轮换的新游专题。

## 八、测试

- 服务端单测：`server/test/miniapps.test.ts`
  - `small apps: new game board, free trial and trial task rewards`
    覆盖时间边界、限免期写战绩、热度聚合、任务领取 200/409/400、金币累计、窗口结束拒绝。
- 端到端：`scripts/test-mini-newgames.mjs`
  - 首页两种区块、三种排序、6 款新游、商店免费玩、游戏页热度 / 任务、三档领币 +26、
    手机 390 无溢出。
  - 启动命令见文件头（含 `MINIAPP_NOW_MS`，避免三天的限免窗口过期后测试失效）。
- 命令：

```bash
# 单测
node --test --test-name-pattern="new game board" server/test/miniapps.test.ts

# 构建 + 起服务 + E2E（独立临时库，不要打线上）
BUILD_OUT=dsh-scratchpad/newgames-dist node scripts/build.mjs
STATIC_DIR="$PWD/dsh-scratchpad/newgames-dist" PORT=8831 \
  DB_PATH="$PWD/.data/newgames-e2e.db" MINIAPP_NOW_MS=1794542400000 \
  node server/src/index.ts

PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8831 node scripts/test-mini-newgames.mjs
```
