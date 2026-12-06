# 泡泡 · 审核员送币（系统发放）

> **2026-11-30 调整**：审核员单次送币上限由 **9999 改为 999999**（`COIN_GIFT_MAX`），
> 其余规则不变。原文中出现的「9999」已全文更新为「999999」。


> 需求原话：「给审核员增加权限，可以送任何人泡泡币。让成员自己输入金额，再选择给谁送币。」

状态：**已实现（2026-11-12）**。共享契约在 `shared/coins.ts`；服务端 `server/src/db.ts`（`coin_gifts`
表 + `giftCoins` / `listAdminCoinGifts` / `getAdminUserCoinBalance`）+ `server/src/http.ts`（管理员路由）；
客户端 `app/src/components/AdminCoinGift.tsx`（审核中心第 6 个标签页「送币」）。
测试：`server/test/coin-gift.test.ts`、`scripts/test-coin-gift.mjs`（截图在 `shots/coin-gift/`）。

## 一、需求原话与拆解

> 「给审核员增加权限，可以送任何人泡泡币。让成员自己输入金额，再选择给谁送币。」

| 需求片段 | 落地方式 |
|---|---|
| 给审核员增加权限 | 只有 `users.is_admin = 1` 的审核员能进入审核中心「送币」标签页，三个接口全部 `requireAdmin()` |
| 可以送任何人泡泡币 | 收币人 = 任意成员（按手机号 / 昵称搜索），**包含自己**，**不含系统 AI 账号**；币由系统发放，不扣审核员自己的余额 |
| 让成员自己输入金额 | 金额由审核员手动输入（不做快捷金额按钮），正整数 **1–999999 币/次** |
| 再选择给谁送币 | 表单顺序固定为「先输入金额 → 再搜索选择成员 → 备注（选填）→ 送出」，下面有「最近送出」列表 |

## 二、一句话说清

审核员在审核中心「送币」标签页自己输入 1–999999 泡泡币，搜索并选中任意成员（可送自己、不含 AI 账号），
选填备注后送出；**币由系统发放，收币人余额直接增加，审核员自己的余额不变**。每笔送币都会留下
审计记录，收币人的金币明细里出现「审核员赠送」。**审核员送币是系统发放、不扣审核员余额**；
普通用户之间的互赠走另一条通道（好友送礼时附赠泡泡币，有每日上限，见
[GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)），与本功能互不影响。

## 三、已确认的产品决策（用户已确认）

| # | 决策点 | 结论 |
|---|---|---|
| 1 | 币从哪来 | **系统发放**：审核员输入多少，收币人余额就 +多少；**不扣审核员自己的余额**，审核员余额前后完全不变 |
| 2 | 入口 | 审核中心（`ModerationModal`）新增第 6 个标签页「送币」，放在「群聊」之后 |
| 3 | 金额 | 审核员自己输入，正整数 **1–999999 币/次**；**没有每日总额上限**；每笔都写审计记录 |
| 4 | 收币人 | **任意成员**（按手机号 / 昵称搜索）；**包含自己**；**不含系统 AI 账号**（「泡泡 AI 助手」） |
| 5 | 普通用户 | 用户间互赠走「好友送礼时附赠泡泡币」通道（1–1314 / 次、每人每天送出 / 收到各 1314，见 [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)）；审核员送币是系统发放入口，不是转账 |

## 四、权限与安全

- **只有审核员能用**：`POST /api/admin/coins/gifts`、`GET /api/admin/coins/gifts`、
  `GET /api/admin/users/:id/coins` 全部走 `requireAdmin()`；非管理员返回
  403「只有审核员可以访问审核中心」。普通用户的前端也没有「送币」标签页。
- **服务端权威校验**：金额、备注以 `shared/coins.ts` 的 `validateCoinGiftAmount` /
  `validateCoinGiftNote` 为唯一校验来源；客户端内联提示只是体验优化，绕过前端也拿不到非法金额。
- **收币人必须是真人**：目标用户必须存在且 `is_ai = 0`，否则 404「用户不存在」；
  系统 AI 账号（`is_ai = 1`）不能收币，避免给演示助手刷余额。
- **不扣送币人余额**：送币只更新收币人的余额 / `lifetime_earned`，不校验、不扣减审核员余额；
  这是「审核权限」，不是用户间转账。
- **余额上限保护**：收币后余额不能超过 `COIN_MAX_BALANCE = 9,999,999`；
  超过时返回 400「对方金币余额已达上限，无法继续赠送」，整笔不落库。
- **原子事务**：收币人账户懒创建、加币、收币人明细、审计记录在同一个 `BEGIN IMMEDIATE` 事务里；
  任何一步失败整体回滚，不会出现「加了币但没审计」或反之。
- **频率限制**：每个审核员 60 次/分钟（`allowRate("admin-gift:"+userId, 60, 60_000)`），
  超限返回 429「送币太频繁了，休息一下」；产品上**没有**每日总额上限。
- **与用户互赠的边界**：审核员送币接口只给 `is_admin = 1` 的审核员用，且是系统发放（不扣审核员余额）；
  普通用户只能通过「送礼物附赠泡泡币」在好友之间互赠（有每日上限、扣自己余额，见
  [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)），直接调用管理员送币接口一律 403。
- **不涉及真钱**：送的是虚拟奖励，不能充值、不能提现、不能兑换现金或实物。

## 五、金额、备注与频次规则

| 项目 | 规则 |
|---|---|
| 单次金额 | 正整数 **1–999999**（`COIN_GIFT_MIN` / `COIN_GIFT_MAX`）；审核员手动输入，**不提供快捷金额按钮** |
| 每日总额 | **无上限**（产品决策）；服务端只有每分钟 60 次的频率限制兜底 |
| 备注 | **选填**，最多 **30 个字**（`COIN_GIFT_NOTE_MAX`，按 Unicode 码点，中文 / emoji 都算 1 个）；首尾空白、连续空白与控制字符会被清洗；超长直接报错、不静默截断 |
| 收币人 | 任意成员：手机号精确搜索或昵称模糊搜索；可以送给自己；不能是 AI 账号 |
| 收币人账户 | 从没打开过金币中心的人首次收币会**懒创建账户**，并同事务发放 **50 币新手礼**（和第一次打开金币中心一致） |
| 审计 | 每笔都写 `coin_gifts` 一条 + 收币人 `coin_transactions` 一条；审核中心可按时间倒序翻看 |
| 每日任务 | 送币**不写 `coin_daily`**，不占收币人的每日任务上限，也不出现在「今日任务」里 |
| 幂等 | 当前版本**没有**服务端幂等键 / 撤销接口；前端提交中禁用按钮 + 60 次/分钟限流兜底（见 §十四） |

金额对应的错误文案：

| 输入 | 文案 |
|---|---|
| 空 / 只有空白 | 请输入要送出的金额 |
| 非数字（如 `abc`） | 金额格式不正确 |
| 小数（如 `1.5`） | 金额必须是整数 |
| 小于 1（如 `0`、`-1`） | 一次至少送 1 币 |
| 大于 999999（如 `1000000`） | 一次最多送 999999 币 |

## 六、UI 流程（先输入金额 → 再选择成员 → 备注 → 送出 → 最近送出）

### 6.1 入口

- 审核中心（`ModerationModal`）第 6 个标签页「送币」，`data-testid="moderation-tab-gift"`，
  图标 `<Icon name="spark" size={14} />`，位置在「群聊」之后。
- 审核中心右上角刷新按钮在「送币」tab 下会刷新「最近送出」列表。
- 「先审后发」开关在「送币」tab 下隐藏（`tab !== "gift"` 才显示）。

### 6.2 第一步：输入金额（醒目、第一步）

- `label`「送多少泡泡币」，`type="number"`、`min=1`、`max=999999`、`inputMode="numeric"`，
  placeholder「输入要送的币数」。
- 下方小字说明：「1–999999 币，自己输入；送出的是系统发放，不扣自己的余额」。
- **不用快捷金额按钮**（需求要求“自己输入”）；输入非法时在输入框下方显示内联错误
  （`data-testid="coin-gift-amount-error"`），文案同 §五。

### 6.3 第二步：搜索并选择成员

- 搜索框 placeholder「搜索手机号或昵称」（`data-testid="coin-gift-search"`），
  输入去抖 **300ms** 调 `fetchAdminUsers(query, { limit: 8 })`；空查询也加载最近 8 个成员。
- 结果列表（`coin-gift-results`）每行：头像、昵称、手机号、在线小圆点；管理员会额外显示
  「· 审核员」标记（所以也能给其他审核员送、也能送自己）。每个结果按钮
  `data-testid="coin-gift-member"`，带 `data-user-id` 与 `data-selected="true|false"`。
- 点击一行选中（高亮 + `aria-pressed`），显示「已选择：昵称」（`coin-gift-target`）和
  「当前余额 X 泡泡币」（`coin-gift-target-balance`）；余额调 `fetchAdminUserCoins(user.id)`，
  读取中显示「正在读取当前余额…」、失败显示「当前余额暂时读不到」并静默降级；
  选中后可点「重选」清空选择。

### 6.4 第三步：备注（选填）

- 输入框 `maxLength=30`（`data-testid="coin-gift-note"`），右下角实时计数器 `n/30`
  （`coin-gift-note-count`）。

### 6.5 送出与结果反馈

- 送出按钮（`data-testid="coin-gift-submit"`）文案分几种状态：正常为
  `送 {amount} {coinName}给 {name}`；还没选人时「选择成员后送出」；没填金额时
  「输入金额后送出」；金额非法时「先填写正确的金额」；提交中 `disabled` +「送出中…」。
  金额非法、空金额或未选人时按钮都不可用。
- **成功**：`onNotice("已送出 N 泡泡币给 X")`（N 用服务端返回的金额，币名用返回的 `coinName`）；
  清空金额 / 备注；刷新对方当前余额和「最近送出」；**保留已选成员**，方便继续给同一人送。
- **失败**：`onNotice(错误文案)`，**不清空表单**，审核员改完可以直接重试。

### 6.6 最近送出

- 面板下方「最近送出」（`coin-gift-history`），最近 20 条（`COIN_GIFT_PAGE_SIZE`），
  每行：`给 X`、备注（没填时显示「没有备注」）、`+N`、相对时间（`coin-gift-history-item`）。
- 空态文案「还没有送过币」（`coin-gift-empty`）；加载失败可点「重试」。
- 分页接口支持 `before` 游标（`GET /api/admin/coins/gifts`），当前面板只展示最近 20 条。

### 6.7 data-testid 约定（端到端测试用，勿改名）

| testid | 含义 |
|---|---|
| `moderation-tab-gift` | 审核中心「送币」标签页按钮 |
| `coin-gift-panel` | 送币面板根节点 |
| `coin-gift-amount` / `coin-gift-amount-error` | 金额输入框 / 金额内联错误 |
| `coin-gift-search` / `coin-gift-results` | 搜索框 / 结果列表 |
| `coin-gift-member` | 每个结果按钮（带 `data-user-id`、`data-selected`） |
| `coin-gift-target` / `coin-gift-target-balance` | 已选择成员 / 对方当前余额 |
| `coin-gift-note` / `coin-gift-note-count` | 备注输入框 / 备注字数计数器 |
| `coin-gift-submit` | 送出按钮 |
| `coin-gift-history` / `coin-gift-history-item` / `coin-gift-empty` | 最近送出列表 / 单条 / 空态 |

### 6.8 视觉与响应式

- 颜色只用现有语义 token（`--surface`、`--hairline`、`--ink`、`--muted-2`、`--blue`、`--r-md` 等），
  深色 / 毛玻璃 / 8 套主题自动适配；样式加在 `app/src/coin.css`，参照 moments.css 的 `.moderation-*` 与
  金币中心现有卡片（14px 内边距、`--r-md` 圆角）。
- 桌面可两栏（左金额 + 成员，右最近送出）或单栏；手机 **390×844 必须单栏、不横向溢出**，
  按钮触控高度 ≥36px。

## 七、接口契约

统一前缀 `/api`，全部需要登录；三个接口全部 `requireAdmin()`，错误沿用
`{ "error": "中文文案" }`。权限表：

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| `POST` | `/api/admin/coins/gifts` | 管理员 | body `{ toUserId, amount, note? }`；限流 60 次/分钟；**201** 返回 `CoinGiftResult` |
| `GET` | `/api/admin/coins/gifts?limit&before` | 管理员 | **200** 返回 `CoinGiftHistory`（按时间倒序，`before` 为上一页游标） |
| `GET` | `/api/admin/users/:id/coins` | 管理员 | **200** 返回 `AdminUserCoinInfo`；用户不存在 / AI 账号 **404**「用户不存在」 |

### 7.1 `POST /api/admin/coins/gifts`

请求体：

```json
{ "toUserId": "u_su", "amount": 100, "note": "客服补偿" }
```

校验顺序：`toUserId` 非空字符串（否则 400「请选择要送币的成员」）→ 金额（§五文案）→ 备注
（超 30 字 400「备注最多 30 个字」）→ `giftCoins`。

成功 **201**：

```json
{
  "gift": {
    "id": "cg_...",
    "fromUserId": "u_lin", "fromName": "林一",
    "toUserId": "u_su", "toName": "苏晚",
    "amount": 100, "note": "客服补偿", "createdAt": 1794400000000
  },
  "balance": 150,
  "coinName": "泡泡币"
}
```

- `gift` 是本次审计记录（`CoinGiftRecord`）；`balance` 是收币人**最新余额**；
  `coinName` 是收币人的金币名称（默认「泡泡币」，用户可自定义，前端 toast 用它）。
- 收币人第一次收币且没开通过账户时，会同时发 50 新手礼，所以示例里 `balance = 50 + 100 = 150`。
- 成功后服务端向收币人本人所有在线设备推 `coins:updated`（见 §7.4），并在服务器控制台打印
  `[admin] <审核员 id> 给 <收币人昵称>（<收币人 id>）送了 <N> 泡泡币[：备注]` 审计日志。

### 7.2 `GET /api/admin/coins/gifts?limit=&before=`

- `limit`：默认 `COIN_GIFT_PAGE_SIZE = 20`，服务端限定 1–50（超出按边界处理）。
- `before`：上一页返回的 `createdAt` 游标；不传 = 从最新一页开始。
- 按 `created_at DESC, id DESC` 排序；返回条数等于 `limit` 时带下一页 `before`。

```json
{
  "gifts": [
    { "id": "cg_...", "fromUserId": "u_lin", "fromName": "林一",
      "toUserId": "u_su", "toName": "苏晚", "amount": 100,
      "note": "客服补偿", "createdAt": 1794400000000 }
  ],
  "before": 1794399000000
}
```

### 7.3 `GET /api/admin/users/:id/coins`

送币面板选中成员后展示「当前余额」。**只读，不创建金币账户**——不会为了看余额提前发新手礼。

```json
{ "userId": "u_su", "balance": 150, "coinName": "泡泡币" }
```

- 没开通过金币账户：返回 `balance: 0`、`coinName` 为默认「泡泡币」，不写任何数据。
- 用户不存在（或系统 AI 账号）：404「用户不存在」。

### 7.4 WebSocket 事件

送币成功后，服务端给**收币人本人所有在线设备**推（与普通赚币同一条事件）：

```json
{ "type": "coins:updated", "balance": 150, "delta": 100, "reason": "admin_gift", "label": "审核员赠送" }
```

客户端收到后更新余额、刷新任务进度，并弹轻提示「审核员赠送 +100 泡泡币」。
收币人金币中心明细里这条记录显示「审核员赠送」，`detail` 为「来自审核员「林一」」或
「来自审核员「林一」：客服补偿」。

## 八、数据模型（`server/src/db.ts`）

### 8.1 `coin_gifts` 表（审计主表，紧跟 `game_unlocks` 之后）

```sql
-- ── 审核员送币（系统发放，不扣审核员自己的余额）──
-- 每笔都留审计：谁、送给谁、多少、备注、时间；收币人明细里再写一条 reason='admin_gift'。
CREATE TABLE IF NOT EXISTS coin_gifts (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_coin_gifts_created ON coin_gifts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coin_gifts_to ON coin_gifts(to_user_id, created_at DESC);
```

- 表里只存 user id；审核中心「最近送出」查询时 `LEFT JOIN users` 取双方昵称
  （`from_name` / `to_name`），账号被删后昵称列可能为空（见 §十四 审计保留）。
- 主键形如 `cg_<uuid>`，每条送币独立一笔，没有唯一引用去重。

### 8.2 收币人明细（`coin_transactions`）

送币在收币人的金币明细里写一条**正数**记录：

| 字段 | 值 |
|---|---|
| `id` | `ctx_<uuid>` |
| `amount` | +N（本次送出金额） |
| `balance_after` | 收币后余额 |
| `reason` | `admin_gift`（`COIN_ADMIN_GIFT_REASON`，中文名「审核员赠送」） |
| `detail` | `来自审核员「<审核员昵称>」` 或 `来自审核员「<审核员昵称>」：<备注>` |
| `ref` | `admin_gift:<giftId>`，可反查 `coin_gifts` 审计行 |
| `created_at` | 服务端时间 |

同时 `coin_accounts` 更新 `balance` 与 `lifetime_earned`；**不写 `coin_daily`**（不占每日任务上限）。

### 8.3 DB 函数

| 函数 | 作用 |
|---|---|
| `giftCoins(db, fromUserId, toUserId, amount, note, now?)` | 系统发币：校验收币人 → 懒创建账户 → 余额上限校验 → 加币 + 写 `admin_gift` 明细 + 写 `coin_gifts`，返回 `{ gift, balance, coinName }`；事务原子 |
| `listAdminCoinGifts(db, { limit?, before? })` | 审核中心「最近送出」：倒序分页，默认 20、上限 50，返回 `CoinGiftHistory` |
| `getAdminUserCoinBalance(db, userId)` | 送币面板看对方余额；用户不存在 / AI 账号返回 `null`；**不创建账户、不发新手礼** |

HTTP 层先用 `shared/coins.ts` 校验金额与备注，所以用户看到的是 §五 / §九 的文案；
`giftCoins` 内部还有一层金额兜底校验（直接调用 DB 层且金额非法时才可能触发）。

## 九、错误文案表

| 场景 | HTTP | 文案 |
|---|---|---|
| 没选收币人就提交 | 400 | 请选择要送币的成员 |
| 金额为空 / 只有空白 | 400 | 请输入要送出的金额 |
| 金额不是数字 | 400 | 金额格式不正确 |
| 金额是小数 | 400 | 金额必须是整数 |
| 金额小于 1 | 400 | 一次至少送 1 币 |
| 金额大于 999999 | 400 | 一次最多送 999999 币 |
| 备注超过 30 个字 | 400 | 备注最多 30 个字 |
| 收币人不存在 | 404 | 用户不存在 |
| 收币人是系统 AI 账号 | 404 | 用户不存在 |
| 收币后余额超过 9,999,999 | 400 | 对方金币余额已达上限，无法继续赠送 |
| 非管理员调用任意送币接口 | 403 | 只有审核员可以访问审核中心 |
| 同一审核员超过 60 次/分钟 | 429 | 送币太频繁了，休息一下 |

## 十、审计留痕

一笔送币在四个地方留痕，互相可对账：

1. **`coin_gifts` 审计主表**：谁（`from_user_id`）、送给谁（`to_user_id`）、多少（`amount`）、
   备注（`note`）、时间（`created_at`）。审核中心「最近送出」直接查这张表，按时间倒序；
   `idx_coin_gifts_to` 支持按收币人查历史。
2. **收币人金币明细**：`coin_transactions` 里一条 `reason='admin_gift'` 的正数记录，
   `detail` 写明「来自审核员「X」」，`ref = admin_gift:<giftId>` 可反查审计行；
   收币人自己在金币中心可见，也可据此知道币的来源。
3. **服务器控制台日志**：`[admin] <审核员 id> 给 <收币人昵称>（<收币人 id>）送了 N 泡泡币[：备注]`，
   便于运维 grep / 集中采集（生产建议接入持久化审计日志，见 §十四）。
4. **实时通知**：`coins:updated` 推给收币人所有在线设备，`reason="admin_gift"`、
   `label="审核员赠送"`；离线用户下次打开金币中心能在明细里看到。

送币**不写 `coin_daily`**：它不属于赚币任务，不占每日上限、不影响「今日任务」进度。
审核员自己的余额与流水完全不变——系统发放不产生送币人的扣款记录。

## 十一、边界场景

| 场景 | 行为 |
|---|---|
| 送给自己 | **允许**（需求要求“任何人”），余额 +N，审计记录 `from_user_id = to_user_id` |
| 收币人是系统 AI 账号 | 404「用户不存在」；AI 账号不是真人，不能收币 |
| 收币人不存在 | 404「用户不存在」；不写任何数据 |
| 没选收币人就提交（`toUserId` 缺省 / 空串 / 空白） | 400「请选择要送币的成员」 |
| 收币人从没打开过金币中心 | 懒创建账户并同事务发 50 币新手礼；余额 = 50 + N，明细里先有「第一次见面礼」再有「审核员赠送」 |
| 收币人余额接近上限 | 余额 + N > 9,999,999 → 400「对方金币余额已达上限，无法继续赠送」，整笔不落库 |
| 备注留空 | 合法；明细 `detail` 为「来自审核员「X」」，审计 `note=''` |
| 备注正好 30 字 / 31 字 | 30 字通过；31 字 400「备注最多 30 个字」 |
| 备注里有多余空白 / 控制字符 | 服务端清洗：去首尾空白、折叠连续空白、去掉控制字符后再校验 / 存库 |
| 收币人在线 | 立即收到 `coins:updated` 和「审核员赠送 +N 泡泡币」提示，多端同步 |
| 收币人离线 | 不实时推送；下次打开金币中心余额已增加、明细有「审核员赠送」 |
| 普通用户直接调接口 | 403「只有审核员可以访问审核中心」 |
| 审核员被撤销权限后用旧 token 调接口 | 仍然是 403（每次请求都按当前 `is_admin` 判定） |
| 连续点两次「送出」 | 前端提交中按钮 `disabled`；服务端**没有幂等键**，如果请求真的发出两次会各产生一笔（审计两笔）。60 次/分钟限流只是兜底，见 §十四 |
| 多个审核员同时给同一人送 | `BEGIN IMMEDIATE` 事务串行更新余额，不会丢币 / 覆盖余额 |
| 审核员自己的余额 | 不变的，不扣款、不产生支出流水 |
| 收币人是管理员 | 允许（审核员之间也能互相送），按普通成员处理 |

## 十二、测试与验收

### 12.1 服务端单测（`server/test/coin-gift.test.ts`）

参照 `server/test/coins.test.ts` 的骨架（临时库 `.data/coin-gift-backend-*.db`、端口 8827 可回退随机、
`createApp({ dbPath })`、注册登录 `login()` / `api()` helper；管理员用
`UPDATE users SET is_admin = 1` 提权）。至少覆盖：

- 非管理员调用三个接口均 403；
- 送 100 币成功：201、`gift` 字段、收币人余额 = 50 新手礼 + 100 = 150、**审核员自己余额不变**；
- 收币人明细出现「审核员赠送」，备注进 `detail`；
- 金额 `0` / `-1` / `1.5` / `1000000` / `"abc"` / 空 → 400，文案符合 `shared/coins.ts`；
- 目标不存在 404；AI 账号 404；
- 备注 31 字 400、30 字通过；
- 余额上限 9,999,999 时 400「对方金币余额已达上限，无法继续赠送」；
- `GET /api/admin/coins/gifts` 倒序 + 分页游标；
- WebSocket 收到 `coins:updated { reason: "admin_gift", label: "审核员赠送", delta }`；
- `GET /api/admin/users/:id/coins` 未开通账户 `balance=0`（且不会发新手礼）；
- 送给自己允许。

### 12.2 端到端（`scripts/test-coin-gift.mjs`）

参照 `scripts/test-coins.mjs`（Playwright、`PLAYWRIGHT_BROWSERS_PATH`、`check()` 汇总、截图）：

1. 审核员（演示账号 `13800000004` / 验证码 `123456`，仅本机可见）登录 → 打开审核中心 →
   点第 6 个标签「送币」（`data-testid="moderation-tab-gift"`）；
2. 严格按需求顺序「先输入金额，再选择送谁」：先输入 `137` → 搜索 `13800000001`（林一）→
   选中 → 看到「已选择：林一」和「当前余额 X 泡泡币」→ 备注「客服补偿」→ 送出；
3. 成功：toast 出现「已送出 137 …泡泡币给 林一」，「最近送出」出现 `+137` / 客服补偿；
   表单清空金额和备注但保留已选成员；对方余额同步刷新；
4. 第二个浏览器 context 登录林一 → 金币中心余额 = 送前余额 +137，金币明细出现「审核员赠送」
   （含备注「客服补偿」）；送币是系统发放，API 断言审核员自己余额不变；
5. 非法金额 `0` / `1000000` / `1.5` / 空 → 送出按钮 disabled 或显示内联错误，且不会真的发请求；
6. 非管理员 token 直接 POST / GET 三个接口 → 403，余额不变；
7. 手机 390×844：送币面板单栏、不横向溢出、送出 / 成员按钮触控高度 ≥36px；
8. 深色主题：送币面板文字对比度 ≥3、可读；
9. 截图输出 `shots/coin-gift/`；全程无 pageerror / 非预期 console.error。

### 12.3 运行命令

```bash
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"

# 服务端单测
node --test server/test/coin-gift.test.ts

# 端到端（需要 Lead 先构建并起好服务；默认 BASE_URL=http://127.0.0.1:8827）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" pnpm test:coin-gift
# 或直接跑脚本并覆盖服务地址：
# BASE_URL=http://127.0.0.1:8827 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-coin-gift.mjs
```

`package.json` 已加脚本 `"test:coin-gift": "node scripts/test-coin-gift.mjs"`。

### 12.4 验收清单

1. 审核员账号在审核中心能看到第 6 个「送币」标签页；普通用户看不到，直接调接口 403。
2. 先输入金额、再搜索选人：金额非法时按钮不可用且有内联错误；搜索手机号和昵称都能找到人。
3. 选中成员后显示「已选择：昵称」和「当前余额 X 泡泡币」；没开通过账户的成员显示 0 且不会提前发新手礼。
4. 备注空 / 30 字可送出；31 字被拦截。
5. 送出成功后 toast 金额与成员正确；审核员余额不变；收币人余额 +N；收币人明细出现「审核员赠送 +N」。
6. 「最近送出」按时间倒序显示本次记录；刷新后仍在；分页游标不重不漏。
7. 送给自己成功；送 AI 账号 / 不存在用户返回 404。
8. 收币人余额将超过上限时返回 400 且不落库、不加币。
9. 收币人在线时实时收到余额变化和「审核员赠送」提示；多端同步。
10. 手机 390×844 单栏、不横向溢出；深色 / 主题下可读；触控目标 ≥36px。
11. 现有 server 测试全绿（尤其 `coins` / `api` / `moderation` 相关），无 console error / pageerror。

## 十三、文件清单

| 文件 | 内容 |
|---|---|
| `shared/coins.ts` | 送币常量（1 / 999999 / 30 / 20 / `admin_gift`）、金额与备注校验、`CoinGift*` / `AdminUserCoinInfo` 类型、`coinReasonLabel("admin_gift") = 审核员赠送` |
| `server/src/db.ts` | `coin_gifts` 表 + 索引、`giftCoins` / `listAdminCoinGifts` / `getAdminUserCoinBalance` |
| `server/src/http.ts` | 3 个管理员路由、限流、广播、控制台审计日志 |
| `app/src/components/AdminCoinGift.tsx`（新） | 送币面板：金额 → 搜索选人 → 备注 → 送出 → 最近送出 |
| `app/src/components/ModerationModal.tsx` | 新增「送币」标签页与刷新接线 |
| `app/src/api.ts` / `types.ts` | `adminGiftCoins` / `fetchAdminCoinGifts` / `fetchAdminUserCoins`；类型从 `shared/coins.ts` 转出 |
| `app/src/coin.css` | 送币面板样式（语义 token，深浅色 / 主题 / 手机适配） |
| `server/test/coin-gift.test.ts`（新） | 服务端单测 |
| `scripts/test-coin-gift.mjs`（新） | Playwright 端到端 + 截图 |
| `COIN_GIFT_SPEC.md`（本文） / `COIN_SPEC.md` / `MODERATION_SPEC.md` / `ADMIN.md` | 文档与交叉引用 |
| `APP_README.md` / `features.json` | 总说明、功能清单、公告台账 |
| `package.json` | `test:coin-gift` 脚本 |

## 十四、生产注意事项

1. **审计保留**：`coin_gifts` + `coin_transactions` 是送币的唯一凭证，生产应按合规要求**永久保留**
   并支持按审核员 / 收币人 / 时间导出对账（`sum(coin_gifts.amount)` 应等于对应
   `admin_gift` 明细金额之和）。当前两张表对 `users` 都是 `ON DELETE CASCADE`：**账号注销会
   级联删除相关审计记录**，若需要审计不可删除，应改为快照字段（`from_name` / `to_name`）或软删除。
2. **风控与配额**：产品决策是「无每日总额上限」，当前只有 60 次/分钟的频率限制。上量后建议补：
   按审核员每日/每月总额配额、大额（如 ≥1000）二次确认、异常行为检测（深夜集中送、短时间给同一人
   多次、新审核员首次大额）、以及异常金额人工复核；限流阈值可按角色分级。
3. **分级权限**：目前所有 `is_admin = 1` 的账号都能访问全部管理员接口（审核、用户管理、送币）。
   生产建议把「送币」拆成独立权限位，并区分客服 / 初审 / 复审 / 超管；大额送币可要求双人复核。
4. **幂等与撤销**：当前没有服务端幂等键，也没有「撤销送币」入口。误送只能人工处理（再送一笔补偿或
   数据库订正），生产建议加客户端幂等键（`clientRequestId`）、撤销接口（写反向流水并保留原审计）。
5. **备注内容**：备注只做长度 / 清洗校验，**不做内容审核**，且会展示给收币人（金币明细 detail）。
   生产建议接入内容审核或改为预设模板 + 自由备注分离，避免经备注传递不当信息。
6. **演示账号风险**：审核员演示账号 `13800000004`（泡泡审核）有公开验证码 `123456`，虽然只在
   本机显示、公网禁用验证码通道，但正式部署必须给它设置密码、移除演示入口或改独立后台 +
   SSO，否则等于把送币权限公开（同 [MODERATION_SPEC.md](MODERATION_SPEC.md) §5 的安全提醒）。
7. **告知与透明**：收币人在线会看到「审核员赠送 +N」提示，明细里能看到来源；若产品需要更正式的
   告知（例如补偿场景），可后续加专门通知或说明文案，避免用户误以为是系统 bug。
8. **数据迁移**：`coin_gifts` 用 `CREATE TABLE IF NOT EXISTS` + 索引，`openDb` 启动时自动建表，
   现有数据库无需手工迁移；生产换 MySQL/PostgreSQL 时注意外键级联与时间字段类型。
9. **不涉及真钱**：送币是虚拟奖励的运营工具，不能充值 / 提现 / 兑换现金或实物，不构成支付业务；
   补偿若是真实权益，须走客服与财务流程，不能靠送币替代。
10. **回归**：送币复用金币账户 / 明细 / WS 广播，改动金币模块后要回归金币中心、签到、解锁、
    多端同步，避免影响原有赚币链路。

## 十五、状态

- [x] 共享契约 `shared/coins.ts`（送币常量 / 校验 / 类型 / 中文原因名）
- [x] 服务端 `coin_gifts` 表、DB 函数、3 个管理员接口、限流、广播与审计日志
- [x] 审核中心「送币」标签页（金额 → 搜索选人 → 备注 → 送出 → 最近送出）
- [x] 服务端单测 `server/test/coin-gift.test.ts`
- [x] 端到端 `scripts/test-coin-gift.mjs` + 验收清单（截图输出 `shots/coin-gift/`，由 Lead 统一执行）
- [x] `COIN_SPEC.md` / `MODERATION_SPEC.md` / `ADMIN.md` / `APP_README.md` / `features.json` / `package.json` 同步
