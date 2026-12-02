# 大文件传输（200MB · 分片 + 断点续传）· 实现契约

状态：**已实现（2026-11-11）**。

> 第三期（2026-11-30）：**文件传输助手取消单文件上限**（只受服务器磁盘剩余空间约束），
> 本文的 200MB 现在只约束普通单聊/群聊。分片、签名下载、Range 仍是助手大文件的通用链路；
> 合并改为逐片追加后立即删除临时分片（峰值≈1 倍文件大小），init 增加磁盘余量检查。
> 完整契约见 [FILE_TRANSFER_ASSISTANT_SPEC.md](FILE_TRANSFER_ASSISTANT_SPEC.md) 第三期。

目标：把聊天/文件传输助手的单文件上限从 50MB 提到
**200MB**，并且公网（Cloudflare Tunnel）也能传——核心是**分片上传**绕开 Cloudflare
单请求 100MB 上限，以及大文件下载改走短时签名链接 + Range。

共享数字（阈值、分片大小、配额、下载阈值）全部在 [`shared/fileTransfer.ts`](shared/fileTransfer.ts)，
客户端提示、服务端校验、E2E 断言共用一份，不要在各处写死。

## 为什么不能只调大数字

1. 服务端 `readRawBody` 把整个请求体缓冲进内存；`MAX_MEDIA = 60MB`。200MB 单请求要么 413，要么吃完内存。
2. 公网域名走 Cloudflare Tunnel，Free/Pro 计划单请求上传上限 **100MB**（Business 200MB、Enterprise 5GB）。
   200MB 单请求在 Cloudflare 边缘就 413，到不了服务器。
3. 客户端/服务端上传超时（5 分钟）对 200MB 慢网不够，且失败只能整包重传。
4. 下载端没有 Range，客户端用 `response.blob()` 整包进内存；200MB 手机端容易 OOM、视频不能拖进度。

所以：**>30MB 的文件分片上传**（每片 5MB），服务端流式写盘、合并后创建 media；
大文件下载用短时签名链接 + Range 交给浏览器原生下载（可续传）。

## 共享常量（`shared/fileTransfer.ts`，Lead 已改好）

| 常量 | 值 | 说明 |
|---|---|---|
| `MAX_FILE_BYTES` | 200 MB | **普通会话**单文件上限（图片仍 20MB、语音 60 秒不变；文件传输助手不设上限） |
| `MAX_FILE_SIZE_LABEL` | `"200MB"` | UI 文案 |
| `UPLOAD_CHUNK_SIZE` | 5 MB | 每片大小 |
| `UPLOAD_CHUNK_CONCURRENCY` | 3 | 客户端并发分片数 |
| `CHUNKED_UPLOAD_THRESHOLD` | 30 MB | 超过才走分片；小于等于仍走原单请求上传 |
| `UPLOAD_SESSION_TTL_MS` | 24h | 未完成上传会话保留时长 |
| `SIGNED_DOWNLOAD_TTL_MS` | 10min | 大文件下载短链有效期 |
| `DIRECT_DOWNLOAD_THRESHOLD` | 50 MB | 超过改用签名短链下载，不再 Blob 整包 |
| `MAX_ACCOUNT_MEDIA_BYTES` | 5 GB | 普通会话 + 朋友圈的单账号媒体总占用上限（文件传输助手不计入） |
| `LARGE_FILE_UPLOAD_NOTE` | 一句说明 | 助手说明卡展示 |

## 服务端（只改 `server/`，新增模块为主）

### 1. 数据库（`server/src/db.ts`，走现有 `ensureColumn`/`CREATE TABLE IF NOT EXISTS` 迁移）

```sql
CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  name TEXT NOT NULL,           -- 已清洗的文件名
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,        -- 文件总字节
  chunk_size INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',  -- open | completed
  media_id TEXT,                -- complete 后写入，重复 complete 幂等返回
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS upload_chunks (
  upload_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (upload_id, chunk_index),
  FOREIGN KEY (upload_id) REFERENCES upload_sessions(id) ON DELETE CASCADE
);
```

新函数：`createUploadSession`、`getUploadSession`、`listUploadChunks`、`upsertUploadChunk`、
`markUploadCompleted`、`deleteUploadSession`、`sumMediaBytesByOwner`、
`cleanupExpiredUploadSessions(db, now)`（返回要删的目录列表，由调用方删文件）。

### 2. 新模块 `server/src/uploads.ts`

- 临时目录：`<mediaDir>/uploads/<uploadId>/<index>.part`；每次启动 `mkdirSync(...,{recursive:true})`。
- `writeChunkToFile(req, filePath, maxBytes)`：**流式**写盘（`createWriteStream` + `data` 事件计数），
  不把 5MB 以上的分片整体塞进 Buffer；超过 maxBytes 返回 413。
- `mergeChunksToMedia(...)`：按 index 顺序 `createReadStream` 串接写入最终
  `<mediaDir>/media_<uuid>.<ext>`，返回 size；未知扩展名用 `.bin`。
- `cleanupExpiredUploads(db, mediaDir)`：删过期会话行 + 临时目录；`setInterval(..., 15min).unref()`
  在 `createApp` 里启动，并在启动时先跑一次。
- `parseByteRange(header, size)`：只支持单区间 `bytes=a-b` / `bytes=a-` / `bytes=-n`，
  返回 `{start,end}|null|"invalid"`。
- `streamFile(req,res,filePath,mime,{name, inline})`：带 `Accept-Ranges: bytes`、
  `206`/`Content-Range`、`416`/`Content-Range: bytes */size`、HEAD、`attachment` 时
  `Content-Disposition: attachment; filename="fallback.ext"; filename*=UTF-8''<encoded name>`、
  `X-Content-Type-Options: nosniff`、`Cache-Control: private, max-age=0, must-revalidate`（签名下载）

### 3. HTTP 接口（`server/src/http.ts`）

鉴权规则：除 `/api/media/:id/signed` 外都要求 Bearer 登录；**签名下载路由必须放在统一鉴权
`if (pathname.startsWith("/api/"))` 之前**（和表情缩略图公开路由同层）。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/uploads` | body `{conversationId,name,size,mime?}`；校验成员、文件名清洗、扩展名黑名单、`1 ≤ size ≤ MAX_FILE_BYTES`、账号配额；返回 `{upload:{id,chunkSize,size,name,mime,received:[]}}` |
| PUT | `/api/uploads/:id/chunks/:index` | 原始二进制 body；仅 owner；`0 ≤ index < total`；分片期望大小 = 最后一片 `size-index*chunkSize`、其余 `chunkSize`；流式写盘；重复上传幂等覆盖；返回 `{uploadId,received:number[]}` |
| GET | `/api/uploads/:id` | 仅 owner；返回 `{upload:{id,name,size,mime,chunkSize,received,completed,mediaId?}}`，供断点续传查询 |
| POST | `/api/uploads/:id/complete` | 校验所有分片齐全且总大小匹配 → 合并 → `createMedia` → 标记 completed；返回 `{media:{id,mime,size,name,createdAt}}`；重复调用返回同一 media（幂等） |
| DELETE | `/api/uploads/:id` | 取消未完成会话（删行 + 临时目录）；已完成返回 400 |
| POST | `/api/media/:id/download-url` | 登录且是会话成员；body `{name?}`；返回 `{url,expiresAt}`，url=`/api/media/<id>/signed?token=...`；token 用 HMAC(APP_SECRET) 签 `{mediaId,name,exp}`，10 分钟有效 |
| GET/HEAD | `/api/media/:id/signed?token=` | 公开（不要求 Bearer）；校验签名/有效期/media 存在；用 `streamFile` 返回附件 + Range，Content-Disposition 用 token 里的原名 |
| GET/HEAD | `/api/media/:id` | 原有鉴权不变，补上 Range/206/416/Accept-Ranges（图片/语音仍 inline） |

错误文案：
- 超过上限：`文件不能超过 200MB`
- 配额：`账号文件空间不足（上限 5GB），请先清理聊天记录`
- 分片不完整：`分片不完整，请重试`
- 分片大小不对：`分片大小不正确`
- 会话不存在/过期：`上传会话不存在或已过期`
- 非 owner：`你不在这个会话里`（或 404，保持和现有媒体鉴权一致）

单请求上传（≤30MB 客户端会走这条路）保持原逻辑；仅在必要处把提示文案换成共享常量。

### 4. 服务端测试（`server/test/api.test.ts` 或新 `server/test/uploads.test.ts`）

1. 分片上传完整链路（用 12MB 文件 → 5MB/5MB/2MB 三片）：init → 3 次 PUT → GET status 收到 [0,1,2]、
   complete 返回 media、size/mime 正确；
2. 缺一片 complete → 400；分片 index 越界 → 400；分片大小不对 → 400；重复 PUT 幂等；
3. 重复 complete 返回同一 media id；
4. `size = MAX_FILE_BYTES + 1` init → 400；`.exe` init → 400；
5. 跨账号：B 对 A 的 upload PUT/complete/GET → 403；B 对 A 的媒体 `download-url` → 403；
6. 签名下载：`download-url` 返回 url；不带 Authorization GET → 200 且字节一致；
   篡改 token → 401；其他媒体 id 的 token → 401；
7. Range：`Range: bytes=0-99` → 206、`Content-Range: bytes 0-99/<size>`、长度 100；
   非法 Range → 416；普通 GET 返回 `Accept-Ranges: bytes`；
8. 配额：向 db 直接插入大 size 的 media 行把 owner 撑到接近 5GB，再 init 200MB → 400；
9. 清理：构造过期 session（改 `updated_at`）→ `cleanupExpiredUploads` 删除行与目录。

## 客户端（只改 `app/src/`）

### 1. `app/src/api.ts`

- `uploadMedia` 保持现有签名/返回值，**内部按大小自动分片**：
  - `file.size > CHUNKED_UPLOAD_THRESHOLD && options.name` → 新流程 `uploadChunked`；
  - init → 并发 3 个分片 PUT（XHR，带 `upload.onprogress` 聚合到 `options.onProgress`，
    `signal` 中止 → abort 在途 XHR + `DELETE /api/uploads/:id`）；
  - 单分片失败自动重试 3 次（指数退避）；全部成功后 complete，返回 media；
  - 每片使用空闲超时 20 秒（有进度就重置），不再套用整文件 5 分钟总超时；
  - 401 时清 token；错误文案直接用服务端 error。
- 新增 `createMediaDownloadUrl(mediaId, name)` → `POST /api/media/:id/download-url`。
- 新增内部 `startUpload/getUpload/putChunk/completeUpload/abortUpload` 类型与函数
  （`UploadSessionInfo` 等类型放 `app/src/types.ts` 或 api.ts 内）。

### 2. `app/src/components/MediaMessage.tsx`（FileMessage 下载）

- `content.size > DIRECT_DOWNLOAD_THRESHOLD`：点击下载时先取签名短链，再触发一个
  `<a href={url} rel="noopener">` 点击（不需要 `download` 属性，服务端 Content-Disposition 给原名）；
  下载期间按钮显示「下载中…」并禁用；失败 toast「下载失败」。
- ≤50MB 保持原有 Blob 下载逻辑（现网/E2E 已覆盖）。

### 3. `app/src/components/FilePreview.tsx`（大文件不进预览）

- 打开预览时若 `file.size > DIRECT_DOWNLOAD_THRESHOLD`，不要 `fetchMediaBlob`；
  直接显示「文件较大（xx MB），请下载后用本地应用打开」+ 下载按钮（走签名短链）。
- 保留现有 docx 25MB / xlsx 30MB / 文本 1MB 等上限。

### 4. `app/src/components/FileTransferAssistant.tsx`

- 说明卡规则行标题自动变成「单个文件最大 200MB」（已用共享常量，无需改数字）；
- 在限制区补一行 `LARGE_FILE_UPLOAD_NOTE`（分片上传说明）。

### 5. `app/src/components/ChatView.tsx`

- 拖拽遮罩/输入区如果有写死的「50MB」文案，改成 `MAX_FILE_SIZE_LABEL`；
- 其余逻辑不用动：文件批量发送（`onSendFileBatch`）已经通过 `api.uploadMedia` 的
  `onProgress/signal` 支持进度和取消，分片对上层透明。
- 客户端拦截仍用 `MAX_FILE_BYTES`（200MB），提示沿用「文件不能超过 200MB」。

## E2E（`scripts/test-large-file-transfer.mjs`，新建）

独立端口 8803 + 独立库 `.data/large-file-test.db`，`STATIC_DIR` 指向构建快照；
真实上传 **200MB**（`fs.ftruncateSync` 生成稀疏文件，内容全 0），覆盖：

1. 200MB 文件走分片：监听 `page.on("request")`，断言出现 `POST /api/uploads` 且
   `PUT /api/uploads/:id/chunks/:i` 分片数 = `ceil(200MB/5MB)`（40 片），每片请求体 ≤ 5MB；
2. 分片失败重试：用 `page.route` 让某一个分片第一次 abort，断言最终仍上传成功（<=3 次重试）；
3. 200MB 文件卡片出现、大小为「200 MB」；200MB+1 的文件被客户端拦截（toast 含 200MB，无上传请求）；
4. 下载：点击文件卡片下载（>50MB 走签名短链），Playwright download 落盘后流式计算 SHA-256
   与源文件一致；直接 `curl` 签名 URL 不带 Authorization 也能拿到字节；
5. Range：对签名 URL 发 `Range: bytes=0-99` 断言 206 + 长度 100；
6. 同账号第二设备打开助手能看到这张 200MB 文件卡片；
7. 390×844 手机端无横向溢出；0 console/pageerror；
8. 截图：`shots/large-file-01-upload.png`、`-02-download.png`、`-03-mobile.png`。

建议先在独立库上验证，再跑一次 50MB 以下旧用例（`test-file-transfer-assistant.mjs`）确认单请求路径不回归。

## 验收

- `node scripts/build.mjs`、server/app `tsc --noEmit` 通过；
- `node --test server/test/*.test.ts` 全绿（含新增分片/签名/Range/配额用例）；
- 新 E2E 全绿：200MB 上传（40 片）+ 分片重试 + 签名下载字节一致 + Range 206 + 手机端 0 溢出；
- 旧回归：`scripts/test-file-transfer-assistant.mjs`、`scripts/test-files-formats.mjs`、`scripts/test-files.mjs` 全绿；
- 公网 `https://paopao0515.com` 实测 200MB 上传成功（Cloudflare 不再 413）；
- 文档：README / FILE_MESSAGES_SPEC / FILE_TRANSFER_ASSISTANT_SPEC / BUGFIXES 更新，公告随发布同步。

## 不做

- 不做对象存储/CDN（方案 C，后续演进）；
- 不做跨刷新恢复上传（File 对象刷新即丢失，做到「按片重试/暂停继续」即可）；
- 不做病毒扫描、不做服务端视频转码；
- 不改桌面打包结构。
