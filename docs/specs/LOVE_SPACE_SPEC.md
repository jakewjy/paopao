# 恋爱空间 · 产品与实现规格（LOVE_SPACE_SPEC.md）

> 需求原话：「加入恋爱报告、情侣默契测试、纪念日海报、异地恋打卡等功能」
>
> 状态：**已实现并完成验收**（2026-11-12）。四个功能同属一个模块「恋爱空间」，
> 只对**已绑定生效中情侣关系（mode = couple）**的两个人开放。
> 实现与验收记录见 §11（服务端 475/475 全量测试、E2E 349/349 断言、8788 真机只读验证）。
>
> 唯一契约：`shared/love.ts`（类型 / 题库 / 城市 / 海报模板 / 分数档位 / 文案 / 纯函数）。
> 本文件是产品与实现规格；任何与代码不一致的地方以 `shared/love.ts` 为准。

## 1. 产品定位

泡泡的聊天、朋友圈、小程序解决的是「怎么聊、怎么玩」；恋爱空间解决**情侣关系本身的经营**：

| 功能 | 一句话 | 频率 | 数据来源 |
|---|---|---|---|
| 恋爱报告 | 把我们聊过的天变成一份可看的报告 | 每周 / 纪念日 | 两人单聊消息（服务端聚合） |
| 情侣默契测试 | 分开答 8 题，都答完看默契分 | 想玩就玩 | 服务端题库 + 双方答案 |
| 纪念日海报 | 一键生成能保存 / 分享的纪念海报 | 纪念日 / 里程碑 | 关系天数 + canvas |
| 异地恋打卡 | 每天一条心情，两座城市一起坚持 | 每天 | 每天一条打卡记录 |

设计原则（与全站一致）：

- **不新增第二套关系逻辑**：权限一律走现有 `couple_bindings`，只认 `mode = 'couple'` 的 active 绑定；
- **不做公开社交**：报告 / 默契分 / 打卡只给两个人看，不进朋友圈、不排行、不群发；
- **不打扰**：只有恋爱空间页打开时，对方的动作才用 toast 提示；不往聊天里刷系统消息（一轮默契测试结束时除外，见 §6.3）；
- **可降级**：没有情侣关系 → 锁定页；没有聊天记录 → 报告空状态；没填城市 → 不显示距离；
- **北京时间自然日**：打卡的「今天」按 Asia/Shanghai 切分，复用 `coinDayKey`。

## 2. 入口

| 入口 | 位置 | 条件 |
|---|---|---|
| 桌面快捷栏 | `Sidebar` 底部 `.sidebar-dock` 增加「恋爱」按钮（图标 `heartFilled`），点击 `onOpenLoveSpace` | 始终显示；无情侣关系时进入锁定页 |
| 桌面收起图标条 | `Sidebar` `.rail-discover` 增加「恋爱」图标按钮 | 同上 |
| 手机「发现」页 | 新增「恋爱空间」卡片（tile，和「附近的人 / 关系空间」同区） | 同上 |
| 关系面板 | `RelationshipPanel` 情侣模式生效时显示「恋爱空间」入口卡（报告 / 默契 / 海报 / 打卡） | 仅 couple 生效 |
| ⌘K 功能搜索 | 新 command `love-space`（关键词：恋爱、报告、默契、纪念日、海报、异地恋、打卡） | 始终 |
| 聊天页 | 不新增入口（关系面板已经覆盖） | — |

关闭：页面左上返回按钮 / `Esc`，回到聊天。

## 3. 页面结构（`LoveSpaceView`）

一个整页视图（`view === "love"`，和朋友圈 / 附近的人 / 小程序同级的 `flex: 1` 页面）：

```
┌ 顶部工具条：← 返回 · 恋爱空间 / COUPLE SPACE · 另一半头像+名字 ·（关闭）
├ 关系横幅：两个头像 · 在一起的第 N 天 · 纪念日倒计时 · 3 个数字胶囊（报告句数 / 上次默契分 / 一起打卡天数）
├ 分页 tab：恋爱报告 · 默契测试 · 纪念日海报 · 异地恋打卡（role=tablist，键盘可达）
└ 内容区（懒加载，切换到哪个 tab 拉哪个数据）
```

- 无情侣关系：整页锁定态（`LOVE_SPACE_LOCK_TITLE/BODY/ACTION`），按钮打开「关系空间」面板；
- 加载中：骨架屏；接口失败：错误 + 重试；所有数据只走 `/api/love/*`；
- 桌面 ≥1080px：内容区最大宽度 980px 居中，报告 / 打卡两栏；≤919px 单栏；≤640px 全单栏、tab 横向滚动；
- 深色模式 / 毛玻璃主题 / `prefers-reduced-motion` 全部走现有 theme token 约定，不写死颜色（除海报 canvas 自己的配色）；
- 关系主题色作为页面强调色（情侣玫瑰 / 深海 / 晨雾的 `color`）。

### 3.1 恋爱报告

- 顶部区间切换：`全部 / 最近 30 天`（`LOVE_REPORT_RANGES`），切换重新拉 `GET /api/love/report?range=`；
- 空状态（`hasMessages = false`）：`LOVE_REPORT_EMPTY_TITLE/BODY` + 「去聊天」；
- 内容分四张卡：
  1. **我们说过的话**：总数大字 + 我的 / TA 的；在一起天数、平均每天、活跃天数、最长连续聊天天数；
  2. **聊天习惯**：最常聊的小时（`loveHourLabel`）、最常聊的星期（`loveWeekdayLabel`）、凌晨 0–5 点消息数、第一句话（`firstMessagePreview` + 日期）；
  3. **我们的表达**：Top 3 emoji、关键词计数（`keywords`，展示 `emoji + label + count 次`）、表情包数、最长一条字数；
  4. **回复速度**：我的 / TA 的中位回复间隔（`loveReplyLabel`）、最快一次回复秒数；样本不足显示「还没有数据」；
- `truncated = true` 时在卡片底部说明「基于最近 N 条文字消息统计」；
- 报告只读、不持久化（每次现算）；`range = 30d` 时 `daysTogether` 仍是关系总天数。

### 3.2 情侣默契测试

状态机（由 `space.quiz` 驱动）：

| 状态 | 判定 | 界面 |
|---|---|---|
| 无进行中一轮 | `current === null` | 介绍卡（`LOVE_QUIZ_INTRO`）+ 「开始这一轮」（`LOVE_QUIZ_START`）+ 历史列表（`history`，空则 `LOVE_QUIZ_NO_HISTORY`） |
| 我未作答 | `current.status==='open' && !mySubmitted` | 一次一题：进度「第 i / N 题」、题干、4 个选项、上一题 / 下一题；最后一题「提交答案」 |
| 我答完、对方没答 | `open && mySubmitted && !partnerSubmitted` | `LOVE_QUIZ_WAITING` + 说明 + 已选答案只读；对方交卷后实时刷新出结果 |
| 双方答完 | `status==='done'` | 默契分大数字 + 档位（`tierTitle/tierSubtitle/tierEmoji`）+ 8 题逐题比对（对：`LOVE_QUIZ_MATCHED`，错：两边答案文案）+ 「再来一轮」 |

- 开始一轮：`POST /api/love/quiz`；已有未完成一轮时服务端 409 `LOVE_QUIZ_OPEN_ERROR`（客户端此时拉最新 space 展示）；
- 提交：`POST /api/love/quiz/:id/answers`，body `{ answers: LoveQuizAnswer[] }`（必须覆盖本轮全部题、选项 a–d、不可重复）；
- **对方答案在对方提交前绝不下发**（`partnerSubmitted` 只是布尔）；
- 一轮结束后写一条系统消息到两人单聊（「你们的默契分：88 分 · 灵魂同频」），双方都能在聊天里看到；
- 历史保留最近 10 轮（`LOVE_QUIZ_HISTORY_LIMIT`），新 → 旧。

### 3.3 纪念日海报

纯客户端 canvas（不经过服务端、不上传、不落库）：

- 画布 `LOVE_POSTER_WIDTH × LOVE_POSTER_HEIGHT`（1080×1440，3:4），预览按容器缩放；
- 4 个模板（`LOVE_POSTER_TEMPLATES`：玫瑰告白 / 星夜厮守 / 晨雾絮语 / 双向奔赴），点选即重绘；
- 内容：模板背景装饰 + 关系天数（`lovePosterDayLine`）+ 两个名字 + 纪念日日期 + 标题（默认「纪念日快乐」，可从 `LOVE_POSTER_TEXTS` 一键选，也可自定义 ≤ `LOVE_POSTER_TITLE_MAX` 字）+ 底部品牌「泡泡 · 两个人的秘密基地」；
- 异地恋模板（distance）额外画两个城市点和虚线（有城市时）；
- 按钮：**保存图片**（`canvas.toBlob` → `a[download]`，文件名 `lovePosterFileName`）、**分享**（`navigator.canShare({files})` 可用时走 Web Share，否则隐藏）、**换一换**（随机下一个模板）；
- 记住上次模板：`localStorage[LOVE_POSTER_STORAGE_KEY]`；
- 无情侣关系不可用；关系天数 / 纪念日来自 `space.info`；
- 保真要求：深色底模板（starry / distance）文字必须是浅色；1080 宽下中文标题不能溢出（超过 12 字自动缩小字号）。

### 3.4 异地恋打卡

- 页头：两个「今日打卡」卡（我的 / TA 的）：头像、心情 emoji + 文案、配文、城市、时间；未打卡显示 `LOVE_CHECKIN_NOT_YET` / `LOVE_CHECKIN_PARTNER_NOT_YET`；
- 数字：`myStreak` / `partnerStreak` / `togetherStreak`（一起连续打卡）/ `bothDays`（最近 30 天一起打卡天数）/ 距离（`distanceKm` + `loveDistanceLabel`，两边最近一次打卡城市都能识别时才有）；
- 打卡表单（我的）：6 个心情（`LOVE_CHECKIN_MOODS`）、城市下拉（`LOVE_CITIES`，可留空）、配文输入（≤30 字，实时计数）、主按钮 `打卡` / `更新打卡`（今天已打 → 编辑模式，不新增记录）；
- 日历：最近 30 天（`calendar`），7 列；每格三态：两人都打卡（实心）/ 只有一方（半环或半心）/ 都没有（空点）；图例；今天高亮；
- 未来日期不可打卡；跨天刷新（页面重新可见 / 实时事件时重新拉 space）；
- 对方打卡实时推送：`love:updated` kind=`checkin`，恋爱空间页打开时刷新 + toast（`loveEventToast`）。

## 4. 数据模型（服务端，`server/src/db.ts` SCHEMA）

三张新表，`CREATE TABLE IF NOT EXISTS` 放在现有 SCHEMA 末尾（老库 `openDb` 自动建表，不需要 ensureColumn）：

```sql
-- 默契测试一轮：题目 id 快照，绑定解绑后仍可读历史（但页面不可达）
CREATE TABLE IF NOT EXISTS love_quiz_rounds (
  id TEXT PRIMARY KEY,
  binding_id TEXT NOT NULL,
  round_index INTEGER NOT NULL,        -- 第几轮，从 1 开始
  question_ids TEXT NOT NULL,          -- JSON array，来自 loveQuizQuestionIdsForRound
  started_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  FOREIGN KEY (binding_id) REFERENCES couple_bindings(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_love_quiz_rounds_binding
  ON love_quiz_rounds(binding_id, created_at DESC);

-- 每人每轮一条答案；双方都提交后写 finished_at
CREATE TABLE IF NOT EXISTS love_quiz_answers (
  round_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  answers TEXT NOT NULL,               -- JSON [{questionId, optionId}]
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (round_id, user_id),
  FOREIGN KEY (round_id) REFERENCES love_quiz_rounds(id) ON DELETE CASCADE
);

-- 异地恋打卡：每人每天一条（当天可改），mood 存 id，展示时从 shared 映射
CREATE TABLE IF NOT EXISTS love_checkins (
  binding_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                   -- 北京时间 YYYY-MM-DD
  mood_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (binding_id, user_id, day),
  FOREIGN KEY (binding_id) REFERENCES couple_bindings(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_love_checkins_binding_day
  ON love_checkins(binding_id, day);
```

数据隔离：所有 love 数据的可见性 = 当前生效的 couple binding；解绑后 space 变锁定页，数据保留（重新绑定同一对人会产生新 binding，历史不串）。没有情侣关系时所有写接口 409。

## 5. 接口（`server/src/http.ts`，全部需要登录）

| 方法 / 路径 | 说明 | 返回 |
|---|---|---|
| `GET /api/love/space` | 页面聚合：关系摘要 + 报告预览 + 默契测试摘要 + 打卡摘要 | `{ space: LoveSpaceState }` |
| `GET /api/love/report?range=all\|30d` | 完整恋爱报告（现算） | `{ report: LoveReport }` |
| `POST /api/love/quiz` | 开始一轮；已有未完成一轮 → 409 | `{ quiz: LoveQuizSummary }` |
| `POST /api/love/quiz/:id/answers` | 提交本轮答案（一次交完，不可改）；双方都交 → 算分 + 系统消息 + 广播 | `{ quiz: LoveQuizSummary }` |
| `POST /api/love/checkin` | body `{ moodId, note?, city? }`；当天 upsert | `{ checkin: LoveCheckinSummary }` |

- `GET /api/love/space` 没有情侣关系时返回 `{ space: { available: false, info: null, report: null, quiz: null, checkin: null } }`（200，客户端渲染锁定页）；
- 其它接口没有情侣关系 → 409 `{ error: LOVE_SPACE_REQUIRED_ERROR }`；
- 参数校验用 `shared/love.ts` 的 validate/normalize；错误文案用 `LOVE_ERRORS`；
- 限频：report 30 次/分、quiz 开始 10 次/分、提交 20 次/分、打卡 30 次/分（`allowRate`）；
- 报告实现细节见 §5.1；所有时间基于 `now` 参数注入，方便测试。

### 5.1 报告统计口径

- 会话：两个人 `direct_key` 对应的单聊；没有会话 → `hasMessages = false`（其余数字为 0/null/[]）；
- 消息：`type != 'system'` 且未撤回；`range=30d` 时 `created_at >= now - 30 天`；
- 总量 / 类型分布 / 活跃天数 / 一天内小时分布 / 星期分布 / 凌晨消息数：SQL 聚合（北京时间用 `'+8 hours'` 偏移，不依赖服务器时区）；
- 连续聊天天数：按天的集合用 `loveStreakDays`（今天 / 昨天起算）；
- 文本样本（emoji / 关键词 / 最长一条 / 回复速度）：最近 `LOVE_REPORT_SAMPLE_LIMIT` 条文本消息按时间正序，超过就截断并 `truncated = true`；
- emoji：`\p{Extended_Pictographic}` 匹配，取 Top 3；
- 关键词：`LOVE_REPORT_KEYWORDS` 每条命中任意 word 记 1 次；
- 回复速度：相邻两条不同发送者的消息、间隔 ≤ `LOVE_REPORT_REPLY_WINDOW_MS`，按回复者归组求中位数（分钟，保留 1 位小数）；最快一次以秒计；
- 第一句话预览：文本消息取前 24 个码点；非文本用「一张照片 / 一条语音 / 一个表情包 / 一个文件」。

## 6. 实时

- `server/src/realtime.ts` 新增 `broadcastLove(userIds, event: { kind, actorId, actorName, score? })` → WS 事件 `{ type: "love:updated", ... }`；
- 触发：开始一轮（quiz-start）、提交答案（quiz-answer；双方都交时改为 quiz-done，带 score）、打卡（checkin）；
- 客户端（`app/src/App.tsx` WS switch）：`love:updated` → 版本号 +1，恋爱空间页打开时重新拉 space，并用 `loveEventToast` toast 提示；页面未打开时只静默更新（不发 toast、不震动）。

## 7. 文件分工（本次实现）

| 文件 | 负责 | 内容 |
|---|---|---|
| `shared/love.ts` | Lead（已完成） | 唯一契约，禁止其他人改；需要改先找 Lead |
| `server/src/love.ts` | server-api | 新增：空间聚合、报告、默契测试、打卡（SQL 都在这里，除建表） |
| `server/src/db.ts` | server-api | 只加 SCHEMA 三张表 + 必要 helper（最小改动，避免冲突） |
| `server/src/http.ts` | server-api | 5 个 `/api/love/*` 路由 + 限频 + 广播接线 |
| `server/src/realtime.ts` | server-api | `broadcastLove` 方法 + Outgoing 联合类型 |
| `server/test/love.test.ts` | server-api | 新增：服务端验收（见 §8.1） |
| `app/src/components/LoveSpaceView.tsx` | client-ui | 新增：整页壳 + 页头 + tab + 实时刷新 |
| `app/src/components/love/*.tsx` | client-ui | 新增：ReportTab / QuizTab / PosterTab / CheckinTab / 共用小组件 |
| `app/src/love.css` | client-ui | 新增：页面样式（浅色 / 深色 / 手机 / 减少动效） |
| `app/src/App.tsx` | client-ui | `view` 增加 `"love"`、WS 处理、入口回调、渲染、shell class、Esc、手机隐藏聊天 |
| `app/src/components/Sidebar.tsx` | client-ui | 桌面快捷栏 / 收起图标条 / 手机发现页 tile 入口 |
| `app/src/components/RelationshipPanel.tsx` | client-ui | 情侣模式「恋爱空间」入口卡 |
| `app/src/components/Icon.tsx` | client-ui | 新增少量图标（chart / quiz / poster 等，按需） |
| `app/src/api.ts` | client-ui | `fetchLoveSpace` / `fetchLoveReport` / `startLoveQuiz` / `submitLoveQuizAnswers` / `saveLoveCheckin` |
| `app/src/types.ts` | client-ui | 转发 shared/love.ts 类型（沿用现有 re-export 风格） |
| `app/src/main.tsx` | client-ui | `import "./love.css"` |
| `scripts/test-love-space.mjs` | tests-e2e | 新增：Playwright 全链路 + 截图 |
| `package.json` | tests-e2e | 新增 `test:love` script |
| `LOVE_SPACE_SPEC.md` / `APP_README.md` / `features.json` | Lead | 文档与上线公告 |

## 8. 验收

### 8.1 服务端（`server/test/love.test.ts`，`node --test`）

1. 无情侣关系：space `available=false`；report/quiz/checkin 409 + 文案；兄弟关系不算；
2. 报告：空会话空状态；种子 4 条消息 → total=4、双方各 2、活跃 1 天、关键词 / 第一句话 / 最长一条 / 回复速度口径正确；30d 过滤；emoji Top；截断标记；
3. 默契测试：开始一轮 → 8 题且来自题库、双方独立；对方未交前看不到对方答案；重复开始 409；答错 / 漏答 / 非法选项 400；双方提交 → 100 分（都选 a）、档位「天造地设」、逐题 detail、系统消息写入、广播、历史记录、再来一轮题号轮转；
4. 打卡：当天 upsert（一人一天一条）、心情 / 城市 / 配文校验、跨天追加、连续天数（我 / TA / 一起）、30 天日历、距离（北京↔上海 = 1067）、双方分别打卡互不可见直到都打；对方打卡广播；
5. 实时：WebSocket 收到 `love:updated` 的 kind / actor；
6. 老库迁移：没有三张新表的老库启动后自动建表且老数据不丢；
7. 权限：解绑后 space 不可用、历史数据不外泄给别人；另一个情侣（其他人的 binding）看不到。

### 8.2 端到端（`scripts/test-love-space.mjs`，Playwright）

1. 独立端口 + 临时 DB + 临时构建（不碰 8788 / 用户库），零 console error / pageerror；
2. 林一（13800000001）与苏晚（13800000002，demo 已绑定情侣，纪念日 2025-05-20）双上下文；
3. 桌面 1440×900：侧栏「恋爱」→ 页面打开、页头天数、tab 切换、报告数字（种子 4 条）、30 天切换；
4. 默契测试全链路：林一开始 → 8 题全选第一个 → 苏晚答题（全选第一个）→ 100 分 / 天造地设 / 逐题匹配；系统消息出现在聊天；历史出现一轮；
5. 海报：4 个模板切换 canvas 非空白（toDataURL 长度阈值）、保存图片触发 download（文件名含「第 N 天」）、深色模板文字色断言（canvas 取样）；
6. 打卡：林一打卡（想你 / 北京）→ 苏晚实时看到 → 苏晚打卡（北京改上海）→ 距离 1067 公里、一起连续 1 天、日历今天双人、当天再改心情不新增（API 校验）；
7. 移动端 390×844：发现页入口 → 恋爱空间全流程 + 截图；深色模式截图；减少动效不报错；
8. 无情侣账号（陈默 13800000003）→ 锁定页 + 「去绑定情侣关系」；
9. 截图落 `shots/love-*.png`。

### 8.3 集成

- `pnpm build`（esbuild + server tsc + app tsc）全绿；
- `node --test server/test/*.test.ts` 全绿（新老测试都跑）；
- `node scripts/test-love-space.mjs` 全绿；
- 重新构建 `dist/`，8788 现有 dev 服务（node --watch）静态 + API 同步生效，真机预览截图确认。

## 9. 明确不做（本轮）

- 不做恋爱报告的历史存档 / 分享链接（每次现算，海报是分享载体）；
- 不做默契测试出题人自定义题库 / 排行榜；
- 不做打卡提醒推送（提醒中心已有「纪念日」提醒，恋爱打卡后续可挂上去）；
- 不做海报服务端合成 / 图床（纯客户端 canvas）；
- 不做情侣分 / 恋爱等级 / 亲密度数值体系（避免和关系模式「明确不做」冲突）；
- 不做第三方天气 / IP 定位（城市手工选）。

## 10. 已知边界

- 报告统计的是「两个人单聊消息」；清空过聊天记录的一方不会影响服务端统计口径（统计以服务端消息为准，不区分本地清空水位）；
- 换绑后（解绑再绑另一位）历史 love 数据按 binding 隔离，新关系从零开始；
- 打卡「一起连续天数」以双方都打卡的连续自然日为准，任一方断一天即归零（重新从 1 开始）；
- 城市只支持 `LOVE_CITIES` 列表（44 个），海外城市暂不参与距离计算。

## 11. 实现与验收记录（2026-11-12）

### 11.1 交付文件

| 类型 | 文件 |
|---|---|
| 契约（唯一来源） | `shared/love.ts`（~1100 行：文案 / 24 题题库 / 44 城市 / 海报模板 / 分数档位 / 纯函数 / 接口类型） |
| 服务端 | `server/src/love.ts`（新增，1120 行：空间聚合、报告、默契测试、打卡，SQL 全在这里）、`server/src/db.ts`（SCHEMA 追加 3 表 + 2 索引）、`server/src/http.ts`（5 条 `/api/love/*` + 限频 + 广播接线 + 测试用 `now` 注入）、`server/src/realtime.ts`（`broadcastLove`） |
| 服务端测试 | `server/test/love.test.ts`（新增，13 组 / 323 断言） |
| 客户端 | `app/src/components/LoveSpaceView.tsx`（整页壳）、`app/src/components/love/{common,ReportTab,QuizTab,PosterTab,CheckinTab}.tsx`、`app/src/love.css`（~1800 行，浅色 / 深色 / 毛玻璃 / ≤919 / ≤640 / reduced-motion） |
| 客户端接线 | `app/src/App.tsx`（`AppView` 收敛 + `love` 视图 + Esc / 手机隐藏 / shell class / WS `love:updated` + ⌘K 命令）、`app/src/components/Sidebar.tsx`（桌面快捷栏 / 收起图标条 / 手机发现页 tile）、`app/src/components/RelationshipPanel.tsx`（情侣入口卡）、`app/src/components/Icon.tsx`（chart / quiz / poster 3 个图标）、`app/src/api.ts`、`app/src/types.ts`、`app/src/main.tsx` |
| E2E | `scripts/test-love-space.mjs`（新增，~2600 行，自管 18955 + 临时库 + 独立构建，`pnpm test:love`） |
| 文档 / 公告 | `LOVE_SPACE_SPEC.md`（本文）、`APP_README.md`（已实现 / 目录 / 测试 / 关键设计 / 已知限制）、`features.json`（`love-space` 公告条目，pending，随部署发布） |

### 11.2 验收结果

| 项目 | 结果 |
|---|---|
| `server/test/love.test.ts` | 13 / 13 通过（§8.1 七组全链路：权限 / 报告 / 默契 / 打卡 / 实时 / 老库迁移 / 隔离） |
| 全量 `node --test server/test/*.test.ts` | 475 / 475 通过（首轮 474/475 的 UNO 联机用例为既有偶发，单跑 14/14、复跑全量 475/475，与本功能无关） |
| `pnpm build`（esbuild + server tsc + app tsc） | 通过（dist 重建，8788 预览静态已更新） |
| `pnpm test:love`（Playwright E2E） | **349 / 349 断言通过，0 失败，0 console error / pageerror，33 张截图 `shots/love-*.png`，78 秒** |
| 8788 真机只读验证 | 真实 dev 库（11 条聊天 / 542 天）打开恋爱空间：页头 / 报告 / 默契 / 海报 / 打卡四个 tab 全部正常，0 console error（截图 `shots/love-live-8788-report.png`、`-checkin.png`） |

### 11.3 与初版规格的差异 / 实现决定

1. **`lastScore` 口径**：`LoveQuizSummary.lastScore` = 最近一次「已出分」的分数（`current` 是 done 时取 `current.result.score`，否则取 `history[0]`）。首轮刚答完不再返回 null（页头「上次默契」不会显示「—」）。
2. **报告不按绑定时间截断**：统计两人单聊全部历史（在一起之前聊过的天也是历史）；`range=30d` 只过滤消息，`daysTogether` 仍是关系总天数。
3. **打卡实时事件不带 moodLabel**：`love:updated` 只带 kind / actorId / actorName / score；打卡心情细节靠页面刷新 space 获取（toast 只显示「XX 打卡了」）。
4. **平均每天 1 位小数**：服务端按契约保留 1 位小数（16 条 / 542 天 → 0），客户端对有消息但均值为 0 的情况显示「不到 0.1 条」。
5. **报告页标题**未使用 `LOVE_REPORT_TITLE` 常量做页面大标题（页面用页头「恋爱空间」+ tab），E2E 把该点记为 warning 而非失败。
6. **锁定页打开关系面板**：桌面上从恋爱空间锁定页触发时给 `.drawer-overlay` 加 `.forced` 强制显示抽屉（≥1180px 平时由右侧信息栏承担），关闭 / Esc / 遮罩都会复位；未改 `styles.css` 的全局抽屉行为。
7. **侧栏快捷栏 7 格**：新增「恋爱」后 `.sidebar-dock` 在 ≥920px 收 9px 字号 + 更紧字距，4 字标签在 1440 / 1280 / 1180 实测不省略；审核员 8 格再收一档。

### 11.4 验收中修复的问题

- **锁定页「去绑定情侣关系」点了没反应**（E2E 发现）：`love-open` 全局隐藏 `.couple-panel` 把抽屉里的面板一起隐藏 + ≥1180px 媒体查询隐藏 `.drawer-overlay`，两层叠加。修复：隐藏规则收敛为 `.app-shell.love-open > .couple-panel`（只隐藏信息栏那份）+ `.drawer .couple-panel { display:flex }` 兜底 + `coupleForceDrawer` 强制抽屉。
- **报告「平均每天 0 条」**看起来像 bug → 改为「不到 0.1 条」。
- **海报「海报天数」卡 hint「就是今天」**语义错误 → 改为「已经走过的里程碑」，并让点击里程碑真的改写海报天数（可复位）。
- **侧栏 7 格标签省略号** → 字号 / 字距收口（见 11.3-7）。

### 11.5 已知限制（与 §10 一致）

- 报告统计服务端消息，不区分单方本地「清空聊天记录」水位；
- 打卡城市仅内置 44 个城市，海外不参与距离计算；跨零点瞬间连续天数按北京时间自然日重算；
- 默契测试题库固定 24 题、每轮 8 题，不支持自定义题库 / 排行榜；
- 海报纯客户端生成，不做服务端合成 / 图床，也不存历史（每次现画）；
- 恋爱空间的所有数据只对当前生效情侣绑定可见，解绑即不可达（历史保留在库里）。
