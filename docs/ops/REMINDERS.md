# 泡泡 · 提醒中心（更新 / 纪念日 / 特别关心）

> 2026-11-10 上线。侧栏顶部的铃铛就是入口：有未读更新、到点提醒或特别关心未读时，
> 铃铛显示红色数字，点开就是「提醒中心」。三个页签分别对应三种提醒。

## 一眼看懂

| 场景 | 你会收到什么 |
|---|---|
| 上线了新功能 | 铃铛红点 + 提醒中心一条更新记录；在线时立刻弹一条「泡泡更新」系统通知，点通知打开提醒中心 |
| 纪念日 / 生日 / 自定义事项到点 | 系统通知「⏰ 泡泡提醒」+ 应用内 toast，提醒中心里标记「已提醒」 |
| 特别关心的人发来消息 | 就算这个会话开着免打扰，也照常弹通知，副标题是「⭐ 特别关心」，macOS 桌面版用 Glass 提示音 |
| 特别关心的人的消息没看 | 未读汇总在「提醒中心 → 特别关心」，同时计入铃铛角标；打开会话后清零 |

铃铛角标 = 未读公告数 + 到点未提醒数 + 特别关心未读数，99 以上显示 `99+`。

## 新功能上线提醒

这是给用户看的「这次更新了什么」，也是开发完成后的发布动作。

- **发布**：审核员账号（演示账号「泡泡审核」）在提醒中心「更新」页签里点「发布更新」，
  填版本号、标题和 1–8 条更新内容；也可以在命令行发布（见下一节）。
- **在线用户**：通过 WebSocket 立刻收到 `announcement:new`，弹 toast + 系统通知，铃铛加 1。
- **不在线用户**：下次登录/打开提醒中心就能看到，公告按发布时间倒序排列，每条单独记已读。
- **已读**：点开任意一条未读公告算已读；也可以「全部标为已读」。
- **发布者自己**：公告直接算已读，不会给自己弹通知。
- **受众**：公告分两种——`all`（所有人可见，默认）和 `internal`（内部更新，只有管理员可见，普通用户看不到、铃铛也不计数）。内部更新用来同步「修了什么 / 后端就绪但前端没入口 / 开发中」这类信息，不打扰用户。

内置了三条演示公告（0.1.0 桌面提醒 / 0.2.0 朋友圈与附近的人 / 0.3.0 提醒中心），
新库第一次启动时自动写入；真实部署可以按需删掉种子或换成自己的更新记录。

### 功能开发完成后：一条命令发布

每次新功能开发完、回归通过，跑一次：

```bash
pnpm announce --version 0.4.0 --title "提醒中心上线" \
  --item "侧栏铃铛汇聚更新与提醒" \
  --item "特别关心支持免打扰例外"
```

或者把发布说明写成文件，一行一条（`-`、`*`、`1.` 开头的行会自动去掉前缀）：

```bash
pnpm announce --version 0.4.0 --title "提醒中心上线" --file notes/0.4.0.md
```

- 默认连 `http://127.0.0.1:8787`，用本机审核员演示账号 `13800000004` + 验证码 `123456` 登录。
- 正式环境用 `--base`、`--phone`、`--password`（或 `PAOPAO_BASE_URL`、`PAOPAO_ADMIN_PHONE`、
  `PAOPAO_ADMIN_PASSWORD`、`PAOPAO_ADMIN_CODE`、`PAOPAO_TOKEN`）。
- `--dry-run` 只打印将要发布的内容，不登录也不发请求，适合放进发布脚本先检查。
- 发布成功后打印公告 id；在线用户已经实时收到提醒，其他人下次打开铃铛可见。

### 自动同步：新功能直接出现在提醒中心

**不用再手动发公告**。发布脚本成功后会自己跑
`node scripts/sync-features.mjs --auto`，把这次上线的新功能写进提醒中心：

- 还在本机跑的时候用 `bash scripts/deploy.sh`；
- **迁到云服务器之后日常发版用 `bash scripts/vps-push.sh`**（同样的自动公告步骤已接上；
  `--no-announce` 可只发代码不发公告）。生产公告需要管理员身份：优先读环境变量
  `PAOPAO_ADMIN_PHONE` / `PAOPAO_ADMIN_PASSWORD`（或 `PAOPAO_TOKEN`），其次读
  `.data/announce.env`，最后回退读 `.data/admin-credentials.txt`；缺失时只跳过公告、不影响发版。
- 2026-11-12 曾因为 VPS 迁移后只跑了 `vps-push.sh`（当时还没有公告步骤），导致代码上线了
  但提醒中心一直停在 0.9.31；已补上并合并了积压的 7 条公告。

发布成功后会：

- **用户可见的新功能**（`audience: "all"`）→ 所有人打开提醒中心都能看到，在线用户立即收到通知；
- **内部更新**（`audience: "internal"`）→ 只有管理员能看到，普通用户完全不可见，用来告诉负责人
  「修了什么、后端就绪但前端没入口、哪些功能还在开发中」；
- 已经公告过的不重复发：`features.json` 台账记录每条公告和已收录的 `*_SPEC.md`。

自动收录规则（`scripts/sync-features.mjs`）：

| 信号 | 处理 |
|---|---|
| 根目录 `XXX_SPEC.md` 状态行是「已实现」，且文档里写了测试 / 验证 | 自动生成一条用户公告（标题取文档 H1，条目取「目标 / 功能 / 交互」小节），并记入台账 |
| 台账 `features.json` 的 `entries` 里有策划好的文案 | 用策划文案发布，不再自动生成 |
| 台账 `deferredSpecs` 或 `autoAnnounce: false` | 暂不公告，只打印提示 |
| 文档状态是「实现中 / 未实现 / 计划中」 | 不公告；状态改成「已实现」后的下一次部署自动收录 |

手动用法：

```bash
pnpm sync:features             # 发布台账里 pending 的公告（幂等，已发的跳过）
pnpm sync:features:discover    # 只看：哪些 *_SPEC.md 已实现但还没公告
node scripts/sync-features.mjs --dry-run   # 打印将要发布的内容，不写库
```

写策划文案：把条目加进 `features.json` 的 `entries`（`audience` 填 `users` 或 `internal`，
`spec` 指向对应 `*_SPEC.md`），下一次部署自动发布；发布成功后 `status` / `version` 会回写台账。

### 发版清单（每次上线都做）

1. 功能做完后把 `*_SPEC.md` 的状态行改成「已实现」，并写清测试 / 验证（自动公告靠这个判断）；
2. `bash scripts/deploy.sh` —— 构建、同步 `dist-release`、重启 API，然后自动同步更新公告；
3. 想用更讲究的文案时，先在 `features.json` 里写 `entries`，再部署；
4. 用普通账号（如苏晚 `13800000002`）打开提醒中心复查：顶部是新版本、用户的公告都可见、
   页面没有报错 toast；内部更新换成管理员账号（泡泡审核）看。

漏发过一次（2026-11-11 之前 0.5.0 之后的一批功能没有公告），从那以后靠「部署自动同步 + 台账」兜底；
`scripts/announce-feature.mjs` 仍可用于临时补发单条公告。

## 纪念日 / 自定义提醒

### 我的提醒

入口：提醒中心 → **我的提醒** → 「新建提醒」。

| 字段 | 说明 |
|---|---|
| 提醒什么 | 1–60 个字，例如「给苏晚买周年礼物」 |
| 时间 | 本地时间，精确到分钟；新建时最早是「现在」（留 1 分钟宽限） |
| 每年重复 | 勾选后按同月同日同时刻每年提醒，适合纪念日、生日；编辑时间会重置提醒状态 |
| 备注 | 最多 200 字，会显示在通知正文里 |

- 到点后每 15 秒的检查会触发一次：应用内 toast + 系统通知，并立刻回报服务端
  `last_fired_at`，刷新页面、换窗口都不会重复提醒。
- 每年重复的提醒触发后自动顺延到明年；如果应用几天没开、错过了，只补一次，不会连炸多年。
- 一次性提醒触发后保留在列表里，标记「已提醒」，可以编辑时间重新启用或删除。
- 提醒时间最多设到 10 年后；过去的时间会被服务端拒绝。
- 提醒保存在服务端（SQLite `reminders` 表），换设备登录也能看到同一份列表。

### 纪念日

绑定情侣空间并设置纪念日后，「我的提醒」顶部会出现纪念日卡片：

- 显示「和××的纪念日 · 每年 5 月 20 日」「在一起第 540 天」「下次 2027年5月20日 09:00」；
- 点「开启每年提醒」会创建一条每年重复的提醒，提醒时间是纪念日当天 **09:00**；
- 点「关闭提醒」删除这条提醒，不会改动情侣空间里保存的纪念日。

纪念日提醒和普通提醒一样走系统通知；它只是 `kind = anniversary`，便于列表里用心形图标区分。

### 提醒怎么送达

```text
每 15 秒检查 reminders（客户端）
  → nextAt <= now 且这一轮没提醒过
  → 应用内 toast「⏰ 提醒：…」
  → 如果设置里「消息提醒」总开关开着：
      → preload 桥 ipcRenderer.invoke("paopao:notification:show")
      → Electron 主进程 new Notification({ title: "⏰ 泡泡提醒", subtitle, body })
        · 息屏/锁屏时按设置点亮屏幕（caffeinate），让通知出现在锁屏上
      → macOS 通知中心 / 锁屏
  → POST /api/reminders/:id/fired { occurrence: nextAt }
      → 服务端记录 last_fired_at；每年重复顺延到明年
```

浏览器版（`pnpm dev` 打开的 8787）退回 Web Notification API：能弹通知，但不能点亮锁屏，
而且必须保持页面打开。应用完全退出或 Mac 睡眠时没有远程推送，这一点和消息提醒一致
（见 [NOTIFICATIONS.md](NOTIFICATIONS.md) 的「已知限制」）。

## 特别关心

在单聊里点聊天头部「⋯ → 消息免打扰」，弹窗里多了一栏**特别关心**：

- 开启后，这个会话的消息即使开着免打扰也会弹系统通知（免打扰仍会静音普通会话、显示小红点）；
- 通知副标题是「⭐ 特别关心」，桌面版用 macOS 自带的 **Glass** 提示音，和普通消息区分；
- 会话列表名字后面出现星标；未读消息汇总到「提醒中心 → 特别关心」，并计入铃铛角标；
- 打开会话读完消息后，这部分未读清零；
- **只影响自己**：对方和其他群成员完全无感，也不会看到你设了特别关心；
- 只支持单聊，群聊会返回 400；每个会话独立设置，和免打扰互不覆盖。

> 免打扰和特别关心同时开启时，以特别关心优先：通知照弹、提示音照响，但会话列表仍按免打扰
> 显示小红点而不是数字（避免把特别关心的未读数重复算两遍）。

## 接口与数据

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/reminder-center` | 公告（含已读）、我的提醒、特别关心、角标计数、纪念日信息 |
| POST | `/api/announcements` | 审核员发布更新 `{ version, title, items, audience? }`；`audience=all`（默认）写库并广播 `announcement:new`，`audience=internal` 只写库、仅管理员可见 |
| POST | `/api/announcements/:id/read` | 单条已读 |
| POST | `/api/announcements/read-all` | 全部已读，返回刷新后的提醒中心 |
| POST | `/api/reminders` | 新建提醒 `{ title, note, dueAt, repeat, kind }` |
| PATCH | `/api/reminders/:id` | 修改提醒；改时间会清空已提醒状态 |
| DELETE | `/api/reminders/:id` | 删除提醒 |
| POST | `/api/reminders/:id/fired` | 通知弹出后回报 `{ occurrence }`，幂等；每年重复顺延 |
| PATCH | `/api/conversations/:id/settings` | 除了 `muted/muteUntil`，现在也接受 `{ priority: boolean }` |

数据库新增三张表：

- `announcements`：版本号、标题、条目 JSON、受众（`all` / `internal`）、发布时间、发布人；内部公告只有管理员能看到；
- `announcement_reads`：`(announcement_id, user_id)` 已读时间；
- `reminders`：标题、备注、类型、重复方式、锚点时间、启用状态、最后一次提醒时间。

`conversation_members` 增加 `priority INTEGER NOT NULL DEFAULT 0`，旧库启动时自动补列。

日期计算在 `shared/reminders.ts`（前后端共用）：`computeNextAt`、`isReminderDue`、
`nextAnniversaryAt`、`formatReminderDistance`。「每年」用本地时区解释，2 月 29 日在平年落到 3 月 1 日。

## 相关文件

- `shared/reminders.ts`：类型、限制、每年顺延与到点判断
- `server/src/db.ts`：建表、公告/提醒/特别关心的数据层、种子公告
- `server/src/http.ts`：`/api/reminder-center`、公告与提醒接口
- `server/src/realtime.ts`：`broadcastAnnouncement`
- `app/src/components/ReminderCenter.tsx`：三个页签、发布表单、提醒表单、特别关心列表
- `app/src/reminders.css`：提醒中心样式（桌面 + 移动端）
- `app/src/App.tsx`：铃铛角标、到点轮询、公告实时提醒、特别关心设置
- `app/src/notifications.ts`：`notifyReminder` / `notifyAnnouncement` / 特别关心通知
- `electron/main.ts`：通知投递；特别关心使用 `Glass` 提示音
- `features.json`：更新公告台账（已公告条目、已收录的 `*_SPEC.md`、下个版本号）
- `scripts/sync-features.mjs`：部署后的自动同步（发现 / 发布 / 内部更新只给管理员）
- `scripts/announce-feature.mjs`：临时手动发布单条公告的命令
- `scripts/test-reminders.mjs`：浏览器回归 + 截图
- `server/test/reminders.test.ts`：接口、权限、幂等、WebSocket 广播测试

## 验证

```bash
# 服务端接口与广播（临时库，不碰演示数据）
node --test server/test/reminders.test.ts

# 浏览器回归（建议用独立数据库启动服务）
PORT=8911 DB_PATH=/tmp/paopao-reminders-e2e.db node server/src/index.ts
BASE_URL=http://127.0.0.1:8911 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node scripts/test-reminders.mjs
```

浏览器回归覆盖：登录后铃铛 3 条未读、全部已读清零、纪念日一键开启每年提醒、自定义提醒到点
（等待 toast + 校验 `lastFiredAt`）、特别关心在免打扰下累计未读并在打开会话后清零、审核员发布后
在线用户实时收到公告、移动端布局。截图在 `shots/reminder-01`–`shots/reminder-09`（`reminder-09` 是打包后桌面版的冒烟截图）。

## 已知限制

- 提醒由客户端轮询触发：应用完全退出、Mac 睡眠时不会响；要「关机也能提醒」需要 APNs / 厂商推送。
- 同一账号开两个窗口时，两边都可能弹一次提醒；服务端会幂等记录，不会重复顺延。
- 浏览器版不能点亮锁屏；锁屏提醒只在 macOS 桌面版里。
- 公告目前只能发布不能删除/编辑；演示种子公告会在新库首次启动时写入。
- 特别关心只支持单聊；群聊的强提醒留给后续版本。
