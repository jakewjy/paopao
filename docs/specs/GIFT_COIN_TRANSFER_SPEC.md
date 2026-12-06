# 泡泡 · 好友送礼附赠泡泡币（用户之间互赠）

> 需求原话：「增加用户之间可以通过互相送礼物来赠送泡泡币的功能」
>
> 状态：**已实现（2026-11-26）**。开发期契约见
> [dsh-scratchpad/gift-coin-transfer-contract.md](dsh-scratchpad/gift-coin-transfer-contract.md)；
> 共享事实来源在 `shared/gifts.ts` / `shared/coins.ts`；验收报告见
> [dsh-scratchpad/gift-coin-transfer-verify-report.md](dsh-scratchpad/gift-coin-transfer-verify-report.md)。

## 一、一句话说清

在送礼物给好友时，可以**选填附赠 1–1314 泡泡币**：礼物照旧按目录价扣送礼人的币（进系统），
附赠的币**从送礼人余额真实转到收礼人余额**，收礼人金币明细显示「好友互赠」。
每个用户按北京时间自然日**最多送出 1314、最多收到 1314**；附赠与礼物在同一个事务里，
失败整笔回滚，不会出现「币转了但礼物没送出去」。

这与「审核员送币」是两条独立通道：

| | 审核员送币 | 好友送礼附赠（本功能） |
|---|---|---|
| 谁能用 | 只有 `is_admin = 1` | 所有用户，但只能送给好友 |
| 币从哪来 | 系统发放，不扣审核员余额 | 从送礼人自己的余额真实转出 |
| 上限 | 1–999999 币/次，无每日总额上限 | 1–1314 币/次，每人每天送出 / 收到各 1314 |
| 审计 | `coin_gifts` 表 + 明细「审核员赠送」 | `gifts.coin_amount` + 双方明细「好友互赠」 |

## 二、用户看到什么

### 2.1 入口与位置

- 还是原来的「送礼物」弹窗（单聊右上角礼物按钮 / 聊天头部亲密度徽章 / 搜索「送礼物」/ 会话菜单）。
- 礼物网格下面、祝福语上面多一块 **「附赠泡泡币」**：
  - 数字输入框，选填；placeholder「0（不附赠）」；
  - 小字说明「选填：送出的币会从你的余额转到 TA 的余额」；
  - 右侧显示「今天还能赠送 N / 1314 泡泡币」；
  - 选中礼物后显示「共需 N 泡泡币（礼物 X + 附赠 Y）」。
- 不选礼物 / 仍是默认 0 时，界面与现在的送礼物完全一样（老用户无感）。

### 2.2 送出后的反馈

- 成功 toast：`已把 🌹 玫瑰送给 苏晚，附赠 520 泡泡币，亲密度 +10`（没有附赠时保持原文案）。
- 聊天里照旧出现礼物卡片；有附赠时卡片多一行金色小胶囊 **「附赠 520 泡泡币」**。
- 送礼人余额立即扣除「礼物价 + 附赠」，弹窗里的「今天还能赠送」「余额」立刻减少。
- 最近礼物列表里那条记录多一个「附赠 520」小徽章；会话预览为
  「[礼物] 玫瑰 · 附赠 520 泡泡币」。
- 收礼人：实时收到礼物卡片和轻提示；余额 +520，金币中心明细里出现
  「好友互赠 +520」+「来自好友「林一」的礼物附赠」；如果 TA 还没开通金币账户，
  第一次收礼会按现有规则懒创建并带上 50 新手礼。

### 2.3 金额规则

| 项目 | 规则 |
|---|---|
| 是否必填 | 选填；留空 / 0 = 不附赠 |
| 单次金额 | 整数 **1–1314**（`GIFT_COIN_MIN` / `GIFT_COIN_MAX`） |
| 每天上限 | 每个用户按北京自然日：送出合计 ≤ **1314**、收到合计 ≤ **1314**（`GIFT_COIN_DAILY_CAP`） |
| 谁付钱 | 送礼人：礼物目录价（系统消耗）+ 附赠金额（转给收礼人） |
| 收礼人得到 | 只有附赠金额；礼物目录价不进收礼人余额 |
| 亲密度 | 礼物本身按目录加；附赠的币**不额外加亲密度**，每日 300 点上限不变 |
| 余额上限 | 收礼人加附赠后不得超过 `COIN_MAX_BALANCE`（9,999,999），超过整笔失败 |
| 频率 | 沿用送礼限流：每人每分钟最多 20 次 |
| 幂等 / 撤销 | 与现有送礼一致：没有服务端幂等键、没有撤销；前端提交中禁用 + 限流兜底 |

### 2.4 错误文案（冻结）

| 场景 | 文案 |
|---|---|
| 金额非数字 | 附赠泡泡币格式不正确 |
| 小数 | 附赠泡泡币必须是整数 |
| 负数 | 附赠泡泡币不能小于 0 |
| 超过 1314 | 一次最多附赠 1314 泡泡币 |
| 今天送出额度不够 | 今天最多赠送 1314 泡泡币，明天再来吧 |
| 对方今天收到额度已满 | 对方今天收到的泡泡币已达上限，明天再送吧 |
| 自己的余额不够 | 还差 N 币，去赚一点再来 |
| 对方余额已达上限 | 对方金币余额已达上限，无法继续赠送 |
| 非好友 / 自己 / AI / 拉黑 | 与现有送礼完全相同（只能给好友送礼物 / 不能给自己送礼物 / 不能给 AI 助手送礼物 / 你们之间暂时无法互送礼物） |

客户端在点送出前会提前禁用按钮并显示内联提示（`gift-coin-error` / `gift-send-error`），
服务端仍是唯一权威，绕过前端也拿不到超额或非法的附赠。

## 三、规则背后的考虑

- **为什么必须依附礼物**：需求是「通过互相送礼物来赠送泡泡币」，所以不做「只转币」的独立入口，
  礼物是心意的载体，也是防刷门槛（必须先是好友、有单聊）。
- **为什么有每日上限**：泡泡币只能靠站内行为赚，如果能无限转赠，多开小号刷币就会变成套利；
  送出、收到各 1314 的上限，让互赠成为社交表达而不是搬币通道。
- **为什么附赠不额外加亲密度**：避免「花钱买亲密度上限」，现有每天 300 点亲密度规则保持不变。
- **为什么与礼物价分开记账**：礼物价是系统消耗（`gift_send`），附赠是用户间转移（`friend_gift`），
  金币明细里能一眼分清「买礼物的钱」和「给 TA 的钱」。
- **为什么不写 `coin_daily`**：附赠不是任务收入，不占每日任务上限，也不进「今日任务」进度。

## 四、接口与数据

### 4.1 HTTP

| 方法 | 路径 | 变化 |
|---|---|---|
| `POST` | `/api/gifts/send` | 请求体新增可选 `coinAmount`；响应新增 `coinAmount`；`gift.coinAmount` 同步返回 |
| `GET` | `/api/gifts/summary` | 响应新增 `coinGiftMin` / `coinGiftMax` / `coinGiftDailyCap` / `coinSentToday` / `coinSentRemaining` |
| `GET` | `/api/gifts/friends/:userId` | 每条礼物记录带 `coinAmount`（旧记录 0） |

`POST /api/gifts/send` 示例：

```json
{ "toUserId": "u_su", "giftId": "rose", "note": "今天也想你", "coinAmount": 520 }
```

### 4.2 数据表

`gifts` 新增一列（老库用 `ensureColumn` 迁移，旧行默认 0）：

```sql
coin_amount INTEGER NOT NULL DEFAULT 0
```

每日上限不另建表，直接按 `gifts.coin_amount` + `created_at >= coinDayStart(now)` 汇总
（送礼人 / 收礼人两个方向都查）。

### 4.3 流水

| 人 | 金额 | reason | 明细（detail） |
|---|---|---|---|
| 送礼人 | −附赠 | `friend_gift` | 送礼附赠「玫瑰」给 苏晚 |
| 收礼人 | +附赠 | `friend_gift` | 来自好友「林一」的礼物附赠 |
| 送礼人 | −礼物价 | `gift_send`（现有） | 送出礼物「玫瑰」给 苏晚 |

`coinReasonLabel("friend_gift") = "好友互赠"`；双方明细都显示「好友互赠」+ 方向明细。
附赠不写 `coin_daily`，不计入金币中心「今日赚币」。

### 4.4 WebSocket

| 事件 | 收件人 | 内容 |
|---|---|---|
| `message:new`（type=gift） | 双方 | content 含 `coinAmount`，聊天卡片即时出现 |
| `coins:updated` | 送礼人 | 一条合并事件：`delta = -(礼物价 + 附赠)`、`reason="gift_send"`（客户端对该 reason 静默，由弹窗 toast） |
| `coins:updated` | 收礼人（仅附赠 > 0） | `delta = +附赠`、`reason="friend_gift"`、`label="好友互赠"`；客户端通用 toast 显示「好友互赠 +520 泡泡币」 |
| `intimacy:updated` | 双方 | 与现在完全一致 |

礼物消息 content 新增字段：

```json
{ "giftId": "rose", "giftName": "玫瑰", "...": "...", "coinAmount": 520 }
```

会话列表 / 通知 / 推送摘要：有附赠时显示「[礼物] 玫瑰 · 附赠 520 泡泡币」。

## 五、代码在哪

| 层 | 文件 | 内容 |
|---|---|---|
| 共享契约 | `shared/gifts.ts` | `GIFT_COIN_MIN/MAX/DAILY_CAP`、`validateGiftCoinAmount`、`normalizeGiftCoinAmount`、类型新字段、解析 / 摘要 |
| 共享契约 | `shared/coins.ts` | `COIN_FRIEND_GIFT_REASON`、`coinDayStart`、`coinReasonLabel`「好友互赠」 |
| 服务端 | `server/src/db.ts` | `gifts.coin_amount` 迁移、`sendGift` 第 7 参 `coinAmount`、事务内转账与每日上限、`getGiftSummary` 新字段、`giftRecordOf` |
| 服务端 | `server/src/http.ts` | `/api/gifts/send` 透传 `coinAmount`、送礼人 / 收礼人两路 `coins:updated` |
| 服务端 | `server/src/push.ts` | 礼物推送摘要带附赠 |
| 客户端 | `app/src/components/GiftBoxModal.tsx` | 附赠区块、校验、合计、成功 / 失败反馈 |
| 客户端 | `app/src/components/ChatView.tsx` | 礼物卡片附赠徽章、会话摘要 |
| 客户端 | `app/src/gift.css` | 附赠区块 / 卡片徽章样式（深色 / 手机自适应） |
| 客户端 | `app/src/App.tsx`、`api.ts`、`types.ts`、`notifications.ts`、`components/Sidebar.tsx` | 币名透传、API / 类型、通知与会话预览摘要 |
| 客户端 | `app/src/components/CoinCenter.tsx`、`miniapps/MiniAppsView.tsx` | 「不能转赠」旧文案更新为「好友间可随礼物互赠」 |
| 服务端测试 | `server/test/gift-coins.test.ts` | 转账 / 上限 / 回滚 / 流水 / 实时 / 兼容 |
| E2E | `scripts/test-gift-coins.mjs` | 独立服务 + 双账号 + 截图（`shots/gift-coins/`） |
| 验收报告 | `dsh-scratchpad/gift-coin-transfer-verify-report.md` | 断言明细 / 截图 / 回归 / 遗留风险 |

## 六、测试与验证

验收结论：**全绿**（详细明细见 [dsh-scratchpad/gift-coin-transfer-verify-report.md](dsh-scratchpad/gift-coin-transfer-verify-report.md)）。

| 项 | 结果 |
|---|---|
| `node --test server/test/gift-coins.test.ts` | 13 / 13 通过（附赠转账 / 上限 / 回滚 / 流水 / 实时 / 兼容 12 组 + 临时库清理） |
| `node --test server/test/*.test.ts` | 615 / 615 通过（含旧 `gift-intimacy` 11、`coins` / `coin-gift` 32） |
| `tsc -p server/tsconfig.json --noEmit` | 0 error |
| `tsc -p app/tsconfig.json --noEmit` | 0 error |
| `node scripts/build.mjs` | 成功 |
| `node scripts/test-gift-coins.mjs` | **215 项断言 / 0 失败 / 0 pageerror / 0 warning / 8 张截图**（端口 18949、独立构建、全新 DB，跑完自清理） |
| 旧功能 E2E `node scripts/test-gift-intimacy.mjs` | 143 / 143 通过、0 pageerror（不附赠的礼物 / 亲密度 / 收礼方余额零回归） |

E2E 覆盖：附赠区块空态与属性、玫瑰 +520（共需 570 / toast / 卡片 / 余额 −570 / 今日剩余 794 /
最近礼物徽章 / 亲密度只 +10）、收礼方（卡片 `data-own=false`、用收礼人自己的币名、金币中心 +520、
明细「好友互赠」）、金额边界（1315 / −1 / 1.5 / "abc"）、非好友 / 自己 / AI、余额不足 402 回滚、
不附赠回归、每日送出 1314 与收礼 1314 上限（第三人验证收礼上限）、390×844 深色手机（无横向溢出、
`gift-send` 40px、对比度全部 ≥3）、0 pageerror。

截图（`shots/gift-coins/`）：`01-gift-coin-empty`、`02-gift-coin-filled`、`03-sent-chat`、
`04-recipient-chat`、`05-recipient-coin-tx`、`06-mobile-dark`、`07-coin-cap-exhausted`、`08-dark-chat-card`。

**共享预览 8788 收尾**：根 `dist/` 重建（build `mwx3txet-ftw75c`）、8788 服务用最终代码重启后，
`GET /api/gifts/summary` 返回 `coinSentRemaining=1314` 等新字段；Playwright 真实登录冒烟
（玫瑰 + 附赠 10 → 共需 60、送出可用、0 pageerror）通过，截图 `09-live-8788-gift-coin.png`。

## 七、已知限制

1. **没有服务端幂等键 / 撤销**：极短时间内重复提交理论上可能送出两笔；靠前端提交中禁用 +
   每分钟 20 次限流兜底，与现有送礼一致，后续再补 `clientRequestId`。
2. **每日上限是固定 1314**，不做「等级 / 亲密度越高额度越大」；跨天按北京时间 0 点重置。
3. **必须依附礼物**：不能只转币；最便宜的礼物 10 币，相当于小额转账有门槛。
4. **当天亲密度加满后不能送礼**：也就不能附赠；沿用现有规则，不做绕过。
5. **收入不计入每日任务**：收礼人的金币中心「今日赚币」不包含附赠，只在明细里显示。
6. **没有手续费**：礼物价已经是系统消耗，附赠按 1:1 全额到账。
7. **通知文案使用通用币名「泡泡币」**：推送 / 通知里不读取收礼人自定义币名，聊天卡片与金币中心
   使用收礼人自己的币名。

## 八、不做的

- 不做真钱充值 / 提现 / 兑换；不做陌生人转账、群聊转账、给自己转账。
- 不做「只送泡泡币不送礼物」的独立入口（需求是通过送礼物互赠）。
- 不做转账记录导出、账单对账、商户 / 红包 / 拼手气等支付类能力。
- 不做亲密度加成付费、不做每日额度购买 / 扩容。
- 不改审核员送币的规则、接口与审计（两条通道互不影响）。
