# 泡泡 · AI 助手使用满 1 小时奖励（每天 +10 泡泡币）

> 需求原话：「添加每天累计使用泡泡AI助手大于等于1小时就奖励10泡泡币的机制」
>
> 状态：**已实现**（2026-11-12）。共享契约在 `shared/coins.ts`；服务端 `server/src/db.ts`
> （`ai_assistant_usage` 表 + `reportAiAssistantUsage` / `readAiAssistantUsageSeconds`）+
> `server/src/http.ts`（`POST /api/coins/ai-assistant-usage`）；客户端 `app/src/App.tsx`（30 秒上报）+
> `app/src/components/CoinCenter.tsx`（进度文案）。单测 `server/test/coins.test.ts`；
> 端到端 `scripts/test-ai-usage.mjs`（截图在 `shots/ai-usage/`）。

## 一、一句话说清

每天（北京时间自然日）在「泡泡 AI 助手」单聊里、页面可见地累计使用满 **60 分钟**，
服务端发 **10 泡泡币**，每天最多 1 次；切到别的页面 / 切后台 / 离开会话的时间都不算。
进度显示在金币中心「体验网站功能」组：「已累计 X 分钟 / 60 分钟」→「已完成 · +10」。

## 二、计时口径（什么算使用，什么不算）

只认一个事实：**用户正停在自己和「泡泡 AI 助手」的那条单聊里，而且页面可见**。
客户端每 30 秒上报一次「我在用它」（`POST /api/coins/ai-assistant-usage`），
**累计秒数由服务端按两次上报的时间差计算**，客户端不提交「用了多久」。

| 场景 | 算不算 | 判定 / 落点 |
|---|---|---|
| 停在 AI 助手单聊，页面可见 | ✅ | 每 30 秒一拍，按真实时间差累计（`App.tsx` 的 `useEffect`） |
| 桌面双栏（`device.twoPane`），聊天页里左右同屏 | ✅ | `view === "chat"` 且当前会话是 AI 助手就算（AI 会话始终可见） |
| 手机单栏，停在 AI 会话 | ✅ | 需 `mobileChat` 为真（聊天已展开） |
| 手机单栏，回到会话列表 | ❌ | `mobileChat` 为假 → `aiConversationId` 为 null，上报停止 |
| 切到朋友圈 / 附近 / 小程序 / 别的会话 | ❌ | `view !== "chat"` 或当前会话不是 AI → 上报停止 |
| 切后台、锁屏、切到别的标签页 | ❌ | `document.visibilityState !== "visible"` 时不发请求；回来先 `resume` 重建基线 |
| 离开 10 分钟后回来 | ❌（只有离开时段不计） | `resume: true` 只重置基线（`delta = 0`），离开的时间不会被补计 |
| 断网 / 睡眠很久后的第一拍 | 最多计 60 秒 | 单次上报封顶 `AI_ASSISTANT_PING_CAP_MS`（默认 60000） |
| 跨过北京时间 0 点 | 新的一天从 0 开始 | 按 `day`（北京时间 `YYYY-MM-DD`）分行；新一天首拍只建基线 |
| 两台设备同时停在 AI 会话 | 不翻倍 | 每用户每天只有一条记录，按「上次上报时间」累计真实时间；奖励每天只发一次 |
| 直接 POST 一个非 AI 会话 | ❌ 400 | 会话归属校验失败，不写任何时长 |

补充：秒数按 `floor(毫秒 / 1000)` 只记整秒，单日累计封顶 `goalSeconds`（默认 3600）。
30 秒一拍通常记 30 秒；定时器抖动时按实际间隔记（29 秒就记 29 秒，不会多给）。

## 三、赚币规则与每日上限

唯一事实来源：`shared/coins.ts` 的 `COIN_EARN_RULES` 里 `id: "ai_assistant_hour"` 这一条：

| 字段 | 值 |
|---|---|
| id | `ai_assistant_hour` |
| label | AI 助手用满 1 小时 |
| description | 每天累计使用泡泡 AI 助手满 1 小时 +10 币（每天 1 次） |
| amount / dailyCap | 10 / 10 |
| group | `feature`（金币中心「体验网站功能」组） |
| icon | 🤖 |
| oncePerDay | `true` |

- 发币记录进 `coin_daily(reason='ai_assistant_hour')`：`oncePerDay` 先挡当天重复触发，
  `dailyCap = 10` 再兜底，两重保证**一天最多 10 币**。
- 明细：`coin_transactions` 一条 `amount=10`、`reason='ai_assistant_hour'`、
  `detail='累计使用泡泡 AI 助手满 60 分钟'`（目标秒数被环境变量调小时文案按分钟四舍五入，至少「满 1 分钟」）。
- 金币中心「体验网站功能」组原本 11 币/天（记心情 2 + AI 帮写 2 + 文件传输助手 2 + 通话 3 +
  提醒 1 + 换主题 1），加上本规则后为 21 币/天。

## 四、接口契约

### 4.1 `POST /api/coins/ai-assistant-usage`

需要登录（`Authorization: Bearer <token>`，沿用统一鉴权）。请求体：

```json
{ "conversationId": "c_...", "resume": false }
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `conversationId` | 是 | 当前打开的那条单聊 id；**必须是自己和「泡泡 AI 助手」的那条会话** |
| `resume` | 否 | `true` = 刚进会话 / 页面刚变可见，只重置基线、不计离开时间；服务端只认严格布尔 `true` |

成功响应 `200`：

```json
{
  "awarded": true, "amount": 10, "balance": 160,
  "secondsToday": 3600, "goalSeconds": 3600, "complete": true
}
```

| 字段 | 含义 |
|---|---|
| `awarded` | 这一次上报是否刚好凑满目标并发币（同一天只有一次为 `true`） |
| `amount` | 本次发放的币数（没发是 0） |
| `balance` | 发放后的余额 |
| `secondsToday` | 今天累计使用秒数（已封顶到 `goalSeconds`） |
| `goalSeconds` | 今日目标秒数（默认 3600） |
| `complete` | 今天这个奖励是否已经拿到 |

错误：

| HTTP | 文案 | 触发 |
|---|---|---|
| 400 | 缺少会话 id | `conversationId` 为空 / 只有空白 |
| 400 | 这不是你的泡泡 AI 助手会话 | 传了别人 / 随便的会话 id |
| 400 | 泡泡 AI 助手当前不可用 | 入口不可用（kill switch `AI_USER_CHAT_DAILY=0` / 没有平台或自己的可用 AI / 被 AI 拉黑），和 `/api/ai/user/status` 的 `available` 同一套判定；被拒绝的上报不写时长 |
| 429 | 上报太频繁了，休息一下 | 同一用户超过 20 次/分钟 |
| 401 | 登录已失效，请重新登录 | 没带 token / token 失效 / 账号被注销或被禁用（统一鉴权） |

限流：`allowRate("coin-ai-usage:<userId>", 20, 60_000)`。正常节奏 2 次/分钟
（两台设备同时也就 4 次/分钟），不挡真实使用，只挡脚本狂刷。

### 4.2 WebSocket 广播

发币成功时通过 `broadcastCoinsSafe` 给本人所有设备推（和 `COIN_SPEC.md` §6.8 同一套事件）：

```json
{ "type": "coins:updated", "balance": 160, "delta": 10,
  "reason": "ai_assistant_hour", "label": "AI 助手用满 1 小时" }
```

客户端收到后更新余额、刷新任务进度，并弹轻提示「AI 助手用满 1 小时 +10 泡泡币」。

## 五、数据模型（`server/src/db.ts`）

```sql
CREATE TABLE IF NOT EXISTS ai_assistant_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                       -- 北京时间 YYYY-MM-DD（和金币一致）
  seconds INTEGER NOT NULL DEFAULT 0,
  last_ping_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
```

- `day`：北京时间自然日（`coinDayKey`），和签到 / 每日上限同一口径；
- `seconds`：当天累计秒数，单日封顶 `goalSeconds`（默认 3600），只增不减；
- `last_ping_at`：上一次上报的毫秒时间戳，**只用来算「这次离上次多久」**；
- 每用户每天一条（`PRIMARY KEY (user_id, day)`），跨天自然换行。

DB 函数：

| 函数 | 作用 |
|---|---|
| `reportAiAssistantUsage(db, userId, conversationId, { resume?, now? })` | 校验会话归属 → 事务内累计秒数 → 满目标发 10 币 → 返回上面 6 个字段；`now` 可注入（单测用可控时钟） |
| `readAiAssistantUsageSeconds(db, userId, now?)` | 今天累计秒数（没有记录返回 0） |

`getCoinSummary` 在 `ai_assistant_hour` 这条规则上额外带 `progressSeconds` / `goalSeconds`
（`progressSeconds = min(当天秒数, goalSeconds)`），其它规则没有这两个字段。

## 六、前端交互

**App（`app/src/App.tsx`）**：只在「聊天页 + AI 助手会话可见」时上报，条件精确为

```
view === "chat" && (device.twoPane || mobileChat)
  && activeConversation?.kind === "direct" && activeConversation.peer.isAi
```

- 进入会话 / 条件变为真：先发一拍 `resume: true` 建基线；
- 之后 `setInterval` 每 `COIN_AI_ASSISTANT_PING_INTERVAL_MS`（30 秒）发一拍 `resume: false`；
- `visibilitychange` 变可见：再发一拍 `resume: true`（离开的这段时间不计）；
- 页面不可见时 `beat()` 直接 return，不发请求；
- 请求失败 `.catch(() => undefined)` 静默，**不影响聊天**；
- 返回 `awarded` 时用响应里的 `balance` 立即同步余额，并防抖刷新一次 summary（`refreshCoinSummary(900)`）。

**金币中心（`app/src/components/CoinCenter.tsx`）**：

| 状态 | 任务卡文案 | 进度条 |
|---|---|---|
| 未完成 | `已累计 X 分钟 / 60 分钟`（不足 1 分钟显示「N 秒」；分钟向下取整，90 秒显示「1 分钟」） | `progressSeconds / goalSeconds` 四舍五入 |
| 已完成 | `已完成 · +10`（打勾、卡片降饱和） | 100% |

任务卡 testid：`coin-task-ai_assistant_hour`、`coin-task-progress-ai_assistant_hour`。
toast：本机或其它设备发币都会收到 `coins:updated`，弹「AI 助手用满 1 小时 +10 泡泡币」，
余额与「已完成」状态在多端实时同步。

## 七、防刷与边界

- **服务端权威**：客户端只上报「我在用它」，秒数、发不发币、发多少全部由服务端算；
  改前端参数最多让某一拍不被计入，改不出更快的时间。
- **会话归属校验**：服务端用 `getOrCreateAiAssistantConversation(db, userId)` 取「本人 AI 单聊 id」，
  与请求里的 `conversationId` 比对，不一致 400 且不写任何数据（校验放在事务外）。
- **入口可用性门禁**：接口先看 `getAiUserStatus(db, userId).available`（和前端入口同一套判定：
  kill switch / 没有可用 AI / 被 AI 拉黑都算不可用），不可用直接 400「泡泡 AI 助手当前不可用」，
  不累计也不发币——入口都隐藏了，不能靠直接调接口白拿时长。
- **resume 不是加时间**：`resume: true` 只把 `last_ping_at` 重置为当前时间，`delta` 记 0；
  离开 / 切后台的时长不会被补计。
- **单次封顶 60 秒**：`delta = min(now - last_ping_at, AI_ASSISTANT_PING_CAP_MS)`；
  断网一小时再回来也只算 60 秒，不能靠一次上报补满。
- **29/30 秒节奏**：客户端 30 秒一拍，服务端按真实时间差向下取整到秒；定时器略早 / 略晚都按实际值记，
  单拍不会超过 60 秒。刷满 1 小时仍需要约 1 小时真实在线时长，脚本无法快进。
- **跨天重置**：`day` 按北京时间；新一天没有记录 → 首拍 `delta = 0`，跨夜时间不计，
  与签到 / 每日上限的口径一致。
- **多设备**：同一用户每天一条记录、`last_ping_at` 全局共享，两台设备同时开着也按真实时间累计，
  不会翻倍；其中一台 `resume` 会重置基线，最多让累计略少于真实时长；奖励 `oncePerDay` 每天一次。
- **与在线奖励的区别**：`online_minutes` 看「任意页面可见」每 10 分钟 +2（每天上限 12）；
  本规则只看「AI 助手会话可见」满 60 分钟 +10（每天一次）。两套奖励独立，可以同时累计。
- **余额上限**：发币仍走 `awardCoinsInTx`，受 `COIN_MAX_BALANCE = 9,999,999` 保护。

## 八、环境变量（只给测试 / 演示）

| 变量 | 默认 | 作用 | 注意 |
|---|---|---|---|
| `AI_ASSISTANT_HOUR_GOAL_SECONDS` | `3600` | 「用满 1 小时」的目标秒数；调小后 e2e 不用真等 1 小时 | 只接受 ≥1 的整数，其它值回落 3600；**只给测试 / 演示，正式环境不要设置** |
| `AI_ASSISTANT_PING_CAP_MS` | `60000` | 单次上报最多计入的毫秒数 | 接受 ≥0 的整数（`0` = 不累计，调试用）；**只给测试 / 演示，正式环境不要设置** |

两个变量都只影响本规则，不影响其它金币规则；服务端单测在 `finally` 里删除它们，避免污染其它用例。

## 九、文件清单

| 文件 | 内容 |
|---|---|
| `shared/coins.ts` | 规则 `ai_assistant_hour`（amount / dailyCap / oncePerDay / icon）+ `COIN_AI_ASSISTANT_GOAL_SECONDS` / `COIN_AI_ASSISTANT_PING_INTERVAL_MS` + 响应类型 `CoinAiAssistantUsageResult` |
| `server/src/db.ts` | `ai_assistant_usage` 表、`reportAiAssistantUsage`、`readAiAssistantUsageSeconds`、`coinAiAssistantGoalSeconds` / `coinAiAssistantPingCapMs`、`getCoinSummary` 的 `progressSeconds` / `goalSeconds` |
| `server/src/http.ts` | `POST /api/coins/ai-assistant-usage`：鉴权 + 限流 + 校验 + 发币后 WS 广播 |
| `app/src/api.ts` | `reportAiAssistantUsage(conversationId, resume)` |
| `app/src/App.tsx` | `aiConversationId` 判定 + 30 秒心跳 effect + `visibilitychange` 重建基线 |
| `app/src/components/CoinCenter.tsx` | 时长任务进度文案 / 进度条（`formatUsageDuration`） |
| `server/test/coins.test.ts` | 2 条单测（见 §十） |
| `scripts/test-ai-usage.mjs` | Playwright e2e（独立构建 / 独立端口 8832 / 全新临时库，截图 `shots/ai-usage/`） |
| `AI_ASSISTANT_HOUR_COIN_SPEC.md` / `COIN_SPEC.md` / `APP_README.md` / `features.json` | 本文 + 文档与公告同步 |

## 十、验收

### 10.1 服务端单测（`server/test/coins.test.ts`）

1. **「AI 助手使用时长：服务端按上报间隔累计、resume 不计离开、满 1 小时 +10、跨天重置」**
   - 非 AI 会话 → 400；首拍 `resume` 只建基线（`secondsToday=0`）；
   - 30 秒后 +30、再 60 秒 +60（按上报间隔累计）；一次上报隔了 10 分钟（断网 / 页面卡住）
     最多只计 60 秒（单次封顶）；离开后 `resume` 回来不补计离开时间；
   - 继续每 60 秒一拍到 3600 秒 → `awarded=true`、`amount=10`、`complete=true`；
   - 再上报不重复发；summary 里 `earnedToday=10`、`countToday=1`、`progressSeconds=3600`；
   - 明细有一条 `reason='ai_assistant_hour'` 的 10 币；第二个自然日从 0 重新累计并可再发一次。
2. **「AI 助手使用时长接口：会话校验、按上报累计发 10 币并广播 coins:updated」**
   - 缺会话 / 非 AI 会话 → 400；`AI_ASSISTANT_HOUR_GOAL_SECONDS=2` 时上报累计满目标发 10 币；
   - WebSocket 收到 `reason='ai_assistant_hour'`、`label='AI 助手用满 1 小时'`、`delta=10`；
   - summary 进度为 2/2；再上报不重复发。
3. **「AI 助手时长接口：AI 不可用时 400 且不写时长、同一用户 1 分钟最多 20 次上报」**
   - `AI_USER_CHAT_DAILY=0`（kill switch）时入口隐藏、接口也 400「泡泡 AI 助手当前不可用」，
     summary 里 `progressSeconds` 仍是 0（被拒绝的上报不写数据）；
   - 同一账号连续上报：前 20 次 200，第 21 次 429「上报太频繁了，休息一下」。

```bash
node --test server/test/coins.test.ts
```

### 10.2 浏览器端到端（`scripts/test-ai-usage.mjs`，截图 `shots/ai-usage/`）

脚本自带独立构建 / 独立端口（默认 8832）/ 全新临时库，断言口径：

- 登录后进入 AI 助手单聊，`progressSeconds` 从 0 开始（`resume=true` 只建基线）；
- 目标调小（`AI_ASSISTANT_HOUR_GOAL_SECONDS=120`）后，第 2 拍任务卡文案「已累计 30 秒 / 2 分钟」、
  `data-complete="false"`，余额仍是新手礼 50（没提前发币）；
- 继续停留约 90 秒满 2 分钟 → 余额 50 → 60、收到 WebSocket `coins:updated` 的 toast
  「AI 助手用满 1 小时 +10 泡泡币」、任务卡 `data-complete="true"` /「已完成 · +10」；
- 每天 1 次：再上报（`resume=true`）不重复发币、余额不变；
- 桌面 1440×900 与手机 390×844 各留截图，全程 0 pageerror / console.error；
- 不覆盖 `dist/`、不用 8787 / 8788 等既有端口，只写 `.data/ai-usage-e2e.db` 临时库。

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-usage.mjs
```

> 说明：e2e 脚本由验证任务产出并执行；本文只描述断言口径，具体通过数字以 Lead 的验收记录为准。

### 10.3 验收清单

| # | 检查 | 覆盖方式 |
|---|---|---|
| 1 | 只在「AI 助手单聊 + 页面可见」计时（切走 / 后台 / 回列表停止） | 代码 `aiConversationId` + 单测（非 AI 会话 400）+ e2e（可见状态、未提前发币） |
| 2 | `resume` 不计离开时间 | 单测（离开 10 分钟后仍 90 秒）+ e2e（首拍基线 0） |
| 3 | 单次上报封顶 60 秒，不能一次刷满 | 单测（60 秒间隔） |
| 4 | 满 3600 秒发 10 币，每天 1 次 | 单测 + e2e |
| 5 | 金币中心进度文案 / 完成态 / 进度条 | e2e |
| 6 | WS `coins:updated(reason=ai_assistant_hour)` + toast | 单测 + e2e |
| 7 | 跨天重置（北京时间 0 点） | 单测 |
| 8 | 会话归属校验 400，且不写数据 | 单测 + 接口测 |
| 9 | AI 不可用（kill switch / 无可用 AI）时接口 400、不累计 | 单测 |
| 10 | 同一用户 1 分钟最多 20 次上报，超了 429 | 单测 |

### 10.4 验收记录（2026-11-12）

- **服务端单测**：`node --test server/test/coins.test.ts` → 本功能 3 条用例全过
  （同一文件合计 21/21，其中 2 条是并行开发的小游戏时长规则）；`server` / `app`
  两条 `tsc --noEmit` 均 0 错误。
- **Playwright e2e**：`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-usage.mjs`
  → **60/60 检查通过，0 失败、0 pageerror / console.error，截图 8 张**（总耗时约 2.7 分钟：
  首轮 148s、最终代码重跑 164s，视机器而定；目标调小为 120 秒；桌面 1440×900 + 手机 390×844）。
  - 实测链路：进会话前「已累计 0 秒 / 2 分钟」→ 29.9s 后进度 30 秒 → 进入会话 119.3s 收到
    toast「AI 助手用满 1 小时 +10 泡泡币」→ 余额 50 → 60 → summary `earnedToday=10 / countToday=1 /
    complete=true / progress=120/120` → 任务卡 `data-complete="true"` /「已完成 · +10」→
    再上报 `awarded=false` 不重复发 → 刷新页面后仍保持已完成。
  - 截图：`shots/ai-usage/` 共 8 张（入口、初始 / 30 秒进度、发币 toast、完成态桌面、手机端）。
- **接口探针**：缺会话 / 非 AI 会话 / 别人的 AI 会话均 400 且不写时长；同一用户第 21 次上报 429；
  限流按用户隔离（另一个账号仍 200）。
- **证据**：`dsh-scratchpad/ai-usage/ACCEPTANCE_REPORT.md`（独立验收报告）+ `dsh-scratchpad/ai-usage/logs/`；
  最终代码（含入口可用性门禁）重跑日志：`dsh-scratchpad/lead-final/e2e-final2.log`、
  全量服务端测试日志：`dsh-scratchpad/lead-final/full-suite.log`（412/412 通过）。

## 十一、状态清单

- [x] 共享契约：`ai_assistant_hour` 规则与两个常量（2026-11-12）
- [x] 服务端：`ai_assistant_usage` 表 + 累计 / 发币逻辑 + summary 进度（2026-11-12）
- [x] 接口：`POST /api/coins/ai-assistant-usage`（鉴权 / 限流 / 校验 / WS 广播）（2026-11-12）
- [x] 前端：30 秒心跳 + resume 基线 + 金币中心进度文案（2026-11-12）
- [x] 单测 3 条（`server/test/coins.test.ts`）（2026-11-12）
- [x] e2e `scripts/test-ai-usage.mjs`（60/60 通过，截图 `shots/ai-usage/`）（2026-11-12）
- [x] 独立验收：`dsh-scratchpad/ai-usage/ACCEPTANCE_REPORT.md`（2026-11-12）
- [x] 文档 / 公告同步：`COIN_SPEC.md`、`APP_README.md`、`features.json`（2026-11-12）
