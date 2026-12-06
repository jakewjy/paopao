# 文件传输助手 · 实现契约

状态：**已实现（2026-11-11）**。本文是第一期（自己的会话 + 50MB 标注）的契约与验收记录；
共享数字在 [`shared/fileTransfer.ts`](shared/fileTransfer.ts)。

> 第二期（同日）：单文件上限已提升到 **200MB**，>30MB 自动分片上传、大文件签名短链 + Range 下载，
> 完整契约见 [LARGE_FILE_TRANSFER_SPEC.md](LARGE_FILE_TRANSFER_SPEC.md)。
> 本文正文里的 50MB / "一次最多 9 个" 等数字是第一期口径，当前线上以共享常量和 README 为准。

> 第三期（2026-11-30）：文件传输助手**单文件不设上限**——只受服务器磁盘剩余空间约束；
> 普通单聊/群聊仍是 200MB。助手媒体不占账号 5GB 配额；分片合并改为「每片追加后立即删除」，
> 大文件合并磁盘峰值从 2 倍降到约 1 倍。完整契约与验收见文末「第三期」。

## 目标

1. 每个账号的会话列表最上方固定一个「文件传输助手」会话（类似微信）：
   - 这是**只属于自己**的会话：`conversations.kind = "assistant"`，成员只有自己；
   - 文字/图片/语音/文件/表情都能发，文件最常用；换设备登录同一账号可继续下载；
   - 别的用户看不到、也访问不到这个会话与媒体（服务端鉴权兜底）。
2. 在文件传输助手里**标注上传限制与支持格式**（用户这次要求的重点）：
   - 单个文件最大 **50MB**；
   - 一次最多选 **9 个文件**（与一次最多 9 张照片一致）；
   - 展示支持格式分组（文档/图片/音视频/压缩包/代码/其他）；
   - 明确不支持 exe/msi/dmg/pkg/bat/ps1 等可执行文件与安装包；
   - 同一个说明在侧栏预览、聊天头部状态、回形针按钮 title 上保持一致口径。

## 共享常量（`shared/fileTransfer.ts`，Lead 已写好，不要改数值）

| 常量 | 值 | 用途 |
|---|---|---|
| `FILE_TRANSFER_ASSISTANT_NAME` | `文件传输助手` | 会话名 |
| `FILE_TRANSFER_ASSISTANT_BIO` | `给自己发文件，换设备继续下载` | 侧栏空会话预览 |
| `FILE_TRANSFER_ASSISTANT_COLOR` | `#30b0c7` | 助手头像底色 |
| `ASSISTANT_DIRECT_KEY_PREFIX` | `assistant:` | `direct_key = assistant:<userId>` |
| `MAX_FILE_BYTES` | `50 * 1024 * 1024` | 单文件上限 |
| `MAX_FILE_SIZE_LABEL` | `50MB` | 文案 |
| `MAX_FILES_PER_PICK` | `9` | 一次选择上限 |
| `BLOCKED_FILE_EXTENSIONS` / `isBlockedFileExtension` | 可执行/安装包扩展名 | 端上拦截 + 服务端拦截 |
| `FILE_FORMAT_GROUPS` | 6 组展示项 | 说明卡 |
| `UNSUPPORTED_FILE_FORMATS_LABEL` | 不支持格式文案 | 说明卡 |

## 服务端（只改 `server/`）

### 1. `server/src/types.ts`

- `ConversationKind = "direct" | "group" | "assistant"`（服务端、客户端同步）。

### 2. `server/src/db.ts`

- `ConversationRow.kind` 同步加 `"assistant"`；`getConversation()` 映射真实 kind。
- 新增 `getOrCreateAssistantConversation(db, userId): string`：
  - `direct_key = \`${ASSISTANT_DIRECT_KEY_PREFIX}${userId}\``；已存在直接返回 id（幂等）；
  - 不存在则事务内插入 `conversations(id, direct_key, kind='assistant', name=文件传输助手, created_at)` +
    `conversation_members(conversation_id, user_id, last_read_seq=0, role='owner', joined_at)`，
    并像单聊一样处理并发插入（catch 后按 direct_key 再查一次）。
- `listConversations()`：
  - 进入循环前先 `getOrCreateAssistantConversation(db, userId)`（老账号首次登录自动补建，不用迁移脚本）；
  - 行循环里先判断 `row.kind === "assistant"`，push 一份 summary 后 `continue`：
    - `kind: "assistant"`；
    - `peer`：合成用户 `{ id: \`assistant:${userId}\`, phone: "", name: 文件传输助手, avatarColor: 助手色, bio: BIO, hasPassword: false }`；
    - `memberCount: 1`、`unreadCount` 沿用计算（自己发的消息天然是 0）、`peerReadSeq: 0`、
      `isPartner: false`、`couple: { active: false }`、`priority: false`、免打扰字段沿用；
  - 排序：助手永远第一，其余继续按最后一条消息时间倒序。
- `createMessage()` / `assertConversationReadable()` 只在 `kind === "direct"` 时走 peer/拉黑校验，
  assistant 不需要额外分支（成员校验已经涵盖）。
- 注意：单聊查询（附近的人 / 朋友圈好友 / `listPeerIds` / 动态可见人）都只认 `kind='direct'`，
  助手只有一个成员，不会混进好友/朋友圈。

### 3. `server/src/http.ts`

- 删除本地 `BLOCKED_FILE_EXTENSIONS`，改从 `shared/fileTransfer.ts` 导入 `BLOCKED_FILE_EXTENSIONS`、`MAX_FILE_BYTES`。
- 文件上传分支（`POST /api/conversations/:id/media?name=...`）：
  - 读完 body 后：若 `isFile && buffer.length > MAX_FILE_BYTES` → `AppError(400, "文件不能超过 50MB")`；
  - 其余逻辑不变（黑名单 400「该格式不支持发送」、空文件 400、按扩展名定 MIME、路径清洗）。
- 其他接口不用改：助手会话就是普通成员关系，`/api/bootstrap`、
  `GET/POST /api/conversations/:id/messages`、`/api/media/:id` 都按会话成员鉴权。

### 4. `server/src/realtime.ts`

不用改：`message:send` 已支持 `file`，`broadcastMessage` 会把消息推给会话成员（只有自己），
同一账号的其它设备/标签页也会收到，这是「换设备继续下载」的实时链路。

### 5. `server/test/api.test.ts`

- 更新 `demo seed exposes a coupled conversation...`：会话数 3 → 4，并断言第一个是
  `kind === "assistant"`、`name === "文件传输助手"`、`memberCount === 1`。
- 新增测试（不要动旧断言）：
  1. 林一 bootstrap 里有助手会话；再次 bootstrap 拿到同一个 id（幂等）。
  2. 上传一个 PDF（`?name=给自己的资料.pdf`）到助手会话 → 200；
     发 `type: "file"` 消息 → 200，content 带 name/mime/size。
  3. 苏晚 bootstrap 只能看到**自己的**助手会话，看不到林一的；对林一助手会话
     `GET messages` → 403，`GET /api/media/:id` → 403。
  4. 苏晚往自己的助手发一条消息，林一那边不可见。
  5. 上传超过 50MB 的文件 → 400（文案包含 `50MB`）。允许直接用 `Buffer.alloc(MAX_FILE_BYTES + 1)`。
  6. 可执行格式（`.exe`）在助手会话里仍被 400 拦截。

## 客户端（只改 `app/src/`）

### 1. `app/src/types.ts`

- `ConversationKind` 加 `"assistant"`。

### 2. `app/src/components/FileTransferAssistant.tsx`（新建）

- `AssistantAvatar({ size })`：圆角方形头像（助手色底 + 白色 `fileTransfer` 图标），
  不响应头像大图预览；`aria-hidden`；尺寸支持 30/42/48。
- `FileTransferInfoCard()`：聊天里的「上传说明卡」（本次需求标注）：
  - 标题「文件传输助手」+ 副标题「给自己发文件，换设备继续下载」；
  - `data-testid="file-transfer-limit-size"`：**单个文件最大 50MB**；
  - `data-testid="file-transfer-limit-count"`：**一次最多选择 9 个文件**；
  - `data-testid="file-transfer-formats"`：按 `FILE_FORMAT_GROUPS` 渲染 6 组格式标签；
  - `data-testid="file-transfer-blocked"`：不支持 `UNSUPPORTED_FILE_FORMATS_LABEL`；
  - 一句隐私说明：文件只在这个会话里，其它账号看不到；在别的设备登录同一账号即可下载；
  - 根节点 `data-testid="file-transfer-info"`；浅色/深色主题都可读。
- 文案数字全部来自 shared 常量，不要手写。

### 3. `app/src/App.tsx`

- `sortConversations()`：`kind === "assistant"` 的会话永远排第一，其余按最后消息时间倒序。
- `applyBootstrap()`：`setConversations(sortConversations(data.conversations))`。
- 其余发送/打开/清未读链路不改（助手就是普通会话）。

### 4. `app/src/components/Sidebar.tsx`

- 完整列表：助手会话固定渲染在第一条（用 `AssistantAvatar`，不显示在线小绿点、不可点头像预览），
  名称/最后消息/时间照常；空会话预览用 `FILE_TRANSFER_ASSISTANT_BIO`，自己的消息去掉「你：」前缀。
  `data-testid="assistant-conversation"`。
- 空状态判断改为「除助手外没有会话」。
- 窄条（rail）模式同样置顶一个助手头像按钮，`aria-label/title` 为「文件传输助手」。

### 5. `app/src/components/ChatView.tsx`

- `const isAssistant = conversation.kind === "assistant"`。
- 头部：头像换成 `AssistantAvatar size={42}`；名称「文件传输助手」；
  副标题 `文件传输助手 · 单文件 ≤ 50MB · 一次最多 9 个`（数字取常量）；
  隐藏语音/视频通话按钮和「⋯」菜单（避免举报/黑名单/备注/情侣空间等无意义入口）。
- 消息区顶部（历史加载按钮之前）永远渲染 `<FileTransferInfoCard />`；
  没有消息时空状态文案改成「选个文件发给自己吧，换设备也能下载」。
- 回形针按钮 title：`发送文件（单个 ≤ 50MB，一次最多 9 个）`。
- `pickFiles()`：
  - 一次超过 `MAX_FILES_PER_PICK` 时只处理前 9 个，`onNotice("一次最多发送 9 个文件")`；
  - 扩展名黑名单改用 `isBlockedFileExtension()`（文案保持「该格式不支持发送」）；
  - 超限文案保持「文件不能超过 50MB」（旧回归依赖这个字符串）；
  - 其余逐个上传、发送中状态、清空 input 不变。
- 输入框 placeholder：助手会话时「给自己发个文件…」。
- 已读回执/情侣横幅/群信息本来就不会对助手生效，不用改。

### 6. `app/src/components/Icon.tsx`

- 新增图标 `fileTransfer`（24×24 stroke 风格）：文件 + 双向/上传箭头，给助手头像用。

### 7. `app/src/styles.css`

- `.assistant-avatar`（圆角方形、助手色、白图标、尺寸 30/42/48、焦点态）；
- `.file-transfer-card` 及其标题/规则行/格式分组 chip/不支持提示；
- 深色主题用现有 CSS 变量（参考 `.file-message`、`.read-banner`），不要写死浅色；
- ≤919px 与 520px 下卡片宽度自适应、不横向溢出。

## E2E（`scripts/test-file-transfer-assistant.mjs`，新建）

按 `scripts/test-files-formats.mjs` 的写法：环境变量 `BASE_URL`，Playwright Chromium，
两账号 + 同账号第二设备，截图写 `shots/`，最后断言无 console/pageerror。

覆盖：

1. 林一登录 → 侧栏第一条是「文件传输助手」（`data-testid="assistant-conversation"`）；
2. 打开 → 说明卡可见，包含「50MB」「9 个」「PDF/Word/ZIP」「exe」等关键文案；
3. 一次选 PDF + PPTX + ZIP + MP4（4 个）→ 4 张文件卡片；侧栏预览出现「［文件］」；
4. `.exe` 被拦截：toast「该格式不支持发送」，消息数不变；
5. 51MB 文件被拦截：toast「文件不能超过 50MB」，消息数不变；
6. 一次选 10 个 txt → 只发 9 个并出现「一次最多发送 9 个文件」提示；
7. 刷新页面：助手会话和 9 个文件都还在；下载第一个文件，字节与源文件一致；
8. 同一账号第二个浏览器上下文：打开助手能看到第 3 步的文件，并实时收到新发的 ZIP（换设备链路）；
9. 苏晚登录：自己的助手会话没有林一的文件；会话数是自己的，不串号；
10. 390×844 手机端：助手会话、说明卡、文件卡片无横向溢出，截图；
11. 截图至少：`shots/file-transfer-01-sidebar.png`、`-02-info.png`、`-03-files.png`、
    `-04-second-device.png`、`-05-mobile.png`。

建议独立端口/独立库（脚本头部注释写清）：

```bash
rm -f .data/file-transfer-test.db*
PORT=8801 DB_PATH=$PWD/.data/file-transfer-test.db node server/src/index.ts &
BASE_URL=http://127.0.0.1:8801 \
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node scripts/test-file-transfer-assistant.mjs
```

## 验收

- `node scripts/build.mjs` 通过；`pnpm exec tsc -p server/tsconfig.json --noEmit`、
  `pnpm exec tsc -p app/tsconfig.json --noEmit` 通过。
- `node --test server/test/*.test.ts` 全绿（含新增用例）。
- E2E 全绿、0 console/pageerror、390px 无横向溢出，截图落盘。
- 旧功能不回归：文件消息、图片消息、会话列表、已读回执、免打扰、附近的人、朋友圈。
- Lead 最后统一 `bash scripts/deploy.sh` 发布并补更新公告；本轮不重新打包桌面版。

### 验收结果（2026-11-11 11:05）

| 项 | 结果 |
|---|---|
| 类型检查 | server / app `tsc --noEmit` 均 0 错误 |
| 服务端测试 | `node --test server/test/*.test.ts` **165 / 165 通过**（新增 6 条助手用例；demo seed 会话数 3→4、conversation-settings 断言改为按 id 查找） |
| E2E | `scripts/test-file-transfer-assistant.mjs` **全绿**：林一 4 会话 / 苏晚 3 会话；4 文件→4 卡片、exe 与 51MB 拦截、10 选 9、刷新后 13 张、第二设备实时第 14 张；手机端溢出 0px；0 console/pageerror |
| 线上 8787 | build `mwbj8cof-79m5dq`；`GET /api/bootstrap` 第一会话 `kind=assistant`、`文件传输助手`、`memberCount=1`；公告 v0.9.1 已发布 |
| 截图 | `shots/file-transfer-01-sidebar.png` … `-07-susan-isolation.png` |

## 第三期（2026-11-30）：不设单文件上限

### 共享契约（`shared/fileTransfer.ts`）

| 常量 / 函数 | 值 | 用途 |
|---|---|---|
| `UNLIMITED_FILE_SIZE_LABEL` | `"不限大小"` | 说明卡 / 聊天头部 / 回形针 title |
| `ASSISTANT_FILE_SIZE_NOTE` | `"只受服务器磁盘剩余空间限制"` | 说明卡补充 |
| `maxFileBytesForConversation(kind)` | 助手 `Number.MAX_SAFE_INTEGER`，其它 `MAX_FILE_BYTES` | 按会话取单文件上限 |
| `fileSizeLimitLabelForConversation(kind)` | `"不限大小"` / `"200MB"` | 按会话取文案 |
| `isFileSizeAllowedForConversation(kind, size)` | 助手恒允许（`size` 仍需有限非负） | 客户端拦截与服务端兜底 |
| `MAX_FILE_BYTES` / `MAX_FILE_SIZE_LABEL` | 200MB | **普通会话**上限，助手不再使用 |

### 服务端

- `POST /api/uploads`（分片 init）：`conversation.kind === "assistant"` 时跳过 `size > MAX_FILE_BYTES`；
  `size` 用 `Number.isSafeInteger` 校验。所有上传（含普通会话）先跑
  `assertDiskSpaceForUpload(mediaDir, size)`：磁盘可用 < `size + MEDIA_DISK_RESERVE_BYTES（512MB）`
  → 400「服务器磁盘空间不足，请先清理后再试」。
- 配额：助手会话跳过 init / complete 的 5GB 校验；`sumAccountStorageBytes()` 用 LEFT JOIN 排除
  `conversations.kind = 'assistant'` 的 media 和未完成 upload_sessions。普通会话 + 朋友圈的配额口径不变。
- `POST /api/conversations/:id/media`（单请求，仍受 `MAX_MEDIA=60MB` 限制）：助手跳过 200MB 与配额校验，
  仍做磁盘余量检查；普通会话保持原逻辑。客户端 >30MB 一律走分片，所以助手的大文件不会落到这条路径。
- `server/src/uploads.ts`：新增 `freeDiskBytes` / `assertDiskSpaceForUpload` / `MEDIA_DISK_RESERVE_BYTES`；
  `mergeChunksToMedia` 逐片追加成功后立即 `unlink` 分片（磁盘峰值≈文件大小 + 一片，旧实现是 2 倍）；
  `ENOSPC` / `EDQUOT` / `EFBIG` 映射成可读 400，不再 500。

### 审计修复（2026-11-30）

- **并发上传超卖**：init 原本只按「当前可用空间」判断，两个 150GB 会话在 186GB 磁盘上都能通过。
  现在 init 会把最近 10 分钟内活跃的未完成上传会话的**剩余未写字节**计入预算
  （`sumActiveUploadRemainingBytes`），第二个会话直接 400；超过 10 分钟没更新的会话视为已放弃，
  不再挡住新上传，分片写入仍有逐片检查兜底。
- **分片/合并/朋友圈写盘保护**：分片写入前逐片 `assertDiskSpaceForUpload(mediaDir, expected)`；
  合并前只要求一个分片的临时空间（`reserveBytes: 0`），磁盘刚好剩 512MB 时不会被误拒；
  朋友圈图片/视频写盘前同样检查；`ENOSPC` / `EDQUOT` / `EFBIG` 映射成可读 400，不再 500。
- **转发绕过 200MB**：助手里的 201MB 文件原本可以「转发」到普通单聊，绕过普通会话上限。
  现在 `cloneForwardedMediaContent` 按目标会话校验：普通会话目标仍要求 ≤200MB
  （400「文件不能超过 200MB」），助手目标不限；复制实体文件前检查磁盘余量。
- **已知剩余限制**：助手文件目前没有「删除文件 / 清理空间」入口（只有 5 分钟内撤回会删媒体，
  清空聊天记录只清视图），长期使用需要手动清理 `.data/media`；页面刷新仍不能续传。

### 客户端

- `ChatView.stageFiles()`（拖拽暂存）与 `pickFiles()`（回形针/文件选择）：助手会话不做
  `> MAX_FILE_BYTES` 拦截；普通会话保持原 200MB 拦截与提示。
- `FileTransferAssistant` 说明卡：`单个文件 不限大小（只受服务器磁盘剩余空间限制）`，
  保留 `data-testid="file-transfer-limit-size"`；分片说明与格式分组不变。
- 聊天头部副标题：`文件传输助手 · 单文件不限大小 · 一次最多 9 个`；回形针 title：
  `发送文件（单个不限大小，一次最多 9 个）`；拖拽遮罩按会话区分（助手「单个文件不限大小」）。
- `api.completeUpload` 超时按文件大小放宽（约 10MB/s 估算，最少 60 秒、最多 30 分钟），
  超大文件合并不会被原 60 秒控制接口超时掐断。

### 边界 / 不做

- 不设上限 ≠ 物理无限：服务器磁盘（含 512MB 留白）是唯一上限，磁盘不足会明确报错；
- 普通单聊/群聊仍是 200MB（产品规则，不是遗漏）；一次最多 9 个文件的选择上限不变；
- 仍不做对象存储 / 断点续传管理器 / 病毒扫描；页面刷新仍会丢失未完成的文件选择；
- 合并中途失败时已追加的部分分片无法回滚，需重新上传该文件（清理任务会删除临时目录）。

### 验收（2026-11-30 本地）

| 项 | 结果 |
|---|---|
| 类型检查 | server / app `tsc --noEmit` 均 0 错误 |
| 服务端测试 | `node --test server/test/*.test.ts` **624 / 624 通过**（新增助手无上限、配额豁免、安全整数、并发预留、转发上限、磁盘留白用例） |
| E2E · 助手 | `scripts/test-file-transfer-assistant.mjs` 全绿：说明卡「不限大小」；普通单聊 200MB+1 仍被拦；多设备 / 隔离 / 手机端 0 溢出 / 0 console/pageerror |
| E2E · 大文件 | `scripts/test-large-file-transfer.mjs` 全绿：**250MB**（超过 200MB 上限）真实上传 50 片、分片重试、下载 SHA-256 一致、签名短链 + Range 206、第二设备、手机端 0 溢出 |
| 旧回归适配 | 两个 E2E 的「侧栏第一条」断言适配「泡泡 AI 助手固定在文件传输助手上方」；`audit2-fixes` 配额用例改用普通单聊 |
| 部署 | VPS 生产 `mx33zbll-kb85lw`（2026-11-30）；提醒中心公告 **v0.9.44**「文件传输助手：单个文件不再设上限」 |
| 线上实测 | 助手会话 init 201MB → 200；普通单聊 init 201MB → 400「文件不能超过 200MB」；上传会话已取消清理 |
| 审计热修上线 | 2026-11-30 18:27 服务端热修（build `mx33zbll-kb85lw` 不变，前端未动）：线上第二个 20GB init → 400「服务器磁盘空间不足」；首个 20GB → 200（随即取消） |
| 截图 | `shots/file-transfer-0*.png`、`shots/large-file-0*.png` |

### 极限实测（2026-11-30）

- **代码层硬上限**：`size` 必须是安全整数；`Number.MAX_SAFE_INTEGER + 1` → 400「文件大小不正确」。
  `Number.MAX_SAFE_INTEGER`（约 8 PiB）本身不会触发代码上限，会先被磁盘检查拒绝。
- **实际强制上限 = media 目录可用空间 − 512MiB 留白**：
  - 本机（186.00 GiB 可用）：上限 **185.50 GiB**；上限 −5MiB 放行，+5MiB 返回磁盘不足；
  - 线上 VPS（28.21 GiB 可用，2026-11-30 测量）：上限 **27.71 GiB**；上限 −5MiB 放行，
    +5MiB 返回磁盘不足；10 GiB init 放行（未真传，避免占用线上空间）。
- **真实上传**：5 GiB（1024 片）与 20 GiB（4096 片）均成功；20 GiB 分片上传 18.5s、
  complete 50.5s、HEAD `Content-Length` 正确、尾部 `Range` 206；合并期间峰值额外占用
  **20.02 GiB**（≈1 倍文件大小，证明「逐片追加后立即删除」生效，不是 2 倍）。
- **结论**：产品层不设上限；能传多大 = 服务器磁盘剩余空间（减 512MiB 留白）。线上当前约
  **27.7 GiB**，会随媒体占用变化；耗时由上传带宽决定（分片空闲 20s 超时，complete 最多等 30 分钟）。

## 不做

- 不做「给好友发文件到助手中转」、不做云端收藏、不做跨账号共享；
- 不做对象存储/断点续传/病毒扫描（生产前置项，已在 README 已知限制里注明）；
- 不新增 `media.name` 列，文件名继续随文件消息 content 传递（沿用 FILE_MESSAGES_SPEC）。
