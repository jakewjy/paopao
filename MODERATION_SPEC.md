# 内容审核与举报处置 · 实现说明

状态：**已实现（2026-11-10）**。

代码位置：`server/src/moderation.ts`（文字/媒体审核）、`server/src/db.ts`（审核日志、审核队列、举报处置）、
`server/src/http.ts`（审核中心接口）、`server/src/realtime.ts`（审核事件）；
客户端 `app/src/components/ModerationModal.tsx`、`MomentSettingsModal.tsx`、`ContentReportModal.tsx`。
测试：`server/test/moments-pro.test.ts`（审核与举报）、`scripts/test-moments-pro.mjs`（端到端、截图）。

> 这是演示实现，不构成合规方案。正式上线必须接入有资质的图片/视频审核服务，
> 补齐审核日志留存、申诉复核、未成年人保护、涉政涉恐专项流程和 7×24 值班。

## 1. 文字审核

- 入口：发朋友圈（正文）、评论、好友分组名称；链接卡片的第三方标题/摘要也会过一遍，命中时退回域名卡片。
- 算法：`normalizeForModeration` 做 NFKC（全角→半角）+ 小写 + 去掉空白/零宽字符/常见标点，
  再用内置词表 + `MODERATION_EXTRA_WORDS`（逗号/空格分隔）做子串匹配，
  所以“赌 博”“赌·博”这类简单绕过也会被拦。
- 词表分类：赌博、诈骗、违法信息、色情低俗、违禁品、站外引流；只返回“包含某类信息”的提示，
  不把命中词回给发布者，避免被试探词库。
- 命中：返回 HTTP 422，内容不入库，同时向 `moderation_items` 写一条 `status='blocked'` 的审核日志
  （含 owner、分类、命中词和截断后的摘要，供后台审计）。
- 关闭：`MODERATION_MODE=off` 可关闭文字审核（只建议在测试环境使用）。

## 2. 图片 / 视频审核

两层：

1. **本地兜底**：校验文件魔数与声明 MIME 一致（PNG/JPEG/WebP/GIF、MP4/MOV/WebM），
   拒绝伪装成图片/视频的任意文件。
2. **外部服务**（可选）：配置 `MODERATION_API_URL` 后，上传时把文件以 base64 POST 过去：

```http
POST $MODERATION_API_URL
Authorization: Bearer $MODERATION_API_KEY
Content-Type: application/json
{"mime":"image/jpeg","size":12345,"data":"<base64>"}
```

返回 `{ "flagged": true, "reason": "..." }`（也兼容 OpenAI moderation 的 `results[0].flagged`）。
服务超时/报错时**失败关闭**：上传返回 422，不放行未审核内容。

3. **人工审核兜底**：没有配置外部服务时，管理员可以开启“先审后发”（见下）。

## 3. 先审后发（人工审核）

- 开关：`app_settings.moment_review_required`；管理员在审核中心或朋友圈设置里切换。
  环境变量 `MOMENT_REVIEW_MODE=manual` 作为未设置时的默认值（演示/测试用）。
- 开启后，**带图片或视频**的动态以 `status='pending'` 创建（纯文字、纯链接仍自动发布），
  同时写一条 `moderation_items(status='pending')`。待审核动态：
  - 作者本人可见，卡片上显示「审核中 · 通过后好友可见」；
  - 好友不可见（动态、媒体文件、点赞、评论、实时推送全部不可见）；
  - 审核员可以在审核中心看到作者、正文、图片/视频缩略图、位置。
- 通过：`POST /api/moderation/moments/:id/approve` → `status='published'`，
  向当时可见的好友广播 `moment:new`，作者收到 `moment:moderated`（把“审核中”替换成正式动态）。
- 下架：`POST /api/moderation/moments/:id/reject`（可带原因）→ `status='rejected'`，
  作者端保留这条动态并显示「未通过审核：原因」，好友端始终看不到。
- 审核动作全部写入 `moderation_items`（reviewer、reviewed_at、reason）。

## 4. 举报与处置

### 用户侧

- 动态卡片和评论都提供「举报」入口（自己的内容不显示举报按钮）。
- `POST /api/reports` 支持 `targetType`：`moment` / `moment_comment` / `user` / `message`。
  - 动态/评论必须是当前用户可见的内容，且不能举报自己的内容；
  - 同一用户对同一目标存在未处理举报时返回 409，避免刷举报。
- 举报进入审核中心的「举报」列表，按时间升序展示举报人、原因、被举报动态的正文与媒体。

### 审核员侧

- `GET /api/moderation/queue` 返回 `{ pending, reports, reviewRequired }`（仅管理员）。
- `POST /api/moderation/reports/:id/resolve`：
  - `action: "remove"`：动态 → 走管理员删除（媒体文件、评论、点赞、可见名单级联清理），
    并向删除前可见的人广播 `moment:deleted`，给作者发 `moment:moderated`；
    评论 → 删除评论并广播 `moment:updated`（reason=`comment_deleted`）；
  - `action: "ignore"`：只把举报标记为已处理，内容保留。
  - 举报记录写入 `status='handled'`、`handler_id`、`handled_at`、`action`。
- 管理员操作不是“作者操作”，删除不受好友/可见范围限制。

## 5. 管理员模型

- `users.is_admin = 1` 为审核员；只有审核员能访问 `/api/moderation/*`，其它账号返回 403。
- 演示账号 `13800000004`（泡泡审核）在演示数据库中自动创建。登录页默认不展示演示账号卡片，本机演示时在地址后加 `?demo=1` 才会出现一键进入入口（Playwright 回归脚本自动可见）；公网/局域网看不到。
- **送币**：审核员可在审核中心「送币」标签页给任意成员（含自己，不含系统 AI 账号）送出
  **1–999999 泡泡币/次**，可填 ≤30 字备注。币由**系统发放**、**不扣审核员自己的余额**，
  每笔写入 `coin_gifts` 审计表并在收币人金币明细里留一条 `reason='admin_gift'`（「审核员赠送」）；
  「最近送出」按时间倒序可查。用户之间的互赠走另一条通道（好友送礼时附赠泡泡币，
  每人每天送出 / 收到各 1314，见 [GIFT_COIN_TRANSFER_SPEC.md](GIFT_COIN_TRANSFER_SPEC.md)），
  审核员送币仍是系统发放入口，两者互不影响。完整说明见
  [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md)。
- **安全提醒**：演示账号在公网演示地址上等于“人人可进的后台”。送币权限也是管理员权限的一部分，
  正式部署必须给它设置密码、移除演示入口，或改为独立后台 + SSO。
- 目前没有分级权限、操作审计报表和申诉流程；生产必须补齐（送币建议单独权限位 + 按日总额配额，
  见 [COIN_GIFT_SPEC.md](COIN_GIFT_SPEC.md) §十四）。

## 6. 接口一览

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| `GET` | `/api/moderation/queue` | 管理员 | 待审核动态 + 未处理举报 + 先审后发开关 |
| `POST` | `/api/moderation/moments/:id/approve` | 管理员 | 通过审核并广播 |
| `POST` | `/api/moderation/moments/:id/reject` | 管理员 | 下架并通知作者 |
| `POST` | `/api/moderation/reports/:id/resolve` | 管理员 | `remove` / `ignore` |
| `PATCH` | `/api/moderation/settings` | 管理员 | `{ reviewRequired: boolean }` |
| `POST` | `/api/admin/coins/gifts` | 管理员 | 给任意成员送泡泡币（系统发放、1–999999/次、备注 ≤30 字、限流 60 次/分钟） |
| `GET` | `/api/admin/coins/gifts?limit=&before=` | 管理员 | 「最近送出」审计记录，按时间倒序分页（`before` 为游标，默认 20 条） |
| `GET` | `/api/admin/users/:id/coins` | 管理员 | 送币面板看对方当前余额；用户不存在 / AI 账号 404，不提前发新手礼 |
| `POST` | `/api/reports` | 登录用户 | 举报动态/评论/用户/消息 |
| `POST` | `/api/moments/media` | 登录用户 | 上传时同步做媒体审核 |

## 7. 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `MODERATION_MODE` | `auto` | `off` 关闭文字审核（测试用） |
| `MODERATION_EXTRA_WORDS` | 空 | 追加敏感词，逗号/空格分隔 |
| `MODERATION_API_URL` | 空 | 外部图片/视频审核服务地址 |
| `MODERATION_API_KEY` | 空 | 外部服务 Bearer token |
| `MOMENT_REVIEW_MODE` | 空 | 设为 `manual` 时默认开启先审后发 |

## 8. 测试覆盖

- 文字：朋友圈正文、评论、分组名命中敏感词 → 422，且 `moderation_items` 有 blocked 日志。
- 媒体：伪装 MIME → 400；外部服务 flagged → 422（注入 provider 的单测在后续迭代补充）。
- 先审后发：图片动态 pending（作者可见/好友不可见/媒体鉴权），管理员队列、通过后好友可见 + WS、下架后作者可见原因。
- 举报：自举报 400、重复举报 409、非管理员 403、忽略后内容保留、删除评论、删除动态并清理媒体文件。
- 浏览器：审核开关、待审核卡片、审核中心通过、举报提交与忽略，截图 `shots/moments-pro-*.png`。

## 9. 生产上线前必须补

1. 接入具备资质的图片/视频/文字审核服务（色情、暴恐、涉政、违禁品、未成年人保护）。
2. 全量审核日志留存与导出、操作审计、管理员分级和双人复核。
3. 用户申诉入口、复核时限、误判回滚；举报处理时限与结果通知。
4. 敏感词库运营（分级、白名单、变体识别），以及针对图片 OCR 文本的审核。
5. 风控：新账号限制、频率限制、批量发布检测、设备/IP 关联。
6. 合规文本、隐私政策、未成年人模式与实名认证。

## 10. 管理员处置：禁言、群聊只读、用户直连

审核中心的「用户管理」不再只给最近 20 人：`GET /api/admin/users` 支持 `limit`（≤200）/`offset`，返回 `{ users, total }`，界面用「加载更多」翻页。

| 能力 | 接口 | 说明 |
|---|---|---|
| 全量用户 | `GET /api/admin/users?limit=&offset=` | 手机号精确 / 昵称模糊搜索，`total` 是匹配总数 |
| 发消息 | `POST /api/admin/users/:id/chat` | 建/复用管理员与目标用户的单聊，返回 `conversationId` |
| 群聊列表 | `GET /api/admin/groups` | 全部群：人数、消息数、最后活跃时间 |
| 群消息 | `GET /api/admin/groups/:id/messages?before=&limit=` | 只读，按 seq 向前翻页，带发送者昵称 |
| 加入群聊 | `POST /api/admin/groups/:id/join` | 管理员以普通成员身份进群，之后可以正常发言；幂等 |
| 禁言 | `POST /api/admin/users/:id/mute` | `{ muted, minutes?, reason? }`，不传分钟数 = 永久 |
| 举报消息 | `GET /api/moderation/queue` | `targetType=message` 的举报带 `message` 快照（会话名、发送者、原文） |

**禁言的设计**

- 字段在 `users`：`muted_at` / `muted_until` / `muted_reason`，`ensureColumn` 自动迁移，不用改现有库；
- 只拦「发消息」：唯一拦截点在 `createMessage()`，HTTP、WebSocket、转发、群投票、定时消息都会走过；
- 还能登录、看历史、收消息；管理员账号禁止禁言，代码里也兜了一层 `isAdminUser` 豁免；
- 到期按时间懒解除（`getUserMute` 里判断 `muted_until`），不需要定时任务；永久禁言靠管理员手动解除；
- 被禁言的人发消息时返回 403，文案带解除时间与原因，例如
  「你已被管理员禁言，2026/11/11 15:30:00 自动解除；原因：刷屏」；
- 禁言/解除都写服务端控制台审计日志（`[admin] … 禁言了 …`）。

**加入群聊**：管理员从群聊详情点「加入群聊」（已经是成员时显示「进入群聊」），不用群主同意、不用邀请码；`last_read_seq` 对齐到最新一条，进群不会被历史消息刷成未读；群里会留一条「某某 加入了群聊」的系统消息。加入后这个群会出现在管理员自己的会话列表里，可以正常聊天。

**群聊只读的边界**：不给群成员任何提示，但每次打开群都会在服务端留一行审计日志；界面明确标注「只读」和用途提示。正式上线前应补：只读权限分级、审计日志持久化（目前只有控制台）、对用户的告知与同意。

测试：`server/test/api.test.ts` 覆盖全量分页、发消息复用会话、群消息读取、非管理员 403、禁言后发消息 403 且仍可读可登录、解除后恢复、举报带消息原文。
