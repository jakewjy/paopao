# 心情 2.0 · 实现说明

状态：**已实现（2026-11-11）**。

代码位置：

- 共享契约：`shared/moods.ts`（20 种心情目录、四个分类、配文清洗/计数、心情历史结构与常量）；
  `shared/nearby.ts` 里的 `NearbyMood` 直接复用 `UserMood`。
- 服务端：`server/src/db.ts`（`mood_history` 表、`getUserMood` / `setUserMood` / `clearUserMood` /
  `getUserMoodHistory`）、`server/src/http.ts`（心情接口）、`server/src/realtime.ts`（沿用 `broadcastMoodUpdated`）。
- 客户端：`app/src/components/MoodPicker.tsx`、`FriendsMoodModal.tsx`、`MoodChip.tsx`、`Sidebar.tsx`、
  `RelationshipPanel.tsx`、`ChatView.tsx`、`AvatarPreview.tsx`、`SettingsModal.tsx`、`app/src/moodCare.ts`、
  `app/src/App.tsx`、`app/src/api.ts`、`app/src/styles.css`。
- 测试：服务端 `server/test/mood.test.ts`，浏览器回归 `scripts/test-mood.mjs`。

## 目标

心情 1.0 只有 7 种固定心情、设置后 12 小时有效、显示在头像下方、好友可见。2.0 在保持老数据兼容的
前提下做两件事：

1. **多加一些**：心情目录 7 → 20 种，按「开心 / 平静 / 低落 / 烦躁」四类展示与筛选；
2. **有用一些**：
   - 可选 30 字心情配文（仅好友可见，走内容审核）；
   - 心情日历 + 连续记录 + 最常出现心情（默认最近 14 天，服务端记录历史）；
   - 好友心情面板：把「低落 / 烦躁」的好友排前面，一键发一句关心（复用普通文本消息）；
   - 关系空间显示对方此刻心情 + 一键「发个抱抱」；
   - 聊天头部显示对方心情和配文；头像大图预览显示配文。

服务端只存 key / note / 时间戳；中文名、emoji、分类、配色全部从 `shared/moods.ts` 取，客户端不维护第二份映射。
心情仍持续 12 小时，可随时更换/取消，到期自动消失；取消心情不清空历史记录（日历是私人记录）。

## 心情目录

### 四个分类

| id | 中文 | emoji | 情绪倾向（tone） | 用途 |
|---|---|---|---|---|
| `joy` | 开心 | ☀️ | `positive` | 选择器分组；好友心情面板归入「状态不错」 |
| `calm` | 平静 | 🌿 | `neutral` | 同上 |
| `low` | 低落 | 🌧️ | `negative` | 好友心情面板置前，归入「此刻需要一句关心」 |
| `angry` | 烦躁 | 🔥 | `negative` | 同上 |

分类顺序以 `MOOD_CATEGORIES` 为准；选择器筛选按钮顺序也是这个顺序。

### 20 种心情

| key | 中文 | emoji | 分类 | 倾向 | 备注 |
|---|---|---|---|---|---|
| `happy` | 开心 | 😊 | 开心 | `positive` | 1.0 原有 |
| `hopeful` | 期待 | 🤩 | 开心 | `positive` | 1.0 原有 |
| `excited` | 兴奋 | 🥳 | 开心 | `positive` | 2.0 新增 |
| `loved` | 心动 | 🥰 | 开心 | `positive` | 2.0 新增 |
| `content` | 满足 | 😌 | 开心 | `positive` | 2.0 新增 |
| `proud` | 得意 | 😎 | 开心 | `positive` | 2.0 新增 |
| `calm` | 平静 | 🙂 | 平静 | `neutral` | 2.0 新增 |
| `relaxed` | 放松 | 🍃 | 平静 | `neutral` | 2.0 新增 |
| `bored` | 无聊 | 😐 | 平静 | `neutral` | 2.0 新增 |
| `focused` | 专注 | 🧐 | 平静 | `neutral` | 2.0 新增 |
| `lost` | 失落 | 😔 | 低落 | `negative` | 1.0 原有 |
| `tired` | 疲惫 | 😪 | 低落 | `negative` | 1.0 原有 |
| `cry` | 想哭 | 😢 | 低落 | `negative` | 1.0 原有 |
| `overwhelmed` | 崩溃 | 😫 | 低落 | `negative` | 1.0 原有 |
| `lonely` | 孤独 | 🥲 | 低落 | `negative` | 2.0 新增 |
| `anxious` | 焦虑 | 😰 | 低落 | `negative` | 2.0 新增 |
| `sick` | 不舒服 | 🤒 | 低落 | `negative` | 2.0 新增 |
| `angry` | 生气 | 😠 | 烦躁 | `negative` | 1.0 原有 |
| `annoyed` | 烦躁 | 😤 | 烦躁 | `negative` | 2.0 新增 |
| `speechless` | 无语 | 😑 | 烦躁 | `negative` | 2.0 新增 |

- 标「1.0 原有」的 7 个 key（`happy` / `hopeful` / `lost` / `tired` / `cry` / `overwhelmed` / `angry`）
  的中文名、emoji、`color` / `background` / `accent` 配色全部保持不变，老数据库里的 old mood key 继续有效。
- 每个定义除上表字段外还带 `color`（文字色）、`background`（浅色底）、`accent`（选中描边色），随心情一起下发，
  客户端直接用；深色主题下由 CSS 变量与这组配色共同保证可读性。
- **未知 key**：`findMood` 返回 `null`。读取时当作「没有心情」（不报错、不显示），历史统计里忽略；
  设置时未知 key 一律 400。

### 契约常量与类型

`shared/moods.ts` 是唯一事实来源：

| 名称 | 值 / 结构 | 说明 |
|---|---|---|
| `MOOD_DURATION_MS` | `12 * 60 * 60 * 1000` | 心情保留 12 小时 |
| `MOOD_NOTE_MAX` | `30` | 配文最多 30 个字（Unicode 码点） |
| `MOOD_HISTORY_DAYS` | `14` | 日历默认窗口 14 天 |
| `MOOD_HISTORY_MAX_DAYS` | `60` | 接口允许请求的最大天数 |
| `MoodBadge` | `{ key, label, emoji, category, categoryLabel, tone, color, background, accent }` | 展示字段 |
| `UserMood` | `MoodBadge & { note?, setAt, expiresAt }` | 当前心情 |
| `MoodHistoryDay` | `{ day: "YYYY-MM-DD", mood: MoodBadge \| null, note: string \| null, setAt: number \| null }` | 日历一天 |
| `MoodHistoryStats` | `{ windowDays, recordedDays, streak, topMood: (MoodBadge & { count }) \| null }` | 日历统计 |
| `MoodHistory` | `{ days: MoodHistoryDay[], stats: MoodHistoryStats }` | 历史接口返回 |

函数：`findMood` / `isMoodKey` / `findMoodCategory` / `moodBadge` / `moodGroups` / `moodNeedsCare` /
`countMoodChars`（`[...text].length`，单个 emoji 算 1 个字）/ `sanitizeMoodNote`（单行化、折叠空白、
去控制字符与零宽字符、trim）。

类型出口：`server/src/types.ts` 从 shared 导入并 re-export `UserMood` / `MoodBadge` / `MoodHistory…`；
`app/src/types.ts` 同样 re-export；`shared/nearby.ts` 的 `NearbyMood` 就是 `UserMood`。

## 产品规则

### 当前心情

- **同一时间只有一种心情**：再次设置就是替换旧心情，不会出现两个心情并排显示。
- **持续 12 小时**：从最后一次设置开始计算；12 小时内更换、或只更新配文，都会以这次操作重新计时 12 小时。
- **12 小时内可更换 / 可取消**：取消后心情和配文一起消失，好友刷新后立刻看不到；到期后同理。
- **到期自动消失**：服务端在 `mood_expires_at <= now` 时不再返回心情（连配文一起不返回）；
  客户端 `useActiveMood` 另外按 `expiresAt` 定时重渲染，到点把标签从界面上移除。
- **到期 / 取消后可重新设置**：没有冷却时间，只有 30 次/分钟的接口限流。
- **展示位置**：头像（38px 及以上）、会话列表、聊天头部、朋友圈作者、群成员、头像大图预览、
  设置页「我的心情」、侧栏心情入口；附近的人只对好友显示心情。聊天气泡旁 30px 的小头像不显示心情标签。
- 不做「每天只能选一次」的硬限制：产品要的是「同一时刻只有一种、可随时更换/取消」，
  每次设置都会记进历史，日历按「同一天最后一次」展示。

### 配文

- **可选**，不写就只显示心情；最多 `MOOD_NOTE_MAX = 30` 个字，按 Unicode 码点计数（`[...text].length`），
  单个 emoji 算 1 个字。
- **清洗**：服务端 `sanitizeMoodNote` 先做单行化（换行/连续空白折叠为空格）、去掉控制字符和零宽字符、trim；
  客户端是单行 `input`，中文输入法组合期不硬截断，`compositionend` 后再按 30 字截断，旁边显示 `n/30` 计数。
- **仅好友可见**：配文跟着 `User.mood` 一起下发，没有单独的「读配文」接口；陌生人按手机号搜索、
  附近的人（非好友）都拿不到 mood，自然拿不到配文。
- **内容审核**：非空配文在接口层过 `moderateText`；命中敏感词返回 422
  （`scan.reason`，默认「心情配文没有通过内容审核」）。审核是本地敏感词表的演示实现，
  `MODERATION_MODE=off` 可关闭。
- **校验顺序与失败保护**：`note` 给了但不是字符串 → 400「心情配文格式不正确」；
  `sanitizeMoodNote` 后超过 30 字 → 400「心情配文最多 30 个字」；审核不通过 → 422。
  校验全部在落库前完成，失败不会破坏已经设置的心情和配文。
- **生命周期跟随心情**：到期/取消时配文一起消失，不会出现「没心情但还有一句话」。
- **更新配文会重新计时**：选择器里已有心情时改配文，点「更新配文」会以同一个 key + 新配文重新 PUT，
  等同于重新设置一次心情（重新计时 12 小时），弹窗不关闭并提示「更新配文会重新计时 12 小时」。
- **重新设置不带配文会清空配文**；首次选心情时输入框里的配文随这次选择一起提交。

### 好友心情面板与一键关心

- **入口**（有三个位置，都打开同一个面板）：
  1. 手机「我」页全宽卡（`data-testid="friends-mood-entry"`，图标 🫂，副标题
     「N 位好友记录了心情 · M 位需要关心」，`M > 0` 时带数字徽标）；
  2. 桌面侧栏底部 dock 的「好友心情」按钮（`careCount > 0` 时显示 `discover-badge` 数字，封顶 99+）；
  3. 折叠窄条 rail 的 🫂 图标按钮（`.rail-friends-mood`，`careCount > 0` 时高亮/圆点）。
- **展示范围**：只列单聊（`kind === "direct"`）且 peer 有未过期心情的好友。行内用 `useActiveMood`，
  面板开着的时候也每 30 秒重算一次，12 小时到点行自动消失。
- **分组**：`tone === "negative"`（低落 / 烦躁）的好友归入「此刻需要一句关心」，排在前面；
  其余归入「状态不错」。组标题带人数。
- **每行**：38px 头像（心情标签单列展示，头像不再重复挂标签）、名字、心情小标签、配文（`“…”`）、
  剩余时间、按钮「关心一下」、「去聊天」。
- **一键关心**：点「关心一下」展开 4 句预设关心语（`app/src/moodCare.ts` 的 `MOOD_CARE_PRESETS`）：

  | # | 预设文案 |
  |---|---|
  | 1 | 抱抱你，我在 🫂（`DEFAULT_MOOD_CARE`，关系空间「发个抱抱」也用它） |
  | 2 | 怎么啦？我陪你聊聊 |
  | 3 | 别一个人扛着 |
  | 4 | 记得好好吃饭、早点休息 |

  点其中一句即发送，该行标记 `data-sent="true"` 并显示「已送达 🫂」，仍可「再发一句」重新展开。
- **实现方式**：不新增任何网络请求/消息类型，复用普通文本消息
  （`sendTextMessage(conversation.id, text, uuid())`），沿用现有消息队列、失败重试与 `clientMsgId` 幂等。
  面板的「已送达」表示消息已交给发送队列，最终是否出现在聊天记录里以消息发送结果为准。
  找不到和 TA 的会话时 toast 兜底，不会凭空建会话。
- 空状态「好友们还没记录心情，先看看自己的？」；「去聊天」打开对应会话并关闭面板。
- 心情是社交可见信息，关心语故意保持短、不追问细节，避免给情绪不好的人压力。

### 关系空间：对方心情卡

- 已绑定的关系（情侣 / 兄弟 / 闺蜜 / 家人 / 自定义）单聊右侧面板，在 couple hero 之后新增
  `panel-card`（`data-testid="couple-mood"`），标题「TA 此刻的心情」，副标题「心情会保留 12 小时」。
- 对方有心情时显示 `MoodTag` + 配文（`“…”`）+ 剩余时间 + 按钮「发个抱抱 🫂」；
  按钮发送默认关心语 `DEFAULT_MOOD_CARE`（复用同一个发送函数，不新开接口）。
- 对方没有心情时显示「TA 还没有记录心情。」和一行小字提示。
- 心情 12 小时到点后，卡片内容随 `useActiveMood` 自动切回空状态，不需要刷新。

### 聊天头部

- 单聊且对方有未过期心情时，`.chat-sub` 在原有状态文案后追加 ` · 🙂 平静`；
  有配文再追加 `：配文`。例如「在线 · 😔 失落：今天有点累」「普通模式 · 不显示已读 · 🙂 平静」。
- 正在输入时优先显示「对方正在输入」，不追加心情。
- 群聊、文件传输助手不追加。
- hooks 无条件调用（`useActiveMood(conversation?.kind === "direct" ? conversation.peer.mood : null)`），
  12 小时到点自动消失。

### 其它展示位置

- 头像大图预览：心情标签下面显示配文（`.avatar-preview-mood-note`，仅 `mood.note` 存在时渲染）。
- 设置页「我的心情」一行：有配文时副标题带上 `· “配文”`。
- 侧栏心情入口：显示当前 emoji / 中文名 / 自动消失时间，没有心情时显示「记录今天的心情」。
- `MoodTag` 的 `title` 为「心情：失落 · 今天有点累 · 还剩 …」。

## 心情历史与统计

心情历史存在 `mood_history` 表里，每次设置/更换心情都追加一行；**取消心情只清空当前心情，不删历史**，
到期也不删历史。默认窗口 14 天，接口允许 1–60 天。历史只给本人看。

### 记录规则

- 每次 `setUserMood` 写一行：`id`（随机 UUID）、`user_id`、`mood` key、`note`（清洗后为空则 NULL）、`set_at`（毫秒）。
- 因此「12 小时内更换心情」「只更新配文」「取消后重新设置」都会产生历史；同一天多次设置时，
  日历只取当天 `set_at` 最大的一条（最后一次），历史条数不会减少。
- 未知 key 的历史行当没记录：不计 `recordedDays`、不参与 `topMood`、该天渲染为无记录。

### 切天口径

- 按**服务端进程本地时区的自然日**切天（`new Date` 的年月日拼 `YYYY-MM-DD`）。
  当前演示环境时区为 Asia/Shanghai；跨时区/多实例部署前必须统一 TZ（见「上线前注意」）。
- `days` 数组从早到晚排列，长度恰好等于窗口天数，最后一天是今天；没有记录的天的 `mood` / `note` / `setAt` 都是 `null`。
- 窗口天数 `days` 的 clamp：`?days=0` → 1，`?days=999` → 60，缺省 / 空 / 非数字（如 `abc`）→ 默认 14，不报错。

### 统计语义

| 字段 | 含义 |
|---|---|
| `recordedDays` | 窗口内有记录的天数（同一天多次设置只算一天，未知 key 不算） |
| `streak` | 连续记录天数：在全量历史里从今天往前数；**今天还没记录时从昨天往前算**（早上打开不归零）；今天和昨天都没有 → 0；断一天即停 |
| `topMood` | 窗口内按「每天最后一次心情」统计出现天数最多的心情，返回 `{ ...MoodBadge, count }`；**并列时取最近出现的那一个**；没有记录 → `null` |
| `windowDays` | 本次实际窗口天数（clamp 之后） |

### 客户端展示

- 打开心情选择器时请求最近 14 天；失败显示一行「心情记录暂时读不到」+「重试」按钮，不阻塞选择心情。
- `data-testid="mood-history"` 内 14 个 `span.mood-history-day`（`data-day="YYYY-MM-DD"`）：
  有记录显示 emoji + 心情底色，无记录显示虚线小圆点，今天加 `.today`；`title` / `aria-label` 为
  `M/D · 心情 · 配文`（无记录为 `M/D · 没有记录`）。
- 统计行（`data-testid="mood-history-stats"`）：
  「🔥 连续记录 3 天 · 近 14 天记录 5 天 · 最常：开心 ×3」；没有记录时显示鼓励文案
  「还没有心情记录。今天的第一次记录，就是连续记录的第一天。」
- 取消心情后历史里的当天记录仍在（包括配文），页面会明确写「心情历史仅自己可见」「取消心情不会清空已经记录的历史」。

## 数据模型

当前心情直接挂在 `users` 表上；历史单独建表，避免把每次都追加的记录塞进用户行。

```sql
-- users：心情 1.0 已有的三列 + 2.0 新增的配文
mood TEXT,              -- 稳定 key，例如 tired
mood_note TEXT,         -- 心情 2.0：可选配文（NULL 表示没写）
mood_set_at INTEGER,    -- 设置时间（毫秒）
mood_expires_at INTEGER -- 自动消失时间 = set_at + 12h

-- 心情历史：每次设置/更换心情追加一行
CREATE TABLE IF NOT EXISTS mood_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mood TEXT NOT NULL,
  note TEXT,
  set_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mood_history_user
  ON mood_history(user_id, set_at DESC);
```

- **自动迁移 / 老库兼容**：`openDb` 每次启动都执行 `SCHEMA`（全部 `CREATE TABLE / INDEX IF NOT EXISTS`），
  再用 `ensureColumn` 给老库补列（`mood` / `mood_set_at` / `mood_expires_at` 和 2.0 的 `mood_note`）。
  没有版本化迁移、没有数据回填：老库原有的 7 种心情继续有效，只是没有配文和历史。
- 数据库开启 `PRAGMA foreign_keys = ON`，注销账号删除 `users` 行时 `mood_history` 由 FK CASCADE 一起删除；
  管理员「清除心情」只清当前心情和配文，同样不动历史。
- **过期行保留**：`users` 上过期的 `mood / mood_note` 不清（避免在读取时写库），`mapMood` 只在
  `mood_expires_at > now` 时组装心情；过期与取消一样，接口和界面统一按「没有心情」处理。
- `mood_history` 目前没有 TTL / 清理任务，会随每次设置累积（见「上线前注意」）。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/me/mood` | 当前心情；没有/过期返回 `{ mood: null }` |
| `PUT` | `/api/me/mood` | body `{ mood, note? }`，设置/更换/只更新配文 → `{ user, mood }` |
| `DELETE` | `/api/me/mood` | 主动取消（清空心情和配文，历史保留）→ `{ user, mood: null }` |
| `GET` | `/api/me/mood/history?days=14` | 最近 N 天日历 + 统计 → `{ days, stats }`；`days` 缺省 14，clamp 1–60 |
| `POST` | `/api/admin/users/:userId/clear-mood` | 管理员清除目标用户当前心情（复用 `clearUserMood`，历史保留；后台只看到 `hasMood` 布尔值） |

- 所有 `/api/*` 走统一登录鉴权；历史接口只按登录用户本人查询，没有 `userId` 参数，未登录 401。
- `PUT` / `DELETE` 共用 30 次/分钟限流（`mood:${userId}`），超限 429「换心情太频繁了，休息一下再来」；
  `GET` 不限流。
- `PUT` 错误码：未知/缺少 mood → 400「请选择一种心情」；`note` 类型不对 → 400「心情配文格式不正确」；
  超过 30 字 → 400「心情配文最多 30 个字」；审核不通过 → 422。校验失败不改变已设置的心情和配文。
- `PUT` 成功后返回的 `user` 带最新心情，客户端直接更新 `me`；其他资料不变。
- 陌生人相关接口：`GET /api/users/search` 会先复制 user 再 `delete mood`，所以按手机号搜索拿不到心情和配文。

## WebSocket

| 事件 | 接收方 | 说明 |
|---|---|---|
| `user:updated` | 会话联系人 + 自己（含其他标签页） | `{ userId }`；客户端收到后重新拉 bootstrap，更新会话 peer、群成员和自己的资料 |

- 复用已有的 `user:updated`（`realtime.broadcastMoodUpdated` → `broadcastToUsers([userId, ...listPeerIds])`），
  不新增事件类型；`listPeerIds` 是单聊好友 + 同群成员，和头像/资料更新一致。
- 完全不在任何会话里的陌生人收不到，避免把心情/配文泄露给通讯录外的人。
- **到期不广播**：各客户端根据 `expiresAt` 自己隐藏；服务端下次返回时也不再带该心情和配文。
- 取消心情会广播，好友侧实时消失。

## 客户端组件

| 文件 | 职责 |
|---|---|
| `app/src/api.ts` | `setMood(mood, note = "")` → `PUT /api/me/mood`；新增 `fetchMoodHistory(days = 14)` → `GET /api/me/mood/history?days=`；`fetchMyMood` / `clearMood` 保持 |
| `app/src/moodCare.ts` | 4 句预设关心语 `MOOD_CARE_PRESETS` 与默认句 `DEFAULT_MOOD_CARE`（关系空间「发个抱抱」复用它） |
| `components/MoodPicker.tsx` | 心情选择器：顶部当前心情卡（emoji / 中文 / 配文 / 剩余时间 / 取消）、30 字配文输入 + 计数 + 「更新配文」、`全部 / ☀️开心 / 🌿平静 / 🌧️低落 / 🔥烦躁` 分类筛选、20 个心情网格、14 天历史条与统计、说明文案。保留 1.0 的 `data-testid="mood-picker"`、`.mood-current`、`.mood-empty`、`.mood-option`、`.mood-preview`、`.mood-hint` 等兼容选择器；选择心情成功关闭弹窗，只更新配文不关闭 |
| `components/FriendsMoodModal.tsx` | 好友心情面板：只列有未过期心情的单聊好友，negative 分组置前、4 句关心预设、发送后「已送达 🫂」、去聊天、空状态；根节点 `data-testid="friends-mood"` |
| `components/MoodChip.tsx` | `useActiveMood`（返回仍在有效期内的心情，到点触发重渲染）、`MoodTag`（配色来自 shared，title 带配文与剩余时间）、`UserMoodTag`；`formatMoodRemaining` 在 `app/src/utils.ts` |
| `components/Sidebar.tsx` | 三处好友心情入口：我页全宽「好友心情」卡、桌面 dock 的「好友心情」按钮、折叠 rail 图标按钮；`careCount` 是 negative 好友数，按最早一个心情的到期时间重算（心情变化随 `conversations` 更新）。原有 `.mood-entry` 入口行为不变 |
| `components/RelationshipPanel.tsx` | 关系空间「TA 此刻的心情」卡（`data-testid="couple-mood"`）、配文、剩余时间、「发个抱抱 🫂」（`onCarePeer` 发给默认关心语） |
| `components/ChatView.tsx` | 单聊聊天头部 `.chat-sub` 追加 ` · emoji 心情` 和 `：配文`；正在输入 / 群聊 / 助手不追加 |
| `components/AvatarPreview.tsx` | 心情标签下面显示配文 `.avatar-preview-mood-note` |
| `components/SettingsModal.tsx` | 「我的心情」一行有配文时带上 `· “配文”` |
| `app/src/App.tsx` | `saveMood(mood, note)`（toast「今天的心情：🙂 开心 · 配文」+ 刷新 bootstrap）、`friendsMoodOpen` 状态、`careForFriend(peerId, text)` 复用 `sendTextMessage`、打开好友心情面板/跳会话 |
| `components/Avatar.tsx` | 无需改动，继续按「头像 ≥ 38px 显示心情、30px 小头像不显示」的规则 |
| `app/src/styles.css` | 在现有「心情」注释块后新增「心情 2.0」块：配文输入、分类 chips、14 天历史条、好友面板、侧栏入口、情侣卡、聊天头部心情文字、头像预览配文；全部使用现有 CSS 变量（`--line` / `--muted` / `--ink` / `--surface` 等），深色与 8 套主题兼容；`@media (max-width: 520px)` 压缩历史格与面板间距。动效（2026-11-30 动效语言 2.0 起新增）：选中心情时弹簧 + 一颗小星光（`--fx-spring`，≤320ms，`app/src/polish.css`），`prefers-reduced-motion: reduce` 下静止 |

## 隐私

- **可见范围 = 能拿到这个 `User` 的位置**：心情 2.0 没有新增朋友关系，心情和配文随 `User` 下发，
  因此单聊好友、同群成员、朋友圈作者卡片等原本能看到资料的地方能看到当前心情和配文（1.0 既有行为）。
- **陌生人**：按手机号搜索的接口删掉 `mood` 字段，拿不到心情和配文。
- **附近的人**：只有已经是好友（存在单聊会话）的用户才带 `mood`（`NearbyMood = UserMood`），
  陌生用户只返回距离/资料，不会因为一次定位就泄露「疲惫 / 想哭」或配文。
- **历史仅本人**：`GET /api/me/mood/history` 只按登录用户查询，没有查看别人的接口；未登录 401；
  好友的 bootstrap 里只有对方的当前心情，不含历史（测试里明确断言）。
- **管理员**：后台用户视图只有 `hasMood` 布尔值，看不到具体心情、配文或历史；「清除心情」只做取消。
- **配文审核**：配文是用户生成内容，和朋友圈文字共用 `moderateText`；审核词表是演示级本地敏感词，
  正式上线要接真实内容审核服务。
- **账号注销**：`mood_history` 通过 FK CASCADE 随用户删除清理；`users` 上的心情字段随行删除。
- 一键关心发出的是普通聊天消息，消息本身的可见范围、撤回、举报等规则和普通消息一致。

## 测试

### 服务端

```bash
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
node --test server/test/mood.test.ts
node --test server/test/*.test.ts
node node_modules/typescript/bin/tsc -p server/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p app/tsconfig.json --noEmit
```

`server/test/mood.test.ts` 当前 12 个用例，覆盖：

1. 设置 / 好友可见 / 12 小时内更换 / 取消 / 取消后重新设置；
2. 20 个 key 全部可设置，`label / emoji / category / categoryLabel / tone / 配色` 与 `shared/moods.ts` 一致；
   未知 key 与缺少 key 400，且校验失败不破坏当前心情；
3. 到期自动消失（把 `mood_expires_at` 改到过去），可重新设置；
4. 只向自己 + 会话联系人广播 `user:updated`，陌生人不收到；取消也广播；
5. 按手机号搜索陌生人拿不到心情；
6. bootstrap 序列化后心情字段完整；
7. 配文：随心情下发、好友 bootstrap 可见、陌生人不可见、清洗（换行/空白）、超 30 字 400、
   命中审核词 422、非法类型 400、重新设置不带配文会清空；
8. 历史：按天取最后一次、`days.length` / 最后一天是今天 / `recordedDays` / `streak` / `topMood.count` 正确、
   days 越界 clamp；
9. 历史只给本人：未登录 401，好友拿不到别人的历史；
10. 取消心情清空配文但保留日历记录；
11. 到期后配文一起消失、历史保留；
12. 连续记录：今天没记录从昨天算、今天补上后 +1、断一天只算断点后的连续天数、今天昨天都没有为 0。

### 浏览器回归

```bash
# 独立端口 + 全新测试库；先 build（STATIC_DIR 指向构建产物）
rm -f .data/mood-pro-test.db*
PORT=18998 HOST=127.0.0.1 DB_PATH="$PWD/.data/mood-pro-test.db" \
  STATIC_DIR="$PWD/dist" APP_SECRET="mood-pro-test-secret" node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18998 node scripts/test-mood.mjs
```

`scripts/test-mood.mjs` 覆盖 11 组场景（116 项断言，失败退出码 1，截图 15 张在 `shots/mood-*.png`）：

1. 侧栏「我」页 / 桌面 dock 的心情入口打开选择器（`.mood-entry` 按 aria-label 定位，不误点好友心情入口），默认 20 种；
2. 分类筛选：全部 20 → 低落 7 → 烦躁 3 → 开心 6 → 平静 4 → 全部 20；
3. 选新心情（如「兴奋」）→ 侧栏心情入口 aria-label / 文案变为「今天的心情：兴奋」（桌面左栏改版后
   dock 头像下方的心情标签已收进心情入口，见 native.css §15），好友实时看到；
4. 配文：30 字上限与计数、选心情时一并提交；好友会话列表 / 聊天头部 `.chat-sub` / 头像预览 / 好友心情面板可见；
5. 心情日历：14 个 `.mood-history-day`、今天有记录、连续记录 / 记录天数 ≥ 1、最常出现心情；
6. 已有心情时改配文 →「更新配文」→ 弹窗不关闭、提示重新计时、好友侧实时更新；
7. 好友心情面板：低落好友进入「此刻需要一句关心」组，一键关心走普通文本消息，对方收到；
8. 关系空间：`couple-mood` 显示对方心情 + 配文，「发个抱抱 🫂」对方收到消息；
9. 12 小时内更换 → 主动取消（配文一起消失、历史保留）→ 取消后重新设置；
10. 到期自动隐藏：用测试路由把 bootstrap 的 `expiresAt` 缩短到 2.5 秒，刷新后头像 / 侧栏入口 / 聊天头部到点自动消失；
11. 手机 390×844：底部「我」页打开选择器、分类可用、历史条不横向溢出、好友心情面板可打开；
    截图 `shots/mood-mobile.png`、`shots/mood-friends.png`、`shots/mood-history.png`。

**验收状态（2026-11-11）**：浏览器回归 `scripts/test-mood.mjs` 在独立端口 18998 + 全新数据库 + 隔离构建下跑通，
**116 项断言全部通过**，产出 15 张截图（`shots/mood-*.png`）；服务端 mood 用例 12/12、全量服务端测试 234/234
（含并行功能新增用例）、server / app 两个 tsc 均通过。

## 不做 / 上线前注意

- **不做**：心情提醒/推送（站内通知与远程推送都没有）、陌生人心情、心情评论区/回应（好友关心走普通消息）、
  每日只能选一次的硬限制、心情历史删除入口（取消不清空历史）。
- **时区**：日历按服务端进程本地时区切天。多实例 / 跨时区部署前要统一 TZ（或改成固定 Asia/Shanghai），
  否则「今天」「连续记录」的口径会随实例漂移。
- **历史会累积**：`mood_history` 每次设置/更新配文追一行，目前没有 TTL / 清理任务，也没有为用户提供「删除历史」。
  长期运行要加归档策略或按用户限额。
- **未成年人**：心情 + 配文是社交可见内容，一键关心会直接发消息；上线前要评估未成年人保护场景
  （可见范围、举报入口、敏感词与人工审核），当前审核词表只是演示级。
- **到期无广播**：客户端靠自己算 `expiresAt` 隐藏。长时间挂起的标签页/离线设备可能要到下一次刷新
  才看到心情消失；服务端保证下次返回不再带心情和配文。
- **同群可见**：心情随 `User` 下发，同群成员也能看到当前心情和配文（1.0 既有行为）。
  如果产品后续要求「仅单聊好友可见」，需要在群成员/朋友圈作者等包含 `User` 的下发处过滤。
- **一键关心的「已送达」**：面板标记发生在消息交给发送队列之后；实际送达看聊天记录和失败重试结果，
  离线好友不会收到额外推送。
- **审核开关**：`MODERATION_MODE=off` 会关闭配文审核（只用于本地演示/测试），生产环境必须保持开启并接真实审核。
- 演示环境依赖种子数据（`13800000001` 林一 / `13800000002` 苏晚，情侣关系），浏览器回归基于这两个账号。
