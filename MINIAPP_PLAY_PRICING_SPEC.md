# 泡泡小游戏：按局收费 + 实时动态定价 + 成就系统 + 系统主动消息

> 状态：已实现（2026-12-04 上线）｜ 日期：2026-12-03
> 需求原话：玩游戏的人多定价高一些；没人玩用 1 泡泡币定价；每个游戏都用泡泡币；
> 每个游戏加留存算法让玩家多玩；系统主动发消息（游戏成就、小游戏商店提醒）。

## 一、已确认决策（用户拍板）

| 决策点 | 结论 |
|---|---|
| 收费模式 | **按局收费**：每完成一局（写入战绩时）扣对应价格的泡泡币 |
| 定价档位 | 按近 7 天玩过人数分 4 档：0 人=**1 币**；1–9 人=**19 币**；10–30 人=**39 币**；>30 人=**59 币** |
| 价格更新 | **实时**：每次请求按最新热度计算，无定时任务 |
| 留存算法 | 仅**成就系统**：达成成就自动发币 + 系统消息 |
| 系统消息 | 成就消息（个人）+ 商店消息（新游上架 / 价格降档提醒，全员） |

## 二、现状关键事实（已核实）

- 现付费模式是 7 款游戏一次性买断（39–59 币）：`shared/coins.ts` `COIN_PREMIUM_GAMES`(L588)；
  拦截点 `server/src/http.ts` POST `/api/miniapps/records`(L3029)；解锁 `unlockMiniGame`(db.ts:13144)；表 `game_unlocks`(db.ts:1142)
- 对局唯一写入入口 `createMiniGameRecord`(db.ts:10855)，调用方 3 处：
  - `http.ts:3047` 单机上报 POST `/api/miniapps/records`
  - `miniGames.ts:1086` 联机房间结束（每玩家一条）
  - `partyGames.ts:1923` 派对房间结束（每玩家一条，外层有 try/catch）
  - 种子数据（db.ts 12293/12463）不经过该函数，不会误扣
- 近 7 天热度：`getMiniGameTrending`(db.ts:11100) 已返回每游戏 plays/players
- 总览：`getMiniGameOverview`(db.ts:11305) → `MiniGameOverview`(shared/miniapps.ts:1998)
- 发币封装：`grantCoinsSafe`(server/src/coins.ts:45) → `awardCoins`(db.ts:12869)，支持 amount 覆盖 + ref 去重
- 无个人系统消息载体：`announcements` 仅 all/internal 受众；`reminders` 是用户自建日程
- 金币 reason 展示：`coinReasonLabel`(shared/coins.ts:546)

## 三、改动清单（文件级，全部只追加、不重构对方未提交改动）

### 1. shared/miniapps.ts
- 定价档常量与函数：
  ```ts
  export const MINI_GAME_PLAY_PRICE_TIERS = [
    { maxPlayers: 0, price: 1, label: "冷门试玩" },
    { maxPlayers: 9, price: 19, label: "人气起步" },
    { maxPlayers: 30, price: 39, label: "人气旺盛" },
    { maxPlayers: Infinity, price: 59, label: "全站爆款" },
  ];
  export function miniGamePlayPrice(players: number): number
  ```
- 成就定义 `MINI_GAME_ACHIEVEMENTS`（8 项，见 §四）+ `findMiniGameAchievement`
- `MiniGameOverview` 增字段：`playPrices: MiniGamePlayPrice[]`、`achievements: MiniGameAchievementState[]`
- `MiniGameRecord` 增可选 `charged?: number`（仅创建响应携带，列表不写）

### 2. shared/coins.ts
- `coinReasonLabel` 增 `"game_play"`→「游戏对局」、`"game_achievement"`→「游戏成就」
- `COIN_EARN_RULES` 增 `game_achievement` 规则（amount=0 占位，发放时用 options.amount 覆盖；ref 去重防重复领取）
- `COIN_PREMIUM_GAMES` 保留：历史买断用户永久免按局费（grandfathered），注释说明新语义

### 3. server/src/db.ts
- SCHEMA 新表（随 SCHEMA 常量幂等建表）：
  - `mini_game_achievements(user_id, achievement_id, unlocked_at, PK(user_id, achievement_id))`
  - `system_messages(id, user_id, kind 'achievement'|'shop', title, body, ref, created_at, read_at)` + `(user_id, created_at DESC)` 索引
- 新函数：
  - `getMiniGamePlayPrices(db, now)`：基于 getMiniGameTrending，无记录游戏 players=0→1 币
  - 按局扣费内嵌 `createMiniGameRecord`：记录插入与扣币同一事务（`db.inTransaction` 条件 BEGIN/COMMIT）；
    跳过条件：legacy 已买断（game_unlocks 有记录）或新游免费试玩期（前 3 天限免）；
    余额不足抛 402（派对房间已有 try/catch，不会炸房间）；返回 `charged`/`balanceAfter`
  - `evaluateMiniGameAchievements(db, realtime|null, userId, gameId, now)`：查全量统计→解锁新成就→
    写成就行 + 发币（ref=`achv:<id>` 去重）+ 写个人系统消息；realtime 可空（房间场景无广播）
  - 系统消息：`createSystemMessage`（ref 去重）/`listSystemMessages`/`markAllSystemMessagesRead`/`countUnreadSystemMessages`
  - 商店提醒 `syncMiniGameShopMessages(db, now)`：app_settings 快照对比价格档变化→全员消息；
    首次运行只写快照不发消息；新游上架提醒（ref=`newgame:<id>`）；消息 ref=`shop:<gameId>:<price>:<日期>` 防重复
- `getMiniGameOverview` 增 playPrices + achievements（我的状态）+ 调 syncMiniGameShopMessages

### 4. server/src/http.ts（+ miniGames.ts / partyGames.ts）
- POST `/api/miniapps/records`：删 premium 未解锁拦截；创建记录后若 `charged>0` → `broadcastCoinsSpent(reason "game_play")`；随后 `evaluateMiniGameAchievements`
- 新端点：`GET /api/system-messages`（messages + unread）；`POST /api/system-messages/read-all`
- `miniGames.ts`/`partyGames.ts` 每玩家战绩写入后追加 `evaluateMiniGameAchievements(..., realtime=null)`

### 5. app/src/types.ts / api.ts
- 类型同步：`MiniGamePlayPrice`、`MiniGameAchievementState`、`SystemMessage`、overview 新字段、record.charged
- api.ts：`fetchSystemMessages`、`markAllSystemMessagesRead`

### 6. app MiniAppsView.tsx + miniapps.css
- 卡片 / 游戏页价格标：「X 币/局」；legacy 买断显示「已买断」；限免显示「限免」
- 开局闸门：余额不足（balance < price 且非买断非限免）→ 弹窗引导去金币中心；余额够则正常玩，
  完成一局时服务端自动扣费（coins:updated 广播刷新余额）
- 移除解锁付费弹窗流程（requestUnlock → 改为余额不足提示）；保留买断标记
- 顶栏消息铃铛 + 未读红点；消息面板列成就/商店消息 + 全部已读
- 成就面板：8 项成就网格（已解锁亮起 + 奖励 + 时间）

### 7. 测试 server/test/miniapps.test.ts
- 定价档：0/5/15/50 人 → 1/19/39/59 币
- 扣费：足额扣费、余额不足 402、legacy 买断免费、限免不扣、事务原子
- 成就：首局解锁 + 发币、ref 去重、top3 判定
- 系统消息：创建/列表/已读、商店降价消息、新游消息、ref 幂等

## 四、成就目录（8 项）

| id | 名称 | 条件 | 奖励 |
|---|---|---|---|
| first_play | 初次亮相 | 完成第 1 局 | +5 |
| plays_10 | 小试身手 | 累计 10 局 | +10 |
| plays_50 | 游戏常客 | 累计 50 局 | +20 |
| plays_100 | 游戏达人 | 累计 100 局 | +50 |
| plays_500 | 传奇玩家 | 累计 500 局 | +100 |
| variety_5 | 博览群游 | 玩过 5 款不同游戏 | +15 |
| variety_15 | 全站通玩 | 玩过 15 款不同游戏 | +30 |
| top3 | 登上领奖台 | 任意游戏进全站榜前 3 | +20 |

## 五、验证步骤

1. `node --test server/test/*.test.ts` 全绿（当前 667 项，需非沙箱运行）
2. 本地 `PORT=8790 DB_PATH=.data/dev.db node server/src/index.ts` smoke：完成一局→余额扣减→系统消息出现
3. `bash scripts/vps-push.sh` 发布，`curl /api/version` 对 id；pet-widget 版本号不受影响

## 六、红线

- db.ts/http.ts/shared/miniapps.ts 含另一会话未提交改动（评价系统 + 3D 桌宠）：只追加，不重构不删改
- 发布前先 `git status --short` 确认文件状态，全部改动不 commit（跟随现有约定）
- 不动 COIN_PREMIUM_GAMES 历史买断用户的既有权益
