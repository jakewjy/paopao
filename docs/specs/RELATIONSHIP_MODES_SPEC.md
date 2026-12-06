# 关系模式 2.0（情侣 / 兄弟 / 闺蜜 / 家人 + 自定义关系） · 实现说明

状态：**已实现（2026-11-11 第二轮）**。在原有四种内置关系模式之上完成三件事：

1. **配色重做**：四种内置关系换成四个区分度高的色相（情侣玫瑰红 / 兄弟靛蓝 / 闺蜜紫罗兰 / 家人琥珀），
   关系面板的模式卡改成「彩色图标章 + 浅色渐变底 + 选中对勾」；
2. **图标重画**：四种内置关系换专属图标（`bondHeart` 两颗心 / `bondCheers` 碰杯 / `bondStars` 双星 / `bondHome` 房子+心），
   另外提供 18 个自建关系候选图标（星星 / 月亮 / 太阳 / 皇冠 / 爪印 / 小花 / 叶子 / 咖啡 / 旅行 / 远山 / 书页 / 火箭 /
   火焰 / 骰子 / 击掌 / 音乐 / 游戏 / 相机）；
3. **用户自建关系**：用户可以创建「名字 + 图标 + 颜色」的关系（每人最多 6 种），用邀请码和对方绑定；
   已绑定的关系双方看到同一套名字 / 图标 / 颜色（绑定快照），未绑定时可以改名、换图标、换颜色，停用后可以删除。

第一轮（四种内置关系）的说明保留在本文档 §3 之后，第二轮新增内容集中在 §2 / §4 / §5 / §6 / §9。
验证方式：服务端 `node --test server/test/*.test.ts`、`tsc -p server` / `tsc -p app`、
旧 E2E `scripts/test-relationship-modes.mjs`（676 项）+ 新 E2E `scripts/test-custom-relationships.mjs`；
验证报告见 `dsh-scratchpad/custom-relationship-modes-verify.md`。

代码位置：
`shared/relationships.ts`（唯一文案 / 颜色 / 图标 / 校验来源：四种内置模式 + 图标库 + 色板 + 自建关系定义生成器）、
服务端 `server/src/db.ts`（`relationship_modes` 表、`couple_bindings.custom_*` 快照列、自建模式 CRUD、
`getRelationshipState` / `listRelationshipStates` / `createInvite` / `bindWithCode` / `unbind` / `updateRelationshipSettings`、
`getBootstrap.customModes`）、`server/src/http.ts`（`/api/relationship-modes*`）、`server/src/realtime.ts`
（`relationship-modes:updated`）、`server/src/types.ts`、`server/test/custom-relationship-modes.test.ts`；
客户端 `app/src/components/RelationshipPanel.tsx`（模式选择卡 / 自建卡 / 添加关系 / 邀请绑定）、
`app/src/components/CustomRelationshipModal.tsx`（名字 / 图标 / 颜色 / 已有关系管理）、
`app/src/customRelationship.css`、`app/src/relationship.css`（卡片配色 / 面板 / 聊天配色）、
`app/src/components/Icon.tsx`（22 个关系图标）、`app/src/App.tsx`（状态 / 实时同步 / 面板接线）、
`app/src/components/ChatView.tsx`（聊天头部 / 已读 banner / 空聊天文案 / 自建关系配色注入）、
`app/src/components/Sidebar.tsx`（会话 chip / 发现页「关系空间」）、`app/src/api.ts`、`app/src/types.ts`。

## 1. 目标

- 不再让「绑定」只有情侣一种语义：兄弟、闺蜜、家人也能拥有专属空间、天数、配色和纪念日；
- 内置四种之外，用户能自己定义关系（名字 / 图标 / 颜色），把「师徒」「搭子」「战友」这类关系也放进同一套契约；
- 四种模式与自建关系复用同一套「双方确认 + 邀请码 + 可随时解除 + 已读回执只对两个人可见」的关系契约，
  不新造第二套隐私逻辑；
- 一个人可以同时拥有多段关系：每种内置模式最多一段，自建关系每种最多一段，同一个人之间最多一段；
- 模式不同，界面语言和默认行为不同，但数据和接口只有一份；
- 老库、老接口、老演示数据和旧客户端行为都要继续工作。

## 2. 模式目录（第二轮）

### 2.1 四种内置模式

| | 情侣 `couple` | 兄弟 `bro` | 闺蜜 `bestie` | 家人 `family` |
|---|---|---|---|---|
| 名称 | 情侣模式 / 我们的空间 | 兄弟模式 / 兄弟空间 | 闺蜜模式 / 闺蜜空间 | 家人模式 / 家人空间 |
| 图标 | `bondHeart` 两颗心 | `bondCheers` 碰杯 | `bondStars` 双星 | `bondHome` 房子+心 |
| 主色 | 玫瑰 `#D23662` | 靛蓝 `#3E63DD` | 紫罗兰 `#9333EA` | 琥珀 `#B45309` |
| 浅底色 | `#FBE9F0` | `#EDF1FE` | `#F4ECFE` | `#FBF1E3` |
| 三套配色 | 玫瑰 / 深海 / 晨雾 | 靛蓝 / 烈焰 / 松柏 | 紫罗兰 / 蜜桃 / 晴空 | 琥珀 / 青瓷 / 墨蓝 |
| 天数 | 在一起的第 N 天 | 并肩的第 N 天 | 相伴的第 N 天 | 同行的第 N 天 |
| 共同的日期 | 纪念日 | 结拜日 | 相识日 | 家庭日 |
| 已读回执默认 | **开** | 关 | 关 | 关 |
| 空聊天页第一句 | 你们的故事从一句晚安开始 | 兄弟，开一局？ | 从今天的悄悄话开始 | 家人之间，也值得好好说话 |
| 解除按钮 | 解除情侣绑定 | 解除兄弟关系 | 解除闺蜜关系 | 解除家人关系 |
| 绑定系统消息 | 已绑定情侣关系 | 已结为兄弟 | 已成为闺蜜 | 已绑定家人关系 |

12 套聊天配色（与 `relationship.css` 的镜像值一致）：

| 模式 | 三套主题（id / label / color / accent2） |
|---|---|
| 情侣 | rose 玫瑰 `#D23662/#EF6C93`；ink 深海 `#26314F/#4B5C7E`；mist 晨雾 `#6E7E94/#9BA9BB` |
| 兄弟 | steel 靛蓝 `#3E63DD/#6B8AF2`；ember 烈焰 `#C2410C/#EA580C`；pine 松柏 `#15803D/#22C55E` |
| 闺蜜 | peach 紫罗兰 `#9333EA/#B26BF5`；taro 蜜桃 `#F06292/#F48FB1`；sky 晴空 `#0EA5E9/#38BDF8` |
| 家人 | sun 琥珀 `#B45309/#E08A2E`；celadon 青瓷 `#0F766E/#14B8A6`；slate 墨蓝 `#334155/#475569` |

> 主题 id（`rose/ink/mist/...`）保持第一轮的值，是为了兼容老库里已存的 `couple_settings.theme`；
> 其中闺蜜的 `peach/taro` 两个 id 与显示名不再字面一致（`peach` = 紫罗兰、`taro` = 蜜桃），以 registry 的 `label` 为准。

### 2.2 自建关系

用户点「添加关系」→ 输入名称（1-6 个字符）→ 选图标（22 个）→ 选颜色（12 个候选色）→ 保存，
得到一种只属于该用户的关系模板：

| 项 | 规则 |
|---|---|
| 名称 | 1-6 个字符，支持中文 / 字母 / 数字 / `· . _ + -`；不能和内置简称（情侣 / 兄弟 / 闺蜜 / 家人）重名，同一用户不能重名（忽略大小写） |
| 图标 | 必须来自 `RELATIONSHIP_ICON_OPTIONS`（22 个） |
| 颜色 | 必须来自 `RELATIONSHIP_COLOR_OPTIONS`（12 个），主色 + 自动派生的亮色 / 浅底色 |
| 数量 | 每人最多 6 种自建关系 |
| 文案 | 全部自动生成：`${名称}模式 / ${名称}空间 / ${名称}关系 / CUSTOM BOND`，天数说法「相伴的第 N 天」，纪念日 = 纪念日，已读默认关 |
| 配色 | 3 套主题：`custom`（用户选的颜色 + 派生亮色）、`ink` 深海、`mist` 晨雾 |
| 修改 / 删除 | 只有**没有 active 绑定**时才能改 / 删；使用中服务端返回 400，面板按钮禁用 |
| 绑定 | 邀请码携带自建模式 id；对方输入后，服务端按**邀请创建者的模板**生成绑定，并把 `label/icon/color` 快照进绑定行 |
| 快照 | 绑定后双方都按快照渲染；即使创建者后来删除模板（需先解绑），已归档的绑定仍能显示名字 / 图标 / 颜色 |
| 删除 | 删除模板时作废该模板所有未使用的邀请码；归档的历史关系保留快照 |

## 3. 行为规则

| 规则 | 说明 |
|---|---|
| 每人每模式 | 同一用户每种模式（内置 / 自建）最多 1 段 active 关系（数据库 `(user, mode) WHERE status='active'` 部分唯一索引兜底） |
| 同一对人 | 只能有 1 段关系（任意模式）。想从情侣换成兄弟：先解除情侣，再重新绑定兄弟 |
| 邀请码 | 生成时选定模式，24 小时有效；对方输入后沿用该模式。再次生成会作废自己所有未使用邀请码（沿用旧行为） |
| 模式不可改 | 绑定后模式不可修改；要换只能解除重绑。未绑定面板的模式卡会说明这一点 |
| 已读回执 | 每种关系都有开关；情侣默认开，其它默认关。只保存「最后读到哪一条」，任一方关闭双方都看不到；解绑立即失效 |
| 冷却 | 同一对人 + 同一模式，解除后 7 天内不能重新绑定；换一种模式（两人之间已无关系时）可以马上绑定 |
| 双向确认 | 生成邀请码本身不建立关系；必须对方输入邀请码才算绑定，任一方都可随时解除 |
| 不做的 | 不做陌生人匹配、不做单方面开启已读、不做关系模式排行榜 / 亲密度 / 聊天等级 |

## 4. 数据

```sql
couple_bindings(
  id TEXT PRIMARY KEY,
  user_low TEXT NOT NULL,
  user_high TEXT NOT NULL,
  status TEXT NOT NULL,                 -- active / unbound
  mode TEXT NOT NULL DEFAULT 'couple',  -- couple / bro / bestie / family / c_<uuid>
  initiated_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  bound_at INTEGER,
  unbound_at INTEGER,
  custom_label TEXT,                    -- 自建关系快照：用户填的短名
  custom_icon TEXT,                     -- 自建关系快照：图标 id
  custom_color TEXT                     -- 自建关系快照：主色 hex
);

-- 每种模式每人最多一条 active；老索引已替换为按 (user, mode)
CREATE UNIQUE INDEX idx_couple_low_mode_active
  ON couple_bindings(user_low, mode) WHERE status = 'active';
CREATE UNIQUE INDEX idx_couple_high_mode_active
  ON couple_bindings(user_high, mode) WHERE status = 'active';

couple_settings(
  binding_id TEXT PRIMARY KEY,
  read_receipts INTEGER NOT NULL DEFAULT 1,  -- 实际默认值按模式从 shared/relationships.ts 取
  theme TEXT NOT NULL DEFAULT 'rose',        -- 主题 id，按模式校验
  anniversary TEXT,
  updated_at INTEGER NOT NULL
);

invite_codes(
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'couple',
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- 第二轮新增：用户自建的关系模板（只属于创建者，用来复用 / 邀请）
CREATE TABLE relationship_modes (
  id TEXT PRIMARY KEY,                 -- c_<uuid>
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,                 -- 1-6 字短名
  icon TEXT NOT NULL,                  -- RELATIONSHIP_ICON_OPTIONS 之一
  color TEXT NOT NULL,                 -- RELATIONSHIP_COLOR_OPTIONS 之一（大写 hex）
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX idx_relationship_modes_user_label
  ON relationship_modes(user_id, label COLLATE NOCASE);
```

- `mode` 列由 `openDb` 的 `ensureColumn` 自动补齐，老绑定 / 老邀请码默认 `couple`；
  `custom_*` 三列同样由 `ensureColumn` 补齐，老库直接可用；`relationship_modes` 用 `CREATE TABLE IF NOT EXISTS` 建；
- `BINDING_MODE_SQL` 从「非法值归一成 couple」改成 `COALESCE(NULLIF(mode, ''), 'couple')`：
  自建关系 id 是合法值，只有空字符串才按情侣兜底；
- 「同一个人之间只能有一段关系」由 `bindWithCode` 在事务外校验（任何模式 active 都拒绝）；
- 老数据（林一 × 苏晚）保持情侣关系不变；演示 seed 不额外造兄弟 / 闺蜜 / 家人 / 自建关系。

## 5. 接口

关系模式接口（第一轮沿用）：

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/relationships` | `{ relationships, couple }`：全部生效关系（内置在前、自建在后）+ 情侣那一段 |
| `POST` | `/api/relationships/invite` | body `{ mode }`（内置 id 或自建 id），返回 `{ code, expiresAt, mode }` |
| `POST` | `/api/relationships/bind` | body `{ code }`，模式由邀请码决定；返回 `{ relationship }` |
| `POST` | `/api/relationships/unbind` | body `{ mode }`，只解除该模式；返回 `{ relationship: { active:false, mode } }` |
| `PATCH` | `/api/relationships/settings` | body `{ mode, readReceipts?, theme?, anniversary? }`；返回 `{ relationship }` |

第二轮新增：自建关系模板 CRUD

| 方法 | 路径 | body | 返回 |
|---|---|---|---|
| `GET` | `/api/relationship-modes` | — | `{ modes: CustomRelationshipMode[] }` |
| `POST` | `/api/relationship-modes` | `{ label, icon, color }` | `{ mode }` |
| `PATCH` | `/api/relationship-modes/:id` | `{ label?, icon?, color? }` | `{ mode }` |
| `DELETE` | `/api/relationship-modes/:id` | — | `{ ok: true }` |

- `Bootstrap` 新增 `customModes: CustomRelationshipMode[]`（`{ id, label, icon, color }`，按创建时间排序）；
- `RelationshipState` 新增 `custom?: { label, icon, color }`（只有自建关系有；客户端用
  `relationshipDefinitionOf(state)` 从快照造完整定义，内置模式仍从 registry 取）；
- 每次模板 CRUD 成功向**本人**广播 `{ type: "relationship-modes:updated" }`，同账号多窗口收到后重新拉 bootstrap；
- 自建关系 CRUD 的错误文案（客户端直接展示，服务端与客户端同文案）：
  `关系名称要 1-6 个字` / `这个名称是内置关系，换一个吧` / `这个名称已经有了` / `没有这个图标` /
  `没有这个颜色` / `最多只能创建 6 种自定义关系` / `这段关系正在使用中，先解除再修改` /
  `这段关系正在使用中，先解除再删除` / `没有找到这个关系模式`；
- 旧接口 `/api/couple*` 保持不变，只操作情侣模式。

## 6. 客户端

- **右侧关系面板**（`RelationshipPanel`，桌面右栏 / 手机抽屉）三种形态：群聊 / 文件传输助手 / 单聊。
  单聊已绑定：模式标题、天数、已读回执、三套配色、纪念日、边界说明、解除按钮；自建关系在 hero 多一枚
  「自定义关系」小标。单聊未绑定：
  - hero：当前选中模式的图标 / tagline / 说明；自建关系多一枚「自定义关系」小标；
  - 已有关系列表（内置 + 自建，内置在前；每行显示 icon / 简称 /「自定义」小标 / 对方名 / 第 N 天）；
  - **模式选择卡**：4 张内置卡 + 每个自建关系 1 张卡 + 最后一张「添加关系」卡。
    卡片 = 彩色图标章 + 模式名 + 一句说明 + 右上角选中对勾；已有关系时卡片置灰虚线并显示「已和 XX 绑定」；
    自建卡多一个「自定义」小标和右下角铅笔按钮（编辑；使用中禁用，title 提示先解除）；
  - 邀请卡：文案按当前模式（内置 / 自建）生成；全部模式占满时提示「N 种关系都已有归属，先解除一段才能继续绑定。」；
  - 输入邀请码绑定、错误提示、底部「先说明白」说明。
- **添加 / 编辑自建关系弹窗**（`CustomRelationshipModal`）：实时预览卡、名称输入（1-6 字 + 计数器）、
  22 个图标网格、12 个颜色色点、已有自建关系列表（编辑 / 删除，使用中禁用）、取消 / 保存；
  保存成功后自动选中新关系，用户下一步就能生成邀请码。
- **聊天区**：`.chat.is-relationship` + `data-mode` + `data-theme`；自建关系额外 `data-custom="true"`
  并在根节点写行内 `--accent` / `--accent-2`（内置模式仍由 `relationship.css` 的 12 套选择器上色）；
  自己的消息气泡也取当前主题色（`--chat-own-bubble`，native / familiar / dark 三层收口都读它），
  切换「专属配色」时聊天区立即换色，不再被系统蓝 / 深色灰写死；情侣模式例外：
  `v5.css` 保留「情侣的‘我’气泡回系统蓝、玫瑰只做心形 / chip」，这条只对 `[data-mode="couple"]` 生效，
  兄弟 / 闺蜜 / 家人 / 自建关系才跟随三套专属配色；
  头部状态「搭子空间 · 第 N 天」、名称旁模式 chip、已读 banner、空聊天第一句都按模式；
- **会话列表**：模式 chip 的图标和颜色随模式变化；自建关系 chip 用行内 `--chip-accent`；
- **发现页**：「关系空间」卡片显示第一段关系；单段显示「搭子空间」、多段显示「N 段关系」，小字如「苏晚 · 情侣 / 陈默 · 搭子」；
- **实时同步**：同账号多窗口 / 多设备收到 `couple:updated` / `relationship-modes:updated` 后重新拉 bootstrap，
  关系列表、模式卡、聊天头部、面板、会话 chip 即时更新；解绑后对方面板同步回未绑定态。

## 7. 视觉规范（第二轮）

- 模式卡：`border: 1px solid color-mix(accent 17%, line)`；底色 = 模式色 14% 的左上角径向光 + 152° 线性渐变（7% → 2% 混 `--surface`）；
  图标章 30×30、圆角 10、`linear-gradient(145deg, accent, accent2)`、图标白色、带内高光；
  标题 11px/650 `--ink`，说明 8.5px `--muted`；选中 = 描边 72% + 2px 光圈 + 右上角 15px 对勾章；
- 自建关系：同一套卡片模板，颜色由用户选的 12 色之一决定，不需要新 CSS；
- 「添加关系」卡：虚线描边 + 模式色加号圆章，和模式卡同尺寸；
- 深色 / 毛玻璃：卡片文字始终 `--ink`，不跟着模式色变；深色下描边用 30% 模式色混主题线色，避免亮边浮起；
- 动效：card hover 上浮 1px / 160ms；`prefers-reduced-motion` 下全部取消。

## 8. 兼容与回滚

- 老库：服务启动时自动补 `mode` 列、替换唯一索引、补 `custom_*` 列、建 `relationship_modes` 表，不需要迁移脚本；
  老绑定按情侣模式读出，老邀请码按情侣模式使用；
- 老前端：`/api/couple*` 行为只动情侣模式，字段名不变，旧客户端只读 `active` 等字段不受影响；
  新接口 / 新字段（`customModes` / `custom`）旧客户端忽略即可；
- 数据回滚注意：新版本允许同一用户同时有多段 active 关系；**旧版本代码无法直接使用已产生多段关系的新库**
  （旧唯一索引要求每人一条）。回滚前请先备份数据库，并确认没有多关系数据，或先用脚本解除多余关系再回退；
- 「非情侣模式的自发气泡颜色」仍沿用用户选择的气泡样式 / 主题（`bubble.css` 的 auto 调色），
  关系模式只覆盖强调色、面板、chip、read banner；这是有意的取舍，避免和「气泡样式」功能打架。

## 9. 验证（2026-11-11 14:38 最终全量）

全部以当前工作区源码重新构建（build id `mwbqsgvq-d0d3pg`）后跑完，独立验收者执行：

- 服务端：`node --test server/test/*.test.ts` → **231/231 通过**，0 失败（新增
  `server/test/custom-relationship-modes.test.ts` 8 组用例：创建 / 校验 / 邀请绑定快照归属 / 会话与系统消息 /
  使用中不可改删 / 删除作废邀请码 / 同一对人 + 冷却 / 旧接口兼容 / 老库迁移）；
- 类型：`tsc -p server` / `tsc -p app` 均 **0 错误**；
- 旧 E2E `scripts/test-relationship-modes.mjs`（全新 DB + 18935/18936）：**676/676 通过**，15 张截图，
  零 pageerror / console error（四模式全链路 / 多模式并存 / 旧接口 / 管理员 / 拉黑 / 手机 / 深色 / 毛玻璃 / 老库迁移）；
- 新 E2E `scripts/test-custom-relationships.mjs`：**497/497 通过 × 连续两轮**（57s / 60s），6 张截图，
  零 pageerror / console error；分节：内置四模式 88、弹窗创建 31、手机深色 / 浅色 39、邀请 + 绑定 117、
  刷新持久化 58、使用中 10、解绑编辑重绑 115、冷却 + 删除 11、API 校验 17、零报错 1；
- 截图：`shots/crm-00…06-*.png`（验收脚本）、`shots/relationship-2.0-*.png`（本功能的最终视觉截图）、
  `shots/relationship-2.0-board.png`（改版前后对比板）；
- 验证报告：`dsh-scratchpad/custom-relationship-modes-verify.md`（含基线、断言分布、复现命令、遗留 P2）。
- 线上（8787）本轮**未重新发布**，仍是上一版构建；部署后提醒中心的公告条目已在 `features.json`
  以 pending 状态备好（slug `custom_relationships`，版本由 `scripts/sync-features.mjs` 在 deploy 时分配）。

## 10. 演示步骤

1. 用林一（13800000001）+ 苏晚（13800000002）两个浏览器登录：默认就是情侣关系，右侧「我们的空间」显示
   在一起第 N 天、已读回执开、玫瑰 / 深海 / 晨雾三套主题。
2. 用林一打开和陈默（13800000003）的聊天：右侧面板选「兄弟模式」→ 生成兄弟邀请码；
   陈默在右侧面板输入该邀请码 → 变成「兄弟空间」：并肩的第 N 天、已读回执默认关、靛蓝 / 烈焰 / 松柏，
   聊天头部显示「兄弟空间 · 第 1 天」，会话列表两个 chip 分别是「情侣」「兄弟」。
3. 自建关系：林一在该面板点「添加关系」→ 名称填「搭子」→ 选皇冠图标 + 靛蓝 → 保存；
   面板出现「搭子模式」卡并自动选中 → 生成「搭子」邀请码 → 对方输入 → 变成「搭子空间」：
   相伴的第 1 天、已读默认关、紫罗兰 / 深海 / 晨雾、聊天头部「搭子空间 · 第 1 天」、chip 显示皇冠「搭子」。
4. 解绑「搭子」后回到面板，点自建卡右下角铅笔可以改名 / 换图标 / 换颜色；不再使用时在弹窗的「已有关系」列表里删除。
5. 手机 390×844：聊天头部「⋯」→「关系空间」打开抽屉，模式卡 2×2 / 3 列都不溢出，深色 / 毛玻璃下可读；
   「添加关系」弹窗在手机上是可拖拽的底部弹层。

## 11. 手机排版重做（2026-11-26）

> 用户反馈：「手机版泡泡情侣模式的邀请码粘贴不上，感觉像是手机版的排版不太好」。

### 11.1 问题与做法

| 问题 | 做法 |
|---|---|
| 抽屉在 390 手机上还是 `min(340px, 90vw)` 的桌面窄栏，左侧留 50px 暗边；2×2 模式卡被压到 ≈145px，副标题在词中间折行（「把日子过成纪 / 念日」） | 手机（≤919px）抽屉铺满宽度并留安全区；模式卡字号回到 `13px / 10.5px`，说明固定单行省略，四张卡等高 |
| 未绑定视图从上到下是：先说明白（148px）→ 承接卡 → 情感 hero → 已有关系 → 模式选择 → 邀请对方 → 「或者」→ 输入邀请码。390 屏要滚两屏多才看到输入框 | 顺序改成「先说明白（手机默认收起）→ hero（手机只留图标 + 标语）→ 模式选择（添加关系收成横跨两列的窄行）→ **绑定这段关系**」；390 屏第一屏末尾就是输入框 + 绑定按钮 |
| 「邀请对方」和「输入对方的邀请码」两张卡 + 一条分隔线，各占一张卡头 | 合并成一张 `.bind-card`：输入对方的码（主路径）→ 「绑定」→ 「或者，邀请对方」→ 生成邀请码。生成 / 绑定按钮的 `role` 文案保持「生成 X 邀请码」「绑定」，老脚本无需改选择器 |
| 常驻宠物层（`z-index:50`，气泡 60）比抽屉遮罩（45）高，右下角小泡泡正好盖住输入框 / 绑定按钮 | 抽屉形态（传 `onClose`）挂载时给 `<body>` 加 `.relationship-drawer-open`，`relationship.css` 里隐藏 `.ai-pet`；卸载即恢复。桌面右栏形态不受影响 |
| iOS 键盘弹出后输入框和按钮被键盘盖住（原修复只保证输入框可见，新的说明行把按钮又往下推） | 键盘态隐藏 `.invite-code-hint.is-helper`（通用说明让位），输入框 + 绑定按钮一起进入 524px 可视区；`scheduleRevealCodeInput` 保持 76px 清空量 |
| 粘贴只会「能抠出码时拦截」，抠不出码时交给浏览器按 `maxLength=6` 截断，再被 `onChange` 清洗成空——看起来就是「粘不上」 | 抽 `InviteCodeField`：paste 永远自己处理（不再依赖 `maxLength`）、整段邀请语 / 链接 / 空格 / 小写都能识别、识别成功与失败都有明确文案；右上角「粘贴」按钮读剪贴板（失败时给可照做的替代动作）；输入法绕过 paste 直接改 value 时也能兜底识别 |

### 11.2 文件

- `app/src/components/InviteCodeField.tsx`（新增）：输入框 + 「粘贴」按钮 + 识别提示，首屏与关系面板共用；
- `app/src/inviteCode.css`（新增）：`.invite-code-*`，深浅色 / 毛玻璃跟随主题；
- `app/src/components/RelationshipPanel.tsx`：未绑定视图重排、可折叠的知情说明（`consentOpen`，手机默认收起）、`drawerMode` 宠物隐藏、绑定卡接线；
- `app/src/relationship.css` §7：手机抽屉 / hero / 模式卡 / 绑定卡 / 宠物隐藏；
- `shared/inviteCode.ts`：新增 `readInviteCode()`（码 + 是否来自长文本）与 `isCompleteInviteCode()`；
- `app/src/components/OnboardingInvite.tsx`：首屏同样换 `InviteCodeField`、等待页改 6 个码格子、键盘态滚动；
- 回归：`scripts/test-mobile-invite-paste.mjs`（21 条）；`scripts/test-relationship-drawer-keyboard.mjs` 42 条保持全绿。
