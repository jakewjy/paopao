# 文件消息（任意格式）· 实现契约

状态：**已实现（2026-11-10）**。

> 第二期补充（2026-11-11）：单文件上限从 50MB 提升到 **200MB**。超过 **30MB** 的文件由客户端自动
> 分片上传（5MB/片、3 并发、单片失败自动重试，不占整包内存），服务端流式写盘后合并；大文件下载改走
> 10 分钟签名短链 + Range（浏览器原生下载/续传），不再整包 Blob 进内存。完整契约见
> [LARGE_FILE_TRANSFER_SPEC.md](LARGE_FILE_TRANSFER_SPEC.md)。下面 50MB 的表述是第一期历史口径。

> 第三期（2026-11-30）：文件传输助手**单文件不设上限**（只受服务器磁盘剩余空间约束），
> 本文件里的 200MB 现在只约束普通单聊/群聊；助手媒体也不占 5GB 账号配额。完整契约见
> [FILE_TRANSFER_ASSISTANT_SPEC.md](FILE_TRANSFER_ASSISTANT_SPEC.md) 第三期。

> 后续补充（2026-11-11）：新增「文件传输助手」自会话（只属于自己的会话，见
> [FILE_TRANSFER_ASSISTANT_SPEC.md](FILE_TRANSFER_ASSISTANT_SPEC.md)）。同一轮把**单文件 50MB**
> 从客户端提示升级为**服务端硬校验**（超过返回 400「文件不能超过 50MB」），并给一次文件选择加上
> **最多 9 个** 的上限（与一次最多 9 张照片一致，在 `ChatView.pickFiles` 里截断并提示；
> 服务端仍是按单个文件请求处理，不感知客户端批次）。
> 50MB / 9 个 / 扩展名黑名单的前后端共用定义在 [`shared/fileTransfer.ts`](shared/fileTransfer.ts)。

> 后续补充：文件在线预览已于同日实现，点击文件卡片可直接查看 PDF / 图片 / 音视频 / 文本 /
> Word / Excel，见 [FILE_PREVIEW_SPEC.md](FILE_PREVIEW_SPEC.md)。本文件「不做」一节里的“不做文件在线预览”
> 已不再适用。

实现注记：最终代码采用「除可执行/安装包外全部放行」的扩展名黑名单，没有新增 `media.name` 列；
文件名随文件消息的 `content` 传递并在服务端清洗（控制字符、路径分隔符、120 字符上限），
下载由客户端取回 Blob 后触发保存，服务端对非图片/语音媒体返回 `attachment` + `nosniff`。
服务端测试见 `server/test/api.test.ts` 末尾的「file messages support many document formats…」，
浏览器回归见 `scripts/test-files-formats.mjs`。

## 目标

聊天里除了图片、语音，还能发送**任意常见格式的文件**（PDF、Word、Excel、PPT、WPS、TXT/MD/CSV、ZIP/RAR、视频、音频、代码、设计稿等），
接收方看到文件卡片，点击即可下载，文件原名保留（中文名、空格、括号均可）。

## 规则

- **普通会话**单个文件上限 **200 MB**（图片仍为 20 MB，语音仍为 60 秒）；文件传输助手不设上限（只受磁盘空间约束，见共享常量 `maxFileBytesForConversation`）。≤30MB 走单请求上传、>30MB 自动分片（5MB/片），服务端在两处都校验，普通会话超过返回 400。一次文件选择最多 **9 个**（客户端截断并提示，与照片一致）。
- 文件名：保留用户原名；服务端做防路径穿越清洗（取 basename，去掉控制字符与 `\`、`/`），
  去首尾空白，最长 160 字符（超长时截断主体、保留扩展名）；清洗后为空则回退为 `文件.<ext>`。
- 扩展名黑名单（不允许发送可执行/安装包类）：`exe, msi, msp, msix, msixbundle, appx, bat, cmd, com, scr, pif, cpl, dll, sys, drv, vbs, vbe, wsf, wsh, ps1, psm1, dmg, pkg, mpkg`。
  其余扩展名全部允许；没有扩展名也允许（按 `application/octet-stream`）。
- Content-Type 由**服务端根据扩展名**决定（不信任客户端 MIME），未知扩展名回退 `application/octet-stream`。
- 文件消息下载响应：`Content-Disposition: attachment`（RFC 5987 `filename*=UTF-8''…` + ASCII 回退名）、`X-Content-Type-Options: nosniff`。
  图片/语音消息的媒体响应保持原来的 `inline` 行为不变。
- 文件消息在群聊、单聊、情侣模式里都能发送；不参与新功能开关。

## 消息类型与内容

- 新增消息类型 `"file"`（服务端 `MessageType` 与客户端 `MessageType` 同步增加）。
- 文件消息 `content` 为 JSON 字符串：
  ```json
  {"mediaId":"media_xxx","name":"产品计划.pdf","mime":"application/pdf","size":123456}
  ```
- 服务端以数据库里的 media 记录为准重新写出 `mime`、`size`、`name`，不直接信任客户端提交的 name/mime/size；
  客户端的 `name` 仅用于校验一致性（可忽略差异，但必须校验 media 存在、属于发送者、属于当前会话）。

## 服务端改动（只改 `server/` 目录）

### 1. `server/src/types.ts`
- `MessageType` 增加 `"file"`。
- `MediaRecord` 增加 `name?: string | null`。

### 2. `server/src/db.ts`
- `media` 表增加可空列 `name TEXT`；用现有的 `ensureColumn(db, "media", "name", "TEXT")` 加迁移，不要改老数据。
- `createMedia(...)` 增加可选 `name` 参数并写入；`getMedia`、`listMediaByOwner` 返回 `name`。
- `normalizeMessageContent` 支持 `type === "file"`：
  - 仍要求 mediaId 存在、ownerId === senderId、conversationId 匹配（沿用现有 media 分支）。
  - `name` 取 `parsed.name || media.name`，经清洗后非空；否则 400「文件名不正确」。
  - 返回 `{"mediaId","name","mime","size"}`（mime/size 用数据库记录）。
  - 不限制 mime 家族（文件消息允许任意类型）。
- 消息表本身不用改（type 是 TEXT）。

### 3. `server/src/http.ts`
- 媒体上传接口 `POST /api/conversations/:id/media`：
  - 若 URL 带 `?name=<encodeURIComponent 的文件名>`，走**文件上传**分支：
    - 清洗文件名、检查扩展名黑名单，命中则 400「该格式不支持发送」。
    - 读取上限 `MAX_FILE = 50 * 1024 * 1024`；空文件 400。
    - 扩展名 → MIME 映射（见下）；未知扩展名 `application/octet-stream`。
    - 落盘 `<mediaId>.<ext>`（无扩展名则 `<mediaId>.bin`），`createMedia(..., name)`。
    - 返回 `{ media: { id, mime, size, name, createdAt } }`。
  - 不带 `name` 时保持现有图片/语音逻辑（`MIME_EXT` + magic 校验）不变。
  - 原有“图片/语音不合规”错误提示保持。
- `GET /api/media/:id`：
  - 若 media 有 `name`：`Content-Type` 用 media.mime；`Content-Disposition: attachment; filename="<ASCII 回退>"; filename*=UTF-8''<percent-encoded>`；
    `X-Content-Type-Options: nosniff`。
  - 若没有 `name`：行为与现在完全一致（inline），可另外补上 nosniff。
- 兼容：`POST /api/conversations/:id/messages` 的 `body.type` 允许 `"file"`。
- 扩展名 → MIME 映射至少覆盖：
  `pdf, doc, docx, xls, xlsx, ppt, pptx, wps, et, dps, pages, numbers, key, odt, ods, odp, rtf, ofd, epub, mobi, azw3,
  txt, md, markdown, csv, tsv, json, xml, yaml, yml, log, ini, conf,
  zip, rar, 7z, tar, gz, tgz, bz2, xz,
  mp3, wav, m4a, aac, flac, ogg, opus, amr,
  mp4, mov, m4v, avi, mkv, webm, mpg, mpeg, 3gp,
  heic, heif, bmp, tiff, tif, ico, svg,
  js, mjs, jsx, ts, tsx, py, java, c, cpp, h, hpp, go, rs, php, rb, swift, kt, kts, sql, html, htm, css, scss, sh, apk, jar`
  （可自行补 `log`、`csv` 等常见项；重点是不能出现明显错误的 Content-Type）。

### 4. `server/src/realtime.ts`
- `message:send` 接受 `event.messageType === "file"`（与 image/voice 并列）。

### 5. `server/test/api.test.ts`
新增测试（不要动旧断言）：
1. 用 `?name=产品计划.pdf` 上传 PDF 字节（以 `%PDF-1.4` 开头）→ 200，`media.name === "产品计划.pdf"`、`media.mime === "application/pdf"`；
   发送 `type: "file"` 消息 → 200 且 content 解析出 name/mime/size；
   对方 GET `/api/media/:id` → 200、`content-disposition` 含 `attachment`、`filename*=UTF-8''` 解码后是原名、`x-content-type-options: nosniff`。
2. 上传 `.exe` → 400。
3. 文件名 `../../etc/passwd.txt` → 存成 `passwd.txt`（或至少不含路径分隔符）。
4. 文件消息 media 不属于该会话/发送者 → 400（可复用未上传 media 或他人 media）。
5. 未带 `name` 的老图片上传仍正常（旧测试已覆盖，确认不回归）。

## 客户端改动（只改 `app/src/` 目录）

### 1. `app/src/types.ts`
- `MessageType` 增加 `"file"`。
- `MediaUpload` 增加 `name?: string`。

### 2. `app/src/api.ts`
- `uploadMedia(conversationId, file, options?: { name?: string })`：
  - 带 `name` 时请求 `/api/.../media?name=${encodeURIComponent(name)}`，Content-Type 用 `file.type || "application/octet-stream"`。
  - 返回值含 `name`。

### 3. `app/src/App.tsx`
- `sendMedia(file, type: "image" | "voice" | "file", meta?)`：
  - `file` 类型调用 `api.uploadMedia(id, file, { name: meta?.name ?? file.name })`。
  - 乐观消息的 `type` 用 `"file"`，content JSON 带 `name`、`mime`、`size`；其余幂等/超时逻辑与图片一致。

### 4. `app/src/components/MediaMessage.tsx`
- 新增 `FileContent` 类型与 `parseMediaContent` 的 `"file"` 分支。
- 新增 `FileMessage` 组件：
  - 文件卡片：扩展名徽标（按类别着色：pdf/文档/表格/演示/图片/压缩包/音视频/代码/其他）、文件名（超长省略，title 显示全名）、大小（KB/MB 格式化）、下载按钮。
  - 点击下载时用 `fetchMediaBlob(mediaId)` 拿 Blob → `URL.createObjectURL` → 临时 `<a download={name}>` 触发保存 → revoke；下载中禁用按钮、失败显示「下载失败」。
  - 不预加载文件内容，渲染时不能自动请求文件。
  - 根节点 `data-testid="file-message"`，下载按钮 `data-testid="file-download"`。
- 导出 `formatFileSize` 供复用（可在组件内部）。

### 5. `app/src/components/ChatView.tsx`
- `onSendMedia` 类型扩展为 `"image" | "voice" | "file"`，meta 增加 `name?: string`。
- `MessageBubble` 渲染：`message.type === "file"` 且 content 解析成功 → `<FileMessage content={...} />`，仍套 `media-bubble` 样式并显示时间。
- 输入区：
  - 在图片按钮前加回形针按钮（`title="发送文件"`，`data-testid="attach-file"`），点击触发隐藏的 `<input type="file" multiple data-testid="file-input" hidden>`（不要设 accept，允许所有格式）。
  - 选中文件后逐个校验：扩展名黑名单（与服务端一致）→ toast「该格式不支持发送」；普通会话 `size > MAX_FILE_BYTES（200MB）` → toast「文件不能超过 200MB」，文件传输助手跳过这条大小拦截（只受磁盘约束）；然后按顺序 `await onSendMedia(file, "file", { name: file.name })`，复用现有 `uploading` 状态与「正在发送…」提示；完成后清空 input。
  - 图片选择失败提示改为「请选择 JPG/PNG/WebP/GIF 图片，或用回形针发送文件」。
- 现有可能把图片/语音当媒体处理的分支（如最后一条已读状态、空列表等）也要把 `file` 视为媒体消息。

### 6. `app/src/components/Sidebar.tsx`
- 预览：`file` → `［文件］<文件名>`（解析 content JSON，解析失败回退「［文件］」）。

### 7. `app/src/components/Icon.tsx`
- 新增图标 `paperclip`、`file`、`download`（24×24、stroke 风格与现有图标一致）。

### 8. `app/src/styles.css`
- 追加 `.file-message` 卡片样式（宽度自适应、最大 320px、圆角与现有气泡一致、浅色/深色主题与 own 消息都要可读）；
- 扩展名徽标 `.file-badge`，按类别 `.file-badge.pdf/.doc/.sheet/.slide/.image/.archive/.media/.code/.other` 着色；
- `.file-name`（单行省略）、`.file-size`、`.file-download`、`.file-message.loading/.error`；
- 移动端不要溢出。

## 验收

- `pnpm build`（等价于 `node scripts/build.mjs && tsc ...`）通过；`node --test server/test/*.test.ts` 全绿。
- 浏览器端双账号实测：林一给苏晚发 PDF/Word/ZIP/MP4，苏晚实时看到文件卡片，点击下载得到原文件；侧栏预览显示［文件］；图片、语音不回归。
- 无 console/pageerror。

## 不做

- 不做对象存储、病毒扫描（生产上线前必须补，文档里注明）；大文件支持分片重试与单片续传，但不支持页面刷新后的跨会话续传。
- 不改桌面版打包结构（由 Lead 最后统一重新打包）。
- 不改 `FILE_MESSAGES_SPEC.md` 之外的文档（README 由 Lead 更新）。
