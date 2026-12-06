# 泡泡 · AI 助手（把 AI 做成一个用户 + 普通用户额度限制）

> 需求原话：「AI功能优化，把 AI 作为一个用户，让他可以回复用户的信息、查询信息等东西，
> 但是要对于普通用户有限制。你自己弄一下。」
>
> 状态：**已实现**（2026-11-12 实现并验收通过，验收记录见 §十一）。
> 完成时间：2026-11-12。

## 一、做了什么（目标）

把 AI 从「输入框里的帮写按钮 / 别人不在时的自动代回」升级成**泡泡里的一个用户**：

- 新增系统账号 **「泡泡 AI 助手」**（`users.is_ai = 1`，固定 id `u_ai_assistant`）；
- 每个用户第一次登录后自动拥有一个和它的**单聊会话**，固定在侧栏「文件传输助手」上方；
- 用户像跟好友聊天一样给它发消息，AI **以这个账号的身份**回复（消息、未读、已读、撤回、
  清空记录、置顶、免打扰全部复用现有聊天能力）；
- AI 可以**查询用户自己的信息**（未读、提醒、最近消息、联系人、群聊、心情、公告、个人资料、
  聊天记录搜索、附近人数、在线好友、时间），也可以正常闲聊；
- **普通用户有限制**：每天聊天额度 / 查询额度、每分钟频率、单条长度上限、只能查自己的数据、
  不能拉群 / 通话 / 绑定关系；**管理员不限量**；**接入自己 API Key 的用户额度翻倍**。

## 二、AI 账号与会话

| 项目 | 值 |
|---|---|
| id | `u_ai_assistant` |
| phone | `ai-assistant`（不是手机号格式：注册 / 按手机号搜索 / 找回密码都进不来） |
| 昵称 | 泡泡 AI 助手 |
| 头像色 | `#6C5CE7`（前端另加 ✦ AI 角标） |
| 签名 | 泡泡里的 AI 小助手：可以陪你聊天，也能帮你查自己的未读、提醒、联系人、心情和聊天记录。每天有使用额度。 |
| 登录 | **不可能**：无密码、phone 非法、登录 / 注册 / 重置密码接口显式拒绝 `is_ai` |
| 会话 | 每个用户一条 `direct` 会话；首次拉取 `/api/ai/user/status` 时懒创建；侧栏特殊行，不进普通会话列表 |

会话懒创建规则：`available`（平台默认 Key 或用户自带 Key 至少一个可用）时才创建；
没有可用 AI 时不出现入口（和现有 AI 降级一致）。

> **为什么不在 bootstrap 里建**：测试环境的 `process.cwd()/.data/ai.json` 是真实密钥，
> 如果在 `getBootstrap` 里懒创建，现有用例的「会话数 = 4」会被环境依赖打破。
> 改为前端登录后主动拉一次 `/api/ai/user/status`（它会顺手建会话并返回 id），
> 发现会话不在列表里再 `refreshBootstrap()`；bootstrap 本身保持无副作用。

## 三、能力：查询 + 闲聊

### 3.1 查询命令（只读、只查自己的数据）

命令既认斜杠命令，也认自然语言（`/未读` 与「我有什么没读的消息」等价）。

| 命令 | 示例 | 返回 |
|---|---|---|
| 未读 | `/未读` | 各会话未读条数（最多 8 个会话） |
| 提醒 | `/提醒` | 未完成的提醒（标题 + 时间，最多 8 条） |
| 最近 | `/最近` | 最近 5 条聊天消息（会话 + 发送者 + 摘要） |
| 联系人 | `/联系人` | 单聊好友（最多 12 个名字 + 总数） |
| 群聊 | `/群聊` | 加入的群（最多 12 个 + 总数） |
| 心情 | `/心情` | 当前心情 + 配文 + 设置时间 |
| 公告 | `/公告` | 最近 3 条公告标题 |
| 资料 | `/资料` | 昵称 / 签名 / 打码手机号 / 加入时间 |
| 搜索 | `/搜索 关键词` | 在自己所有聊天记录里搜，最多 5 条（会话 + 发送者 + 摘要） |
| 附近 | `/附近` | 附近可见人数（只给数量，不列人） |
| 在线 | `/在线` | 好友里当前在线的人 |
| 时间 | `/时间` | 服务器本地日期 / 星期 / 时间 |
| 帮助 | `/帮助` | 能做什么 + 今日额度 + 限制说明 |

**查询结果由服务端确定性地生成**（即时、不烧模型、可测试）；闲聊才调模型。
不认识的自然语言问题 → 走闲聊；闲聊里不编造用户数据（不知道就引导用户用命令查）。

### 3.2 闲聊

- 读当前 AI 会话最近 12 条文本消息作为上下文；
- 人设：泡泡里的 AI 用户，中文口语，1~3 句，不用「作为 AI」套话；
- 不索要隐私、不承诺现实世界的事（转账 / 见面 / 代发消息）、不提供他人隐私；
- 模型失败 → 回固定兜底句，不把上游错误透给用户。

### 3.3 明确不做（拒绝）

- 查别人的手机号 / 密码 / 聊天记录 / 定位 → 固定拒绝文案；
- 代发消息、改资料、删数据、转账等写操作 → 固定拒绝文案；
- 拉 AI 进群、和 AI 通话、和 AI 绑定关系 → 服务端 400 拒绝 + 前端不出现入口；
- AI 自己的消息不会再触发回复（不会两个 AI 互相聊）。

## 四、普通用户限制（核心需求）

| 限制 | 普通用户 | 管理员 | 环境变量（默认值） |
|---|---|---|---|
| 每天聊天额度（AI 回复条数） | 30 | 不限量 | `AI_USER_CHAT_DAILY=30` |
| 每天查询额度（查询条数，同时占 1 条聊天额度） | 10 | 不限量 | `AI_USER_QUERY_DAILY=10` |
| 自带 API（BYOK）用户额度倍率 | ×2 | — | `AI_USER_BYOK_MULTIPLIER=2` |
| 每分钟发消息上限（超过的丢弃不回复） | 12 | 12 | `AI_USER_RATE_PER_MIN=12` |
| 相邻两条 AI 回复最小间隔 | 1.2s | 1.2s | `AI_USER_MIN_GAP_MS=1200` |
| 单条输入长度上限 | 500 字 | 500 字 | `AI_USER_MAX_INPUT_CHARS=500` |
| 可查数据范围 | 仅本人 | 仅本人 | 固定 |
| 回复延迟（输入中 → 回复） | 700ms | 700ms | `AI_USER_REPLY_DELAY_MS=700` |

- 额度按**服务器本地自然日**计，0 点重置；接口返回 `resetAt`。
- 额度用完：只回一条固定提示（每天一次，不刷屏），之后不再回复；前端输入区禁用并显示
  「今日 AI 额度已用完，明天 0 点重置」。
- 查询额度用完但聊天还有：查询提示「查询额度用完」，聊天继续可用。
- 超长 / 非文本消息：回固定提示，不消耗额度（防刷）。
- 计数表 `ai_user_usage(user_id, day, chat_count, query_count, chat_notice_at, query_notice_at, updated_at)`。

## 五、服务端契约

### 5.1 新增 / 修改文件

| 文件 | 内容 |
|---|---|
| `shared/aiUser.ts` | 账号常量、命令清单、额度类型、`formatAiQuotaText`、`aiUsageDayKey/ResetAt`（**已完成，不要改接口**） |
| `server/src/ai/userQueries.ts` | 12 个只读查询的实现，返回 `{ title, lines }`；不碰模型 |
| `server/src/ai/userEngine.ts` | 账号/会话懒创建、`ai_user_usage` 表、额度计算、命令识别、闲聊提示词、回复队列、`createAiUserEngine`、`getAiUserStatus` |
| `server/src/db.ts` | `users.is_ai` 列、`mapUser` 带 `isAi`、播种 AI 账号、`getOrCreateAiAssistantConversation`、AI 用户过滤（搜索 / 附近 / 统计 / 群 / 通话 / 关系 / 资料） |
| `server/src/types.ts` | `User.isAi?: boolean` |
| `server/src/realtime.ts` | 构造 `aiUserEngine`，`broadcastMessage` 里追加 `this.aiUserEngine.afterMessage(message)` |
| `server/src/http.ts` | 不新增分发（AI 状态接口走 routes.ts 的 `/api/ai/` 前缀）；bootstrap 保持无副作用 |
| `server/src/ai/routes.ts` | `GET /api/ai/user/status`（登录后可用；AI 不可用时 `available:false`；可用时懒创建 AI 会话） |
| `server/test/ai-user.test.ts` | 服务端验收测试（见 §八） |

### 5.2 接口

`GET /api/ai/user/status`（登录后可用；AI 不可用时 `available:false`；可用时懒创建 AI 会话）。
**bootstrap 不挂 `aiUser`、不创建 AI 会话**（避免测试环境 `process.cwd()/.data/ai.json` 影响现有用例）：

```json
{
  "available": true,
  "userId": "u_ai_assistant",
  "name": "泡泡 AI 助手",
  "avatarColor": "#6C5CE7",
  "bio": "…",
  "conversationId": "c_…",
  "quota": {
    "chat":  { "used": 0, "limit": 30, "remaining": 30, "unlimited": false },
    "query": { "used": 0, "limit": 10, "remaining": 10, "unlimited": false },
    "resetAt": 1762963200000
  },
  "byok": false,
  "isAdmin": false
}
```

- 类型见 `shared/aiUser.ts` 的 `AiUserStatus`。
- 可用时接口内部完成「懒创建 AI 单聊会话」并返回 `conversationId`；不可用时返回 `available:false`。
- 不新增其它写接口；发消息 / 收消息全部复用现有 `/api/conversations/:id/messages` 与 WS `message:send`。

### 5.3 回复流程

1. `Realtime.broadcastMessage(message)` 广播后调用 `aiUserEngine.afterMessage(message)`；
2. 判断：会话是单聊、对方是 AI 账号、发送者不是 AI、消息未撤回；
3. 按用户串行排队（保证一问一答顺序），广播 `typing {isTyping:true}`；
4. 命令 → 查库生成结果；闲聊 → 模型；额度不足 → 固定提示；
5. 用 `createMessage(db, convId, AI_ASSISTANT_USER_ID, text)` 落库，再走 `realtime.broadcastMessage`
   （AI 自己的消息不会再被回复）；
6. `typing {isTyping:false}`；
7. 回复引擎全程不抛异常到 WS / HTTP，失败只发兜底句并记日志。

## 六、前端契约

### 6.1 界面

- **侧栏**：AI 会话作为特殊行，固定在「文件传输助手」**上方**：✦ 头像 + 「泡泡 AI 助手」+
  副标题「AI · 可以聊天，也能查消息」+ 未读红点；不进入普通会话列表；AI 不可用时不渲染。
- **登录后拉状态**（`App.tsx`）：拿到 bootstrap 后请求 `/api/ai/user/status`；若 `available`
  且返回的 `conversationId` 不在 `conversations` 里（首次懒创建）→ `refreshBootstrap()` 一次，
  侧栏就会出现 AI 行。状态存在 App state 里传给 Sidebar / ChatView。
- **聊天页**（`conversation.peer.isAi`）：
  - 标题区：AI 角标（`AI` chip）+ 副标题 `今日聊天 x/30 · 查询 y/10`（不限量时「不限量」）；
  - 空会话：欢迎卡（`AI_USER_WELCOME_LINES`）+ 命令 chip（`AI_USER_COMMANDS`，按顺序）；
    点 chip **只填进输入框**，不自动发送；`/搜索` chip 填入 `/搜索 ` 并把光标放末尾；
  - 顶部小提示条：`AI 助手只能看得到你自己的数据 · 每天 x 点重置额度`（常驻，可关闭？不做关闭）；
  - 发送消息 / 收到回复逻辑复用现聊天；AI 回复时显示「对方正在输入」；
  - 额度用完后：输入区禁用 + 提示条「今日 AI 额度已用完，明天 0 点重置」；
  - 每次收到 AI 消息后刷新一次 `/api/ai/user/status`（防抖）更新额度显示。
- **隐藏不适用入口**（AI 会话内）：✦ AI 帮写、AI 自动回复 / 接管回骂、语音通话、视频通话、
  关系空间、举报、设置备注、多选消息、游戏邀请、文件传输助手的「文件」特殊限制仍保留普通文件能力；
  保留：置顶、免打扰、聊天背景、聊天样式、清空聊天记录、加入黑名单（拉黑 = 不想再收到 AI 消息）。
- AI 头像：新建 `AiAvatar.tsx`（渐变圆 + ✦），在侧栏行、聊天头部、消息气泡旁复用；
  消息气泡下（仅本人视角）可显示小 `AI` 角标——可选，不做硬性要求。
- 样式：新增 `app/src/aiUser.css`（在 `main.tsx` 里排在 `ai.css` 之后），深浅色 / 毛玻璃 /
  390px 手机端都要正常；设计语言沿 `assistant.css` / `ai.css`。

### 6.2 data-testid（E2E 依赖，必须是这些）

| testid | 位置 |
|---|---|
| `ai-user-conversation` | 侧栏 AI 特殊行 |
| `ai-user-chat` | AI 会话的 `.chat` 容器（可加在类名旁） |
| `ai-user-badge` | 聊天头部 `AI` chip |
| `ai-user-quota` | 聊天头部额度副标题 |
| `ai-user-intro` | 空会话欢迎卡 |
| `ai-user-command-<id>` | 命令 chip（id 见 `AI_USER_COMMANDS`，如 `ai-user-command-unread`） |
| `ai-user-limit-banner` | 额度用完提示条 |
| `ai-user-note` | 常驻「只能看你自己的数据」提示条 |
| `ai-user-input-locked` | 额度用完后输入区容器上的标记（`data-testid` 挂在外层） |

## 六点五、AI 助手 · 接入自己的 API（BYOK，2026-11-12 追加）

> 需求原话：「然后这个AI让他们接入自己的API。」

AI 助手默认走平台 Key（有额度限制）。用户可以在 AI 助手会话里**接入自己的 OpenAI 兼容 API**，
接入后泡泡全部 AI 功能（AI 助手 / AI 帮写 / AI 自动回复）都优先走用户自己的 Key，
费用和速率由用户自己的账号承担；AI 助手额度同时翻倍（`AI_USER_BYOK_MULTIPLIER=2`：聊天 30→60、查询 10→20）。

> **2026-11-12 生产切 BYOK-only**：生产 `AI_SHARED_KEY=0`（systemd drop-in
> `/etc/systemd/system/paopao.service.d/ai-byok.conf` 固定），平台默认 Key 不再替普通用户兜底——
> 没接入自己 Key 的用户发消息只收到固定引导（不调模型、不扣额度），AI 助手入口仍保留用于引导接入；
> 查询命令本来就不调模型，照常可用。详见 [OPERATIONS.md](OPERATIONS.md)「平台额度开关」。

### 6.5.1 入口

- AI 助手聊天页头部「聊天样式」右侧新增按钮 `data-testid="ai-user-api-entry"`（标题「接入自己的 API」）；
- 已接入时按钮 active，并在头部额度副标题前显示 chip `data-testid="ai-user-byok-chip"`（文案「自带 API」）；
- 空会话欢迎卡底部增加文字按钮 `data-testid="ai-user-intro-api"`（文案「接入自己的 API，额度翻倍」），
  未接入时展示，点击打开同一个弹窗；已接入时文案改成「管理我接入的 API」；
- 普通会话原有的「⋯ → AI 自动回复 → 我的 API」入口保持不动，两个入口读写同一份 `ai_user_config`。

### 6.5.2 弹窗（`data-testid="ai-user-api-modal"`）

| 元素 | testid | 行为 |
|---|---|---|
| 当前来源 | `ai-user-api-current` | 「当前使用：平台默认额度」/「当前使用：你自己的 API（{model} · Key 尾号 {hint}）」 |
| 服务商预设 | `ai-user-api-provider-deepseek/openai/kimi/custom` | 复用 `shared/aiProviders.ts` 预设；选中预设自动填好地址 + 模型（只读），「自定义」才可手填 |
| API Key | `ai-user-api-key` | `type=password`；已保存时留空沿用旧 Key（placeholder 显示尾号） |
| 接口地址 | `ai-user-api-base-url` | 失焦时用 `normalizeBaseUrl` 自动纠正（补协议 / 把密钥页面换成接口地址 / 去掉 /chat/completions），并提示纠正说明 |
| 模型名 | `ai-user-api-model` | 预设只读；自定义可填 |
| 测试连接 | `ai-user-api-test` | 调 `POST /api/ai/config/test`，显示「连接成功（{model}）」或失败原因 |
| 保存 | `ai-user-api-save` | 调 `PUT /api/ai/config`；成功后关闭弹窗、`onNotice("已接入你的 API，AI 助手额度翻倍")`，并刷新状态 |
| 改用平台额度 | `ai-user-api-clear` | 已接入才显示；调 `DELETE /api/ai/config`，成功提示「已改用平台默认额度」，额度恢复 30/10 |
| 提示区 | `ai-user-api-notice` | 校验错误 / 保存成功 / 测试结果 |

- 粘贴自动纠错与现有「AI 自动回复 → 我的 API」一致：Key 栏粘到地址自动挪过去、地址栏粘到 Key 自动挪回来、
  只有服务商名当模型名时由服务端 400 兜底；所有错误文案沿用服务端返回，前端不自己编。
- 弹窗内说明（固定文案）：用自己的 API 后，**聊天额度 30→60、查询 10→20**；费用与限速由你的 API 账号决定；
  Key 只加密存服务端（AES-256-GCM），前端只能看到尾号，随时可以改回平台额度。

### 6.5.3 状态刷新

- 保存 / 清除后调用 ChatView 新增的 `onRefreshAiUserStatus`（App 里的 `syncAiUserStatus`）：
  头部额度、`byok` chip、后端 `quota.limit` 立即更新；
- 若保存前 AI 不可用（平台没配 Key）而保存后可用：状态刷新会懒创建 AI 会话，App 按既有逻辑
  `refreshBootstrap()` 一次让侧栏出现 AI 行（沿用现有同步逻辑，不新增机制）。

### 6.5.4 服务端

- **不改接口**：复用 `GET /api/ai/config`、`PUT /api/ai/config`、`DELETE /api/ai/config`、
  `POST /api/ai/config/test`（见 AI_ASSISTANT_SPEC.md「用户自带 API」）；
- AI 助手闲聊本来就走 `completeForUser` → `resolveAiProvider`，接入自己的 Key 后自动生效；
- 额度倍率、`byok` 标记已在 `getAiUserStatus` 生效，无需改代码；只补服务端测试锁住：
  保存配置后 `status.byok=true`、`chat.limit=60`、`query.limit=20`；清除后恢复 `false` / 30 / 10。

### 6.5.5 验收（追加）

1. E2E：AI 会话头部出现 `ai-user-api-entry` → 打开 `ai-user-api-modal`（`ai-user-api-current` 显示平台默认额度）→
   选 Kimi 预设后地址/模型自动填好 → 填假 Key → 保存 → `ai-user-byok-chip` 出现、头部额度变成 `x/60 · y/20`
   → 重开弹窗显示「你自己的 API · Key 尾号」→ 点「改用平台额度」→ chip 消失、额度回到 `x/30 · y/10`；
2. E2E 回归：普通会话「⋯ → AI 自动回复 → 我的 API」表单仍正常（现有 `scripts/test-ai-config.mjs` 不回归）；
3. server test：保存 / 清除自己的 API 后 `/api/ai/user/status` 的 `byok` 与 limit 正确；
4. 真实环境（生产）只做只读验证 + 可回滚验证：打开弹窗显示当前来源；不用真实 Key 做聊天测试。

## 六点六、AI 助手 · 本地小模型（浏览器直连，2026-11-12 追加）

> 需求原话：「可以让他们在本地部署自己的小模型AI。」

用户可以在自己电脑上跑一个小模型（Ollama / LM Studio / llama.cpp / vLLM 等 OpenAI 兼容服务），
让 AI 助手**从浏览器直连本地服务**推理：不经过平台 Key、不花平台额度、对话内容不出本机。

**为什么是浏览器直连**：AI 调用如果由服务器发起，服务器（公网 VPS）访问 `http://127.0.0.1:11434`
只会打到 VPS 自己的 localhost，永远连不到用户电脑。所以本地模式必须由用户浏览器直接 fetch
`http://127.0.0.1:<port>/v1/chat/completions`；服务端只负责「派发提示词、收回复、落消息、扣额度」。

### 6.6.1 数据与服务端契约

- 服务端**只存两样东西**：是否启用 + 模型名（用于状态展示和额度倍率）。
  新表：`ai_user_local_model(user_id TEXT PRIMARY KEY, model TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)`。
  **接口地址、API Key（可选）永远只存在用户浏览器 `localStorage["paopao-local-model"]`，不上传服务端。**
- 新增接口：
  - `PUT /api/ai/user/local-mode`，body `{ enabled: boolean, model: string }` → `{ enabled, model }`；
    model 只允许 `[A-Za-z0-9._:/-]{1,80}`；enabled=false 时 model 可为空（保留上次值）。
  - `POST /api/ai/user/local-reply`，body `{ requestId: string, text?: string, error?: string }` →
    `{ ok: true }`；只能回复**自己**的、仍在等待的请求；text 1~2000 字；重复 / 过期请求返回 409。
- `GET /api/ai/user/status` 增加 `local?: { enabled, model }`；`available` 条件扩展为：
  `(平台/自带 Key 可用 || local.enabled) && AI_USER_CHAT_DAILY > 0`；
  `byok` 同时覆盖 `local.enabled`（本地模式同样按 BYOK 额度倍率 ×2）。
- 闲聊走本地；**查询命令仍由服务端确定性生成**（未读/提醒/时间等不需要模型，本地模式下也能用）。
- AI 帮写 / AI 自动回复不受本地模式影响（仍走平台或用户自己的公网 API）。

### 6.6.2 一次本地闲聊的完整链路

1. 用户发消息 → 服务端 AI 助手引擎判定「本地模式启用」→ 组装与云端一致的 `messages`
   （system 人设 + 最近 12 条上下文），生成 `requestId`；
2. 服务端通过 WebSocket 推给该用户所有在线设备：
   `{ type: "ai-user:local-request", requestId, conversationId, messages, maxTokens: 300, temperature: 0.8, timeoutMs }`；
3. 装有本地模型配置的设备（发送端优先，其它在线设备也可）在浏览器里
   `POST {base}/chat/completions` 调用本地模型（带 `Authorization` 仅当配置了 Key）；
4. 设备把结果 `POST /api/ai/user/local-reply {requestId, text}`（失败则 `{requestId, error}`）；
5. 服务端校验后 `createMessage(db, convId, AI_ASSISTANT_USER_ID, text)` 落库并广播（与云端回复完全同一条路径），
   聊天额度 +1（本地模式 = BYOK 倍率），`typing` 状态收尾；
6. 超时（`AI_USER_LOCAL_TIMEOUT_MS`，默认 25000）/ 无设备响应 / 本地报错时：
   若该用户还有可用的服务端 AI（平台 Key 或云 BYOK）→ 自动回落到服务端生成，保证有回复；
   否则回一句固定提示「本地模型没有响应…」且**不消耗额度**。
7. `requestId` 单次有效：第一个成功回复生效，其余忽略（多设备同时处理不会重复落消息）。

### 6.6.3 前端（AI 助手 BYOK 弹窗加一个「本地小模型」Tab）

- 弹窗顶部两个 Tab：`data-testid="ai-user-api-tab-cloud"`（原有云 API）/ `ai-user-api-tab-local`（本地小模型）；
- 本地 Tab：
  | 元素 | testid | 行为 |
  |---|---|---|
  | 预设 | `ai-user-api-local-preset-ollama` / `-lmstudio` / `-llamacpp` | 选中自动填地址 + 默认模型（Ollama: `http://127.0.0.1:11434/v1` / `qwen2.5:3b`；LM Studio: `http://127.0.0.1:1234/v1` / `local-model`；llama.cpp: `http://127.0.0.1:8080/v1` / `local-model`） |
  | 接口地址 | `ai-user-api-local-endpoint` | 可手填局域网 / 其它端口 |
  | 模型名 | `ai-user-api-local-model` | 手填（Ollama 的模型名以 `ollama list` 为准） |
  | API Key（可选） | `ai-user-api-local-key` | 多数本地服务不需要；只存 localStorage |
  | 检测连接 | `ai-user-api-local-detect` | **浏览器** `GET {base}/models`，显示可用模型数量 / 名称前几个；跨域被拒给出 CORS 提示 |
  | 保存 | `ai-user-api-local-save` | 写 localStorage + `PUT /api/ai/user/local-mode {enabled:true,model}` → 刷新状态 → toast「已启用本地小模型，额度翻倍」→ 关闭 |
  | 停用 | `ai-user-api-local-clear` | 清 localStorage + `PUT {enabled:false}` → 刷新状态 → toast「已停用本地小模型」 |
  | 状态提示 | `ai-user-api-local-status` | CORS / 连接失败 / 模型不存在等说明 |
- 头部 chip 复用 `ai-user-byok-chip`：本地启用时文案「本地模型」，否则云 BYOK 时「自带 API」；
  额度副标题按服务端倍率显示（×2）。
- App 收到 `ai-user:local-request` 时执行上面的第 3、4 步；请求失败要有 `POST local-reply {error}` 兜底，
  避免服务端干等超时。
- 登录后如果 localStorage 有本地配置、但服务端 `status.local.enabled=false`（换设备 / 服务端重置），
  自动补一次 `PUT local-mode {enabled:true}` 让两端一致。
- 弹窗固定说明：
  - 本地模型跑在你自己的电脑上，**对话内容不出本机**，也不消耗平台额度；额度仍按 BYOK 倍率（聊天 60 / 查询 20）。
  - 本地服务和网页不同源，需要在本地服务里允许跨域（CORS）：
    Ollama 用 `OLLAMA_ORIGINS=https://paopao0515.com ollama serve`（本机调试可 `OLLAMA_ORIGINS=*`）；
    LM Studio 在 Developer → Local Server 里打开 CORS；llama.cpp 需要 `--cors` 等价配置。
  - 需要保持装有本地模型的那台设备浏览器（或桌面版）开着，手机端发起时由在线的电脑代为推理。
  - 浏览器建议 Chrome / Edge / Firefox；Safari 可能拦截 https 页面访问 http 本地服务。
  - 本地模式只影响 AI 助手闲聊；AI 帮写 / 自动回复仍走平台或云 API。

### 6.6.4 验收（追加）

1. server test：PUT local-mode 后 status `available=true`（即使平台 Key 不可用）、`byok=true`、limit 60/20；
   WS 收到 `ai-user:local-request` → POST local-reply 后 AI 消息落库且额度 +1；
   同一 requestId 第二次回复 409；超时/无设备时服务端回落（有平台 Key 时）或固定提示不扣额度；
   local-mode 关闭后恢复；
2. E2E：用 Playwright `page.route` 拦截 `http://127.0.0.1:11434/v1/**` 模拟 Ollama（含 `/models` 检测与
   `/chat/completions` 推理），在弹窗本地 Tab 选 Ollama → 检测连接成功 → 保存 → chip「本地模型」、额度 ×2 →
   发闲聊 → 页面收到 WS 派发 → 拦截请求收到 system prompt/上下文 → 回复气泡出现 →
   「停用」后 chip 消失、额度恢复；全程 0 console error、不访问真实外网；
3. 生产只读 + 可回滚验证由 Lead 做（启用/停用本地模式走 API，浏览器弹窗与拦截模拟推理）。

## 六点七、AI 助手回复按 Markdown 排版（2026-11-12 追加）

> 需求原话：「然后这个AI应该生成markdown形式文字。」

AI 助手（`u_ai_assistant`）发出的**文本消息**按 Markdown 渲染；普通用户之间的消息、AI 代回消息
仍按纯文本显示（保持现有聊天气泡行为）。查询结果也改成 Markdown 输出，和闲聊回复一致。

### 6.7.1 服务端

- `AI_USER_CHAT_SYSTEM_PROMPT` 增加排版要求：回答**可以使用 Markdown**——
  要点 / 步骤 / 对比用列表，关键词用 `**加粗**`，命令用 `` `行内代码` ``，代码 / 配置用围栏代码块，
  确实需要时用表格；简单寒暄不必强行加格式；**只输出回答本身，不输出 HTML 标签，不使用图片语法**。
- `formatAiUserQueryReply` 输出 Markdown：
  ```
  **未读消息**

  - 苏晚：2 条
  - 周末小分队：1 条
  ```
  - 标题行 `**{title}**`；原有 `· ` 开头的条目改成 `- `；空结果 / 说明句保持段落；
  - 手机号打码、1800 字上限、`maskPhoneNumbers` 顺序不变。
- 不需要新接口；AI 帮写 / AI 自动回复（用户身份消息）**不**改 Markdown，仍是纯文本。

### 6.7.2 前端渲染

- 新增 `app/src/components/MarkdownMessage.tsx`：把 AI 回复渲染成 React 元素，
  **不使用 `dangerouslySetInnerHTML`，不引入 markdown 依赖**（自己解析安全子集）。
- 接入点：`ChatView` 的 `MessageBubble` 里 `message.type === "text"` 且 `!own && peerIsAi` 时
  渲染 `<MarkdownMessage>`（容器 `data-testid="ai-markdown"`）；其它情况保持 `<span className="message-text">`。
- 支持子集（够 AI 回复用，不追求完整 CommonMark）：
  | 语法 | 渲染 |
  |---|---|
  | `#`~`######` 标题 | `h1`~`h6`（气泡内统一小号，`h1/h2` 视觉上不超过 15px） |
  | `**粗体**` / `*斜体*` / `~~删除线~~` | `strong` / `em` / `del` |
  | `` `行内代码` `` | `code.md-code` |
  | ```lang 围栏代码块 | `pre > code`（不加载语法高亮） |
  | `- ` / `* ` / `1. ` 列表（可嵌套一层） | `ul/ol > li` |
  | `> 引用` | `blockquote` |
  | `---` 分隔线 | `hr` |
  | GFM 表格（`\| a \| b \|` + `\|---\|---\|`） | `table`（外层 `div.md-table-wrap` 横向滚动） |
  | `[文字](https://…)` / 裸链接 | `a`（仅 http/https/mailto，`target="_blank"` + `rel="noopener noreferrer"`） |
  | `![alt](url)` | 不加载远程图片（防追踪/IP 泄漏），渲染为普通链接「图片：alt」 |
  | 其它 HTML 标签 / `<script>` | 一律当纯文本转义显示，不执行 |
- 安全：`javascript:` / `data:` 链接不生成 `a`；不注入 HTML；长表格 / 代码块可横向滚动不撑破气泡；
  390px 手机端不横向溢出；深浅色 / 毛玻璃主题变量。
- 复制 / 转发 / 搜索仍使用原始 Markdown 文本（不改变存储与行为）。

### 6.7.3 验收（追加）

1. server test：`formatAiUserQueryReply` 含 `**标题**` 与 `- ` 条目；闲聊 prompt 含 Markdown 指令；
   现有 ai-user 测试按新格式更新后全绿；
2. E2E：让假模型（或拦截 Ollama）返回 Markdown，断言 AI 气泡内存在 `[data-testid="ai-markdown"]`
   与 `strong` / `ul > li` / `pre > code` / 表格；断言包含 `<script>` 与 `javascript:` 链接的内容
   **不执行、不生成危险 href**（`window.__xss` 未定义）；普通会话纯文本气泡不出现 `ai-markdown`；
3. 生产：真实模型回复一段带列表/加粗的内容，人工+DOM 断言渲染正常、0 console error；
4. 回归：既有 373 测试、E2E 142 项不回归（按新格式更新的除外）。

## 六点八、AI 助手回复像真人聊天 + 模仿本人说话风格、少用书面标点（2026-11-13 追加）

> 需求原话：「AI助手的回复应该像用户本人的回复风格 少一些人类不会用的标点符号。」

AI 助手要像一个**真实用户**在微信里回消息：句子短、口语化、标点像人；
并且**模仿当前用户本人**的说话习惯（长度、语气、标点频率、常用语气词 / emoji）。
Markdown 能力保留（用户明确要清单 / 步骤 / 代码时才用），但日常闲聊不再堆加粗、列表、小标题。

### 6.8.1 说话风格要求（写进 system prompt）

- 一次 1~2 句，一般不超过 40 字；用户要求详细 / 列步骤 / 写代码时才展开；
- **少用书面标点**：不用破折号（——）、分号（；）、顿号（、）、括号（（））、书名号（《》）、
  引号（“”）、省略号（…… / ...）；句末通常不写句号；用逗号、问号、感叹号就够；
- **不要用 Markdown 装饰**（`**加粗**`、`# 标题`、`- 列表`、表格、反引号）来显得正式；
  只有用户明确要清单 / 步骤 / 代码时，才用最简单的列表或代码块；
- 不用「首先 / 其次 / 总之 / 综上 / 此外 / 因此 / 另外」这类书面连接词，不用「作为 AI」套话；
- 语气词（哈 / 呀 / 呢 / 吧 / 啦）自然使用，不刻意卖萌；emoji / 颜文字只在用户本人也常用时少量使用；
- 保持 AI 助手身份与边界（查数据、隐私、不编造等规则不变）。

### 6.8.2 模仿用户本人（`buildAiUserStyleProfile`）

- 采样：该用户最近 ≤80 条自己发出的文本消息（排除撤回 / 系统 / 以 `/` 开头的命令 / >120 字的长消息）；
- 统计并转成一段中文风格描述（≤6 行）：
  - 平均长度 / 中位数；句末不写标点的比例；是否常用 ！ ？ ~ ～ ...；
  - emoji 频率；高频句尾语气词（哈 / 呀 / 呢 / 吧 / 啦 / 嘛 / 哦 / 诶等）；是否爱用「哈哈 / hhh」；
  - 是否使用 顿号 / 分号 / 破折号 / 括号 / 引号 / 书名号 / 省略号（不是让 AI 学，而是提醒 AI 别学书面用法）；
  - 2 条最近短消息作为「只学语气和长度、不要复述内容」的示例；样本不足时用默认「短句、口语、少标点」。
- 动态 system prompt：`buildAiUserChatSystemPrompt(db, userId)` = 原人设 / 边界 + §6.8.1 风格要求 +
  「下面是对面这个人平时聊天的习惯（只学语气/长度/标点，不要提及或复述内容）：…」。
  云端模型与本地小模型两条闲聊路径**共用**同一份动态 prompt。
- 历史上下文里的 AI 旧回复（可能是 Markdown）做**去 Markdown 清洗**后再作为 assistant 历史，
  避免模型模仿旧格式。

### 6.8.3 查询结果也像人说话

`formatAiUserQueryReply` 从 Markdown 改为**纯文本口语排版**（不再有 `**标题**` / `- ` 列表）：

- 标题单独一行、不加粗；`· ` 条目去掉前缀，一条一行；标题 / 条目之间用换行，不用空行堆砌；
- 标点清洗：`；`→`，`、`、`→`，`、`——`→`，`；去掉 `（）`、`《》`、`“”`、`「」`、`……`、`...`；
  每条结尾的 `。` 去掉；连续重复标点合并；保留 `，：！？`；
- 手机号打码顺序不变，总长仍 ≤1800 字；
- 例：`**未读消息**\n\n- 周末小分队：2 条` → `未读消息\n周末小分队：2 条`。
- 前端 Markdown 渲染能力保留（用户明确要清单 / 代码时模型仍可输出 Markdown，照常安全渲染）。

### 6.8.4 验收（追加）

1. server test：
   - `buildAiUserStyleProfile`：短句无标点 / 爱用哈哈 + 呀 / 书面标点样本 / 空样本 4 组，
     断言描述文案与示例符合预期；
   - 动态 prompt 含「说话方式」「不要用 Markdown 装饰」「破折号」等关键指令与风格描述；云端与本地路径一致；
   - `formatAiUserQueryReply`：无 `**` / `- ` 前缀 / `；` / `、` / `（）` / `——` / `《》` / `……`，
     标题单独一行，条目一条一行，长度 ≤1800；现有测试同步更新；
   - 历史 AI 回复去 Markdown 后进入上下文（捕获注入假模型的 messages 断言）。
2. E2E：
   - 记录服务端发给假模型的请求体：system 含风格要求 + 「平时聊天的习惯」风格描述；本地 Ollama 路径同样；
   - `/未读` 确定性回复：无 `**` / `- ` / 禁标点字符，标题 + 条目按行展示；
   - 明确要求「用 Markdown 列 3 条」时：假模型返回 Markdown → 前端仍能渲染 strong/li（能力保留）；
   - 普通闲聊假模型返回纯文本短句 → 气泡无 strong/li（不出现格式装饰）；XSS / 普通会话纯文本用例保持；
3. 生产真实模型：发「今天有点累」类闲聊 → 回复短、无破折号 / 分号 / 顿号 / 括号 / 省略号 / `**`；
   发「用列表给我 3 条建议」→ Markdown 渲染仍正常。

## 七、安全与边界

- 密钥仍然只在服务端；AI 回复不会泄露模型 / Key / 上游错误正文；
- 查询结果只包含**本人**数据：手机号打码为 `138****0001`，不返回他人手机号 / 位置；
- AI 账号：不能登录、注册、被搜索、被重置密码、被加入群聊、被邀请通话 / 绑定关系、
  不进附近的人、不进管理员用户统计（单独排除）；
- 用户拉黑 AI 后不再收到任何 AI 消息（引擎检查 `isBlockedBetween`）；
- 群聊 / 朋友圈等场景不会出现 AI 用户（会话仅有单聊）；
- 限流在内存 + 数据库双层（每日额度落库，重启不丢）。

## 八、验收

### 8.1 服务端（`node --test server/test/ai-user.test.ts`）

1. 播种：AI 账号存在、`isAi=true`、不能登录 / 按号搜索不到、附近 / 管理统计里没有；
2. bootstrap 懒创建 AI 会话，重复调用不重复建；
3. 发文本 → 收到 AI 回复（查询命令走确定性结果；闲聊用注入的假模型）；
4. 未读 / 提醒 / 最近 / 联系人 / 群聊 / 心情 / 公告 / 资料 / 搜索 / 附近 / 在线 / 时间 / 帮助
   命令返回正确数据；搜索只命中本人消息；
5. 额度：把每日额度调小 → 用完回提示且 `GET status` 的 used/remaining 正确、管理员不限量、
   BYOK 翻倍；
6. 频率 / 超长 / 非文本消息处理；
7. AI 不回复自己的消息、系统消息、已撤回消息；群聊不触发；
8. 拉黑后不再回复；
9. 其它入口守卫：拉 AI 进群 400、邀请 AI 通话 400、和 AI 绑定关系 400、登录接口拒绝 AI；
10. 额度按天重置（注入时间验证 `dayKey` 变化）。

### 8.2 浏览器 E2E（`node scripts/test-ai-user.mjs`）

用**本地假 OpenAI 兼容模型**（不消耗真实额度、结果确定）：

1. 登录演示账号 → 侧栏出现 `ai-user-conversation`，在文件传输助手上方；点击进入；
2. 头部有 `ai-user-badge` / `ai-user-quota`（`聊天 0/30 · 查询 0/10`）；
3. 欢迎卡 `ai-user-intro` + 命令 chip 存在；点「未读」chip → 输入框被填入 `/未读`（未发送）；
4. 发送 `/未读` → 用户气泡 + 「正在输入」→ AI 回复气泡（含未读数据），< 15s；
5. 发送闲聊 → 假模型兜底文本回复；头部额度 used 增加；
6. `/搜索 关键词` 返回本人聊天记录命中；
7. 低额度（E2E 环境 `AI_USER_CHAT_DAILY=3`）→ 用完出现 `ai-user-limit-banner`、
   输入区锁定、再发不产生新回复；
8. AI 会话里：无 `ai-entry`（✦ 帮写）、无 AI 自动回复菜单、无语音 / 视频通话按钮；
9. 桌面 1440×900 + 手机 390×844 截图，0 console error；
10. 端到端不写演示库（独立端口 + 独立 SQLite）。

### 8.3 回归

- `node --test server/test/*.test.ts` 全量通过（现有 346+ 用例）；
- `node scripts/build.mjs` + `tsc -p server/tsconfig.json --noEmit` + `tsc -p app/tsconfig.json --noEmit` 0 错误；
- 现有 AI 帮写 / 自动回复 / 文件传输助手 / 侧栏 / 聊天回归不受影响。

## 九、运维 / 配置

| 变量 | 默认 | 说明 |
|---|---|---|
| `AI_USER_CHAT_DAILY` | `30` | 普通用户每日聊天额度；0 表示关闭 AI 助手入口 |
| `AI_USER_QUERY_DAILY` | `10` | 普通用户每日查询额度 |
| `AI_USER_BYOK_MULTIPLIER` | `2` | 自带 API 用户额度倍率 |
| `AI_USER_RATE_PER_MIN` | `12` | 每分钟最多处理多少条 |
| `AI_USER_MIN_GAP_MS` | `1200` | 相邻回复最小间隔 |
| `AI_USER_MAX_INPUT_CHARS` | `500` | 单条输入字符上限 |
| `AI_USER_REPLY_DELAY_MS` | `700` | 回复前「正在输入」延迟（测试可调小） |

- 关闭 AI 助手：不配 `AI_API_KEY` / `.data/ai.json`，或把 `AI_USER_CHAT_DAILY` 设为 0；
- AI 账号是系统账号：**不要**用 `scripts/create-admin.mjs` 提升，也不要手动删（删了下次启动会补回）。

## 十、实现结构

> 2026-11-12 实现完成并验收通过。前后端契约在 `shared/aiUser.ts`，浏览器验收在
> `scripts/test-ai-user.mjs`，服务端验收在 `server/test/ai-user.test.ts`。

### 10.1 文件清单

| 文件 | 内容 |
|---|---|
| `shared/aiUser.ts` | 契约（本次未改接口）：账号常量、13 条 `AI_USER_COMMANDS`、`AiUserStatus` / `AiUserQuota`、`formatAiQuotaText`、`aiUsageDayKey` / `aiUsageResetAt` |
| `server/src/db.ts` | `users.is_ai` 列（老库 `ensureColumn` 迁移 + 启动播种 `u_ai_assistant`）、`mapUser` 带 `isAi`、`getOrCreateAiAssistantConversation` 懒创建、AI 用户过滤（按手机号搜索 / 附近 / 用户统计 / 群成员 / 通话 / 关系 / 资料） |
| `server/src/types.ts` | `User.isAi?: boolean` |
| `server/src/ai/userQueries.ts` | 13 个只读查询（未读 / 提醒 / 最近 / 联系人 / 群聊 / 心情 / 公告 / 资料 / 搜索 / 附近 / 在线 / 时间 / 帮助），只查本人、确定性生成、不调模型；`runAiUserQuery` + `formatAiUserQueryReply`（拼成一条 ≤1800 字回复） |
| `server/src/ai/userEngine.ts` | `ensureAiUserSchema`（`ai_user_usage` 表）、`getAiUserQuota` / `bumpAiUserUsage`、`matchAiUserCommand`、闲聊提示词与 12 条上下文、按用户串行队列、typing 广播、额度用尽 / 查询用尽 / 超长 / 非文本 / 拉黑 / 兜底处理、`createAiUserEngine().afterMessage()`、`getAiUserStatus` |
| `server/src/ai/routes.ts` | `GET /api/ai/user/status`：可用时懒创建 AI 会话并返回 `conversationId`；不可用也返回 200 + `available:false`（入口自动隐藏） |
| `server/src/realtime.ts` | 构造 `aiUserEngine`；`broadcastMessage` 广播后调用 `this.aiUserEngine.afterMessage(message)` |
| `server/test/ai-user.test.ts` | 服务端验收 10 条用例（播种、懒创建、13 命令、额度 / 频率 / 长度、拉黑、入口守卫、按天重置；注入假模型，不调真实 LLM） |
| `app/src/App.tsx` | 登录后 `syncAiUserStatus()`（可用且会话不在本地列表时 `refreshBootstrap()` 一次）；收到 AI 消息后 500ms 防抖刷新额度；切到 AI 会话补拉；退出 / 换账号作废在途请求 |
| `app/src/ai.ts` | `fetchAiUserStatus()`（8s 超时、401 保留会话、不可用 / 异常降级为 `emptyAiUserStatus()`） |
| `app/src/types.ts` | `Conversation.peer.isAi` |
| `app/src/components/AiAvatar.tsx` | 渐变圆 + ✦ 的 AI 头像，侧栏 / 聊天头部 / 消息气泡复用 |
| `app/src/components/AiUserIntro.tsx` | 空会话欢迎卡 + 13 个命令 chip（点 chip 只把 `example` 填进输入框，不发送；`/搜索` 带空格并把光标放末尾） |
| `app/src/components/ChatView.tsx` | AI 会话头部 AI 角标 + 「今日聊天 x/y · 查询 z/w」、常驻「只能看你自己的数据」提示条、额度用完警示条 + 输入区锁定、AI 会话内隐藏 AI 帮写 / 自动回复 / 通话 / 关系空间 / 举报 / 备注 / 多选入口、AI 会话单条 500 字上限 |
| `app/src/components/Sidebar.tsx` | AI 特殊行固定在「文件传输助手」上方；`available=false` 或会话未创建时不渲染；不进普通会话列表 / 联系人 / 搜索 |
| `app/src/aiUser.css` | AI 助手样式（深浅色、毛玻璃、390px 手机端） |
| `scripts/test-ai-user.mjs` | 浏览器 E2E：独立端口（18975）+ 独立 SQLite + `BUILD_OUT` 独立构建 + 本地假 OpenAI 兼容模型，84 项断言、8 张截图 |

### 10.2 接口与数据

`GET /api/ai/user/status`（登录后可用；返回结构见 §5.2）：

```json
{
  "available": true,
  "userId": "u_ai_assistant",
  "name": "泡泡 AI 助手",
  "avatarColor": "#6C5CE7",
  "bio": "…",
  "conversationId": "c_…",
  "quota": {
    "chat":  { "used": 0, "limit": 30, "remaining": 30, "unlimited": false },
    "query": { "used": 0, "limit": 10, "remaining": 10, "unlimited": false },
    "resetAt": 1762963200000
  },
  "byok": false,
  "isAdmin": false
}
```

- 实现上 `bootstrap` **不**返回 `aiUser` 字段（保持 bootstrap 无副作用），前端按 §二
  在登录后单独拉一次 status；与 §5.2 括注略有出入，验收不受影响。
- 计数表 `ai_user_usage(user_id, day, chat_count, query_count, chat_notice_at, query_notice_at, updated_at)`：
  `day` 是服务器本地 `YYYY-MM-DD`，0 点自然重置；`*_notice_at` 记录「额度用完」固定提示当天是否已发过（每天只提示一次）。
- 额度：普通用户聊天 `AI_USER_CHAT_DAILY` / 查询 `AI_USER_QUERY_DAILY`（查询同时占 1 条聊天额度）、
  管理员 `unlimited`、BYOK 用户 ×`AI_USER_BYOK_MULTIPLIER`；`AI_USER_CHAT_DAILY=0` 是关闭入口的总开关。

### 10.3 回复链路（实际实现）

1. `POST /api/conversations/:id/messages` / WS 发消息 → `createMessage` 落库 → `realtime.broadcastMessage(message)`；
2. `broadcastMessage` 广播后调用 `aiUserEngine.afterMessage(message)`；
3. 引擎判断：单聊、对方是 `is_ai=1` 的 AI 账号、发送者不是 AI（防两个 AI 互相聊）、消息未撤回、双方未被拉黑；
4. 按用户串行排队（保证一问一答顺序）→ `typing {isTyping:true}`；
5. 命令 → `runAiUserQuery` 查库生成结果（不调模型）；闲聊 → 读当前 AI 会话最近 12 条文本作上下文调模型（平台默认 Key 或用户 BYOK）；
   额度不足 / 查询额度不足 / 超长 / 非文本 / 模型失败各有固定提示或兜底句；
6. `createMessage(db, conversationId, AI_ASSISTANT_USER_ID, text)` 落库，再走 `realtime.broadcastMessage`
   （AI 自己的消息不会再触发回复）→ `typing {isTyping:false}`；
7. 回复前按 `AI_USER_REPLY_DELAY_MS` 延迟、相邻回复按 `AI_USER_MIN_GAP_MS` 节流、每分钟按 `AI_USER_RATE_PER_MIN` 丢弃超频消息；
   全程不把异常抛到 WS / HTTP。

## 十一、验收记录

### 11.1 环境与命令（2026-11-13 更新，macOS / Node 24.21 / Playwright Chromium 158）

| 命令 | 结果 |
|---|---|
| `node --test server/test/ai-user.test.ts` | **23/23 通过**，0 失败（含 BYOK / 本地小模型 / Markdown / 真人化风格 prompt 与查询纯文本排版） |
| `node --test --test-timeout=120000 --test-force-exit server/test/*.test.ts`（全量） | **599/599 通过**，0 失败（含 AI 助手 23 + 其它并行新增用例；5 万+ 随机对局类长用例用 force-exit 收尾） |
| `PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs` | **186/186 项断言通过**（原 172 项全部保持 + 真人化风格新增/改造净 +14），exit 0，截图 21 张，0 pageerror / console error |
| `node scripts/build.mjs` | 构建成功（`dist/`），0 错误 |
| `node node_modules/typescript/bin/tsc -p server/tsconfig.json --noEmit` | 0 错误 |
| `node node_modules/typescript/bin/tsc -p app/tsconfig.json --noEmit` | 0 错误 |

> E2E 自带服务生命周期：`BUILD_OUT=.cache/ai-user-e2e-dist` 独立构建 + `PORT=18975` + 全新
> `.data/ai-user-e2e.db`，本地假 OpenAI 兼容模型只监听 127.0.0.1，服务端通过
> `AI_API_KEY/AI_API_URL/AI_MODEL` 指过去；低额度环境 `AI_USER_CHAT_DAILY=3`、`AI_USER_QUERY_DAILY=1`、
> `AI_USER_REPLY_DELAY_MS=80`、`AI_USER_MIN_GAP_MS=50`。全程不访问真实模型、不写演示库。

### 11.2 浏览器 E2E 覆盖（spec §8.2 的 10 条）

1. 林一登录 → 侧栏 `ai-user-conversation` 出现，且在「文件传输助手」上方（`y=160 < 218`）；点击进入 `ai-user-chat`；
2. 头部 `ai-user-badge` = 「AI」、`ai-user-quota` = 「今日聊天 0/3 · 查询 0/1」（动态读服务端额度，不写死 30/10）；
3. 欢迎卡 `ai-user-intro` + 13 个命令 chip 全部渲染；点「未读」chip 只把 `/未读` 填进输入框（未发送），
   「搜消息」chip 填入 `/搜索 ` 且光标在末尾；
4. 发送 `/未读` → 193ms 内收到 AI 回复「未读消息 · 苏晚：1 条（最新：下班一起吃饭吗？…）」（造未读数据），全程 0 次模型调用；
5. 发闲聊 → 收到假模型固定回复「收到啦，我在呢～」，闲聊恰好 1 次本地模型调用，头部聊天额度 1/3→2/3；
6. 苏晚（独立额度）发 `/搜索 小馆` → 命中本人聊天记录「[林一] 我：好呀，我想吃那家小馆。」，0 次模型调用，
   查询额度 1/1 且聊天额度同步 +1（每人额度独立）；
7. 林一聊天额度用满 3/3 后出现 `ai-user-limit-banner`（今日 AI 额度已用完，明天 0 点重置）、
   `ai-user-input-locked` + 输入框 / 发送按钮禁用，再发不产生新回复、服务端 used 保持 3/3；
8. AI 会话内没有 `ai-entry`（✦ 帮写）、没有 `menu-ai-auto-reply`、没有语音 / 视频通话按钮；
9. 桌面 1440×900 + 手机 390×844 截图共 8 张，手机端无横向溢出，全程 0 console error；
10. 独立端口 + 独立 SQLite：服务启动日志确认为 `.data/ai-user-e2e.db`，不写演示库。

截图：

- `shots/ai-user-01-entry.png` 侧栏入口（在文件传输助手上方）
- `shots/ai-user-02-welcome.png` 聊天页 + AI 角标 / 额度 / 常驻提示条 / 欢迎卡 + 13 chip
- `shots/ai-user-03-unread-reply.png` `/未读` 确定性回复（含苏晚未读数据）
- `shots/ai-user-04-chat-reply.png` 闲聊假模型回复 + 额度增加
- `shots/ai-user-05-limit.png` 额度用完提示条 + 输入区锁定
- `shots/ai-user-06-search.png` `/搜索 小馆` 命中本人聊天记录
- `shots/ai-user-07-mobile-entry.png` 手机端侧栏入口
- `shots/ai-user-08-mobile-chat.png` 手机端聊天页（角标 / 额度 / 欢迎卡 / chip）

### 11.3 已知限制与说明

1. E2E 用本地假模型，只验证「链路 + UI + 额度」正确性，不评估真实模型的文案质量；真实环境仍走
   `.data/ai.json` / `AI_API_KEY`（密钥只在服务端）。
2. E2E 用低额度 3/1 覆盖「额度耗尽」路径；默认 30/10、BYOK 翻倍、管理员不限量、按天重置只由
   `server/test/ai-user.test.ts` 覆盖（server 测试里注入时间验证 `dayKey` 变化）。
3. `bootstrap` 不返回 `aiUser` 字段（与 §5.2 括注略有出入）：为保持 bootstrap 无副作用，前端登录后单独拉
   `GET /api/ai/user/status`；功能与验收不受影响。
4. AI 会话内不提供群聊 / 通话 / 关系 / 举报 / 备注 / 多选等入口；服务端对「拉 AI 进群 / 邀请 AI 通话 /
   和 AI 绑定关系」固定 400（server test 覆盖），浏览器 E2E 覆盖前端入口不出现。
5. 额度按**服务器本地自然日**计算，跨时区用户看到的重置时间可能不是自己本地的 0 点；查询同时占 1 条聊天额度
   （与 §四表格一致，E2E 与 server test 都有断言）。

### 11.4 正式发布（生产盘，2026-11-12 11:09）

- 发布方式：`bash scripts/vps-push.sh`（东京 VPS `<YOUR_SERVER_IP>`：构建 → 上传 `dist/server/shared/package.json`
  → 重启 `paopao.service` → 公网版本校验；**不碰** `/srv/paopao/.data` 数据库 / 媒体 / 密钥）。
- 线上版本：`mwcyy6dv-zlqifw`（build `2026-11-12T03:09:02Z`），`https://paopao0515.com/api/version` 与本地构建一致。
- 重启自动迁移：`users.is_ai` 列由 `ensureColumn` 补齐，系统账号 `u_ai_assistant` 幂等播种成功，
  新表 `ai_user_usage` 就绪（VPS 上 `sqlite3` 实测）。
- 生产实测（真实 DeepSeek Key，`.data/ai.json` 已配置）：`GET /api/ai/user/status` → 200 / `available:true` /
  `quota 30·10`；`/时间` 确定性回复；闲聊真实模型回复 **1.8s**；侧栏 AI 行在文件传输助手上方、额度 `2/30`、
  通话 / AI 帮写入口不出现；手机 390×844 无横向溢出；0 console error。
- 生产截图：`shots/prod-ai-user-desktop.png`、`shots/prod-ai-user-mobile.png`。

### 11.5 BYOK 追加验收记录（2026-11-12）

对应契约 §六点五 / §6.5.5。在原有 AI 助手 E2E 环境上追加（独立端口 18975 + 全新库 + 本地假模型，
低额度 `AI_USER_CHAT_DAILY=3` / `AI_USER_QUERY_DAILY=1`、`AI_USER_BYOK_MULTIPLIER=2`），用陈默账号
（原有用例不消耗他的额度），全程不点「测试连接」、不访问外网 / 真实 Key。

| 步骤 | 覆盖 §6.5.5 | 断言要点 |
|---|---|---|
| 打开入口 | 1 | AI 会话头部 `ai-user-api-entry` 可见；空会话欢迎卡有 `ai-user-intro-api`（「接入自己的 API，额度翻倍」）；点击 → `ai-user-api-modal` 可见（等弹窗入场动画 ≥900ms），`ai-user-api-current` 含「平台默认额度」；`ai-user-api-test` 只断言存在、不点击 |
| Kimi 预设 | 1 | 点 `ai-user-api-provider-kimi` → `ai-user-api-base-url` = `https://api.moonshot.cn/v1`、`ai-user-api-model` = `moonshot-v1-8k`，两个输入框只读；只选预设不保存（服务端 `own.configured=false`） |
| 自定义保存 | 1 | 切 `ai-user-api-provider-custom` 后可编辑；填数字保留 IP `https://203.0.113.10/v1` + `mock-model` + 假 Key → `ai-user-api-save` → 弹窗关闭；服务端 `configured=true`、地址 / 模型正确、响应只有 Key 尾号（`sk-****6789`）不含明文 |
| 额度翻倍 | 1 | `ai-user-byok-chip` 出现（文案「自带 API」）；头部 `ai-user-quota` 变 `聊天 0/6 · 查询 0/2`（按 `CHAT_DAILY × BYOK_MULTIPLIER` 动态算，不写死 60/20）；`GET /api/ai/user/status` `byok=true`、limit 6/2 |
| BYOK 下查询 | 1 | `/未读` 仍走确定性查询（回复含「未读」、模型调用 2→2 不变），头部 `1/6 · 1/2`，服务端 used=1/1、remaining=5/1 |
| 重开 / 清除 | 1 | 重开弹窗 `ai-user-api-current` 含「你自己的 API」「Key 尾号」并回显地址 / 模型；点 `ai-user-api-clear` → 成功提示后关闭 → chip 消失、额度回到 `1/3 · 1/1`、`status.byok=false`、服务端配置已清 |
| 手机 | 1 | 390×844 能打开 BYOK 弹窗、无横向溢出（`shots/ai-user-byok-04-mobile-modal.png`） |

- 命令：`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs`
  → **115/115 项断言全过**（原 84 项全部保持 + BYOK 新增 31 项），exit 0，截图 12 张，0 pageerror / console error。
- 回归：`node --test server/test/*.test.ts` → **357/357**（ai-user 11/11，含 BYOK 服务端用例）；
  `node scripts/build.mjs` 与两个 `tsc --noEmit` → 0 错误。
- 截图：`shots/ai-user-byok-01-modal.png`（Kimi 预设自动填好 + 当前平台默认额度）、
  `shots/ai-user-byok-02-saved.png`（「自带 API」chip + 额度 0/6 · 0/2 + 欢迎卡「管理我接入的 API」）、
  `shots/ai-user-byok-03-cleared.png`（改用平台额度后 chip 消失、额度恢复）、
  `shots/ai-user-byok-04-mobile-modal.png`（手机弹窗）。
- 说明：E2E 保存用数字保留 IP（服务端 `validateEndpoint` 对数字 IP 只本地校验、不做 DNS），Kimi 预设
  只断言自动填好、不保存，避免测试环境 DNS 抖动导致 flaky；全程不触碰真实模型 / 真实 Key / 生产环境。

### 11.6 BYOK 正式发布（生产盘，2026-11-12 11:38）

- 发布方式：`bash scripts/vps-push.sh`（东京 VPS，只覆盖代码，不碰 `.data`）。
- 线上版本：`mwd00aer-lv8e1l`（build `2026-11-12T03:38:41Z`），`/api/version` 与本地构建一致；`paopao.service` active。
- 生产 API 可回滚实测（演示账号林一，全程 < 5 秒，测完已清空）：
  - 接入前：`byok=false`、`chat 30 / query 10`；
  - `PUT /api/ai/config {baseUrl:"https://203.0.113.10/v1", model:"mock-model", apiKey:"sk-prod-verify-…"}` → 200，
    `byok=true`、`chat 60 / query 20`（额度倍率线上生效）；
  - `DELETE /api/ai/config` → 200，`byok=false`、恢复 `chat 30 / query 10`（无残留配置）。
- 生产浏览器实测：AI 助手聊天页出现 `ai-user-api-entry`，弹窗 `ai-user-api-modal` 当前来源「平台默认额度」，
  DeepSeek/OpenAI/Kimi/自定义四个预设与保存按钮齐全；手机 390×844 正常、无横向溢出、0 console error。
- 生产截图：`shots/prod-ai-user-byok-modal.png`、`shots/prod-ai-user-byok-mobile.png`。

### 11.7 本地小模型追加验收记录（2026-11-12）

对应契约 §六点六 / §6.6.4。在 AI 助手 E2E 环境上追加（独立端口 18975 + 全新库 + 服务端本地假模型 +
Playwright 路由拦截本机 Ollama），**不安装真实 Ollama、不访问真实外网 / 生产环境**；陈默账号在云 BYOK
验收用完后接着做，额度 / 配置均动态断言。

| 步骤 | 覆盖 §6.6.4 | 断言要点 |
|---|---|---|
| 弹窗 Tab | 2 | 打开 `ai-user-api-modal` 默认停在「云 API」Tab（原云 BYOK 流程不受影响）；切 `ai-user-api-tab-local` 后本地 Tab 出现 Ollama / LM Studio / llama.cpp 预设 + 地址 / 模型 / 可选 Key + 检测 / 保存 |
| Ollama 预设 | 2 | 点 `ai-user-api-local-preset-ollama` → `ai-user-api-local-endpoint` = `http://127.0.0.1:11434/v1`、`ai-user-api-local-model` = `qwen2.5:3b` |
| 检测连接 | 2 | 点 `ai-user-api-local-detect` → 浏览器 GET `{base}/models`（Playwright route 拦截，返回 qwen2.5:3b / llama3:8b）→ `ai-user-api-local-status` 显示「连接成功：发现 2 个模型」 |
| 保存 / 额度 | 2 | 点 `ai-user-api-local-save` → 弹窗关闭、`ai-user-byok-chip` 文案「本地模型」；头部额度按 `AI_USER_BYOK_MULTIPLIER` 翻倍（`3×2` / `1×2` → 6/2）；`status.local={enabled:true,model:"qwen2.5:3b"}`、`byok=true`；服务端只存 enabled+model（不含本地地址 / Key），地址只在浏览器 localStorage（`paopao-local-model`） |
| 本地推理 | 2 | 发「你好呀」→ 服务端 WS 派发 `ai-user:local-request` → 页面拦截到 `POST /v1/chat/completions`（1 次）→ 请求体 `model=qwen2.5:3b`、`messages` 含 system + user 且含「你好呀」→ 本地固定文本「收到，这是本地小模型的回答。」落成 AI 气泡；服务端假模型调用数不变（没有回落）；聊天额度 +1 |
| 停用 | 2 | 重开弹窗 → 本地 Tab → `ai-user-api-local-clear` → 提示「已停用本地小模型」→ chip 消失、额度恢复 3/1、`status.local.enabled=false` / `byok=false`、本机 localStorage 配置已清 |
| 手机 | 2 | 390×844 能打开弹窗、切本地 Tab、无横向溢出（`shots/ai-user-local-05-mobile.png`） |

- **CORS / 浏览器限制**（§6.6.3 已写进弹窗说明）：本地服务需要允许跨域——Ollama 用
  `OLLAMA_ORIGINS=* ollama serve`（生产换成泡泡实际域名更安全）、LM Studio 在 Developer → Local Server
  打开 CORS、llama.cpp 加 `--cors`；Safari 可能拦截 https 页面访问 http 本地服务（E2E 用 Chromium，
  页面与服务同为 127.0.0.1 回环，无 mixed content 问题）。
- 命令：`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs`
  → **142/142 项断言全过**（原 115 项全部保持 + 本地小模型新增 27 项），exit 0，截图 17 张，
  0 pageerror / console error。
- 回归：`node --test server/test/ai-user.test.ts` → **15/15**（新增本地模式启用 / 停用 / status 倍率 /
  WS 派发 + local-reply 落库 / 重复 requestId 409 / 超时回落与固定提示）；
  `node --test server/test/*.test.ts` 全量 → **373/373**；`node scripts/build.mjs` 与两个
  `tsc --noEmit` → 0 错误。
- 截图：`shots/ai-user-local-01-tab.png`（本地 Tab + Ollama 预设自动填好）、
  `shots/ai-user-local-02-detected.png`（检测连接成功、列出 2 个模型）、
  `shots/ai-user-local-03-saved.png`（「本地模型」chip + 额度 6/2）、
  `shots/ai-user-local-04-reply.png`（「你好呀」→ 本地模型回复气泡 + 额度扣减）、
  `shots/ai-user-local-05-mobile.png`（手机本地 Tab 无横向溢出）。
- 说明：Playwright `page.route("http://127.0.0.1:11434/v1/**")` 模拟 Ollama，覆盖 CORS 头
  （含 OPTIONS 预检与 private-network 兜底）、`GET /models`、`POST /chat/completions`（记录请求体）；
  真实本地模型 / 生产只读 + 可回滚验证由 Lead 做。

### 11.8 本地小模型正式发布（生产盘，2026-11-12 12:08）

- 发布方式：`bash scripts/vps-push.sh`（东京 VPS，只覆盖代码，不碰 `.data`）。
- 线上版本：`mwd11r92-zikibb`（build `2026-11-12T04:07:51Z`），`/api/version` 与本地构建一致；`paopao.service` active。
- 生产 API 可回滚实测（演示账号林一，测完已停用）：
  - 接入前：`local={enabled:false}`、`byok=false`、`chat 30 / query 10`；
  - `PUT /api/ai/user/local-mode {enabled:true, model:"qwen2.5:3b"}` → 200；`status.local.enabled=true`、`byok=true`、`chat 60 / query 20`；
  - `PUT {enabled:false}` → 200；`byok=false`、恢复 `30/10`（服务端只留 enabled+model，地址/Key 从未上传）。
- 生产浏览器实测（Playwright 在 https 页面上拦截 `http://127.0.0.1:11434/v1/**` 模拟本机 Ollama，**不需要真装模型**）：
  - 打开 AI 助手 → 弹窗本地 Tab → Ollama 预设自动填 `http://127.0.0.1:11434/v1` / `qwen2.5:3b` →
    检测连接「发现 2 个模型」→ 保存 → 头部 chip「本地模型」、额度 `x/60 · y/20`；
  - 发「你好呀，本地小模型」→ 服务端 WS 派发 → 浏览器直连本地服务（拦截到 POST `/chat/completions`，
    body 含 model + system/上下文 messages）→ 回复「你好，我是你电脑上的本地小模型。」落成 AI 气泡，额度 +1；
  - 停用 → chip 消失、额度回 `30/10`、localStorage 已清；0 console error（说明 Chrome 系浏览器允许
    https 页面访问 `http://127.0.0.1` 本地服务；Safari 限制已写入 OPERATIONS）。
- 生产截图：`shots/prod-ai-user-local-modal.png`、`shots/prod-ai-user-local-reply.png`。

### 11.9 Markdown 排版追加验收记录（2026-11-12）

对应契约 §6.7 / §6.7.3。在原有 E2E 环境上追加（独立端口 18975 + 全新库 + 本地假模型）：闲聊 / 本地 Ollama /
`/未读` 查询回复都改成确定性 Markdown；XSS 文本用触发词让假模型单独返回。全程不访问真实外网 / 真实模型。

| 步骤 | 覆盖 §6.7.3 | 断言要点 |
|---|---|---|
| 闲聊 Markdown | 2 | 假模型返回 `**收到啦**` + 列表 + 引用 + ```js 代码块 + 表格 + 官网 / wiki 链接；AI 气泡内有 `[data-testid="ai-markdown"]`，含 `strong`、`ul > li`（≥2）、`blockquote`、`pre > code`、`table`、`a[href="https://paopao0515.com"]`（rel 含 noopener）；textContent 不再出现 `**` |
| 链接括号（task-14 修复） | 2 | `[wiki](https://en.wikipedia.org/wiki/Foo_(bar))` → href 完整为 `https://en.wikipedia.org/wiki/Foo_(bar)`、标签只剩 `wiki`、不残留 `)` |
| 查询 Markdown | 2 | `/未读` 确定性回复（服务端 `formatAiUserQueryReply`）渲染出 `ai-markdown` + `strong`（标题）+ `li`（列表），且不调模型 |
| XSS 安全 | 2 | 触发词让假模型返回 `<script>window.__xss=1</script>`、`<img onerror>`、`[x](javascript:alert(1))` → `window.__xss` undefined、无 `<script>` / `<img>` 元素、无 `javascript:` href；危险链接渲染成纯文本 `x`、无残留 `)`、无 console error |
| 普通会话纯文本 | 2 | 苏晚 ↔ 林一普通会话消息气泡**没有** `ai-markdown`，仍是 `span.message-text` 纯文本 |
| 手机 | 2 | 390×844 Markdown 闲聊：`pre > code` + `table` 正常渲染、页面无横向溢出（代码块 / 表格不撑破气泡） |

- 命令：`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs`
  → **172/172 项断言全过**（原 142 项全部保持 + Markdown / XSS 新增 30 项），exit 0，截图 20 张，
  0 pageerror / console error。
- 回归：`node --test server/test/ai-user.test.ts` → **17/17**（含 `formatAiUserQueryReply` 标题加粗 /
  `- ` 列表 / 空结果段落 / 1800 字截断单测）；`node --test server/test/*.test.ts` → **391/391**；
  `node scripts/build.mjs` 与两个 `tsc --noEmit` → 0 错误。
- 截图：`shots/ai-user-md-01-chat.png`（桌面 Markdown 闲聊：加粗 / 列表 / 引用 / 代码块 / 表格 /
  官网 + wiki 链接）、`shots/ai-user-md-02-query.png`（`/未读` 查询回复 Markdown：**标题** + 列表）、
  `shots/ai-user-md-03-mobile.png`（390 手机：代码块 / 表格不撑破）。
- 安全说明：渲染全程**不用 `dangerouslySetInnerHTML`、不引入 markdown 依赖**；HTML 标签一律当纯文本转义；
  只给 http(s)/mailto 生成 `a`（`target=_blank` + `rel="noopener noreferrer"`），`javascript:` / `data:` 只显示
  标签文字；图片语法不加载远程图；长表格 / 代码块横向滚动不撑破气泡。复制 / 转发 / 搜索仍使用原始 Markdown
  文本（存储与行为不变）。
- 说明：服务端假 OpenAI mock 与本地 Ollama 拦截两处假模型文本都改成确定性 Markdown，XSS 文本由触发词单独返回；
  真实模型 / 生产人工验证由 Lead 做。

### 11.10 Markdown 排版正式发布（生产盘，2026-11-12 12:46）

- 发布方式：`bash scripts/vps-push.sh`（东京 VPS，只覆盖代码，不碰 `.data`）。
- 线上版本：`mwd2eie7-t2paz0`（build `2026-11-12T04:44Z` 附近），`/api/version` 与本地构建一致；`paopao.service` active。
- 发布前验证：全量 server 测试 **391/391**、E2E **172/172**（30 项 Markdown/XSS 新增）、build + 双 tsc 0 错误。
- 生产真实模型实测（演示账号林一，DeepSeek）：
  - 发「用 Markdown 给我列 3 条早睡的好处，要有一个加粗小结和一个行内代码示例」→ **2.3s** 回复，
    气泡内 `[data-testid="ai-markdown"]` 渲染出 **3 条列表 + 4 处加粗 + 1 个行内代码**，textContent 无 `**` 残留；
  - `/未读` 确定性查询回复也渲染为 Markdown（`**未读消息**`；当天无未读时是段落说明）；
  - 全程 0 console error，额度正常扣减（5/30、2/10）。
- 生产截图：`shots/prod-ai-user-markdown.png`。
- 安全：Markdown 渲染为自研安全子集（无 `dangerouslySetInnerHTML`、无第三方依赖；HTML/`<script>` 只显示原文，
  `javascript:`/`data:` 不生成链接，远程图片不加载）；E2E 有专项 XSS 断言（`window.__xss` undefined、无危险 href）。

### 11.11 像真人聊天风格追加验收记录（2026-11-13）

对应契约 §六点八 / §6.8.4。在原有 E2E 环境上追加（独立端口 18975 + 全新库 + 本地假模型）：假模型读取
请求里最后一条 user 消息——明确要 Markdown / 列表 / 步骤 / 清单 / 代码时才回 Markdown，日常闲聊回
1~2 句纯文本短句；XSS 文本由触发词单独返回。全过程不访问真实外网 / 真实模型。

| 步骤 | 覆盖 §6.8.4 | 断言要点 |
|---|---|---|
| 闲聊默认纯文本 | 2 | 发「今天有点累，陪我聊两句吧」→ 回复「今天有点累就早点歇着吧」（1~2 句、无书面标点）；AI 气泡仍走 `ai-markdown` 安全容器但内部无 `strong` / `ul` / `pre` / `table`，textContent 无 `**` / 反引号 |
| 云端 style prompt | 2 | mock 记录请求体：system content 含「说话方式」「不要用 Markdown 装饰」「破折号」「平时聊天的习惯」，且含 `buildAiUserStyleProfile` 生成的「采样 N 条本人消息」+ 示例；request 的 lastUserMessage 对应当前闲聊 |
| 本地 style prompt | 2 | 本地 Ollama 拦截到的 `POST /chat/completions` body：`messages[0].role="system"` 且 content 同样含「说话方式」「平时聊天的习惯」「不要用 Markdown 装饰」「破折号」（云端与本地共用同一份动态 prompt） |
| 查询纯文本 | 2 | `/未读` 确定性回复：`ai-markdown` 容器内纯文本；无 `**` / `- ` / 反引号；无 `；` `、` `——` `（）` `《》` `……` 等禁标点；标题单独一行（「未读消息」）、条目一条一行、无 `·` 前缀、每行结尾无句号；不调模型；`strong` / `li` 数量为 0 |
| Markdown 能力保留 | 2 | 用户明确说「用 Markdown 列 3 条建议」→ mock `markdownRequested=true` 返回 Markdown → 仍渲染 `strong` / `ul > li`（≥2）/ `blockquote` / `pre > code` / `table` / 官网链接（rel 含 noopener）/ `Foo_(bar)` 括号链接 href 完整无残留 `)`；截图 `style-03-markdown.png` |
| XSS 安全保持 | 2 | 触发词返回 `<script>` / `<img onerror>` / `[x](javascript:alert(1))` → `window.__xss` undefined、无 `<script>` / `<img>`、无危险 href、危险链接纯文本 `x` 无残留 `)`、0 console error |
| 普通会话纯文本 | 2 | 苏晚 ↔ 林一普通会话气泡无 `ai-markdown`，仍 `span.message-text` 纯文本 |
| 手机 | — | 390×844 明确要求 Markdown 时 `pre > code` / `table` 渲染、页面无横向溢出（`ai-user-md-03-mobile.png` 保留） |

- 查询格式化的行尾句号修复（task-18，修复于 12:11）：`cleanHumanPunctuation` 把括号 / 引号 / 书名号换成
  空格并合并空白后**先 trim 再去行尾 `。`**，避免「12:00 服务器本地时间。」「…我订好位置了。」残留；
  纯函数复验 `/未读`「（最新：…。）」、说明句「。」、`/时间`「12:00（服务器本地时间）。」、`/帮助`
  「例如「/未读」…」均无行尾句号 / 空格，且括号替换为空格后不再粘连（`12:00 服务器本地时间`）。
- 命令：`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai-user.mjs`
  → **186/186 项断言全过**（原 172 项全部保持 + 真人化风格新增 / 改造净 +14），exit 0，截图 21 张，
  0 pageerror / console error。
- 回归：`node --test server/test/ai-user.test.ts` → **23/23**（含 `buildAiUserStyleProfile` 4 组、
  动态 prompt 云端 / 本地一致、`formatAiUserQueryReply` 禁标点 / 行尾句号 / 标题条目分行、历史 AI 回复去
  Markdown）；`node --test --test-timeout=120000 --test-force-exit server/test/*.test.ts` → **599/599**；
  `node scripts/build.mjs` 与两个 `tsc --noEmit` → 0 错误。
- 截图：`shots/ai-user-style-01-casual.png`（桌面默认闲聊纯文本短句）、
  `shots/ai-user-style-02-query.png`（`/未读` 纯文本查询排版）、
  `shots/ai-user-style-03-markdown.png`（明确要求 Markdown 仍渲染加粗 / 列表 / 表格）。
- 说明：§11.10 记录的「查询回复也渲染为 Markdown」已被本次 §6.8.3 取代——查询统一纯文本口语排版；
  Markdown 渲染能力保留且仅在用户明确要求清单 / 步骤 / 代码时使用。真实模型 / 生产人工验证由 Lead 做。

### 11.12 像真人聊天风格正式发布（生产盘，2026-11-13）

- 发布方式：`bash scripts/vps-push.sh`（东京 VPS，只覆盖代码，不碰 `.data`）。
- 发布版本（同一天两版）：
  1. `mweh6rln-lxdcn1`（12:27）：动态风格 prompt + 用户风格 profile + 查询结果纯文本口语化 +
     历史 AI 回复去 Markdown + task-18 行尾句号修复；
  2. `mwehdljv-1qgps1`（12:44）：AI 助手全部**固定文案**去掉书面标点（无模型引导 / 本地失败提示 /
     非文本提示 / 额度提示 / 隐私与写操作拒绝 / 超长提示），统一逗号+句号/问号。
  线上 `/api/version` 均与本地构建一致，`paopao.service` active。
- 发布前验证：ai-user **23/23**、全量 server **599/599**（普通跑会被并行会话新增的长用例拖住，
  建议 `--test-timeout=120000 --test-force-exit`）、E2E **186/186**（21 张截图，含风格 prompt / 纯文本 /
  Markdown 保留 / XSS）、build + 双 tsc 0 错误。
- 生产验证（当前线上为 BYOK-only：平台默认 AI Key 已被另一个会话关闭，未接模型的用户会收到固定引导）：
  - **真实模型风格实测**（本机实例 + 真实 DeepSeek Key）：「今天有点累，不太想动」→「那就歇着吧，别硬撑」
    （9 字）；「在吗」→「在呢，咋啦」（5 字）；无破折号 / 分号 / 顿号 / 括号 / 引号 / 省略号，无 Markdown 装饰；
    明确说「用 Markdown 列表给我 3 条放松建议」时才输出列表（renders strong/li）；
  - **生产 prompt 下发实测**：启用本地小模型后，生产服务端派发给浏览器的 `messages[0].content`
    含「说话方式」「不要用 Markdown 装饰」「破折号」「平时聊天的习惯」+ profile
    （采样 68 条本人消息：平均 9 字、中位 4 字、84% 句末不写标点），回复为纯文本无格式装饰；
  - **生产固定文案实测**：无模型引导已无 `「」（）` 等书面标点，纯文本短句；
  - `/未读` 生产确定性回复为纯文本（标题一行 + 条目一行，无 `**`/`- `/禁标点/行尾句号）。
- 截图：`shots/lead-real-style-casual.png`（真实模型短句风格）、`shots/lead-real-style-markdown.png`
  （明确要求时 Markdown 仍渲染）、`shots/prod-ai-user-style-guide.png`（生产清洗后的固定引导）、
  `shots/prod-ai-user-style-query.png`（生产 `/未读` 纯文本）、`shots/prod-ai-user-style-local-prompt.png`
  （生产本地模型派发场景）、`shots/ai-user-style-01/02/03-*.png`（E2E：闲聊 / 查询 / Markdown）。
- 说明：风格质量最终取决于模型；服务端保证「风格要求 + 本人习惯 profile」下发、默认回复走纯文本、
  Markdown 只在用户明确要求时使用（渲染能力保留）。生产 console 里另一个会话的
  `/api/coins/ai-assistant-usage` 返回 400 与本次风格改动无关。
