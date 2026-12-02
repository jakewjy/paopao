# 泡泡 · 金币机制（泡泡币 + 小泡泡）

> 需求原话：「入金币机制：1. 购买游戏：这个机制可以允许用户购买游戏，但价格不要设置太高。
> 2. 激励在线交流：这个功能的主要目的是激励用户在线使用这个 APP 交流。
> 3. 获取金币：获取金币的主要方式包括群聊活跃度等，发布朋友圈、发布广场等也可以获得金币。
> 4. 网站功能奖励：用户在这个网站上使用功能，也可以增加金币作为奖励。
> 5. 金币和虚拟形象名称：金币的名字可以自己定，虚拟形象也可以自己定。」
>
> 状态：**已实现**（2026-11-12，见 §十二 验收；共享契约在 `shared/coins.ts`）

## 一、一句话说清

用户每次「在泡泡里聊、发、玩、用功能」都会攒到 **泡泡币**；币只能买小程序商店里的
**付费游戏（39–59 币，买断永久可玩）**，不能充值、不能提现；**好友之间可以在送礼物时附赠泡泡币互赠
（每人每天送出 / 收到各 1314，见 [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)）**，
审核员还能在审核中心给任意成员送币（系统发放、不扣审核员余额，见
[COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md)）。
**金币的名字**和**虚拟形象（AI 宠物「小泡泡」）的名字**都由用户自己取，
默认「泡泡币」「小泡泡」，保存后全设备同步。

设计目标排序：

1. **激励在线交流**（第一目标）：群聊活跃、及时回好友、保持在线是最大来源；
2. **给使用功能一个正反馈**：发朋友圈 / 广场、玩一局、记心情、用 AI、设提醒都有币；
3. **让金币有去处但不制造压力**：商店里 7 款单人游戏，单价 39–59 币，认真用一天就够；
4. **绝不碰真钱**：没有充值、没有提现；好友之间只能通过送礼物附赠泡泡币互赠，有每日上限；
   审核员送币是系统发放、有审计，两者都不构成支付业务（见 [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)
   与 [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md)）。

## 二、三条设计原则

| 原则 | 具体做法 |
|---|---|
| **币是奖励，不是货币** | 只能靠站内行为获得；没有充值入口；**好友之间只能通过送礼物附赠互赠，每人每天送出 / 收到各 1314**（[GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)）；审核员送币是系统发放、不扣送币人余额、每笔留审计（[COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md)）；不能提现/兑换现金。 |
| **付费不伤社交** | 付费游戏全部是单人游戏；所有联机 / 派对 / 棋类游戏和聊天、通话、朋友圈等核心功能永远免费，不会出现「朋友没买就不能一起玩」。 |
| **服务端权威、防刷** | 每笔收支都走服务端账本 + 每日上限 + 唯一引用去重；客户端只能上报白名单里的「功能使用」事件；余额变化通过 WebSocket 同步给同一账号的所有设备。 |

## 三、名称自定义（需求 5）

- **金币名**：默认「泡泡币」，用户可在金币中心改成 1–8 个字（中文/emoji 都算 1 个），
  留空 = 恢复默认；名字只影响显示文案，不影响余额和规则。
- **虚拟形象名**：默认「小泡泡」（`AI_PET_SPEC.md` 的原创 Q 版 AI 宠物），
  可在金币中心改成 1–12 个字，留空 = 恢复默认；宠物快捷卡标题、无障碍标签、
  金币中心里的称呼都跟着变。
- 服务端保存自定义值（`coin_accounts.coin_name` / `avatar_name`），同账号换设备一致；
  每次保存过内容审核（`moderateText`），不通过返回 422。
- 名称长度按 Unicode 码点算，避免中文被 `String.length` 算成 2；输入框带字数提示。

## 四、赚币规则（需求 2 / 3 / 4）

规则表唯一事实来源：`shared/coins.ts` 的 `COIN_EARN_RULES`，服务端按表封顶，
客户端按同一张表渲染进度，两边不会对不上。所有自然日按**北京时间**切分（`coinDayKey`）。

### 4.1 每天来看看

| 任务 | 触发 | 奖励 | 每日上限 |
|---|---|---|---|
| 第一次见面礼 | 首次打开金币中心（懒创建账户时自动发） | +50 | 仅一次 |
| 每日签到 | 金币中心点「签到」；连续签到每天多 2 币 | +10 → 最高 +20 | 每天 1 次 |

### 4.2 在线交流（第一目标）

| 任务 | 触发 | 奖励 | 每日上限 |
|---|---|---|---|
| 群聊活跃 | 在群聊里发一条消息（服务端收到即算，不限消息类型） | +2 | 20（10 条） |
| 及时回复好友 | 单聊里收到好友消息后 5 分钟内回复（服务端判定） | +3 | 15（5 次） |
| 在线交流 | 页面可见时客户端心跳，每在线 10 分钟 +2 | +2 | 12（1 小时） |
| 发条语音 | 发一条语音消息 | +2 | 2（1 次） |

### 4.3 分享生活

| 任务 | 触发 | 奖励 | 每日上限 |
|---|---|---|---|
| 发布朋友圈 | 发布一条朋友圈动态（`POST /api/moments` 成功） | +8 | 16（2 条） |
| 发布到广场 | 发布时勾选「公开到广场」（`isPublic=true`）额外奖励 | +4 | 8（2 条） |

### 4.4 玩一玩

| 任务 | 触发 | 奖励 | 每日上限 |
|---|---|---|---|
| 玩一局小程序 | 完成一局游戏、写战绩成功（`POST /api/miniapps/records`） | +3 | 15（5 局） |
| 小程序玩满 1 小时 | 在小程序里打开小游戏、页面可见时累计（客户端每 30 秒上报，服务端按时间差累计） | +10 | 30（每满 1 小时一次，每天最多 3 小时） |
| 新游试玩任务 | 新游上架 14 天内，完成 1 / 3 / 5 局逐档领取（每款每档一次） | +3 / +8 / +15 | 200（异常兜底；每款最多 26） |

> 「小程序玩满 1 小时」可重复领取：玩满第 1 小时 +10、第 2 小时再 +10、第 3 小时再 +10，
> 每天封顶 30 币；计时口径 / 接口 / 防刷见 [MINIAPP_HOUR_COIN_SPEC.md](MINIAPP_HOUR_COIN_SPEC.md)。
>
> 「新游试玩任务」是**一次性**奖励，不是每日任务：每款新游的 3 档任务永久只发一次，
> 完整体验见 [MINIAPPS_NEWGAME_SPEC.md](MINIAPPS_NEWGAME_SPEC.md)。

### 4.5 体验网站功能（需求 4）

| 任务 | 触发 | 奖励 | 每日上限 |
|---|---|---|---|
| 记录心情 | 设置今天的心情（`PUT /api/me/mood`） | +2 | 2（1 次） |
| 用 AI 帮写 | AI 帮写/润色/翻译成功一次（`POST /api/ai/compose`） | +2 | 2（1 次） |
| AI 助手用满 1 小时 | 在 AI 助手单聊里、页面可见时累计（客户端每 30 秒上报，服务端按时间差累计） | +10 | 10（每天 1 次） |
| 文件传输助手 | 用文件传输助手发一次内容 | +2 | 2（1 次） |
| 打一通电话 | 发起一次音视频通话 | +3 | 3（1 次） |
| 设一个提醒 | 提醒中心新建一条提醒 | +1 | 1（1 次） |
| 换个主题 | 用户主动切换主题 / 外观（客户端白名单事件） | +1 | 1（1 次） |

> 每日理论最大值约 **150–160 币**（签到按连续天数 10–20；聊天 49 + 分享 24 + 游戏 45
> + 功能 21 = 139，加签到后 149–159；其中「小程序玩满 1 小时」最多 30、「AI 助手用满 1 小时」+10）。
> 付费游戏 39–59 币，即「认真用一天够买一款」。新手礼 50 + 签到 10 可以第一天就买一款 59 币游戏。
>
> 新游试玩任务是**一次性**的：6 款新游全做完最多 +156 币（每款 26），
> 只在上架 14 天窗口内可领，不计入上面的每日循环。

### 4.6 触发点实现位置（服务端权威）

| 规则 id | 落点 |
|---|---|
| `new_user_gift` / `daily_checkin` / `online_minutes` / `theme_switch` | `server/src/http.ts` 的 `/api/coins/*` 路由 |
| `group_message` / `quick_reply` / `voice_message` / `file_assistant` | `server/src/realtime.ts` 的 `message:send` 分支（消息落库后发放） |
| `call_start` | `server/src/realtime.ts` 的 `call:invite` / `gcall:invite` 分支 |
| `moment_post` / `moment_public` | `server/src/http.ts` `POST /api/moments` 成功后 |
| `mini_game` | `server/src/http.ts` `POST /api/miniapps/records` 成功后 |
| `new_game_trial` | `server/src/http.ts` `POST /api/miniapps/trial/claim` → `prepareMiniGameTrialClaim` 校验后 `grantCoinsSafe`（ref `newgame:<gameId>:<taskId>`） |
| `mini_game_hour` | `server/src/http.ts` `POST /api/coins/minigame-usage` → `server/src/db.ts` `reportMiniGameUsage()`（客户端 `app/src/App.tsx` 每 30 秒上报，见 [MINIAPP_HOUR_COIN_SPEC.md](MINIAPP_HOUR_COIN_SPEC.md)） |
| `mood_record` | `server/src/http.ts` `PUT /api/me/mood` 成功后 |
| `ai_compose` | `server/src/ai/routes.ts` `POST /api/ai/compose` 成功后 |
| `ai_assistant_hour` | `server/src/http.ts` `POST /api/coins/ai-assistant-usage` → `server/src/db.ts` `reportAiAssistantUsage()`（客户端 `app/src/App.tsx` 每 30 秒上报，见 [AI_ASSISTANT_HOUR_COIN_SPEC.md](AI_ASSISTANT_HOUR_COIN_SPEC.md)） |
| `reminder_create` | `server/src/http.ts` `POST /api/reminders` 成功后 |

发放一律调用 `server/src/coins.ts` 的 `grantCoinsSafe()`：内部调 `db.awardCoins`
（账本 + 每日上限 + 去重），成功后通过 `realtime.broadcastCoins` 给本人所有设备
推 `coins:updated`。**发放失败只记日志，绝不能让聊天/发朋友圈/玩游戏本身失败。**

## 五、游戏商店（需求 1）

### 5.1 价格（低到不用充值）

唯一目录：`shared/coins.ts` 的 `COIN_PREMIUM_GAMES`。只挑**单人随时能玩**的游戏，
除这 7 款外，其余所有游戏（含全部联机 / 派对 / 棋类）永久免费。

| 游戏 | 价格 | 游戏 | 价格 |
|---|---|---|---|
| 数独 Sudoku | 39 | 泡泡龙 Bubble | 39 |
| 扫雷 Minesweeper | 39 | 数字华容道 Unblock | 39 |
| 麻将连连看 Mahjong | 49 | 纸牌接龙 Klondike | 49 |
| 俄罗斯方块 Tetris | 59 | | |

> 2026-11-13 审计校正：文档原写「10 款」，但 `COIN_PREMIUM_GAMES` 实际只有 7 款，
> 且清单里的 Suika / FreeCell / Spider 并未进入 61 款游戏目录（不存在可买）。以代码为准改为 7 款。

### 5.2 购买 / 解锁规则

- 一次性买断、永久解锁（`game_unlocks` 表，按账号）；同一款重复购买返回 409。
- 余额不足返回 **402**，文案「还差 X 币，去赚一点再来」；不扣币、不改数据。
- 购买成功写一条负数明细（reason `game_unlock`），通过 WebSocket 同步余额。
- 已解锁的游戏在商店、全部小程序列表、游戏页都不再显示锁；刷新 / 换设备保持。
- 付费游戏在未解锁时：卡片显示「🔒 39 币」和购买按钮；点击卡片弹解锁确认；
  **服务端**在 `POST /api/miniapps/records` 也做校验（403），防止绕过前端刷战绩。
- **新游上架前 3 天限免**：填了 `launchedAt` 的付费游戏在限免期内无需购买即可玩，
  商店 / 全部小程序卡片显示「限免中」，服务端同样放行战绩；试玩结束后恢复原价。
  限免期内的战绩**不会**被老数据兼容迁移补成永久解锁（只补 `created_at < launchedAt` 的老战绩）。
  详见 [MINIAPPS_NEWGAME_SPEC.md](MINIAPPS_NEWGAME_SPEC.md)。
- 老数据兼容：首次升级时，种子账号里已经在付费游戏上有战绩的，自动补一条
  `price=0` 的解锁记录（`grandfathered=true`），不会出现「有战绩但进不去」。

## 六、接口契约

统一前缀 `/api`，全部需要登录。错误沿用现有格式 `{ "error": "中文文案" }`；
金币发放失败的用例一律不阻塞主流程。服务端时间由 `generatedAt` 返回。

### 6.1 `GET /api/coins/summary`

首次调用会懒创建金币账户并自动发放新手礼（写一条 `new_user_gift` 明细）。

```json
{
  "balance": 50, "lifetimeEarned": 50, "lifetimeSpent": 0, "todayEarned": 0,
  "coinName": "泡泡币", "avatarName": "小泡泡",
  "customCoinName": "", "customAvatarName": "",
  "defaultCoinName": "泡泡币", "defaultAvatarName": "小泡泡",
  "coinNameMax": 8, "avatarNameMax": 12,
  "checkin": { "checkedInToday": false, "streakDays": 0, "todayReward": 10, "nextReward": 12 },
  "newUserGift": { "amount": 50, "claimed": true },
  "rules": [
    { "id": "group_message", "label": "群聊活跃", "description": "在群里发一条消息 +2 币（每天最多 10 条）",
      "amount": 2, "dailyCap": 20, "group": "chat", "icon": "👥",
      "earnedToday": 0, "countToday": 0, "available": true, "complete": false, "usedToday": false }
  ],
  "premiumGames": [ { "gameId": "sudoku", "price": 39, "owned": false } ],
  "generatedAt": 1794400000000
}
```

### 6.2 `POST /api/coins/check-in`

请求体 `{}`。成功返回：

```json
{ "awarded": true, "amount": 10, "streakDays": 1, "balance": 60, "summary": { "...": "同 6.1" } }
```

已签到再调 → `409`「今天已经签过到了，明天再来（明天 +12）」。

### 6.3 `POST /api/coins/heartbeat`

页面可见时调用（首屏一次、之后每 5 分钟一次；`visibilitychange` 变可见时补一次）。
服务端两次心跳至少间隔 `COIN_HEARTBEAT_MIN_GAP_MS`（默认 60s），
每满 `COIN_HEARTBEAT_INTERVAL_MS`（默认 10 分钟）发一次在线奖励，按 `online_minutes` 每日上限封顶。

```json
{ "awarded": true, "amount": 2, "balance": 62, "countToday": 1 }
```

测试环境可用 `COIN_HEARTBEAT_INTERVAL_MS` / `COIN_HEARTBEAT_MIN_GAP_MS`
环境变量把间隔调小，端到端测试不必真等 10 分钟。

> 「AI 助手用满 1 小时」的时长上报是另一个接口（`POST /api/coins/ai-assistant-usage`），
> 见 §6.9；它和在线奖励独立累计，互不抵扣。

### 6.4 `POST /api/coins/events`

客户端白名单事件：目前只接受 `{ "event": "theme_switch" }`（用户主动切主题/外观）。
未知事件 400；重复触发按每日上限返回 `awarded:false`。

```json
{ "awarded": true, "amount": 1, "balance": 63, "reason": "theme_switch", "label": "换个主题" }
```

### 6.5 `GET /api/coins/transactions?limit=20&before=<createdAt>`

按时间倒序返回明细（`limit` 1–50，默认 20；`before` 作游标取更早一页）。

```json
{
  "items": [
    { "id": "ctx_...", "amount": 10, "balanceAfter": 60, "reason": "daily_checkin",
      "label": "每日签到", "detail": "连续签到 1 天", "createdAt": 1794400000000 }
  ],
  "before": 1794399000000
}
```

### 6.6 `PUT /api/coins/config`

```json
// 请求（两个字段都可选；空字符串 = 恢复默认）
{ "coinName": "小鱼干", "avatarName": "团子" }
// 响应
{ "coinName": "小鱼干", "avatarName": "团子", "customCoinName": "小鱼干", "customAvatarName": "团子" }
```

校验：长度（币名 1–8 / 形象名 1–12 码点）、内容审核；失败 400 / 422 并给出中文原因。
**超长直接返回 400 拒绝，不静默截断**（用户要能看到「最多 N 个字」）；空字符串 / 全空白 = 恢复默认名。
限流：每分钟 20 次。

### 6.7 `POST /api/miniapps/:gameId/unlock`

```json
{ "gameId": "sudoku", "price": 39, "owned": true, "balance": 11, "summary": { "...": "同 6.1" } }
```

错误：404 游戏不存在 / 400 该游戏不需要购买 / **409 已经解锁** / **402 金币不足**（带还差多少）。
同一游戏重复请求用唯一引用 `game_unlock:<gameId>` 去重，并发也不会扣两次。

### 6.8 WebSocket 事件

服务端在任何余额变化后给**本人所有在线设备**推：

```json
{ "type": "coins:updated", "balance": 62, "delta": 2, "reason": "group_message", "label": "群聊活跃" }
```

客户端收到后更新余额、刷新任务进度（防抖重拉 summary），并弹一个轻提示：
`群聊活跃 +2 泡泡币`（花币时 `解锁游戏 −39 泡泡币`）。

「AI 助手用满 1 小时」发币时同样推这个事件：`reason: "ai_assistant_hour"`、
`label: "AI 助手用满 1 小时"`、`delta: 10`，toast 显示「AI 助手用满 1 小时 +10 泡泡币」
（计时口径见 [AI_ASSISTANT_HOUR_COIN_SPEC.md](AI_ASSISTANT_HOUR_COIN_SPEC.md)）。

「小程序玩满 1 小时」发币时推 `reason: "mini_game_hour"`、`label: "小程序玩满 1 小时"`、
`delta: 10`，toast 显示「小程序玩满 1 小时 +10 泡泡币」（每满 1 小时发一次，每天最多 3 次；
计时口径见 [MINIAPP_HOUR_COIN_SPEC.md](MINIAPP_HOUR_COIN_SPEC.md)）。

> **审核员送币**（管理员专用）：`POST /api/admin/coins/gifts`、
> `GET /api/admin/coins/gifts?limit=&before=`、`GET /api/admin/users/:id/coins`。
> 币由系统发放、不扣审核员自己的余额，完整契约（金额规则、数据表、审计、错误文案）见
> [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md) §七 / §八。送币成功后也会推 §6.8 的
> `coins:updated` 事件（`reason: "admin_gift"`、`label: "审核员赠送"`）。
>
> **好友送礼附赠**（所有用户）：`POST /api/gifts/send` 新增可选 `coinAmount`（1–1314，
> 留空 / 0 = 不附赠）；附赠的币从送礼人余额真实转到收礼人余额，双方各一条
> `reason: "friend_gift"`、`label: "好友互赠"` 的明细；每人每天送出 / 收到各上限 1314。
> 送礼人收到一条合并的 `coins:updated`（`reason: "gift_send"`，delta = −礼物价 −附赠），
> 收礼人收到 `reason: "friend_gift"`、`delta = +附赠`。完整契约见
> [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)。

### 6.9 `POST /api/coins/ai-assistant-usage`

客户端在「AI 助手单聊且页面可见」时每 30 秒上报一次；服务端按两次上报的时间差累计秒数，
累计满 1 小时（默认 3600 秒）发 10 币，每天 1 次。完整规则见
[AI_ASSISTANT_HOUR_COIN_SPEC.md](AI_ASSISTANT_HOUR_COIN_SPEC.md)。

```json
// 请求（resume=true 表示刚进会话 / 页面刚变可见，只重置基线，不计离开时间）
{ "conversationId": "c_...", "resume": false }
// 响应
{ "awarded": true, "amount": 10, "balance": 160,
  "secondsToday": 3600, "goalSeconds": 3600, "complete": true }
```

- `secondsToday` 已封顶到 `goalSeconds`；`complete` 表示今天这个奖励是否已拿到；
- 会话校验：`conversationId` 必须是本人和「泡泡 AI 助手」的单聊，否则 400「这不是你的泡泡 AI 助手会话」；
  缺会话 id 400「缺少会话 id」；AI 入口不可用（kill switch / 被 AI 拉黑 / **AI 此刻真的能用**——平台 Key、自带 Key（BYOK）、
  本地小模型任一实际配置，比 `/api/ai/user/status` 的 `available` 更严，见 BUGFIXES 2026-11-12
  产品决策）400「泡泡 AI 助手当前不可用」，不写时长；
  限流 20 次/分钟（超了 429）；
- 时长由服务端算并单次封顶 `AI_ASSISTANT_PING_CAP_MS`（默认 60000 毫秒），客户端只上报「我在用它」，
  改请求参数刷不出更快的时间；发币成功推 §6.8 的 `coins:updated`（`reason: "ai_assistant_hour"`）。

### 6.10 `POST /api/coins/minigame-usage`

客户端在小程序里打开小游戏、页面可见时每 30 秒上报一次；服务端按两次上报的时间差累计秒数，
每满 1 小时（默认 3600 秒）发 10 币，每天最多 3 小时（30 币）。完整规则见
[MINIAPP_HOUR_COIN_SPEC.md](MINIAPP_HOUR_COIN_SPEC.md)。

```json
// 请求（resume=true 表示刚进游戏页 / 页面刚变可见，只重置基线，不计离开时间）
{ "gameId": "snake", "resume": false }
// 响应
{ "awarded": true, "amount": 10, "balance": 160,
  "secondsToday": 3600, "secondsThisHour": 0,
  "goalSeconds": 3600, "hoursToday": 1, "maxHoursToday": 3, "complete": false }
```

- `secondsToday` 已封顶到 `maxHoursToday × goalSeconds`；`secondsThisHour` 是当前这一小时的进度；
  `hoursToday` / `maxHoursToday` 是「今天已领几小时 / 最多几小时」，`complete` 表示今天是否已领满；
- 游戏校验：`gameId` 必须在 `shared/miniapps.ts` 的 `MINI_GAMES` 里，非法 400「这不是一个小游戏」；
  缺游戏 id 400「缺少游戏 id」；限流 20 次/分钟（超了 429）；
- 时长由服务端算并单次封顶 `MINI_GAME_PING_CAP_MS`（默认 60000 毫秒），客户端只上报「我在玩」，
  改请求参数刷不出更快的时间；发币成功推 §6.8 的 `coins:updated`（`reason: "mini_game_hour"`）。

### 6.11 `POST /api/miniapps/trial/claim`

新游试玩任务领奖。请求 `{ "gameId": "unblock", "taskId": "play_3" }`，
服务端校验：游戏存在 / 还在 14 天新游窗口 / 任务合法 / 自 `launchedAt` 起完成局数够 /
`newgame:<gameId>:<taskId>` 没领过。成功后按 `new_game_trial` 规则发币并返回：

```json
{ "gameId": "unblock", "taskId": "play_3", "awarded": true,
  "amount": 8, "balance": 70,
  "summary": { "...": "同 6.1" },
  "trial": { "games": [ { "...": "最新新游榜与我的任务状态" } ], "now": 1794542400000 } }
```

错误：409 已领过、400 局数不够 / 活动结束、404 游戏不存在、429 领奖太频繁。
完整规则与 UI 见 [MINIAPPS_NEWGAME_SPEC.md](MINIAPPS_NEWGAME_SPEC.md)。

## 七、数据模型（`server/src/db.ts`）

```sql
CREATE TABLE IF NOT EXISTS coin_accounts (
  user_id TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,
  lifetime_earned INTEGER NOT NULL DEFAULT 0,
  lifetime_spent INTEGER NOT NULL DEFAULT 0,
  coin_name TEXT NOT NULL DEFAULT '',      -- '' = 用默认名
  avatar_name TEXT NOT NULL DEFAULT '',
  last_checkin_day TEXT,                    -- 北京时间 YYYY-MM-DD
  checkin_streak INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at INTEGER,
  last_online_award_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS coin_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,                  -- 正赚负花
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT,
  ref TEXT,                                 -- 去重键，如 checkin:2026-11-12、gift、game_unlock:sudoku、newgame:unblock:play_3
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_ref
  ON coin_transactions(user_id, ref) WHERE ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON coin_transactions(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS coin_daily (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                        -- 北京时间 YYYY-MM-DD
  reason TEXT NOT NULL,
  earned INTEGER NOT NULL DEFAULT 0,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, reason)
);
CREATE TABLE IF NOT EXISTS game_unlocks (
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  price INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, game_id)
);
CREATE TABLE IF NOT EXISTS ai_assistant_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                        -- 北京时间 YYYY-MM-DD
  seconds INTEGER NOT NULL DEFAULT 0,       -- 当天累计秒数（封顶 goalSeconds）
  last_ping_at INTEGER,                     -- 上次上报时间，只用来算两次上报的间隔
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS mini_game_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                        -- 北京时间 YYYY-MM-DD
  seconds INTEGER NOT NULL DEFAULT 0,       -- 当天累计在玩秒数（封顶 maxHours × goalSeconds）
  last_ping_at INTEGER,                     -- 上次上报时间，只用来算两次上报的间隔
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
```

> 审核员送币的审计表 `coin_gifts`（谁、送给谁、多少、备注、时间）单独在
> [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md) §八 定义；送币不写 `coin_daily`，
> 收币人明细里写一条 `reason='admin_gift'` 的正数记录。

db 层函数（命名供参考，实现可微调）：

- `getOrCreateCoinAccount(db, userId, now)`：懒创建 + 新手礼（同一事务）；
- `awardCoins(db, userId, reason, { detail?, ref?, amount?, now? })`：按规则 / 每日上限 / ref 去重，
  返回 `{ awarded, amount, balance, rule } | null`；`BEGIN IMMEDIATE` 事务保证原子；
- `spendCoins(db, userId, { amount, reason, detail, ref, now })`：余额校验 + 原子扣减；
- `getCoinSummary(db, userId, now)`：组装 §6.1 响应（含签到状态、任务进度、商店）；
- `listCoinTransactions(db, userId, { limit, before })`；
- `giftCoins` / `listAdminCoinGifts` / `getAdminUserCoinBalance`：审核员送币、最近送出与对方余额
  （见 [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md) §八）；
- `setCoinNames(db, userId, { coinName?, avatarName? })`；
- `checkInCoins(db, userId, now)`、`heartbeatCoins(db, userId, now)`；
- `reportAiAssistantUsage(db, userId, conversationId, { resume?, now? })`：校验会话归属 → 按上报间隔累计
  今日秒数（单次封顶 60 秒）→ 满 1 小时发 10 币；`readAiAssistantUsageSeconds(db, userId, now?)`：今日秒数
  （`getCoinSummary` 用它算 `progressSeconds` / `goalSeconds` 进度）；
- `reportMiniGameUsage(db, userId, gameId, { resume?, now? })`：校验游戏 id → 按上报间隔累计今日秒数
  （单次封顶 60 秒）→ 每满 1 小时发 10 币（每天最多 3 小时）；`readMiniGameUsageSeconds(db, userId, now?)`：
  今日秒数（`getCoinSummary` 用它算当前这一小时的 `progressSeconds` / `goalSeconds` 进度）；
- `unlockMiniGame(db, userId, gameId, now)`、`isMiniGameUnlocked(db, userId, gameId)`、
  `listUnlockedGameIds(db, userId)`；
- 兼容迁移：`openDb` 末尾把「有付费游戏战绩但没有解锁记录」的老账号补 `price=0` 解锁。

## 八、前端入口与交互

| 位置 | 内容 |
|---|---|
| **侧栏底部** | 金币胶囊：`🫧 128`（展开态带币名，窄轨态只显示数字/图标）；点击打开金币中心。手机端同样可见。 |
| **金币中心**（新组件 `CoinCenter.tsx`） | 余额大数字 + 今日赚币 + 签到按钮（连签天数 / 明天多少）+ 每日任务（按 5 组分区，带进度和上限）+ 明细列表（分页加载更多）+ 名称设置（币名 / 形象名，实时字数，保存后全站文案立刻更新）+ 底部说明（不能充值/提现，好友间可随礼物互赠、有每日上限）。 |
| **审核中心 · 送币**（`AdminCoinGift.tsx`，审核员专用） | 第 6 个标签页「送币」：先输入金额（1–999999）→ 搜索手机号/昵称选择成员（含自己、不含 AI 账号）→ 选填备注（≤30 字）→ 送出；下方「最近送出」按时间倒序。币由系统发放、不扣审核员余额，完整说明见 [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md) §六。 |
| **设置页** | 新分组「金币与虚拟形象」：当前币名 / 形象名、余额、两个入口（打开金币中心 / 去小程序商店）。 |
| **小程序首页** | Hero 上的余额胶囊 + 「游戏商店」区块（7 款付费游戏、价格、已拥有/购买）；全部游戏卡片对未解锁的付费游戏显示锁和价格；点锁卡片 → 解锁确认弹窗（余额不足时按钮引导去赚币）；解锁成功后直接进入游戏。 |
| **AI 宠物「小泡泡」** | 快捷卡标题 / 无障碍标签用用户自定义的形象名；快捷卡底部显示金币余额并提供「金币中心」入口。 |
| **全局** | 登录后拉一次 `summary`；页面可见时按 5 分钟心跳；监听 `coins:updated` 更新余额 + toast；用户主动切主题时上报 `theme_switch`；在 AI 助手单聊里且页面可见时每 30 秒上报使用时长（`/api/coins/ai-assistant-usage`，失败静默，进度见金币中心）。 |

交互细节：

- 金币中心用现有 `Modal` 组件（桌面居中、手机底部浮层），Esc / 点遮罩关闭；
- 签到按钮签到成功后变成「已签到 · 连续 N 天」，并飘一个 `+10` 动效（尊重减少动态效果）；
- 任务进度条 = `earnedToday / dailyCap`，完成的任务打勾并降饱和；
- 金额一律用等宽数字，币名走 `coinName`，同时保留「币」单位提示；
- 深色 / 毛玻璃 / 8 套主题、手机 390×844、iPad、桌面都适配；触控目标 ≥ 44px；
- toast 复用 App 现有 `showToast`，连续获得时合并展示，不刷屏。

### 8.1 data-testid 约定（端到端测试用）

| testid | 含义 |
|---|---|
| `coin-balance` | 侧栏金币胶囊（显示余额） |
| `coin-center` | 金币中心根节点 |
| `coin-center-close` | 关闭按钮 |
| `coin-checkin` | 签到按钮 |
| `coin-checkin-streak` | 连续签到天数文案 |
| `coin-task-<id>` | 任务卡（如 `coin-task-group_message`） |
| `coin-task-progress-<id>` | 任务进度文案 |
| `coin-name-input` / `avatar-name-input` | 币名 / 形象名输入框 |
| `coin-name-save` | 保存名称按钮 |
| `coin-tx-list` / `coin-tx-item` | 明细列表 / 单条明细 |
| `coin-balance-value` | 金币中心余额大数字 |
| `miniapps-shop` | 小程序首页「游戏商店」区块 |
| `game-buy-<id>` | 商店里某款游戏的购买按钮 |
| `game-owned-<id>` | 已拥有的标记 |
| `game-locked-<id>` | 全部小程序里带锁的卡片 |
| `coin-page-toast` | 金币中心内的操作反馈 |

## 九、防刷与合规

- **服务端权威**：聊天、朋友圈、游戏、心情、提醒、通话、AI 全部由服务端事件发放；
  客户端能上报的只有 `theme_switch` 白名单事件（每天 1 次）和「自己正在用 AI 助手」的时长心跳
  （秒数由服务端算，见下）。
- **每日上限 + 唯一引用**：每个原因按 `coin_daily` 封顶；签到按 `checkin:<day>`、
  新手礼按 `gift`、解锁按 `game_unlock:<gameId>` 做唯一去重，多端并发也不会重复加/扣。
- **时长由服务端算**：`/api/coins/ai-assistant-usage` 只报「我在用它」，服务端按两次上报时间差累计、
  单次封顶 `AI_ASSISTANT_PING_CAP_MS`（默认 60 秒）；`resume` 只重置基线，离开 / 切后台的时间不计，
  改上报间隔也快不进 1 小时。
- **会话归属校验**：时长上报只接受本人和「泡泡 AI 助手」的那条单聊 id
  （服务端用 `getOrCreateAiAssistantConversation` 比对），传别人 / 随便的 id 返回 400 且不写数据。
- **限流**：签到、心跳、名称修改、解锁、AI 助手时长上报（20 次/分钟）各自 `allowRate` 限流；
  心跳额外要求最小间隔。
- **原子账本**：余额、流水、每日汇总在同一事务里更新；扣币先校验余额，余额永不为负。
- **不涉及真钱**：无充值、无提现、无现金兑换；好友之间只能通过送礼物附赠泡泡币互赠
  （每人每天送出 / 收到各 1314，见 [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)）；
  审核员送币是单向系统发放、每笔留审计、不扣审核员余额（[COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md)）；
  页面上明确写「虚拟奖励」，与 1.0「不做钱包 / 余额 / 真实转账」的产品边界一致。
- 名称与明细 `detail` 走 `moderateText`，违规内容拒绝保存。

## 十、文件清单与分工

| 文件 | 内容 |
|---|---|
| `shared/coins.ts` | 规则 / 价格 / 名称校验 / 接口类型（前后端共用，已写） |
| `server/src/db.ts` | 6 张表、账本函数、汇总、签到、心跳、解锁、AI 助手 / 小游戏使用时长、老数据兼容 |
| `server/src/coins.ts`（新） | `grantCoinsSafe()`：发放 + 广播 + 吞异常，供各路由复用 |
| `server/src/http.ts` | `/api/coins/*`（含 AI 助手 / 小游戏时长上报）、`/api/miniapps/:id/unlock`、7 处发放 hook、战绩付费校验 |
| `server/src/realtime.ts` | `message:send` 聊天类发放、`call:invite` 发放、`broadcastCoins` |
| `server/src/ai/routes.ts` | AI 帮写成功后发放 |
| `server/test/coins.test.ts`（新） | 服务端单测（账本/上限/去重/解锁/命名/付费校验/签到/心跳/跨天/AI 助手与小程序时长累计与 resume/发币广播） |
| `app/src/api.ts` / `types.ts` | 客户端 API 与类型 |
| `app/src/components/CoinCenter.tsx`（新） / `app/src/coin.css`（新） | 金币中心 |
| `app/src/components/Sidebar.tsx` | 金币胶囊入口 |
| `app/src/components/SettingsModal.tsx` | 金币与虚拟形象分组 |
| `app/src/components/miniapps/MiniAppsView.tsx` | 余额胶囊、游戏商店、锁卡片与解锁流程、`onActiveGameChange` 上报当前打开的小游戏 |
| `app/src/components/AiPet.tsx` | 形象名 / 余额 / 金币中心入口 |
| `app/src/App.tsx` | 状态、心跳、`coins:updated`、toast、主题上报、AI 助手 / 小游戏时长上报、组件接线 |
| `scripts/test-coins.mjs`（新） | Playwright 端到端 + 截图（`shots/coins/`） |
| `scripts/test-ai-usage.mjs`（新） | AI 助手时长奖励 Playwright 端到端 + 截图（`shots/ai-usage/`） |
| `scripts/test-miniapp-hour.mjs`（新） | 小程序时长奖励 Playwright 端到端 + 截图（`shots/miniapp-hour/`） |
| `COIN_GIFT_SPEC.md` | 审核员送币（系统发放、不扣审核员余额、每笔审计）单独规格，本文只在原则 / 接口处交叉引用 |
| `MINIAPP_HOUR_COIN_SPEC.md` | 「小程序玩满 1 小时 +10」单独规格（计时口径 / 接口 / 数据 / 防刷），本文只在规则与接口处交叉引用 |
| `AI_ASSISTANT_HOUR_COIN_SPEC.md` | 「AI 助手用满 1 小时 +10」单独规格（计时口径 / 接口 / 数据 / 防刷），本文只在规则与接口处交叉引用 |
| `COIN_SPEC.md` / `APP_README.md` / `features.json` | 文档与功能公告 |
| `package.json` | `test:coins` / `test:ai-usage` / `test:miniapp-hour` 脚本 |

## 十一、端到端验收标准（Playwright）

1. **新手礼**：全新账号登录 → 侧栏金币胶囊显示 50 → 打开金币中心 → 余额 50，
   明细里有「第一次见面礼 +50」，再来一次刷新不会重复发。
2. **签到**：签到 → 余额 +10、按钮变「已签到 · 连续 1 天」；再次点击不可用；
   连续签到用可控时钟（直接构造 DB 记录或把 `now` 注入测试）验证第 2 天 +12。
3. **群聊赚币**：在群聊发 1 条消息 → 余额 +2、任务进度 2/20、toast「群聊活跃 +2」；
   连发到上限后余额不再增加（服务端封顶）。
4. **朋友圈 / 广场**：发一条朋友圈 +8；公开到广场再 +4，任务进度正确。
5. **网站功能**：记心情 +2、新建提醒 +1、切主题 +1（客户端事件）、AI 帮写 +2（stub）。
6. **在线奖励**：测试环境把心跳间隔调小 → 两次心跳后 +2，第二次过快不发。
7. **购买游戏**：余额不足时点购买 → 提示还差多少、余额不变；补够后购买 39 币游戏 →
   余额 −39、锁消失、刷新仍已拥有、战绩接口不再拒绝；重复购买提示已有。
8. **命名**：币名改「小鱼干」、形象名改「团子」→ 金币中心余额单位、侧栏胶囊、
   设置页、宠物卡片标题全部更新；刷新/换标签页保持；清空保存恢复「泡泡币 / 小泡泡」；
   超长（>8 / >12）与空名有明确提示。
9. **多端同步**：同一账号两个标签页，A 页发群消息 → B 页余额自动 +2（WebSocket）。
10. **回归**：无 console error / pageerror；金币中心在 390×844 手机视口不横向溢出、
    在深色 / 毛玻璃主题下可读；现有 server 测试全绿（尤其 miniapps / moments / ai 相关）。
11. **AI 助手时长奖励**：在 AI 助手单聊里停留 → 金币中心「AI 助手用满 1 小时」的进度文案开始增长；
    切到朋友圈 / 附近 / 小程序 / 别的会话或切后台后不再增长，切回来继续累计（离开时段不计）；
    把 `AI_ASSISTANT_HOUR_GOAL_SECONDS` 调小后满目标 → 余额 +10、任务卡「已完成 · +10」、toast 出现；
    刷新 / 重新登录仍显示已完成；直接 POST 非 AI 会话返回 400。详见
    [AI_ASSISTANT_HOUR_COIN_SPEC.md](AI_ASSISTANT_HOUR_COIN_SPEC.md) §十。
12. 截图：金币中心（桌面 / 手机 / 深色）、游戏商店、购买确认、命名保存后、宠物卡余额、
    签到成功、余额不足提示、AI 助手时长任务（未完成 / 已完成）。
13. **小程序玩满 1 小时奖励**：在小程序里打开一款小游戏 → 金币中心「玩一玩」的
    「小程序玩满 1 小时」进度开始增长；退回小程序首页 / 切到别的页面 / 切后台后不再增长，
    切回来继续累计（离开时段不计）；把 `MINI_GAME_HOUR_GOAL_SECONDS` 调小后每满一轮
    → 余额 +10、任务卡出现「今日 +10/30」、toast「小程序玩满 1 小时 +10 泡泡币」，
    第 2 轮再 +10（每天最多 3 轮 / 30 币）；非法游戏 id 返回 400。详见
    [MINIAPP_HOUR_COIN_SPEC.md](MINIAPP_HOUR_COIN_SPEC.md) §十。

## 十二、状态

- [x] 共享契约 `shared/coins.ts`（2026-11-12）
- [x] 服务端账本 / 接口 / 发放 hook / 单测
- [x] 前端金币中心 / 商店 / 命名 / 入口 / 多端同步
- [x] 端到端验收 + 截图
- [x] `APP_README.md` / `features.json` / 公告同步
- [x] 审核员送币（2026-11-12，系统发放，单独文档 [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md)）
- [x] 「AI 助手用满 1 小时 +10」（2026-11-12，规则 / 接口 / 进度展示，单独文档 [AI_ASSISTANT_HOUR_COIN_SPEC.md](AI_ASSISTANT_HOUR_COIN_SPEC.md)）
- [x] 「小程序玩满 1 小时 +10（每天最多 3 小时）」（2026-11-12，规则 / 接口 / 进度展示，单独文档 [MINIAPP_HOUR_COIN_SPEC.md](MINIAPP_HOUR_COIN_SPEC.md)）
