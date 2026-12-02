# 泡泡 · 情侣新手 3 步任务（情侣昵称 → 纪念日 → 第一条消息）

> 版本 V1 · 2026-11-12 · 状态：**已落地**（服务端 + 客户端 + Playwright E2E；验证全绿，见第五节）
>
> 需求（用户原话）：「加入当新手绑定情侣模式后的 3 步任务：改情侣昵称 → 设纪念日 → 发第一条消息的功能」
>
> 一句话：新手绑定情侣模式后，在「和另一半的聊天页」顶部出现一张 **3 步任务卡**——
> **① 改情侣昵称 → ② 设纪念日 → ③ 发第一条消息**；三步完成 / 绑定满 7 天 / 解绑后卡片消失。
> 第①步同时补齐「情侣昵称」能力：双方各有一个只在这段关系里显示的专属称呼（双方可见）。
>
> 实现契约（唯一权威，文案 / 交互 / testid 以它为准）：
> [dsh-scratchpad/couple-newbie-tasks-contract.md](dsh-scratchpad/couple-newbie-tasks-contract.md)。
> 本文面向产品 / 测试 / 后续维护，说明「用户看到什么 / 怎么判定 / 接口与数据 / 代码在哪 / 验证结果 / 已知限制」。

## 一、用户看到什么

新手绑定**情侣模式**后，在和另一半的**单聊页**顶部（聊天头部与消息滚动区之间，不随消息滚动、不打断已读 banner）出现一张 **3 步任务卡**。卡片默认展开、可收起；三步全部完成后变成完成卡，点「知道啦」后不再出现。

### 1.1 任务卡

- 眉题 `NEW COUPLE TASKS`；标题「新手 3 步」；副标题「完成这 3 步，把情侣空间布置成你们的」；进度「N/3」。
- 三行（整行按钮可点）：

| # | 标题 | 小字 | 未完成右侧 | 已完成右侧 | 点击 |
|---|---|---|---|---|---|
| ① | 改情侣昵称 | 给彼此起一个只在这段关系里显示的称呼；完成后小字换成「我的：X · TA 的：Y」，TA 没设置则「TA 还没设置」 | 去设置 | 修改 | 打开情侣昵称弹窗 |
| ② | 设纪念日 | 用来计算“在一起的第几天”；未完成时显示「当前：YYYY-MM-DD（绑定默认）」并提示还没确认 | 去设置 | 修改 | 打开纪念日弹窗 |
| ③ | 发第一条消息 | 让 TA 收到你们空间的第一句话 | 去发送 | 已完成 | 聚焦输入框 + 轻提示「在输入框里发出你们空间的第一句话吧」；已完成也可点，只聚焦 |

- **收起态**：一行「新手 3 步 · N/3」+「展开」按钮（高度 ≤ 40px），不占太多聊天空间。
- **完成态**（`doneCount === 3`）：标题「3 步都完成了」、副标题「这个空间，从今天开始只属于你们两个人」、备注「之后随时可以在「关系空间」里改昵称和纪念日」，按钮「知道啦」。
- **适配**：移动端 390px 不横向溢出；矮屏 / 键盘弹起时卡片最高 `min(46vh, 320px)`、内部滚动；颜色走语义 token（`--surface` / `--ink` / `--muted` / `--line` / `--couple` / `--green` 等），深色 / 毛玻璃 / 8 套主题自动适配。

### 1.2 情侣昵称弹窗

- 标题「情侣昵称」；说明「起一个只在这段关系里显示的称呼，双方都能看到。」
- 「我的情侣昵称」输入框：显示 `n/12`，可清空（= 恢复默认 / 清除）。
- 「TA 的情侣昵称」只读展示：对方昵称，没设置为「还没设置」。
- 保存成功 toast：「已把情侣昵称改成「X」」/「已恢复默认昵称」；保存失败在弹窗内 `role="alert"` 就地显示错误、不关闭弹窗；保存中按钮禁用 +「保存中…」。

### 1.3 纪念日弹窗

- 标题「设纪念日」；说明「用来计算在一起的第几天；绑定后默认是今天，改成你们真正的纪念日吧。」
- 日期输入（`type="date"`），默认当前 `relationship.anniversary`。
- 保存成功 toast「纪念日已设为 YYYY-MM-DD」；失败就地提示、不关闭弹窗；保存中防重复点击。

### 1.4 聊天头部昵称 chip

聊天头部会话名旁，若 TA 设置过情侣昵称，追加一个 chip 显示 TA 在这段关系里的昵称；没设置则不显示（`data-testid="couple-nickname-chip"`）。

### 1.5 卡片出现 / 消失

| 场景 | 行为 |
|---|---|
| 新手情侣绑定后打开和 TA 的单聊 | 出现（进度按实际推导，通常是 0/3） |
| 三步全部完成 | 变成完成卡，不自动消失，等用户点「知道啦」 |
| 点「知道啦」 | 写本机 localStorage 后隐藏，刷新不再出现 |
| 解绑 | 关系 `active=false`（`couple:updated` 广播 / 刷新后 bootstrap），卡片立即消失 |
| 绑定满 7 天（新手窗口结束） | 卡片不再展示（无论是否完成） |
| 兄弟 / 闺蜜 / 家人 / 自建关系 | 永远不出现该卡片，也没有情侣昵称 |
| 群聊 / AI 会话 / 非单聊 | 不渲染 |

完成态 localStorage key：`paopao:couple-tasks-done:${me.id}:${bindingId ?? ""}`（本机记录，不落服务端）。

## 二、3 步判定规则

判定**只有一份实现**：`shared/relationships.ts` 的 `coupleNewbieTaskProgress()`（服务端测试、客户端、E2E 共用），任何地方都不要复制规则。

### 2.1 判定表（契约 §2）

| 步骤 | 完成条件 |
|---|---|
| 改情侣昵称 `nicknameDone` | `relationship.nicknames[me.id]` 规范化后非空。**每人各自一步**：我设置好自己的昵称即完成，不要求 TA 也设置 |
| 设纪念日 `anniversaryDone` | `relationship.anniversaryConfirmed === true`。绑定默认写入的日期（通常是今天）**不算**，必须用户确认 / 修改过。**共享一步**：任一方确认，双方都算完成 |
| 发第一条消息 `firstMessageDone` | 本地 `messages` 中存在：`senderId === me.id` 且 `!failed` 且 `createdAt >= boundAt` 且 `type !== "system"` 且 `type !== "call"`。**每人各自**：只算我自己发出的，TA 先发的不算我的 |
| 进度 | `doneCount` = 以上三项为 true 的数量（0–3）；`completed = doneCount === 3` |
| 卡片展示 | `newcomer === true`：`relationship.active` 且 `mode === "couple"` 且 `boundAt` 存在且在 `COUPLE_NEWBIE_WINDOW_DAYS = 7` 天内（`now - boundAt <= 7×24h`） |
| 卡片最终消失 | `completed === true` **且** 用户点过完成态「知道啦」（本机 localStorage 记录） |

补充：

- `boundAt` 缺失（老服务端 / 老数据）→ `newcomer=false`，不展示卡片。
- 判定用的 `now` 可注入（`coupleNewbieTaskProgress({ now })`），便于测试 7 天边界。
- 进度是**推导值，不是服务端任务状态**：改昵称 / 确认纪念日 / 发消息后进度自动前进；清除昵称、取消纪念日会让对应步骤回退。

### 2.2 7 天新手窗口

- 以服务端下发的 `boundAt`（绑定时间）为准，窗口 = 7 天（`COUPLE_NEWBIE_WINDOW_DAYS`）。
- 窗口内：卡片展示；窗口结束后：无论做没做完都不再展示（不做补做入口）。
- 已绑定满 7 天的老情侣**不会**看到任务卡（见第六节）。

### 2.3 情侣昵称语义

情侣昵称 = **这段关系里的专属称呼**（不是账号昵称，也不是好友备注）：

- **一人一个**：双方各自设置自己的昵称，互不覆盖（A 改不了 B 的）。
- **双方可见**：同一段关系里两个人都能看到双方的昵称（聊天头部 chip / 昵称弹窗里的「TA 的情侣昵称」/ 任务卡完成小字）。
- **只在情侣模式**：兄弟 / 闺蜜 / 家人 / 自建关系**没有**这个能力；服务端对非情侣模式 PATCH `nickname` 返回 400「只有情侣空间可以设置情侣昵称」。
- **上限 12 字**：按 Unicode 码点计（emoji 算 1 个）；超长返回 400「情侣昵称最多 12 个字」，客户端就地报错不提交。
- **规范化**：折叠换行 / 制表符 / 连续空白并 trim；全空白视同空。
- **不做内容审核**：与好友备注一致，只做长度 / 空白校验（属于两个人的私密信息）。
- **双方可各自修改 / 恢复默认**：`nickname: null` 或 `""` / 全空白 = 清除**我**的昵称（该 user 的 key 从 `nicknames` 消失，第①步回到未完成）。

### 2.4 完成态与「知道啦」

- 三步都完成后卡片进入完成态；用户点「知道啦」→ 写 localStorage → 卡片隐藏。
- 初始化时读 localStorage，已确认过则直接不渲染卡片。
- 这是**本机**确认，不上报服务端；换设备 / 清缓存后会再看到一次完成卡（见第六节）。

## 三、接口与数据

### 3.1 `RelationshipState` 新增字段（服务端 + 客户端类型同步）

`server/src/types.ts` 与 `app/src/types.ts` 的 `RelationshipState` 增加以下字段（全部可选，老客户端忽略即可）：

| 字段 | 类型 | 含义 | 下发范围 |
|---|---|---|---|
| `boundAt` | `number?` | 绑定时间（ms）= `binding.bound_at ?? binding.created_at` | 所有模式 |
| `nicknames` | `Record<string, string>?` | `userId -> 情侣昵称` 的**对称映射**（只含设置过的用户；没人设置时字段不出现） | 仅情侣模式 |
| `anniversaryConfirmed` | `boolean?` | 纪念日是否被用户确认 / 修改过（`anniversary_set_at` 非空） | 所有模式（非情侣通常 false） |

要点：

- `nicknames` 是**对称映射**，不是「我的 / TA 的」相对字段：双端收到同一个对象，各自用 userId 取，广播语义天然一致。
- `realtime.broadcastCouple` 继续广播同一个 `relationship` 对象，自动带新字段；`GET /api/couple`、`GET /api/bootstrap`、`bootstrap.conversations[].couple` 自动生效，其它路由不用加逻辑。

### 3.2 `couple_settings` 新增 3 列（不加新表）

```sql
CREATE TABLE IF NOT EXISTS couple_settings (
  binding_id TEXT PRIMARY KEY,
  read_receipts INTEGER NOT NULL DEFAULT 1,
  theme TEXT NOT NULL DEFAULT 'rose',
  anniversary TEXT,
  nickname_low TEXT,              -- 新增：user_low 的情侣昵称
  nickname_high TEXT,             -- 新增：user_high 的情侣昵称
  anniversary_set_at INTEGER,     -- 新增：用户确认 / 修改纪念日的时间（绑定默认值不写）
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (binding_id) REFERENCES couple_bindings(id) ON DELETE CASCADE
);
```

- 新库：直接改 `SCHEMA` 里的建表语句。
- 老库：`openDb` 里用 `ensureColumn` 补 3 列（放在现有 `couple_bindings` 迁移附近），老库自动迁移。
- 绑定默认纪念日 = 今天的行为**保持不变**，但 `anniversary_set_at` 保持 NULL（所以默认日期不算「已确认」）。
- `bindWithCode` 的 `INSERT INTO couple_settings (...)` 不用改（新列可空）。

### 3.3 `PATCH /api/relationships/settings`（及旧 `PATCH /api/couple/settings`）

请求 body 新增 `nickname?: string | null`，两条路由都透传给 `updateRelationshipSettings`（`updateCoupleSettings` 包装同步加）。响应仍是 `{ relationship }` / `{ couple }`。

昵称规则（服务端权威）：

| 输入 | 行为 |
|---|---|
| `nickname` 未传 | 保持原昵称不变（改主题 / 已读 / 纪念日不碰昵称） |
| `nickname: null` / `""` / 全空白 | 清除**我**的昵称（列写 NULL），第①步回到未完成 |
| 合法字符串 | 规范化后写入**我**那一列：`binding.user_low === userId → nickname_low`，否则 `nickname_high` |
| 超过 12 个码点 | 400「情侣昵称最多 12 个字」 |
| 非情侣模式 | 400「只有情侣空间可以设置情侣昵称」 |
| 未绑定 | 沿用现有「你还没有绑定情侣关系」分支 |

- 非 `null` / 非 `string` 的值（如数字）按「未传」处理（与其它 patch 字段一致）。
- 写库沿用现有 upsert，3 个新列一起写；**没传的列读 current 保留**。
- 昵称**不做内容审核**（与好友备注一致）。

### 3.4 `anniversary_set_at` 规则

| `patch.anniversary` | `anniversary` 列 | `anniversary_set_at` |
|---|---|---|
| 未传 | 保持 current | 保持 current |
| `null` | 写 NULL | 写 NULL（第②步回到未完成） |
| 合法 `YYYY-MM-DD` | 写新值 | 写 `Date.now()`（用户确认过） |
| 非法字符串（如 `2024/02/29`） | 保持 current（现有行为） | 保持 current |

### 3.5 客户端本地状态

- 完成态确认：`localStorage["paopao:couple-tasks-done:<me.id>:<bindingId>"]`。
- 收起 / 展开：组件本地 state（不持久化，默认展开）。
- 卡片数据全部来自服务端关系状态 + 本地已加载消息，**不新增接口、不新增任务状态表 / 表字段**。

## 四、代码位置

> 本 feature 的改动范围严格按契约分配，与同期并行的「情侣证书」「恋爱空间」等 session 的文件不交叉
> （只在 `api.ts` / `main.tsx` 各加了一行级别接线，已确认保留）。

**共用（Lead 已写，冻结；不要复制规则）**

- [shared/relationships.ts](shared/relationships.ts)（约 L502–649）：`COUPLE_NICKNAME_MAX` / `COUPLE_NEWBIE_WINDOW_DAYS` / `COUPLE_NEWBIE_TASK_COPY` / `COUPLE_NEWBIE_TASK_IDS` / `CoupleNewbieTaskId` / `normalizeCoupleNickname` / `isValidCoupleNickname` / `coupleNicknameOf` / `coupleNewbieTaskProgress`

**服务端**

- [server/src/db.ts](server/src/db.ts)：`couple_settings` 建表 + `ensureColumn` 迁移；`getRelationshipState` 下发 `boundAt` / `nicknames` / `anniversaryConfirmed`；`updateRelationshipSettings` 支持 `nickname` 与 `anniversary_set_at`
- [server/src/types.ts](server/src/types.ts)：`RelationshipState` 3 个新字段
- [server/src/http.ts](server/src/http.ts)：`PATCH /api/relationships/settings` 与旧 `PATCH /api/couple/settings` 透传 `nickname`
- [server/test/couple-newbie-tasks.test.ts](server/test/couple-newbie-tasks.test.ts)（新建）：绑定状态 / 昵称单向与双向 / 校验与清除 / 纪念日确认 / 老库迁移 / 解绑

**客户端**

- [app/src/components/CoupleNewbieTasks.tsx](app/src/components/CoupleNewbieTasks.tsx)（新建）：3 步卡片 + 情侣昵称弹窗 + 纪念日弹窗 + localStorage 完成态 / 收起态
- [app/src/coupleTasks.css](app/src/coupleTasks.css)（新建）：`.couple-tasks*` / `.couple-nickname-*` 样式（token 化、深色 / 移动端自适应）
- [app/src/components/ChatView.tsx](app/src/components/ChatView.tsx)：挂卡片（不在滚动区）、聊天头部 TA 昵称 chip、「发第一条消息」聚焦输入框
- [app/src/types.ts](app/src/types.ts)：`RelationshipState` 3 个新字段

**接线 / 收尾（Lead 统一改，已完成）**

- [app/src/api.ts](app/src/api.ts)：`updateRelationship` patch 类型加 `nickname?: string | null`（约 L1760）
- [app/src/main.tsx](app/src/main.tsx)：import `./coupleTasks.css`（约 L82，紧随 `coupleCertificate.css`）
- [package.json](package.json)：`"test:couple-tasks": "node scripts/test-couple-newbie-tasks.mjs"`
- [APP_README.md](APP_README.md)：已补「情侣新手 3 步任务」一条与 `## 测试` 里的回归命令

**测试 / 报告**

- [scripts/test-couple-newbie-tasks.mjs](scripts/test-couple-newbie-tasks.mjs)（新建）：独立 Playwright E2E（独立端口 18946 / 独立 DB / 独立构建目录，真双账号绑定链路 + 截图，不碰 8788 / 其它测试端口）
- [dsh-scratchpad/couple-newbie-tasks-verify.md](dsh-scratchpad/couple-newbie-tasks-verify.md)：verifier 验证报告（断言数 / 截图路径 / 全量结果）

### 4.1 冻结的 data-testid（E2E 用，禁止改名）

| testid | 位置 |
|---|---|
| `couple-newbie-tasks` | 卡片根节点（带 `data-done-count` / `data-completed` / `data-collapsed`） |
| `couple-tasks-collapse` / `couple-tasks-expand` | 收起 / 展开 |
| `couple-tasks-progress` | 进度「N/3」 |
| `couple-task-nickname` / `couple-task-anniversary` / `couple-task-message` | 三步行按钮 |
| `couple-task-state-nickname` / `-anniversary` / `-message` | 每行右侧状态文字（去设置 / 修改 / 已完成） |
| `couple-nickname-modal` / `couple-nickname-input` / `couple-nickname-partner` / `couple-nickname-save` / `couple-nickname-clear` | 情侣昵称弹窗 |
| `couple-anniversary-modal` / `couple-anniversary-input` / `couple-anniversary-save` | 纪念日弹窗 |
| `couple-tasks-complete` / `couple-tasks-ack` | 完成态 / 知道啦 |
| `couple-nickname-chip` | 聊天头部 TA 的情侣昵称 chip（在 `ChatView.tsx` 里） |

## 五、验证结果

**全部通过（2026-11-12）**。完整报告见 [dsh-scratchpad/couple-newbie-tasks-verify.md](dsh-scratchpad/couple-newbie-tasks-verify.md)。

| 验证项 | 命令 / 方式 | 结果 |
|---|---|---|
| 服务端专项测试 | `node --test server/test/couple-newbie-tasks.test.ts` | **7 tests / 7 pass / 0 fail** |
| 服务端全量回归 | `node --test server/test/*.test.ts` | **475 tests / 475 pass / 0 fail** |
| 服务端类型检查 | `tsc -p server/tsconfig.json --noEmit` | **0 错误** |
| 客户端类型检查 | `tsc -p app/tsconfig.json --noEmit` | **0 错误** |
| 构建 | `node scripts/build.mjs` | **成功** |
| Playwright E2E | `node scripts/test-couple-newbie-tasks.mjs`（独立 18946 服务 + 全新临时库 + 独立构建目录） | **131 / 131 断言通过、0 pageerror / 0 console error、4 张截图** |

E2E 覆盖真双账号链路：注册 A → 首屏生成邀请码 → 注册 B → 首屏输入邀请码 → 绑定成功 → 进入情侣会话 →
任务卡 0/3 → ① 情侣昵称弹窗（>12 字就地报错不发请求；保存后 1/3、TA 显示「还没设置」）→
② 纪念日弹窗（默认值 = 绑定默认日期；保存后 2/3、双端 `anniversaryConfirmed=true`、刷新不丢）→
③ 点「去发送」聚焦输入框 → 发「晚安」→ 完成态 3/3 →「知道啦」后消失且刷新不再出现；
以及 A 侧同步（1/3 → 设昵称后 2/3、头部 chip 显示 TA 的昵称、API `nicknames` 双 key 两视角镜像）、
昵称清除回退、解绑后卡片消失（走 `couple:updated` 广播）、兄弟关系聊天页不出现卡片、390×844 深色移动端。

截图 4 张：`shots/couple-tasks-01-card.png` / `-02-nickname-modal.png` / `-03-completed.png` /
`-04-mobile-dark.png`。

**本机 dev 实例已更新**：`dist/` 已重建、8788 API 已用新 server 代码重启（`couple_settings` 三个新列
在 `.data/glass-dev.db` 自动迁移生效），并用同一份 E2E 以 `CT_EXTERNAL_SERVER=1 BASE_URL=http://127.0.0.1:8788`
在真实 dev 实例上再跑一遍：**131 / 131 断言通过、0 console error、4 张截图**（截图即本次 live 运行产物）。
验证过程在开发库留下 2 个测试账号「验收甲 / 验收乙」（`19958543801` / `19958543802`，密码
`verify-pass-a-123456` / `verify-pass-b-123456`），可自行删除。

复现命令：

```bash
NODE=/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node
BUILD_OUT=.cache/couple-tasks-verify "$NODE" scripts/build.mjs
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" "$NODE" scripts/test-couple-newbie-tasks.mjs
"$NODE" --test server/test/couple-newbie-tasks.test.ts
"$NODE" --test server/test/*.test.ts
"$NODE" node_modules/typescript/bin/tsc -p server/tsconfig.json --noEmit
"$NODE" node_modules/typescript/bin/tsc -p app/tsconfig.json --noEmit
```

## 六、已知限制 / 待拍板

### 6.1 已知限制

1. **7 天窗口外不展示**：绑定满 7 天后任务卡永久消失，未完成的步骤没有补做入口（昵称 / 纪念日仍可在「关系空间」修改；第一句话本来就能随时发）。
2. **老情侣看不到**：绑定时间早于 7 天前的已有情侣不会看到任务卡，也不会补弹。
3. **任务不发奖励**：3 步完成不发金币 / 主题（绑定奖励已在 onboarding 发过），纯引导性质。
4. **不做服务端任务状态持久化**：完成度由 `boundAt` / `nicknames` / `anniversaryConfirmed` / 本地消息推导，服务端没有「任务进度」字段或表。
5. **情侣昵称只在情侣模式提供**：兄弟 / 闺蜜 / 家人 / 自建关系没有昵称能力。
6. **昵称不做内容审核**：与好友备注一致，只做长度 / 空白规范化。
7. **完成态确认只记本机**：清缓存 / 换设备后会再看到一次完成卡（不是回到 0/3，而是完成态再点一次「知道啦」）。
8. **第③步依赖本地已加载消息**：若在未点「知道啦」前清空聊天记录、或新设备尚未拉到历史，可能把第③步判回未完成（完成卡本身不受影响）。
9. **7 天窗口用服务端 `boundAt` 与本地时钟比较**：两端时钟偏差极大时窗口边界可能有误差（正常使用可忽略）。

### 6.2 待拍板

1. 是否给已绑定超过 7 天的老情侣补一个**自愿入口**（例如关系面板里可手动打开 3 步任务）？
2. 第③步是否要服务端持久化「已发第一条消息」标记，避免清空记录 / 换设备后回退？
3. 完成态「知道啦」是否也同步服务端（多设备一致），而不是只记本机 localStorage？
4. 情侣昵称是否也要展示在关系面板 / 资料页（当前只在聊天头部 chip + 任务卡弹窗）？
