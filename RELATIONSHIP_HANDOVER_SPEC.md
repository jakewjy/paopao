# 关系承接（正常模式承接分手 / 结婚 / 换机）· 实现说明

状态：**已实现（2026-11-12）**。产品依据见 [01_产品与开发计划.md](01_产品与开发计划.md) §1.2 / §2.3：
「情侣产品的天然问题是生命周期短（分手、结婚、换机）。正常模式承接关系变化后的留存，降低月抛风险。」
「不是两个 App，也不是两套账号，而是同一段关系的两种呈现。消息、文件、通话记录在两种模式间连续，切换不丢数据。」

契约（冻结的接口 / 文案 / testid）：[dsh-scratchpad/relationship-handover-contract.md](dsh-scratchpad/relationship-handover-contract.md)。
唯一文案 / 类型 / 纯函数来源：[shared/relationshipHandover.ts](shared/relationshipHandover.ts)。

## 1. 要解决的问题

在「解除情侣绑定」这一刻，旧实现只把 `couple_bindings.status` 改成 `unbound`，然后：

- 情侣空间、天数、纪念日在界面上**直接消失**（解绑确认文案里承诺的「归档 30 天」没有任何入口可看）；
- 分手后的两个人除了一个空白的正常模式聊天，没有任何「我们一起走过 N 天」的记录；
- 结婚要从情侣换成家人模式，只能先解除再重新邀请绑定，**天数从第 1 天重来**；
- 换手机 / 换号时，关系档案只活在原账号里，人换了账号就等于关系历史清零；
- 「分手 / 结婚 / 换机」三种完全不同的真实生命周期，在数据上被压成同一个 `unbound`。

关系承接把解除后的关系交给**正常模式**接住：人还是好友、聊天记录都在、已读回执关闭，
这段关系收进服务端的关系档案；需要继续时用一张 24 小时的承接码把「原来的开始时间和天数」接回新关系。

## 2. 用户看到什么（三种场景）

### 2.1 分手：解除情侣 → 回到正常模式

1. 关系面板点「解除情侣绑定」→ 先选原因：**分手 / 结婚 / 换机 / 其他**（默认「分手」，每张卡有一句说明）；
2. 选中原因后显示二次确认（`HANDOVER_REASONS[].confirmNote`），确认后：
   - 会话里出现系统消息：「情侣关系已结束，回到正常模式。聊天记录和关系档案都保留着。」
   - 聊天头回到「普通模式 · 不显示已读」，情侣 chip / 情侣配色消失，已读回执立即失效（沿用服务端闸门）；
   - 和这个人的关系面板出现**关系档案卡**：`已分手` · `在一起 88 天` · 起止日期 · `29 天后自动清除`；
   - 双方面板都能看到这段档案（各自视角的对方名字 / 备注）；
3. 档案保留 30 天。30 天内：
   - **接回这段关系**：任一方生成 24 小时承接码，另一方在关系面板输入、确认后重新绑定，天数从原来的天数继续算；
   - **删除档案**：任一方删除，双方都看不到（二次确认）；
4. 30 天后档案自动清除；7 天冷却规则不变（同一对人 + 同一模式，普通邀请码重绑仍受限；
   **承接码是双方明确用码确认的，不受 7 天冷却限制**）。

### 2.2 结婚：情侣 → 家人模式，天数延续

1. 解除时选「结婚」：文案明确「结婚不是分手」，解除后先回到正常模式，系统消息提示可以转为家人模式；
2. 档案卡上的主按钮是「转为家人模式」；已绑定情侣时的关系面板也有常驻的「我们结婚了」承接卡；
3. 流程（双向确认）：A 生成承接码 → B 在「关系承接」里输入承接码 → 双方一起变成**家人模式**：
   - 面板标题「家人空间」、天数说法「同行的第 N 天」，`days` 沿用原来的天数（不是第 1 天）；
   - 顶部显示承接 badge：「承接自情侣关系 · 之前是情侣 · 第 N 天，现在接着往下走」；
   - 情侣阶段收进关系档案（`已结婚`、`已承接为家人模式`），系统消息：「承接成功：情侣 · 第 N 天起，转为家人关系，天数继续。」
   - 纪念日沿用原来的日期；已读回执按家人模式默认值（默认关）；情侣模式的名额空出来，可以再绑定新的情侣关系（如果关系已经结束）；
4. 不做「结婚后自动把情侣关系改成家人」的单方面转换：仍然要双方用承接码确认，符合产品「每一段关系都必须双方自愿」的契约。

### 2.3 换机：关系档案跟着账号走

1. **同一账号新设备 / 重装**：关系档案存在服务端，新设备登录后 `bootstrap.archives` 直接带回档案卡，
   正在生效的关系、天数、纪念日也都在（这部分本来就有，本次补上档案）；
2. **换新账号（换号）**：旧账号按「换机」原因解除后：
   - 未变的一方用档案生成承接码，把码给换号后的人；
   - 换号后的新账号和未变的一方建立会话后，在关系面板输入承接码 → 新账号 × 未变一方建立关系，
     **天数从原关系继续**，旧档案标记「已承接」；
   - 换号后的人在新账号的关系面板上能看到承接 badge（「承接自情侣关系 · 第 N 天接着走」）。
3. 换机解除不受 7 天冷却限制（同上：承接码 = 双方明确确认）。

## 3. 规则（服务端权威）

| 规则 | 说明 |
|---|---|
| 解除原因 | `breakup` 分手 / `marriage` 结婚 / `device` 换机 / `other` 其他；HTTP 传非法值 → 400 `未知的解除原因`，缺省按 `other`（老客户端兼容）。内部原因 `admin`（管理员强制解除）/ `blocked`（拉黑自动解除）只能服务端内部传 |
| 正常模式承接 | 解除后双方仍是正常模式好友：会话、消息、文件、通话记录都不动；已读回执立即失效；不显示情侣 chip / 主题。聊天页本身不需要新功能，回到现有的「普通模式 · 不显示已读」 |
| 关系档案 | 由 `status='unbound'` 的绑定行 + `couple_settings`（主题 / 纪念日 / 已读）计算，不新建表；默认保留 30 天，任一方可提前删除；被拉黑产生的解除（`blocked`）不生成可见档案 |
| 承接码 | 24 小时有效、6 位大写码；输入入口复用现有「输入邀请码」/ 承接卡里的输入框；同一生成者再次生成会作废自己未使用的承接码（不动普通邀请码） |
| 承接来源 | 生效中的关系（只有情侣 → 家人，reason=marriage）或已归档的关系（可以接回任意合法模式，含换新账号） |
| 天数延续 | 新关系锚点 = 旧关系的开始时间（纪念日优先，否则旧绑定时间）；新关系 `days` 接着旧关系累加，不会重置 |
| 主题 / 已读 | 主题：旧主题在新模式合法就沿用，否则用新模式默认；已读回执：按新模式默认值（不继承旧设置） |
| 双向确认 | 生成承接码不改变任何状态；必须对方输入并确认才生效。结婚转家人同样是双方确认 |
| 冷却 | 普通邀请码重绑仍受同一对人 + 同一模式 7 天冷却；承接码接受不受冷却限制（双方明确用码确认） |
| 不做的 | 不做公开分享 / 广场 / 排行榜；不做付费恢复；不做自定义关系之间的结婚转换；不改已读回执的隐私契约 |

## 4. 数据

```sql
-- couple_bindings 新增列（openDb 的 ensureColumn 自动迁移，老库直接可用）
unbind_reason TEXT,             -- breakup / marriage / device / other / admin / blocked / NULL(历史)
handover_from_id TEXT,          -- 承接来源的旧绑定 id（不设 FK）
handover_from_mode TEXT,        -- 旧模式
handover_from_label TEXT,       -- 旧模式短名快照
handover_reason TEXT,           -- 承接原因
handover_from_since INTEGER,    -- 旧关系开始时间（毫秒）
handover_from_days INTEGER,     -- 承接时旧关系已走天数

-- 承接码（和普通邀请码分开，互不作废）
CREATE TABLE IF NOT EXISTS relationship_handover_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  from_binding_id TEXT NOT NULL,
  from_mode TEXT NOT NULL,
  to_mode TEXT NOT NULL,
  reason TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
```

- 关系档案不新建表：`unbound` 的绑定行 + `couple_settings` 就是档案，老数据（已有的解除记录）直接变成档案；
- `RelationshipState` 新增 `handover?: RelationshipHandoverSnapshot`（承接后的新关系）；
- `Bootstrap` 新增 `archives: RelationshipArchive[]`（关系档案，双方各自视角）；
- 过期档案在 `GET /api/relationships/archives` 时清理（删行，`couple_settings` 靠 FK 级联）。

## 5. 接口

| 方法 | 路径 | body / 说明 |
|---|---|---|
| `POST` | `/api/relationships/unbind` | `{ mode, reason? }` → `{ relationship: {active:false, mode}, archive }`；旧 `/api/couple/unbind` 兼容（reason=other，响应结构不变） |
| `GET` | `/api/relationships/archives` | `{ archives: RelationshipArchive[] }`（倒序、未删、未过期） |
| `DELETE` | `/api/relationships/archives/:id` | 任一方可删 → `{ ok: true }`；404 `没有找到这段关系档案` |
| `POST` | `/api/relationships/handover/invite` | `{ fromBindingId, toMode }` → `{ handover: { code, expiresAt, mode, fromMode, reason } }` |
| `POST` | `/api/relationships/bind` | 请求/响应结构不变；服务端先查普通邀请码、再查承接码，承接后 `relationship.handover` 有值 |

实时事件：沿用 `couple:updated`（旧模式先发 `{active:false, mode}` 再发新关系）；
新增 `relationship-archives:updated`（档案新增 / 删除 / 被承接时发给双方，客户端重新拉 bootstrap）。

## 6. 客户端

- **右栏关系面板 / 手机抽屉**（`RelationshipPanel`）：
  - 已绑定情侣：hero 之后新增「关系承接」卡 —— 结婚承接（生成 / 输入承接码）、换机说明；
    任何模式承接出来的关系在 hero 里显示承接 badge / 时间线；
  - 未绑定且和这个人在 30 天内有档案：新增**关系档案卡**（原因 chip、在一起 N 天、起止日期、
    倒计时、承接按钮、删除二次确认）+ 正常模式说明（换机原因追加换机保留说明）；
  - 解除情侣：先选 4 张原因卡（默认分手）→ 原因对应的标题 / 说明 → 确认；
    非情侣模式沿用原来的解除确认框；
  - 承接码输入复用现有绑定链路（服务端自动识别承接码），成功后 toast / 面板按新关系刷新。
- **档案 / 承接卡组件**：`app/src/components/RelationshipHandoverCard.tsx`（新建），
  样式 `app/src/relationshipHandover.css`（新建）；所有文案从 `shared/relationshipHandover.ts` 取。
- **状态接续**：`App.tsx` 的 `archives` 来自 bootstrap，收到 `relationship-archives:updated` 后重新拉 bootstrap；
  同账号多窗口 / 多设备保持一致。
- **聊天页**：不加新横幅。解除后聊天头自动回到「普通模式 · 不显示已读」，系统消息本身说明发生了什么。

## 7. 兼容与回滚

- 老库：服务启动自动补列 / 建表；历史 `unbound` 行 `unbind_reason` 为空 → 按「其他」展示，不补造系统消息；
  历史档案若 `unbound_at` 超过 30 天会在第一次拉档案时被清理（与「归档 30 天」文案一致）；
- 老客户端：`/api/couple*` 行为不变（unbind 不传 reason → other，响应结构不变）；新增字段旧客户端忽略即可；
- 老备份：新增列 / 表都是增量，不删任何旧字段；回滚到旧版本时承接出来的关系仍然是普通 active 绑定，
  旧版本可以正常读取「关系 + 聊天」，只是读不到承接快照（`handover` 字段被忽略）；
- 承接码表与邀请码表分开，回滚不会影响普通邀请码。

## 8. 代码位置

- `shared/relationshipHandover.ts`：唯一文案 / 原因目录 / 档案与承接类型 / 时间与文案纯函数；
- 服务端：`server/src/db.ts`（迁移、`unbind(reason)`、档案、承接码、`getRelationshipState.handover`、
  `getBootstrap.archives`）、`server/src/http.ts`（档案 / 承接接口与广播）、`server/src/realtime.ts`
  （`relationship-archives:updated`）、`server/src/types.ts`、`server/test/relationship-handover.test.ts`；
- 客户端：`app/src/components/RelationshipHandoverCard.tsx`、`app/src/relationshipHandover.css`、
  `app/src/components/RelationshipPanel.tsx`、`app/src/App.tsx`、`app/src/api.ts`、`app/src/types.ts`；
- 验收：`scripts/test-relationship-handover.mjs`（Playwright 真双账号链路）、
  `dsh-scratchpad/relationship-handover-verify-report.md`。

## 9. 验证（2026-11-12）

全部以当前工作区最终源码跑完（并行 session 的其它功能也在同一棵树里，最终轮零 pageerror）：

- 服务端单测：`node --test server/test/relationship-handover.test.ts` → **10/10 通过**（档案字段 / 30 天 TTL / 删除广播 /
  结婚承接天数延续 / 换新账号承接 / 6 类错误 / 冷却 / 旧接口 + 老库迁移 / admin·blocked / 普通邀请码回归）；
- 服务端全量：`node --test server/test/*.test.ts` → **475/475 通过**，0 失败；
- 类型：`tsc -p server` / `tsc -p app` → **0 错误**；
- 构建：`BUILD_OUT=.cache/handover-verifier node scripts/build.mjs` 成功；Lead 最终 `node scripts/build.mjs` 构建 `dist/` 也成功；
- E2E `scripts/test-relationship-handover.mjs`（Playwright，独立服务 18945 + 全新库）→ **exit code 0，
  172/172 断言通过，9/9 分节通过，零 pageerror / console.error**：
  0 环境与 seed 13｜1 分手承接 48｜2 同账号新设备恢复 4｜3 结婚承接 37｜4 换新账号承接 27｜
  5 原因卡 / 错误文案 24｜6 390×844 深色响应式 12｜7 删除档案（双方实时消失 + 404）6｜8 零报错 1；
- 截图：`shots/relationship-handover/`（桌面档案卡 / 桌面结婚承接码 / 手机深色档案卡 / 手机深色原因卡 /
  手机深色承接 badge / 换新账号承接结果，共 10 张）；
- 验收报告：`dsh-scratchpad/relationship-handover-verify-report.md`（断言分布、已知问题、复现命令、残余风险）；
- **已上线**：2026-11-12 18:56 通过 `scripts/vps-push.sh` 发布到公网（构建 `mwdfmmtx-lsi48f`），
  对应提醒中心公告 **v0.9.37「关系承接：解除情侣后回到正常模式，分手 / 结婚 / 换机都能把关系接回来」**；
  线上 `GET /api/relationships/archives` 返回 200。

### 9.1 已知边界（按实现口径）

1. 完全不存在 / 输错的随机码：仍返回普通邀请码的旧文案「邀请码无效或已过期」（`bindWithCode` 先查普通邀请码、
   再查承接码，两边都没命中就是旧文案）；**已经存在但已用 / 过期的承接码**才返回「承接码无效或已过期」。
2. 非情侣的生效关系生成承接码时：`toMode` 与来源不同 → 「只有情侣关系可以承接为家人关系」；
   `toMode` 与来源相同 → 先命中「承接后的关系模式不能和原来一样」（两条规则都在契约 §4.4 内，只是命中优先级）。
3. 档案卡只在「和这个人没有生效关系、且 30 天内有档案」时显示；结婚承接后 A 侧看到的是新关系上的承接 badge，
   旧情侣档案的「已承接」状态通过 bootstrap.archives 断言（按契约 §5.4-1 的冻结渲染规则）。
4. 换新账号承接时，承接码必须由**未变的一方**生成（新账号不能自己接回不属于自己的历史）；这由服务端
   「生成者必须是来源关系的一方、新绑定 = 生成者 × 接受方」的规则保证。

## 10. 演示步骤

1. 用林一（13800000001）和苏晚（13800000002）登录（seed 情侣关系），打开两人的聊天 → 右栏「我们的空间」→
   解除情侣绑定 → 选「分手」→ 确认：聊天头回到「普通模式 · 不显示已读」，面板出现「关系档案」（在一起 N 天、起止日期、倒计时）；
2. 点「接回这段关系」生成承接码，把码发给苏晚；苏晚在关系面板的承接码输入框输入 → 双方重新绑定情侣，
   天数从 N 继续；
3. （结婚）林一在情侣空间点「我们结婚了 → 生成承接码」，苏晚输入 → 双方变成家人空间，
   天数延续、hero 显示「承接自情侣关系 · 第 N 天接着走」；
4. （换机）另一对账号按「换机」原因解除后，未变的一方生成承接码，新注册的账号在关系面板输入 →
   新关系天数从原来继续，旧档案显示「已承接」；
5. 手机 390×844 深色：聊天页「⋯」→「关系空间」→ 档案卡 / 原因卡 / 承接码卡片不溢出、文字可读；
6. 30 天内任一方「删除档案」→ 二次确认 → 双方面板都不再显示这段档案。
