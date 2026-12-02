# 朋友圈评论 · 直接回复

状态：**已实现（2026-11-11）**。朋友圈评论区现在可以像微信一样「回复某一条评论」：
点某条评论旁的「回复」，输入框变成「回复 苏晚：」，发出去后评论显示成「我 回复 苏晚：内容」；
被回复的人会实时收到「林一 回复了你的评论」的提示。

代码位置：服务端 `server/src/db.ts`（`moment_comments.reply_to_comment_id` / `reply_to_user_id`、
`hydrateMoments`、`addMomentComment`、`deleteMomentComment`）、`server/src/http.ts`
（`POST /api/moments/:id/comments` 读取 `replyToCommentId`）、`server/src/types.ts`；
客户端 `app/src/types.ts`、`app/src/api.ts`、`app/src/components/MomentCard.tsx`（回复按钮 / 回复条 /
「A 回复 B」渲染）、`app/src/components/MomentsView.tsx`、`app/src/App.tsx`（提交、实时提示）、
`app/src/moments.css`。
测试：`server/test/moment-comment-reply.test.ts`、`scripts/test-moment-comment-reply.mjs`。

## 1. 目标

- 评论旁边多一个「回复」按钮，点它就是回复这一条，不用在输入框里手动写「@某某」。
- 回复显示成「A 回复 B：内容」，一眼能看出谁在回谁，和微信朋友圈一致。
- 被回复的人会实时收到「某某 回复了你的评论」的提示，动态作者照旧收到评论提醒。
- 可以反悔：点回复后输入框上方出现「回复 苏晚 ×」，点 × 就变回普通评论，打好的字不丢。
- 回复只做一层：所有回复平铺在评论区、按时间排序，不做楼中楼嵌套，也不额外发站内通知。

## 2. 行为

| 场景 | 行为 |
|---|---|
| 点某条评论的「回复」 | 打开该动态的评论输入框并聚焦；输入框上方出现「回复 {名字} ×」标签；输入框占位符变成「回复 {名字}：」 |
| 再点另一条评论的「回复」 | 直接切换到新的回复对象，已经输入的文字保留 |
| 点评论正文（鼠标/触屏） | 等同于点这一行的「回复」；正在拖选文字复制时不触发 |
| 发送 | 请求带 `replyToCommentId`；成功后关闭输入框、清空草稿和回复对象 |
| 评论展示 | `A 回复 B：内容`（名字加粗，「回复」两个字浅色）；普通评论仍然是 `A：内容` |
| 自己 | 名字显示成「我」，例如「我 回复 苏晚：好呀」 |
| 取消回复 | 点输入框上方标签的 ×，或按 `Esc`，回到普通评论（`Esc` 同时收起输入框，和原来一致） |
| 点顶部「评论」按钮 | 打开/收起普通评论输入框；打开时清掉上一次的回复对象 |
| 被回复的人 | 实时 toast「{评论者} 回复了你的评论」；不是动态作者也能收到（只要能看见这条动态） |
| 动态作者 | 别人普通评论自己的动态 → 仍是「{评论者} 评论了你的动态」；别人回复了自己的评论 → 提示「回复了你的评论」 |
| 回复自己 | 允许；显示「我 回复 我：内容」，不特殊处理 |
| 被回复的那条评论被删除 | 回复不跟着删；因为服务端存了被回复人的 id，展示仍保留「回复 B：」，直到 B 注销账号 |
| 回复的评论不存在 / 不属于这条动态 | 400「回复的评论不存在或已删除」，输入框和草稿保留，方便重试 |
| 手机（hover: none） | 「回复」按钮和举报 / 删除一样常驻半透明，390px 不横向溢出 |

回复与普通评论共用同一套权限、长度（200 字）、敏感词审核、频率限制（30 次/分钟）、
WebSocket 广播范围；能看见动态的人才能回复，非好友 / 不在可见名单 / 被拉黑仍然 403。

## 3. 数据

```sql
moment_comments(
  id, moment_id, author_id, content, created_at,
  reply_to_comment_id TEXT,   -- 被回复的评论 id；普通评论为 NULL
  reply_to_user_id   TEXT     -- 被回复的人 id（快照，名称实时取 users，备注也生效）
)
```

- 老库由 `ensureColumn` 自动补两列，默认 NULL；不写迁移脚本，已有评论不受影响。
- 新库的 `CREATE TABLE IF NOT EXISTS moment_comments` 也带上这两列。
- **不加外键**：被回复的评论被删除时回复要保留（展示退化成还有名字的「回复 B」），
  所以 `reply_to_comment_id` 允许指向已删除的评论；被回复人注销账号时
  回复仍保留，只是 `reply_to_user_id` 查不到用户，展示退化成普通评论。
- 展示时用 `reply_to_user_id` 实时 join `users` 取名字（好友备注、改名都会生效），
  不存名字快照。

## 4. 接口

`POST /api/moments/:momentId/comments`

```json
{ "content": "好呀，周六见", "replyToCommentId": "mcmt_xxx" }
```

- `replyToCommentId` 可选；不传 / 传空串 = 普通评论。
- 传了就必须是**这条动态下**的评论，否则 400「回复的评论不存在或已删除」。
- 响应结构不变，`comment` 多一个可选 `replyTo`：

```json
{
  "moment": { "comments": [] },
  "comment": {
    "id": "mcmt_yyy",
    "author": { "id": "u_lin", "name": "林一" },
    "content": "好呀，周六见",
    "createdAt": 1794390000000,
    "replyTo": {
      "commentId": "mcmt_xxx",
      "author": { "id": "u_su", "name": "苏晚" }
    }
  }
}
```

- `GET /api/moments`、`GET /api/users/:id/moments`、审核中心里每条评论同样带 `replyTo`。
- `DELETE /api/moments/:momentId/comments/:commentId` 的响应仍只有 `{ moment }`；实时广播
  `moment:updated`（`reason: "comment_deleted"`）里的 `comment` 同样带 `replyTo`。
- WebSocket `moment:updated`（`reason: "comment"`）里的 `comment.replyTo` 用于客户端判断
  「是不是回复了我」。

### 类型（`server/src/types.ts` 与 `app/src/types.ts` 保持一致）

```ts
export type MomentCommentReplyTarget = {
  commentId: string;
  author: User;
};

export type MomentComment = {
  id: string;
  author: User;
  content: string;
  createdAt: number;
  /** 回复某条评论时的目标；普通评论没有这个字段。 */
  replyTo?: MomentCommentReplyTarget;
};
```

### 函数签名

```ts
// server/src/db.ts
export function addMomentComment(
  db: DB,
  momentId: string,
  userId: string,
  rawContent: string,
  replyToCommentId?: string | null,
): { moment: Moment; comment: MomentComment };

// app/src/api.ts
export function addMomentComment(
  momentId: string,
  content: string,
  replyToCommentId?: string,
): Promise<{ moment: Moment; comment: MomentComment }>;

// app/src/components/MomentCard.tsx + MomentsView.tsx
onComment: (moment: Moment, content: string, replyToCommentId?: string) => Promise<boolean>;

// app/src/App.tsx
const commentMoment = async (
  moment: Moment,
  content: string,
  replyToCommentId?: string,
): Promise<boolean>
```

`hydrateMoments` 里评论的作者仍然走 `u.* join users`；回复对象单独按
`reply_to_user_id` 批量查 `users` 再 `toUser`（套用备注），没有用户就省略 `replyTo`。

## 5. 客户端交互与样式

`MomentCard` 新增 `replyTo: MomentComment | null` 状态：

- 评论行在举报 / 删除按钮旁边加一个文字按钮 `.moment-comment-reply`（「回复」），
  `aria-label="回复 {名字} 的评论"`；名字用「我」替代自己。
- 点正文 `.moment-comment-text` 也触发同一个 `startReply(comment)`；先判断
  `window.getSelection()?.toString().trim()`，有选中文字（复制）就不触发。
- 输入框上方 `.moment-comment-replying`：

```html
<div class="moment-comment-replying">
  <span>回复 <b>苏晚</b></span>
  <button class="moment-comment-reply-cancel" aria-label="取消回复"><Icon name="close" /></button>
</div>
```

- 占位符：`replyTo ? `回复 ${名字}：` : `评论 ${isMine ? "这条动态" : moment.author.name}…``。
- 评论渲染（`.moment-comment-text` 内部结构，保留原来的 `<b>` + `.moment-comment-sep`）：

```html
<b>我</b>
<span class="moment-comment-reply-label"> 回复 </span><b>苏晚</b>
<span class="moment-comment-sep">：</span>
好呀，周六见
```

- 正在回复的那一行加 `.moment-comment.replying`（浅蓝底），其它行不受影响。
- 发送中禁用发送按钮（沿用现有 `sending`）；`onComment` 返回 false 时保留草稿和回复对象。
- 如果被回复的评论从 `moment.comments` 里消失（别人删了），清掉回复对象但保留草稿
  （`useEffect` 监听 `moment.comments` / `replyTo`）。

样式（`app/src/moments.css`）：

- `.moment-comment-reply` 与现有 `.moment-comment-delete` / `.moment-comment-report` 同一套：
  20px 高、`--r-xs`、默认 `opacity: 0`，`.moment-comment:hover` / `:focus-visible` 时显示，
  `@media (hover: none)` 下 `opacity: 0.55`；hover 时 `--blue` + `--blue-soft`。
- `.moment-comment-reply-label`：`color: var(--muted-2)`，不加粗。
- `.moment-comment.replying`：`background: var(--blue-soft)`，圆角 `--r-xs`，负外边距不影响对齐。
- `.moment-comment-replying`：在 `.moment-comment-form` 上方一行，浅蓝底 chip、12px 字，
  × 按钮 18px；输入框与它整体仍包在 `.moment-comment-form` 里（`flex-wrap: wrap`），
  保证现有 `.moment-comment-form input` 选择器继续有效。

## 6. 实时与提示

`App.tsx` 的 `moment:updated` 处理：

```ts
const comment = event.comment as MomentComment | undefined;
const mineAsAuthor = moment.author.id === meId;
const repliesToMe = comment?.replyTo?.author.id === meId;
if (actor && actor.id !== meId) {
  if (reason === "like" && mineAsAuthor) showToast(`${actor.name} 赞了你的动态`);
  else if (reason === "comment") {
    if (repliesToMe) showToast(`${actor.name} 回复了你的评论`);
    else if (mineAsAuthor) showToast(`${actor.name} 评论了你的动态`);
  }
}
```

- 别人的动态下回复我的评论，也会弹提示（原逻辑只看动态作者）。
- 自己的多端操作（actor 是自己）不弹。
- 回复对象是动态作者本人时只弹一条，不重复。

## 7. 边界与不做

- 不做楼中楼 / 折叠回复列表：所有回复按时间平铺，和微信一致。
- 不做「只让作者看到」的私密回复、不做 @ 任意好友、不做表情回复。
- 不新增提醒中心条目、不推送 Web Push、不发聊天系统消息。
- 回复不会改变点赞、未读数、可见范围、审核（先审后发）逻辑；动态审核中仍不能评论/回复。
- 删除评论的权限不变：评论作者删自己的，动态作者删自己动态下任何一条；
  删掉被回复的评论不会级联删除回复。

## 8. 改动文件

- `server/src/db.ts`：`CREATE TABLE moment_comments` 两列、`ensureColumn` 迁移、
  `hydrateMoments` 回复对象批量查询、`addMomentComment` 校验与写入、`deleteMomentComment` 返回 `replyTo`。
- `server/src/http.ts`：评论接口读取 `replyToCommentId`。
- `server/src/types.ts` / `app/src/types.ts`：`MomentCommentReplyTarget`、`MomentComment.replyTo`。
- `app/src/api.ts`：`addMomentComment` 第三个参数。
- `app/src/components/MomentCard.tsx`：回复按钮、回复条、占位符、「A 回复 B」渲染、状态清理。
- `app/src/components/MomentsView.tsx`：`onComment` 类型透传。
- `app/src/App.tsx`：`commentMoment` 透传、`moment:updated` 回复提示。
- `app/src/moments.css`：回复按钮 / 回复条 / 回复行 / 高亮样式。
- `MOMENTS_SPEC.md`、`APP_README.md`：评论回复说明与测试清单。

## 9. 测试

服务端（`server/test/moment-comment-reply.test.ts`）：

- 普通评论没有 `replyTo`；
- 回复后 `replyTo.commentId` / `replyTo.author.id` 正确，重新拉 feed 仍然在；
- 回复另一条动态下的评论 → 400；回复不存在的评论 → 400；`replyToCommentId: ""` 当普通评论；
- 看不到动态的人回复 → 403；
- 删除被回复的评论后，回复还在且仍带 `replyTo`（展示不崩）；
- 评论作者可以删自己的评论、动态作者可以删别人的评论（原有权限不回归）；
- WebSocket `moment:updated` 的 `comment.replyTo` 正确；
- 回复内容同样走长度 / 空内容校验。

浏览器（`scripts/test-moment-comment-reply.mjs`，需要先启动服务）：

```bash
# 另开一个终端（独立库，避免污染演示库）
PORT=18900 DB_PATH=.data/comment-reply-test.db node server/src/index.ts

PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18900 node scripts/test-moment-comment-reply.mjs
```

覆盖：林一在苏晚的动态下回复苏晚的评论 → 显示「我 回复 苏晚：…」；苏晚实时收到
「林一 回复了你的评论」toast 并看到回复；取消回复后发送普通评论；回复自己的评论；
删除被回复评论后回复仍显示；手机 390px 回复按钮可点、不横向溢出；全程无 `pageerror` /
`console.error`；产出 `shots/moment-reply-*.png`。

## 10. 验证

- `node --test server/test/moment-comment-reply.test.ts`：7 / 7 通过；
- `node --test server/test/*.test.ts`：全量 335 / 335 通过（含原有朋友圈三套回归）；
- `node scripts/build.mjs` + server / app 两侧 `tsc --noEmit` 均通过；
- `scripts/test-moment-comment-reply.mjs`：0 失败、0 `pageerror` / `console.error`，
  产出 `shots/moment-reply-01…07.png`；
- 原有 `scripts/test-moments.mjs` 跑通（发布 / 红点 / 点赞评论 / 删除 / 手机端）；
- 2026-11-11 18:15 已发布到线上 `http://127.0.0.1:8787`（`https://paopao0515.com`，
  构建 `mwbyqalm-t7beoa`）：老库自动补列成功；线上接口冒烟（回复 → `replyTo` 正确、
  对方视角名称正确、删除回复成功）与 UI 冒烟（回复标签 / 占位符 / 取消）均通过
  （`shots/moment-reply-08-live.png`）；提醒中心已发布 v0.9.30 公告「朋友圈评论可以直接回复了」。
