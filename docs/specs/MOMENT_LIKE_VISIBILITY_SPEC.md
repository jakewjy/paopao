# 朋友圈点赞 · 共同好友可见

状态：**已实现（2026-11-12）**。朋友圈的点赞名单不再对所有人一样：普通用户只能看到自己和
「与自己互为好友（有单聊会话且双方未拉黑，`listFriendIds`）的人」的点赞，非好友点的赞不展示、
也不显示「还有 N 人赞过」；作者看自己的动态、管理员看任何动态仍然能看到全量点赞。

代码位置：服务端 `server/src/db.ts`（`hydrateMoments`、`filterMomentLikesForViewer`、
`getMomentBroadcastSnapshot`）、`server/src/realtime.ts`（`broadcastMomentUpdated`）、
`server/src/http.ts`（点赞 / 评论 / 删除评论的调用点改传 `momentId`）、`server/src/types.ts`；
客户端 `app/src/types.ts`（`Moment.likedBy` 注释，交互无需改动）。
测试：`server/test/moment-like-visibility.test.ts`、`scripts/test-moment-like-visibility.mjs`。

## 1. 需求原话

> 「点赞只能看到朋友圈里互相有朋友的人的点赞。」

## 2. 目标

- 普通用户在朋友圈任何入口（好友动态、全站广场、个人朋友圈、单条详情）看到的点赞名单，
  只包含**自己**和**与自己互为好友**的人；不是好友的点赞不出现。
- 被隐藏的点赞不留任何痕迹：不显示「还有 N 人赞过」、不显示人数占位，
  也不在接口里返回被隐藏用户的任何信息。
- 作者看自己的动态、管理员看任何动态仍然能看到全量点赞（作者知情 / 审核需要）。
- 自己点的赞永远在返回的 `likedBy` 里，客户端继续用
  `likedBy.some(user => user.id === me.id)` 判断是否已赞，这个契约不变。
- 实时事件 `moment:updated` 也按接收者过滤，不能从推送里看到非好友的点赞。
- 接口形状、数据库结构、点赞/取消点赞的存储与计数逻辑都不变；好友关系与拉黑实时生效。

## 3. 规则

点赞名单的过滤以**查看者**为准，和这条动态是谁发的、在哪个信息流里看到都无关；
唯一的例外是「作者看自己的动态」和「管理员看任何动态」。

| 查看者 | 返回的 `likedBy` |
|---|---|
| 普通用户（任何信息流 / 任何动态） | 自己 + 与查看者互为好友（`listFriendIds`）的点赞人；其余隐藏 |
| 动态作者看自己的动态 | 全量（含广场里陌生人点的赞） |
| 管理员看任何动态 | 全量（审核需要） |
| 审核中心 / 后台等没有查看者上下文的 hydrate（`hydrateMoments` 不传 `viewerId`） | 全量 |

好友判定沿用朋友圈原有定义：**有单聊会话且双方未拉黑**（`listFriendIds`）。
群成员关系不算好友；任何一方拉黑后双方不再互为好友，对方的赞立即从名单里消失。

### 3.1 场景（演示账号：林一与苏晚、陈默是好友；苏晚与陈默不是好友）

| 场景 | 查看者 | 行为 |
|---|---|---|
| 好友动态互看 | 苏晚看林一的动态 | 只看得到自己（以及和自己互为好友的点赞人，例如林一）的赞；陈默点了赞也不显示 |
| 非好友 | 陈默看林一的动态 | 只看得到陈默自己的赞；苏晚的赞不显示（两人不是好友） |
| 作者 | 林一看自己的动态 | 苏晚、陈默的赞都显示，全量 |
| 管理员 | 管理员看林一的动态（审核中心或普通页面） | 全量，和作者看到的一致 |
| 广场陌生人 | 新注册账号在「全站广场」看林一的公开动态 | 只看得到自己的赞，林一 / 苏晚 / 陈默的赞都不显示（非好友） |
| 拉黑 | 苏晚拉黑陈默（或陈默拉黑苏晚）后刷新 | 苏晚的名单里不再出现陈默的赞；取消拉黑后重新可见；作者林一始终看全量 |
| 实时推送 | 陈默点赞林一的动态的瞬间 | 苏晚收到的 `moment:updated` 里 `moment.likedBy` 不含陈默；林一收到的包含陈默 |

补充规则：

- 过滤只作用于下发的 `likedBy`；`moment_likes` 表里仍是全量点赞，点赞 / 取消点赞、
  幂等、外键级联删除等原有逻辑全部不变。
- `likedBy.length` 就表示**当前查看者眼里**的点赞数（作者 / 管理员看到的是全量），
  所以同一条动态在不同人眼里点赞数不同是预期的，前端不需要也不应该另外补人数。
- 好友判定是「查看者 ↔ 点赞人」的关系，不是「作者 ↔ 点赞人」：只要点赞人和查看者是好友，
  哪怕动态是陌生人发在广场上的，这个赞对查看者可见。
- 自己的赞不受影响：`likedBy` 里保留自己，自己的多端已赞状态照旧。

## 4. 实现位置

### 4.1 读取（`server/src/db.ts`）

`hydrateMoments(db, rows, viewerId?)` 在批量组装时先算好 `viewerFriendIds`：

- `viewerId` 为空（审核中心 / 后台 hydrate、广播快照）或查看者是管理员（`isAdminUser`）时为 `null`，不参与过滤；
- 否则为 `new Set(listFriendIds(db, viewerId))`。

组装每条动态的 `likedBy` 时：

- `row.author_id === viewerId`（作者看自己的动态）→ 原样保留全量；
- `viewerFriendIds === null`（无查看者 / 管理员）→ 原样保留全量；
- 其它情况 → 只保留 `user.id === viewerId || viewerFriendIds.has(user.id)` 的点赞，
  自己的点赞永远保留。

实时层复用同一套判断的导出函数（传入的是**全量** moment，函数内部自己再算关系）：

```ts
// server/src/db.ts
export function filterMomentLikesForViewer(
  db: DB,
  moment: Moment,
  viewerId: string,
): Moment;
```

- `viewerId` 为空 / `viewerId === moment.author.id` / 查看者是管理员 → 原样返回；
- 否则按 `new Set([viewerId, ...listFriendIds(db, viewerId)])` 过滤；
- 过滤后没有变化时返回原对象，变化时返回新的 `Moment` 对象（`likedBy` 为新数组），
  不修改数据库、不修改输入对象。

`getMomentBroadcastSnapshot(db, momentId)` 用不传 `viewerId` 的 `hydrateMoments` 取全量快照，
专门给 WebSocket 广播用（见 4.2）。

传给 `hydrateMoments` 的 `viewerId` 来自当前登录 token：

- `listMoments`（好友动态 / 全站广场分页）；
- `listUserMoments`（「TA 的朋友圈」）；
- `getMomentForUser`（单条详情）；
- `toggleMomentLike`、`addMomentComment`、`deleteMomentComment` 的响应 `moment`；
- 评论 / 删除等其它返回 `Moment` 的接口同理。

审核中心队列、后台管理等没有「当前查看者」语义的调用继续不传 `viewerId`，保持全量。

### 4.2 实时（`server/src/realtime.ts`）

`broadcastMomentUpdated` 的入参从 `moment` 改为 `momentId`，广播前用
`getMomentBroadcastSnapshot(db, momentId)` 重新取一份**全量**快照，再按接收者逐个过滤
（避免把「操作者视角下已经过滤过」的列表当成全量继续分发）：

1. `listMomentViewerIds(db, momentId)` 算出接收者；
2. 对每个**在线**接收者用 `filterMomentLikesForViewer(db, snapshot, receiverId)` 生成专属 payload；
3. `sendToUser(receiverId, ...)` 逐个发送；离线接收者不发，下次拉取时按 TA 的视角过滤。

`reason`（`like` / `unlike` / `comment` / `comment_deleted`）、`actor`、`comment`
字段保持原样，只有 `moment.likedBy` 按接收者变化；事件类型和客户端处理逻辑不变。

`server/src/http.ts` 的调用点（点赞、评论、删除评论三处用户操作，以及审核处置里删除评论的一处）
统一改成传 `moment.id`；HTTP 接口、请求参数与响应结构都不变。

### 4.3 类型注释

`server/src/types.ts` 与 `app/src/types.ts` 的 `Moment` 类型注释都改为
「点赞人列表由服务端按查看者过滤：只包含查看者自己和互相关注好友的点赞
（动态作者 / 管理员看全量）」；客户端继续按「列表里有没有我」判断已赞。

## 5. 接口不变

- **不新增、不删除接口**，请求参数与响应结构都不变；数据库无新增列 / 表，无迁移。
- 所有返回 `Moment` 的接口字段不变，`likedBy` 仍是 `User[]`，只是内容按查看者过滤：
  - `GET /api/moments`（好友动态 / 全站广场）；
  - `GET /api/moments/:id`（单条详情）；
  - `GET /api/users/:id/moments`（个人朋友圈）；
  - `POST /api/moments/:id/like`（响应里的 `moment` 同样按调用者过滤）；
  - 评论 / 删除评论等接口响应里的 `moment` 同理。
- `POST /api/moments/:id/like` 的 `liked` 字段语义不变。
- WebSocket 的 `moment:new` / `moment:updated` / `moment:deleted` / `moment:moderated`
  事件名与字段不变；`moment:updated` 的 `moment.likedBy` 按接收者过滤。
- 审核中心 / 管理员接口不接入查看者过滤，仍返回全量。
- 客户端**不需要改代码**：点赞名单、已赞判断、实时合并都继续用 `likedBy`。

## 6. 边界与不做

- **不显示被隐藏的点赞人数**：不做「还有 N 人赞过」「N 人觉得很赞」这类占位，
  也不在接口里返回被隐藏的人数；这是本次的产品决定。
- **评论本次不变**：评论列表仍按动态可见范围全量展示（广场公开动态下仍能看到陌生人的评论），
  本次只调整点赞。如果后续要做「评论仅共同好友可见」，另开 spec。
- 不做「点赞通知匿名 / 隐藏点赞者头像之外的字段」；实时事件里的 `actor` 字段保持原样
  （提示文案「某某赞了你的动态」依赖它，且作者 / 管理员本来就该看到全量）。
- 不做「仅作者可见的点赞」「点赞分组」「点赞历史」。
- 不改点赞存储与级联：删除动态 / 注销账号时点赞仍随外键级联清理。

## 7. 已知限制

- 点赞数在不同查看者眼里不同属于预期：没有「还有 N 人赞过」提示，普通用户无法知道
  自己看不到多少赞（产品决定，和「只展示共同好友」一致）。
- 作者 / 管理员例外是产品决定：作者看自己的动态、管理员看任何动态都是全量，
  这两类视角不参与共同好友过滤；无查看者上下文的后台 hydrate 同样是全量。
- 评论未纳入本次：评论列表没有共同好友过滤，广场公开动态下仍会看到陌生人评论。
- 好友关系 = 有单聊会话且双方未拉黑：群成员、通讯录外来者都不算共同好友；
  单向拉黑即生效（对方不再出现在我的点赞名单里）。
- 关系变化实时生效指「下一次下发」：已经渲染在页面上的旧名单，要等下一条
  `moment:updated`、重新拉取或刷新页面才会更新，不会在页面静止时自动重算。
- 点赞人注销账号后，其点赞随外键级联删除（原有逻辑），过滤结果自然一致。

## 8. 测试

服务端：

```bash
node --test server/test/moment-like-visibility.test.ts
node --test server/test/moments.test.ts
```

`server/test/moment-like-visibility.test.ts` 覆盖：

- 好友动态互看：苏晚看林一的动态，只看到自己和共同好友的赞；
- 非好友互不可见：苏晚与陈默不是好友，彼此看不到对方的赞；
- 作者看自己的动态：全量（含广场陌生人）；
- 管理员看任何动态：全量；
- 广场陌生人：公开动态下只看到自己的赞，自己点赞后显示自己；
- 拉黑：拉黑后对方的赞立即消失，解除后恢复；
- 实时事件：`moment:updated` 的 `moment.likedBy` 按接收者过滤，`reason` / `actor` /
  `comment` 字段不变。

浏览器 E2E（`scripts/test-moment-like-visibility.mjs`，需要先启动服务）：

```bash
# 另开一个终端（独立库，避免污染演示库）
PORT=18933 DB_PATH="$PWD/.data/moment-like-e2e.db" node server/src/index.ts

PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18933 node scripts/test-moment-like-visibility.mjs
```

覆盖：林一发现动态 → 苏晚点赞 → 陈默打开朋友圈只看到自己的赞；林一作为作者看到全量；
苏晚视角看不到陈默的赞；广场陌生人视角只看到自己；实时点赞后按各自视角更新；
手机 390×844 点赞名单不横向溢出；全程无 `pageerror` / `console.error`，
产出 `shots/moment-like-*.png`。

## 9. 验证

- 新增服务端测试 `node --test server/test/moment-like-visibility.test.ts` → **4 / 4 通过**
  （好友动态过滤、广场陌生人、实时按接收者过滤、拉黑后隐藏）；
- 全量回归 `node --test server/test/*.test.ts` → **395 / 395 通过**
  （含原有朋友圈、广场、评论回复等回归）；
- 类型检查：server / app 两侧 `tsc --noEmit` → 0 错误；
- 浏览器 E2E `scripts/test-moment-like-visibility.mjs`（独立库 `.data/moment-like-e2e.db`、端口 18933）→
  **35 / 35 项断言通过、0 failures、0 pageerror / console.error**，耗时约 55 秒，产出 9 张
  `shots/moment-like-*.png`（明细见 [BUGFIXES.md](BUGFIXES.md) 本轮记录）。
