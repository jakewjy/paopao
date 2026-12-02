# 文件拖拽发送（桌面文件拖入聊天区）· 实现契约

状态：**已实现（2026-11-11）**。

> 后续（2026-11-11 大文件第二期）：单文件上限已从 50MB 提升到 **200MB**，超过 30MB 自动分片上传，
> 大文件下载改走签名短链 + Range；本文里的 50MB 是当时口径，当前以 [LARGE_FILE_TRANSFER_SPEC.md](LARGE_FILE_TRANSFER_SPEC.md) 为准。

> 第三期（2026-11-30）：文件传输助手**单文件不设上限**；下面的 200MB 只约束普通单聊/群聊，
> 拖进助手会话的超大文件不再被客户端拦截（仍受服务器磁盘剩余空间约束）。


本契约是 [PHOTO_DRAG_SPEC.md](PHOTO_DRAG_SPEC.md) 的扩展：照片拖拽的交互保持不变，
任意其它文件也能从桌面/Finder/资源管理器直接拖进聊天区，进入待发送区，确认后上传发送。
「非照片文件不上传，其它文件请用回形针发送」这条旧规则作废，见 PHOTO_DRAG_SPEC.md 的更新注记。

## 目标

1. 把电脑里的任意文件（PDF、Word/Excel/PPT/WPS、ZIP/RAR/7Z、视频/音频、代码、HEIC 等）直接拖进
   正在打开的聊天窗口，松手后进入输入框上方的待发送区，**确认后才上传并发送**。
2. 同一次拖拽里的照片和文件可以混合：照片进缩略图区、其它文件进文件列表，一个按钮统一确认。
3. 拖到聊天区以外的位置不再让浏览器直接打开文件、把页面跳走（整个窗口兜底）。
4. 复用已实现的文件消息协议（`type: "file"`、单文件上限、服务端扩展名黑名单与文件名清洗），
   普通会话上限以 `shared/fileTransfer.ts` 的 `MAX_FILE_BYTES` 为准（当前 200MB；文件传输助手
   不设上限，按会话用 `maxFileBytesForConversation` 判断），>30MB 自动分片，见
   [LARGE_FILE_TRANSFER_SPEC.md](LARGE_FILE_TRANSFER_SPEC.md)），
   **不改服务端**。

## 交互规则

### 1. 拖入

- 拖拽范围：整个聊天面板（消息列表 + 输入区），单聊、群聊、情侣模式、文件传输助手一致。
- 文件进入聊天区时显示虚线遮罩：标题「松手添加文件」，
  说明「照片先预览确认 · 文件确认后统一发送 · 单个不超过 <MAX_FILE_SIZE_LABEL>」。
- 离开聊天区、松手、或拖的不是文件时遮罩消失。在子元素之间移动不闪。
- 拖拽内容按类型分流：
  - 照片（JPG/PNG/WebP/GIF/HEIC/HEIF，按 MIME 或扩展名判断）→ 照片待发送区（原逻辑不变）。
  - 其它所有文件 → 文件待发送区。
  - 文件夹 → 拦截，提示「暂不支持发送文件夹，请先压缩成 ZIP」。
  - 文字、链接、网页元素等非文件内容 → 忽略，不显示遮罩。
- 待发送区已有内容时继续拖入：追加到对应区域，不清空已有内容。

### 2. 文件待发送区

- 每个文件一行：扩展名徽标（沿用文件卡片的分类配色 `.file-badge`）、文件名（超长单行省略、
  `title` 显示全名）、大小（B/KB/MB/GB）、移除按钮。
- 待发送区标题显示数量：「N 个文件待发送」；照片和文件混合时显示「P 张照片 · F 个文件待发送」。
- 「清空」按钮同时清空照片和文件。
- 单次最多 **9 个文件**（与产品内「一次最多 9 个文件」一致）；普通会话单个文件上限 **以共享常量为准**
  （`MAX_FILE_BYTES`，当前 200MB；文件传输助手不设上限），客户端只做提前拦截，最终以服务端校验为准；
  空文件（0 字节）不能发送。
- 扩展名黑名单与服务端一致（`exe, msi, msp, msix, msixbundle, appx, bat, cmd, com, scr, pif,
  cpl, dll, sys, drv, vbs, vbe, wsf, wsh, ps1, psm1, dmg, pkg, mpkg`），命中不进入待发送区。
- 文件进入待发送区时**不上传、不发送**，只做本地校验。
- 文件行不能预览、不能编辑；聊天消息发出后才有文件卡片和在线预览。
- 部分文件被拒时提示聚合文案：「已添加 N 个文件，M 个被跳过（原因）」；
  全部被拒时提示第一条失败原因（`该格式不支持发送` / `文件不能超过 ${MAX_FILE_SIZE_LABEL}` / `空文件不能发送` /
  `一次最多添加 9 个文件`）。

### 3. 确认发送

- 底部确认按钮文案：
  - 只有照片：「发送 N 张照片」（保持 PHOTO_DRAG_SPEC 原文案）；
  - 只有文件：「发送 N 个文件」；
  - 混合：「发送 N 项」。
- 发送中按钮禁用并显示「发送中…」；条目不可移除、不可清空；照片后台准备未完成时按钮禁用，
  提示「正在处理照片…」。
- 发送中显示整批上传进度：「正在发送 N 项… 已上传 42%」，提示区每秒刷新已用秒数；
  右下角多一个「取消」按钮（`data-testid="photo-draft-cancel"`），点一下中止在途上传，
  没传完的条目留在待发送区且不标红，可以重新点发送。
- 上传请求空闲 20 秒没有新进度就判定网络卡死并中止（总预算 45 秒起、最多 5 分钟），
  失败行标红显示「上传超时：网络卡住了，请重试」，点确认即可重试；不再无限「发送中…」。
- 上传顺序：先照片（3 路并行，原逻辑），再文件（3 路并行）；同一类内按用户添加顺序写入聊天，
  接收方看到的顺序稳定。
- 上传期间 `uploading` 置位，输入区其它发送入口一并禁用（与原照片流程一致）。
- 全部成功：对应条目移出待发送区；照片和文件都空后待发送区整体消失。
- 部分失败：失败的文件行保留并标红，`title` 与行内文字显示失败原因，可再次点确认重试；
  提示「有 N 个文件发送失败：<原因>」。
- 发送期间再拖入：提示「文件正在发送，请稍候再添加」，不改变当前批次。

### 4. 拖到聊天区以外

- 在 `window` 上兜底监听 `dragover`/`drop`：凡是含文件的拖放，只要目标不在聊天面板内，
  一律 `preventDefault()` —— 浏览器不会直接打开文件、不会跳走页面。
- 没有打开会话时同样兜底，不报错、不显示遮罩。
- 这不是新的投放区：拖到侧栏/顶栏不会发送文件。

### 5. 不改变的既有行为

- 「发送图片」按钮仍先进入照片待发送区。
- 回形针「发送文件」按钮仍是一次选择后立即上传发送（不进入待发送区）。
- 照片仍最多 9 张、单张 20MB、后台 2 条准备队列、大 JPEG 压缩、3 路并行上传、点击预览大图。
- 服务端文件消息协议、单文件上限、扩展名黑名单、文件名清洗、下载/预览行为全部不变。

## 改动文件

- `app/src/components/ChatView.tsx`：
  - 拖拽状态从「照片」扩展为「文件」，拖入时按类型分流；
  - 新增文件待发送区状态 `pendingFiles` / `sendingFiles`，与照片待发送区统一渲染、统一确认；
  - 新增 `stageFiles()`（本地校验、聚合提示）、文件发送与失败重试逻辑；
  - `window` 级文件拖放兜底；
  - 遮罩文案与图标改为通用「文件」。
- `app/src/App.tsx`：新增 `sendFileBatch()`，3 路并行上传文件后按顺序写入聊天（复用 `enqueueMediaMessage`、
  `rememberMediaBlob`）；通过 `onSendFileBatch` 传给 ChatView。
- `app/src/types.ts`：新增 `OutgoingFile` / `FileSendResult` / `BatchSendOptions`。
- `app/src/api.ts`：`uploadMedia` 改用 XHR（上传进度、取消、空闲/总超时），大文件按需转分片。
- `app/src/components/ChatView.tsx`（补充）：发送中进度、已用秒数、「取消」按钮与失败重试提示。
- `app/src/styles.css`（补充）：待发送区/拖拽遮罩改用主题变量，深色外观可读。
- `scripts/test-drag-resilience.mjs`：新增发送卡住 / 取消 / 超时恢复 / 深色可见性回归。
- `app/src/styles.css`：文件待发送区行样式、混合标题、遮罩通用化、深色/情侣主题、移动端不溢出；
  文件行列表限高滚动。
- `scripts/test-file-drag.mjs`：新增端到端回归（见下）。
- `scripts/test-photo-drag.mjs`：第 4 步「非照片文件只提示」改为新行为（文件进入待发送区），
  遮罩 testid 跟随重命名。
- `PHOTO_DRAG_SPEC.md`、`APP_README.md`：同步文档。

## 测试

`scripts/test-file-drag.mjs`（双账号端到端，独立数据库）覆盖：

1. 拖入 PDF：遮罩出现 → 松手不发送 → 待发送区出现 1 个文件行 → 确认后对方实时收到文件卡片；
2. 一次拖入 3 个不同格式（PDF / DOCX / ZIP）：按添加顺序进入待发送区，确认后按顺序到达，
   对方下载第一个文件字节一致；
3. 拖入超过单文件上限（`MAX_FILE_BYTES + 1MB`）的文件、`.exe`、空文件：被拦截并提示，不进入待发送区；
4. 混合拖入 1 张照片 + 1 个文件：照片进缩略图区、文件进文件列表，确认后照片和文件都到达对方；
5. 移除单个文件、清空待发送区都正常，且不发送；
6. 发送中再拖入被拒绝；失败重试路径：用路由让第一个文件上传 500，失败行标红，再重试成功；
7. 拖到聊天区以外（侧栏 / 窗口空白）不会跳转页面，`drop` 事件被 preventDefault；
8. 照片回归：拖入照片仍走原待发送区，不确认不发送；
9. 移动端（390px）待发送区不横向溢出，回形针发送文件不回归。

运行方式（独立库，避免污染 `.data/paopao.db`）：

```bash
rm -f .data/file-drag-test.db*
PORT=18889 DB_PATH=.data/file-drag-test.db node server/src/index.ts

PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:18889 node scripts/test-file-drag.mjs
```

回归：`node scripts/build.mjs`、`tsc -p server/tsconfig.json --noEmit`、
`tsc -p app/tsconfig.json --noEmit`、`node --test server/test/*.test.ts`、
`test-photo-drag.mjs`、`test-files-formats.mjs` 全部通过，无 console/pageerror。

### 测试选择器（`scripts/test-file-drag.mjs` 使用）

- 拖拽遮罩：`[data-testid="drop-overlay"]`（替代旧 `photo-drop-overlay`）
- 待发送区根节点：`[data-testid="photo-draft"]`（历史命名保留，现在同时承载照片和文件）
- 照片缩略图：`[data-testid="photo-draft-item"]`；统一确认按钮：`[data-testid="photo-draft-send"]`
- 文件列表：`[data-testid="file-draft-list"]`；文件行：`[data-testid="file-draft-item"]`；
  单行移除：`[data-testid="file-draft-remove"]`
- 聊天里的文件卡片/下载：`[data-testid="file-message"]` / `[data-testid="file-download"]`
- 无会话时的空态面板：`[data-testid="chat-empty"]`（window 兜底仍生效）

## 实现注记

- 文件上限/黑名单不再在 `ChatView.tsx` 里重复维护，统一用 `shared/fileTransfer.ts` 的
  `MAX_FILE_BYTES`、`MAX_FILE_SIZE_LABEL`、`MAX_FILES_PER_PICK`、`isBlockedFileExtension()`；
  回形针选择、拖拽和「文件传输助手」上传说明共用同一份数字，避免三处漂移。
- 文件发送批量逻辑在 `App.tsx` 的 `sendFileBatch()`：最多 3 个上传并行，按添加顺序发布消息，
  复用照片批量相同的乐观消息/幂等链路；照片批次先发、文件批次后发。
- 深色外观（`html[data-appearance="dark"]` 与跟随系统）下，待发送区、文件行、拖拽遮罩全部使用
  `--surface` / `--surface-2` / `--line` / `--fill-1` / `--danger` 等主题变量，浅色/深色都可读。
- window 兜底 `useEffect` 必须放在 `if (!conversation) return` 之前（hooks 顺序），
  否则无会话空态时不注册监听，并会在「空态 → 打开会话」时触发 React hooks 数量变化错误。

## 已知边界

- 文件夹不递归上传（提示先压缩）；拖入文件夹在部分浏览器只暴露 0 字节同名文件，同样会被拦截。
- 不做逐文件上传进度条（发送中只有整批百分比和已用秒数）、拖拽排序、剪贴板粘贴文件。
- 发送中可以「取消」整批上传；取消不会撤回已经发送成功的文件。断点续传见大文件第二期规格。
- 同一类文件按添加顺序发送；照片整体排在文件之前（两类各自保序）。
- 拖拽依赖桌面浏览器/桌面客户端；移动端仍用「发送图片」和回形针入口。
- 服务端已有单文件上限与扩展名黑名单，客户端只是提前校验，最终以服务端为准；
  测试里从 `shared/fileTransfer.ts` 读取上限，改上限不会让测试失效。
