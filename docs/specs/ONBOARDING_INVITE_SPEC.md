# 泡泡 · 注册后第一屏「邀请另一半」（已实现）

> 版本 V1 · 2026-11-12 · 状态：**已落地**（服务端 + 客户端 + 测试）
>
> 需求：「把『邀请另一半』放到注册后第一屏，文案用『只属于你们两个人的空间』，不要用『邀请好友』。
> 绑定即奖励，双方各得 15 泡泡币 + 限定情侣主题（奖励绑在『绑定』上，不绑在『注册』上）。」
> 设计稿见 [design-proposal/onboarding-invite/README.md](design-proposal/onboarding-invite/README.md)。

## 一、用户看到什么

注册成功后（且 `onboardingSeen === false`）全屏展示首屏，盖住主界面：

1. **邀请页**
   - 主标题：只属于你们两个人的空间
   - 副标题：邀请你的另一半，开启泡泡的情侣模式
   - 奖励卡：绑定即奖励 · 双方各得 15 泡泡币 + 限定情侣主题
   - 小字：绑定成功那一刻到账 · 注册不发放
   - 主按钮「邀请另一半」→ 生成 24 小时有效的情侣邀请码
   - 次按钮「先进入正常模式」→ 一步进入消息首页，不绑定、不发奖
   - 右上「我已有邀请码」→ 输入对方邀请码
2. **等待页**：邀请码大字、复制邀请语 / 复制邀请码、三步说明；右上「关闭」。
3. **输入邀请码页**：6 位码、错误就地提示、绑定成功后进入成功页。
4. **成功页**：双方头像、你们绑定了、15 泡泡币 ×2 + 限定主题「心泡（限定）」已解锁并应用；
   点「进入你们的空间」关闭首屏、刷新主界面并打开和另一半的会话。

首屏完成后服务端持久化 `onboardingSeen=true`；之后登录 / 换设备不再弹。

**没有另一半的用户**：点「先进入正常模式」直接进入消息页；聊天、加好友、群聊、朋友圈、小程序全部可用。
消息页顶部保留「只属于你们两个人的空间」邀请卡（已绑定情侣后自动消失），点卡片可再次打开首屏。

> **卡片尺寸（2026-11-13 紧凑化）**：用户反馈「这里改的不要太占空间」。原来 34px 图标 + 两行副标题
> 在窄侧栏（304px）把卡片撑到 76px，比一行会话（64px）还高，副标题还会在「泡泡币 / 限定主题」之间折行。
> 现在：图标 24px、副标题**固定单行省略**（不折行就不会撑高）、内边距 8/9、按钮更小，整张卡 **≈50px**；
> 标题「只属于你们两个人的空间」、奖励文案、蓝色「邀请」按钮全部保留。窄到 275px 侧栏时标题仍完整，
> 副标题按需省略号截断（高度不变）。

## 二、奖励规则（服务端权威）

| 项 | 规则 |
|---|---|
| 触发 | 只有**情侣模式**首次绑定成功。注册、登录、生成邀请码都不发 |
| 金额 | 双方各 +15 泡泡币（`shared/coins.ts` 的 `couple_bind`，amount = dailyCap = 15） |
| 幂等 | ref = `couple_bind:<userId 小>:<userId 大>`，按 `(user_id, ref)` 去重：**同一对永久只发一次**（含解绑 7 天后重绑） |
| 非情侣 | 兄弟 / 闺蜜 / 家人 / 自建关系不发 |
| 奖励响应 | `/api/relationships/bind` 成功且本次双方都到账时返回 `reward: { coins: 15, themeId: "bonded", themeLabel: "心泡（限定）" }`；否则不返回 |
| 失败兜底 | `grantCoinsSafe` 吞异常，发币失败不影响绑定本身 |
| 主题 | `bonded` 已加入情侣主题列表；onboarding 成功前客户端 best-effort `PATCH /api/relationships/settings { theme: "bonded" }` 应用。服务端不自动改主题，避免影响普通绑定测试 / 旧客户端 |

## 三、接口与数据

- `POST /api/me/onboarding-seen`（登录态）：标记已看，返回 `{ user }`。
- `User.onboardingSeen: boolean`：
  - `users.onboarding_seen INTEGER NOT NULL DEFAULT 1`（`ensureColumn` 迁移，老账号默认 true）
  - `createUser` 插入新用户时显式写 `0`
  - 注册响应 / 登录 / `/api/me` / bootstrap 都返回该字段
- `POST /api/relationships/bind`、`POST /api/couple/bind`：响应追加可选 `reward`；旧 `/api/couple/bind` 仍保留 `{ couple }` 字段名。
- 金币规则新增 `couple_bind`（label「绑定另一半」、feature 组、💞），金币中心可看到一条任务。
- 主题新增 `{ id: "bonded", label: "心泡（限定）", color: "#D6355C", accent2: "#F27C9B" }`。

## 四、代码位置

**客户端**
- [app/src/components/OnboardingInvite.tsx](app/src/components/OnboardingInvite.tsx)：四态首屏组件
- [app/src/onboarding.css](app/src/onboarding.css)：首屏样式（token 化，深色 / 主题自适应）
- [app/src/inviteCard.css](app/src/inviteCard.css)：消息页邀请卡
- `app/src/App.tsx`：首屏 gating、跳过 / 完成收口、从邀请卡再次打开
- `app/src/api.ts`：`bindRelationshipWithReward`、`markOnboardingSeen`
- `app/src/types.ts`：`User.onboardingSeen`、`BindRelationshipResult`
- `app/src/components/Sidebar.tsx`：没有情侣关系时的邀请卡

**服务端**
- `server/src/coupleRewards.ts`：`grantCoupleBindReward` / `coupleBindRewardRef`
- `server/src/db.ts`：`onboarding_seen` 迁移、`createUser` 写 0、`markOnboardingSeen`
- `server/src/http.ts`：onboarding-seen 路由、两个 bind 路由发奖
- `shared/relationships.ts`：15 币 / bonded 主题 / `CoupleBindReward`
- `shared/coins.ts`：`couple_bind` 规则
- `server/test/onboarding-reward.test.ts`：5 个服务端用例

## 五、验证结果（2026-11-12）

- `node --test server/test/onboarding-reward.test.ts server/test/relationships.test.ts server/test/coins.test.ts` → 38 pass
- 全量 `node --test server/test/*.test.ts` → **417 pass / 0 fail**
- `tsc -p server/tsconfig.json --noEmit` / `tsc -p app/tsconfig.json --noEmit` → 0
- `scripts/build.mjs` 构建成功
- Playwright 真链路（独立临时库 + 临时 dist，不碰线上数据）：
  注册 A → 首屏出现 → 生成邀请码 → 注册 B → 输入邀请码 → 绑定成功页 → 双方 `relationships.couple.theme="bonded"`、双方各 1 条 `couple_bind` 流水 +15（余额 65 = 新手礼 50 + 15）、`onboardingSeen=true`、刷新不再弹；B 进入后自动打开与 A 的会话。
  注册 C → 「先进入正常模式」→ 消息页出现邀请卡 → 刷新不再弹 → 点邀请卡可再次打开首屏。
  0 console error。截图见 [shots/onboarding-invite-implementation/](shots/onboarding-invite-implementation/)。

- 本机 dev 实例已更新：**http://127.0.0.1:8788**（API 已用新 server 代码重启，`dist/` 已重建；数据库 `.data/glass-dev.db`）。
  验证用注册账号：`19900000001` / `test-pass-123`（开发库测试号，可自行删除）。

## 六、已知限制 / 待拍板

1. 邀请方停在「等待绑定」页时，对方绑定成功后本端不会自动跳到成功页（会实时收到 `couple:updated` 与金币到账；关闭等待页后用正常会话查看）。需要的话可加轮询 / 事件收尾。
2. 未做邀请链接（`?invite=CODE` 自动填充）与二维码；当前是复制邀请语 / 邀请码，对方注册后在首屏输入。
3. 未做「绑定成功」push 通知；对方绑定后，邀请方只通过站内实时事件感知。
4. 限定主题 `bonded` 目前对所有已绑定情侣可见（绑定后可选）；未做额外的「每对解锁集合」表。
5. 邀请卡常驻消息页，暂不支持手动收起（设计稿待拍板项）。

## 七、手机端粘贴与排版（2026-11-26）

> 用户反馈：「手机版泡泡情侣模式的邀请码粘贴不上，感觉手机版的排版不太好」。

1. **输入邀请码页**改成「说明行 + 右上角『粘贴』按钮 + 大输入框 + 绑定」的结构：
   - 输入框不再是 `maxLength=6` + 浏览器截断：`InviteCodeField` 在 `paste` 里自己抠码，
     整段邀请语（「我在泡泡里给你留了一个位置——邀请码：GH34JK（24 小时内有效）」）、链接、
     带空格 / 小写都能识别；识别成功提示「已从粘贴的内容里认出邀请码」，
     内容里没有码时明确提示「粘贴的内容里没有 6 位邀请码」，不再静默清空；
   - 输入法 / 系统粘贴面板绕过 `paste` 直接改 value 时，`onChange` 里再识别一次（`readInviteCode`）；
   - 右上角「粘贴」按钮走 `navigator.clipboard.readText()`（需用户手势；iOS 会弹系统允许粘贴），
     读不到时提示「直接按 ⌘/Ctrl + V，或长按输入框点『粘贴』」；
   - 首屏 `.onboarding` 键盘态按 `--app-height` / `--app-offset-top` 收口并跟随平移，
     聚焦后分几步 `revealEditingField`，输入框和「绑定」一起停在键盘上方（详见 DEVICE_ADAPTATION_SPEC）；
   - 输入框下方新增「没有邀请码？」指引（让 TA 去关系空间生成），顺带填掉手机上原来的大块空白。
2. **等待页**的邀请码改成 **6 个格子**：一眼能数清位数，整块可点按 / 长按复制（`user-select: all`），
   `.onboarding-code-value` 的 `textContent` 仍是连续 6 位，老断言不受影响。
3. 回归：`scripts/test-mobile-invite-paste.mjs` A 组 11 条（粘贴矩阵 5 + 无码提示 + 粘贴按钮 +
   输入兜底 + 假键盘下输入框 / 绑定按钮可见）；首屏老全链路 `scripts/test-t4-onboarding-invite.mjs` 48/48 保持全绿。
