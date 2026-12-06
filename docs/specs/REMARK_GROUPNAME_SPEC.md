# 好友备注与群聊改名 · 实现说明

状态：**已实现（2026-11-10）**。两个功能都走同一套「显示名」规则：
好友备注只改「我」看到的名字；群名称改的是群本身的资料，所有成员都会看到。

代码位置：服务端 `server/src/db.ts`（`user_remarks` 表、`setFriendRemark`、`renameGroup`、
`listRemarks` / `withRemark`，以及 `getConversationMembers`、`getPeer`、`getCoupleState`、
`hydrateMoments` 按查看者套用备注）、`server/src/http.ts`（两个 PATCH 接口）；
前后端共用 `shared/contacts.ts`（20 / 30 字上限、去空白与码点计数）；
客户端 `app/src/components/FriendRemarkModal.tsx`、`app/src/components/GroupInfoModal.tsx`、
`app/src/components/ChatView.tsx`（⋯ 菜单）、`app/src/App.tsx`、`app/src/api.ts`。
测试：`server/test/contacts.test.ts`、`scripts/test-remark-group-name.mjs`。

## 1. 目标

- 给单聊好友起一个**只对自己可见**的备注名，会话里优先显示备注；
- 群主可以修改群名称，群成员实时看到新名字，并留下一条系统提示；
- 备注绝不通知、不暴露给对方，也不修改 `users.name`；
- 换设备 / 刷新 / 重新登录后备注仍然在，群名称对所有人一致。

## 2. 行为

### 好友备注

| 场景 | 没有备注 | 有备注 |
|---|---|---|
| 会话列表、聊天顶部 | 对方昵称 | 备注名 |
| 会话设置、通话界面、情侣空间 | 对方昵称 | 备注名 |
| 群成员列表、朋友圈作者/点赞/评论 | 对方昵称 | 备注名 |
| 提醒中心「特别关心」、系统通知标题 | 对方昵称 | 备注名 |
| 备注弹窗里的「昵称」一栏 | 昵称 | 昵称（备注不覆盖原始昵称） |
| 对方的界面 | 不受影响 | 不受影响，完全看不到备注 |
| 群里的系统消息 | 真实昵称 | 真实昵称（系统消息是共享内容，不套用个人备注） |

- 备注最多 **20 个字**（Unicode 码点，emoji 算一个）；换行/制表符会压成空格。
- 留空保存 = 恢复昵称；弹窗里另有「恢复昵称」快捷按钮。
- 只有单聊可以设备注；群聊会话调用同一接口会返回 400。
- 备注按 `(owner_id, target_id)` 存储，是「我给这个好友起的名字」，天然只属于自己。

### 群名称

| 场景 | 结果 |
|---|---|
| 群主改名 | `conversations.name` 更新，群里新增一条系统消息 `林一 修改群名为“深夜食堂”` |
| 群成员 | 会话列表、聊天顶部、群信息实时更新，并收到系统消息 |
| 非群主改名 | 403「只有群主可以修改群名称」，界面也不显示入口 |
| 名字和原来一样 | 返回 `changed: false`，不重复写系统消息 |
| 群邀请码 / 群主 / 聊天记录 | 不受影响 |

- 群名称 1–30 个字；换行压成空格；创建群聊和修改群名称共用同一份校验。
- 当前没有管理员角色，只有 `owner` 可以改名；群主退出时沿用原有的群主自动转移规则。

## 3. 数据

```sql
CREATE TABLE IF NOT EXISTS user_remarks (
  owner_id   TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  remark     TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, target_id),
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
);
```

- 新表由 `SCHEMA` 里的 `CREATE TABLE IF NOT EXISTS` 在启动时自动创建，老数据库无需迁移。
- `conversations.name` 继续存群名称，改名只更新这一列；群聊的 `direct_key`、`invite_code`、
  `owner_id`、`created_at` 都不动。
- 用户注销时备注随外键级联删除；备注不是消息，不占消息 seq，也不影响未读。

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `PATCH` | `/api/conversations/:id/remark` | body `{ remark }`；返回 `{ conversation }` |
| `PATCH` | `/api/groups/:id` | body `{ name }`；返回 `{ group, changed }` |

好友备注：

- `remark` 为字符串，服务端 `normalizeRemark` 后校验长度；空字符串删除备注。
- 只有会话成员能操作；单聊以外返回 400。
- 成功后只向**自己**广播 `conversation:updated`，不通知对方；返回的 `conversation.peer`
  里 `name` 已经是备注名，并带 `remark` 和原始昵称 `nickname`。
- `/api/bootstrap`、`/api/conversations`、`/api/groups/:id` 返回的用户都会按当前查看者套用备注。

群名称：

- 群主校验在后端按 `conversation_members.role = 'owner'` 判断，前端入口只做展示。
- 成功后向全体成员广播系统消息和 `conversation:updated`；`group` 是改名者视角的群信息，
  成员列表也会带上改名者的备注规则。
- `changed: false` 时不写系统消息，客户端提示「群名称没有变化」。

`User` 增加两个可选字段：`remark`（我给这个人设的备注）和 `nickname`（对方的真实昵称，
只有设置了备注时才返回）。服务端保证有备注时 `name` 已经是备注名，所以所有旧的展示位置
无需改动就能显示备注。

## 5. 客户端

- 单聊聊天头部「⋯」菜单 → **设置备注 / 修改备注**，打开 `FriendRemarkModal`：头像、昵称、
  手机号、输入框、`n/20` 计数、恢复昵称、保存；保存后立即更新会话列表和聊天头部。
- 群聊「⋯ → 群信息」→ 群主可见 **群聊名称** 行，点开后变成内联编辑框（`n/30`、取消、保存名称）；
  非群主完全看不到这一行。
- 保存群名后，`GroupInfoModal` 直接使用接口返回的 `group` 刷新头部，并调用 `onChanged()`
  重新拉 bootstrap；其他成员通过 WebSocket 的 `message:new` + `conversation:updated` 刷新。
- 备注弹窗在手机端自动变成底部 Sheet（复用 `Modal` 的响应式行为）；深色模式沿用语义 token。
- 备注保存成功后 toast「已备注为「阿晚」」，恢复昵称后 toast「已恢复对方昵称」；
  群名保存后 toast「群名称已改为「深夜食堂」」。

## 6. 边界

- 好友 = 已有单聊会话的人（和服务端 `listFriendIds` 的口径一致）；没有单聊就不能设备注。
- 备注只影响展示，不影响搜索（当前只支持手机号搜索）、不影响消息内容与系统消息。
- 备注不参与内容审核：它是私有通讯录信息，不是公开内容；但长度和换行仍然受限。
- 群名称没有历史记录；改名只在聊天里留系统消息，不提供「查看历史群名」。
- 群名称不会改变群头像颜色；同一时间只支持一个群主，没有管理员角色。
- 备注和群名称都按 Unicode 码点计数，`👨‍👩‍👧` 这类组合 emoji 会按多个码点计算，属于已知限制。

## 7. 测试

```bash
node --test server/test/contacts.test.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8899 node scripts/test-remark-group-name.mjs
```

服务端覆盖：备注只对设置者可见（对方 bootstrap 不变）、群成员/朋友圈/情侣/通话事件套用备注、
清空恢复昵称、20 字上限、群聊设置备注 400、非成员 403；群主改名、成员 403、空名称/超长 400、
实时 `conversation:updated`、系统消息、同名不改写、邀请码不变。

浏览器覆盖：⋯ 菜单入口、备注保存/刷新保留/恢复昵称、备注不泄露给对方、群主改名入口、
内联编辑与计数、聊天头部/会话列表/群信息同步、系统消息、另一成员实时看到新群名、
非群主看不到入口，以及桌面 1440×960 和手机 390×844 两套截图。
