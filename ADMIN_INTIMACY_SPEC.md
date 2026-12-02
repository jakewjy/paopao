# 泡泡 · 审核员调整亲密度

> 版本 V1 · 2026-11-30 · 状态：**已实现**（服务端 + 客户端 + 服务端单测 + Playwright E2E）
>
> 需求（用户原话）：「管理员应该可以恢复别人的亲密度，给别人增加亲密度。」
>
> 共享契约（唯一事实来源）：[shared/gifts.ts](shared/gifts.ts) 的
> `ADMIN_INTIMACY_*` / `validateAdminIntimacy*` / `AdminIntimacy*` 类型。
>
> 一句话：管理员主页面「审核工作台」左侧第 8 项是「亲密度」，审核员选任意两个人，可以**增加**亲密度
> （在原累计值上 +N，客服补偿用）或**恢复**亲密度（直接把累计值恢复成指定值，可升可降，
> 找回被误清 / 改坏的历史数据）；两种操作都不产生礼物、不扣 / 不送泡泡币、不写聊天消息，
> 只改亲密度并写一条审计记录。

## 一、需求拆解

| 需求片段 | 落地方式 |
|---|---|
| 管理员可以恢复别人的亲密度 | 「恢复亲密度」：输入目标累计值（0–99999）直接覆盖，支持调高也支持调低；当前值相同会 400「不需要恢复」，不写无意义审计 |
| 给别人增加亲密度 | 「增加亲密度」：输入 1–99999，在原累计值上累加（到 99999 封顶），审计里记录实际增加量 |
| 别人的亲密度 | 亲密度是**一对用户**一个数（`giftPairKey` 双向累计），所以面板按「两个人」调整，不是给单个用户加一个孤立数值 |

## 二、一句话说清

审核员在「审核工作台 → 亲密度」里选两个人 → 看到他们当前的累计亲密度 / 等级 / 今日礼物加成 →
选「增加」或「恢复」→ 填数值（备注选填）→ 提交；两个人的聊天头部亲密度徽章实时更新，
每笔操作都在「最近调整」里留审计。

## 三、产品决策

| # | 决策点 | 结论 |
|---|---|---|
| 1 | 谁能操作 | 只有 `users.is_admin = 1` 的审核员；服务端三个接口都 `requireAdmin`，前端只隐藏入口 |
| 2 | 调整对象 | 任意两个真实用户（不能是同一个人；系统 AI 账号不能选）；**不要求是好友**，恢复场景下对方可能已经删好友 / 被拉黑，亲密度仍然保留 |
| 3 | 增加 | `mode = "add"`，数值 1–99999；结果 = min(当前 + 数值, 99999)，审计里的 `amount` 是**实际**增加量 |
| 4 | 恢复 | `mode = "restore"`，数值 0–99999；直接覆盖累计值，可升可降；当前值相同 → 400「这对用户的亲密度已经是 N 了，不需要恢复」 |
| 5 | 每日礼物上限 | 审核员调整**不占**每对好友每天 300 点礼物上限，也不写 `gift_intimacy_daily` |
| 6 | 副作用 | 不写 `gifts`、不写礼物消息、不动金币账户 / 流水、不发聊天消息、不加系统消息 |
| 7 | 审计 | 每笔写 `intimacy_adjustments`：审核员、双方、方式、数值、调整前 / 后、备注、时间；「最近调整」按时间倒序最近 20 条 |
| 8 | 实时 | 两人当前是好友时，各自收到一条 `intimacy:updated`（各自视角快照；恢复调低时 `delta` 为负数），聊天头部徽章立即更新（礼物面板下次打开时重新拉取）。不是好友时不推（亲密度保留，但界面没有入口展示） |
| 9 | 备注 | 选填，≤30 字；只写审核记录，不进聊天；空白按无备注处理 |
| 10 | 限流 | 每个审核员 60 次/分钟，超限 429「调整亲密度太频繁了，休息一下」；没有每日总额上限（与送币同一套运营权限口径） |

## 四、用户看到什么

### 4.1 入口

管理员登录后直接进入「审核工作台」（[ADMIN_WORKBENCH_SPEC.md](ADMIN_WORKBENCH_SPEC.md)）→ 左侧第 8 项
「亲密度」（图标为心形）；顶部 / 当前功能刷新按钮会重新拉取「最近调整」，重新选人 / 切换功能会
重新读取当前亲密度。

### 4.2 操作流程

1. **选择两个人**：「第一个人」「第二个人」两个搜索框，按手机号精确或昵称模糊搜索，
   空查询显示最近 8 个用户；选中一个人后，另一个搜索框的结果里会自动排除 TA。
2. **当前亲密度卡片**（两个人都选中后出现）：双方头像 + 昵称、累计亲密度、`Lv.x 等级名`、
   当前等级进度条、距下一级还差多少、今天两人已通过礼物增加多少 / 上限 300、
   当前是否好友（不是好友 / 互相拉黑也会显示，亲密度仍保留）。
3. **调整方式**：
   - 「增加亲密度」：输入要增加的点数（1–99999），在原值上累加；
   - 「恢复亲密度」：输入要恢复到的累计值（0–99999），直接覆盖；比当前低时出现
     「恢复后亲密度会比现在少 N 点」的提示；和当前相同时提交按钮禁用并提示不需要恢复。
4. **备注（选填，≤30 字）+ 提交**：按钮文案随状态变化（`增加 N 亲密度` / `恢复为 N`）；
   成功 toast：`已给 林一 和 苏晚 增加 50 亲密度（累计 150）` /
   `已把 林一 和 苏晚 的亲密度恢复为 500`。
5. **最近调整**：右侧（手机上在下方）列出最近 20 笔——双方昵称、审核员、备注、
   `+N`（增加）或 `→ N`（恢复）、`调整前 → 调整后`、相对时间。

### 4.3 data-testid（E2E 冻结）

| testid | 元素 |
|---|---|
| `admin-nav-intimacy` | 审核工作台左侧「亲密度」功能项（旧弹窗形态仍保留 `moderation-tab-intimacy`） |
| `admin-intimacy-panel` | 面板根节点 |
| `admin-intimacy-search-a` / `admin-intimacy-search-b` | 两个搜索框 |
| `admin-intimacy-member` | 搜索结果行（`data-slot="a" / "b"`、`data-user-id`） |
| `admin-intimacy-selected-a` / `-b` | 已选用户卡片 |
| `admin-intimacy-clear-a` / `-b` | 重选按钮 |
| `admin-intimacy-current` | 当前亲密度卡片 |
| `admin-intimacy-total` / `admin-intimacy-level` / `admin-intimacy-meta` | 累计值 / 等级 / 今日与好友状态 |
| `admin-intimacy-mode-add` / `admin-intimacy-mode-restore` | 调整方式 |
| `admin-intimacy-amount` / `admin-intimacy-amount-error` | 数值输入 / 内联错误 |
| `admin-intimacy-note` / `admin-intimacy-note-count` | 备注 / 字数 |
| `admin-intimacy-submit` | 提交按钮 |
| `admin-intimacy-submit` 禁用 | 输入非法 / 未选满两人 / 恢复成当前值 / 已达上限 |
| `admin-intimacy-history` / `admin-intimacy-history-item` / `admin-intimacy-empty` | 最近调整列表 / 单条 / 空态 |
| `admin-intimacy-downgrade` / `admin-intimacy-same` / `admin-intimacy-at-max` | 三类警告 |

## 五、规则与边界

### 5.1 校验顺序（服务端 `adjustAdminIntimacy`）

1. 调整方式必须是 `add` / `restore` → 否则 400「调整方式不正确」；
2. 两个 `userAId` / `userBId` 必填且不同 → 400「请选择两个人」/「不能选择同一个人」；
3. 两个用户必须存在且不是 AI 账号 → 404「用户不存在」；
4. 数值：add 为 1–99999 整数，restore 为 0–99999 整数 → 400（文案见 shared）；
5. 备注：≤30 字（可空）→ 400「备注最多 30 个字」；
6. 事务内再读一次当前值：add 到顶 → 400「这对用户的亲密度已达上限，无法继续增加」；
   restore 与当前值相同 → 400「这对用户的亲密度已经是 N 了，不需要恢复」；
7. 成功：upsert `gift_intimacy` + INSERT `intimacy_adjustments`，同一个
   `BEGIN IMMEDIATE` 事务内完成。

### 5.2 数学口径

```text
add:     after = min(before + amount, 99999)   // amount 记录实际增加量 after - before
restore: after = amount                        // 0 ≤ amount ≤ 99999
```

- `gift_intimacy.total` 只存累计值；等级由 `intimacyStatus(total)` 现算
  （0/20/60/140/300/600/1200 → Lv.1–7）。
- 恢复到 0 时保留 `gift_intimacy` 行（total=0）；从没有过亲密度的两个人恢复到 0 不建行，
  但审计照写。
- 不修改 `gift_intimacy_daily`：审核员调整不计入礼物每日 +300 的上限。

### 5.3 副作用对照

| 表 / 通道 | 审核员调整后 |
|---|---|
| `gift_intimacy` | 写入 / 更新累计值 |
| `intimacy_adjustments` | 新增一条审计 |
| `gifts` / 礼物消息 | 不写 |
| `gift_intimacy_daily` | 不写 |
| `coin_accounts` / `coin_transactions` / `coin_gifts` | 不动 |
| WebSocket | 只有当前是好友时推 `intimacy:updated`（不推 `message:new` / `coins:updated`） |

### 5.4 未做 / 后续

- 没有「按用户列出 TA 的全部亲密度关系」的入口；目前按两个人搜索。
- 没有撤销接口：恢复 / 增加都是立即生效，误操作只能再调一次（审计可追溯）。
- 没有每日总额上限、没有分级权限：与当前送币一样只有 60 次/分钟限流；
  生产环境建议拆独立权限位并加每日配额（与 [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md) §十四同口径）。
- 不写聊天通知：被调整的两个人只会看到徽章数值变化，不会收到系统消息。

## 六、接口

所有接口都在审核员权限下（非 `is_admin` 一律 403「只有审核员可以访问审核中心」）。

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/admin/intimacy/pair?userA=<id>&userB=<id>` | 两个人当前亲密度（不要求好友）；返回 `{ pair: AdminIntimacyPair }` |
| `POST` | `/api/admin/intimacy` | body `{ userAId, userBId, mode: "add" \| "restore", amount, note? }`；201 返回 `{ pair, adjustment }` |
| `GET` | `/api/admin/intimacy/adjustments?limit=&before=` | 最近调整（默认 20、最多 50，`before` = 上一页最后一条的 `created_at`） |

`AdminIntimacyPair` 字段：`pairKey`、`userA` / `userB`（`id` / `name` / `phone` / `avatarColor` /
`avatarUrl?` / `isAdmin`，按 user id 排序）、`total`、`level` / `levelName` / `levelIcon` /
`currentLevelAt` / `nextLevelAt` / `remaining` / `progress`、`todayGained`、`dailyCap`、
`friend`、`blocked`、`maxTotal`。

`AdminIntimacyAdjustment` 字段：`id`、`adminUserId` / `adminName`、`pairKey`、
`userAId` / `userAName`、`userBId` / `userBName`、`mode`、`amount`、`beforeTotal`、
`afterTotal`、`note`、`createdAt`。

## 七、数据表

```sql
-- 审核员调整亲密度审计（每笔一行；不参与礼物 / 金币统计）
CREATE TABLE IF NOT EXISTS intimacy_adjustments (
  id TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL,
  pair_key TEXT NOT NULL,
  user_a TEXT NOT NULL,               -- 按 user id 排序
  user_b TEXT NOT NULL,
  mode TEXT NOT NULL,                 -- 'add' | 'restore'
  amount INTEGER NOT NULL,            -- add = 实际增加量；restore = 恢复到的累计值
  before_total INTEGER NOT NULL,
  after_total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_intimacy_adjustments_created ON intimacy_adjustments(created_at DESC);
CREATE INDEX idx_intimacy_adjustments_pair ON intimacy_adjustments(pair_key, created_at DESC);
```

## 八、文件清单

| 层 | 文件 | 内容 |
|---|---|---|
| 共享契约 | [shared/gifts.ts](shared/gifts.ts) | `ADMIN_INTIMACY_*` 常量、`validateAdminIntimacy*` / `normalizeAdminIntimacy*`、`AdminIntimacyMode` / `Pair` / `Adjustment` / `AdjustInput` / `AdjustResult` / `History`、`IntimacyUpdatedEvent.reason` |
| 服务端 | [server/src/db.ts](server/src/db.ts) | `intimacy_adjustments` 建表、`getAdminIntimacyPair`、`adjustAdminIntimacy`、`listAdminIntimacyAdjustments` |
| 服务端 | [server/src/http.ts](server/src/http.ts) | 三个 admin 路由、限流、审计日志、`intimacy:updated` 双向广播 |
| 客户端 API | [app/src/api.ts](app/src/api.ts) | `fetchAdminIntimacyPair` / `adminAdjustIntimacy` / `fetchAdminIntimacyAdjustments` |
| 客户端类型 | [app/src/types.ts](app/src/types.ts) | 从 shared 转出 `AdminIntimacy*` 类型 |
| 客户端 UI | [app/src/components/AdminIntimacy.tsx](app/src/components/AdminIntimacy.tsx) | 双人选择 / 当前亲密度卡 / 增加与恢复 / 备注 / 最近调整 |
| 客户端样式 | [app/src/gift.css](app/src/gift.css) | `.admin-intimacy*`（语义 token，深色 / 玻璃 / 手机单栏） |
| 审核工作台 | [app/src/components/ModerationModal.tsx](app/src/components/ModerationModal.tsx) | 整页 `variant="page"` 左侧第 8 项「亲密度」+ 刷新版本号 |
| 页面样式 | [app/src/admin.css](app/src/admin.css) | 工作台头部 / 导航 / 内容区 / 手机单栏（亲密度面板本身仍在 gift.css） |
| 单测 | [server/test/admin-intimacy.test.ts](server/test/admin-intimacy.test.ts) | 权限 / 增加 / 恢复 / 封顶 / 校验 / 每日上限 / 实时 / 分页 / 限流 / 等级 |
| E2E | [scripts/test-admin-intimacy.mjs](scripts/test-admin-intimacy.mjs) | 管理员主页面工作台 → 亲密度 → 选两人 → 增加 → 恢复 → 用户徽章 → 手机 + 深色（自带 18952 独立服务 + 全新临时库 + 独立构建，产出 `shots/admin-intimacy/`） |

## 九、验证

### 9.1 服务端单测

```bash
node --test server/test/admin-intimacy.test.ts
```

覆盖 13 组：权限 403 且不写数据；初始 0 / Lv.1 / 不是好友也能看；增加 + 审计 + 无副作用；
恢复可升可降 / 恢复到 0 / 同值 400；99999 封顶与到顶拒绝；校验顺序与文案逐条；
不占礼物每日上限（+50 后照样能送 +10 礼物）；好友双方实时事件（含负 delta）；
不是好友不推；最近调整分页；60 次/分钟限流；等级与 `intimacyStatus` 完全一致。

### 9.2 Playwright E2E

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-admin-intimacy.mjs
```

覆盖：管理员登录后主页面直接是审核工作台 → 8 个功能按顺序 → 第 8 项「亲密度」→
搜索两个人（重复的人不会出现在另一个列表）→ 当前亲密度 0 →
增加 50（toast / 累计 50 / Lv.2 / 最近调整 +50）→ 恢复 20（toast / 累计 20 / 最近调整 → 20）→
刷新后仍在 → 林一聊天头部徽章同步为 20 → 非法数值（0 / 100000 / 同值）拦截 →
非管理员 API 403 → 390×844 手机单栏不横向溢出、触控高度 ≥44px → 深色截图 →
`shots/admin-intimacy/`（`01-admin-workbench.png` … `07-mobile-dark.png`）；
全程无 pageerror / 非预期 console.error；最近一次 **58 项断言通过**。

## 十、生产建议

- 「恢复」可以调低累计值，和「亲密度只增不减」的普通规则冲突，这是审核权限的例外；
  审计表记录了完整前后值，生产建议再加**二次确认**与**撤销入口**。
- 当前没有每日总额上限：建议与送币一起拆独立权限位（如 `can_adjust_intimacy`）+ 每日配额，
  并接入统一的操作审计报表。
- 亲密度是用户可见数据，建议在恢复调低时给被调整的两个人一条仅自己可见的系统提示
  （本轮没做，避免聊天噪音）。
