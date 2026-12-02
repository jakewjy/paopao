# 文件在线预览 · 实现契约

状态：**已实现（2026-11-10），2026-11-11 按微信式预览补齐 xlsx、图片手势和文档工具条**。

> 后续（2026-11-11 大文件第二期）：单文件上限已从 50MB 提升到 **200MB**，超过 30MB 自动分片上传，
> 大文件下载改走签名短链 + Range；本文里的 50MB 是当时口径，当前以 [LARGE_FILE_TRANSFER_SPEC.md](LARGE_FILE_TRANSFER_SPEC.md) 为准。

> 第三期（2026-11-30）：文件传输助手不设单文件上限；超过 `DIRECT_DOWNLOAD_THRESHOLD`（50MB）
> 的文件仍不进在线预览，直接给签名短链下载入口，文件大小文案用 `formatFileSize`（支持 GB/TB）。


实现注记：服务端零改动，预览全部走现有 `GET /api/media/:id` + `fetchMediaBlob`，在浏览器里生成
`blob:` URL。PDF 用 Chromium 内置阅读器（`<iframe>` + `navigator.pdfViewerEnabled` 检测），
图片 / 视频 / 音频用原生标签，纯文本用 `<pre>` 渲染。`.docx` 用 `docx-preview` 在客户端解压 OOXML
并排成 DOM（标题、正文、列表、表格、图片、页眉页脚），`.xlsx/.xlsm` 用 `jszip` 解压后解析
workbook / sharedStrings / styles / worksheet，排成带行列号的表格；两者都带底部工具条
（文档翻页 / 缩放，图片缩放 / 旋转）。超过大小上限或解析失败仍回退到下载；
`.doc` / `.wps` / `.rtf` / `.odt` / `.xls` / pptx 与压缩包不解析，给出说明与下载入口。
服务端 `Content-Disposition: attachment` 只影响直接打开链接，不影响 `fetch` 拿 Blob。

## 目标

文件消息不再只有「下载」：点卡片即可在应用内直接查看内容，PDF、图片、视频、音频、文本、
Word、Excel 不用先落盘再找应用打开；不想预览时下载按钮还是原来的一步下载。交互向微信看齐：
图片可以双指 / 滚轮 / 双击缩放、放大后拖动、旋转；Word 可以翻页和缩放；Excel 保留工作表 tab。

## 支持矩阵

| 类型 | 扩展名 / MIME | 行为 |
|---|---|---|
| PDF | `pdf` / `application/pdf` | 应用内嵌 PDF 阅读器（可翻页、缩放、自带下载/打印）；浏览器不支持内置阅读器时显示降级说明 + 下载 |
| 图片 | `png jpg jpeg gif webp bmp svg ico avif heic heif` / `image/*` | 大图居中显示，保持比例，不放大到模糊；支持滚轮 / 双指 / 双击缩放（100%–600%）、放大后拖动、90° 旋转、一键还原；解码失败给降级说明 |
| 视频 | `mp4 mov m4v avi mkv webm mpg mpeg 3gp ogv` / `video/*` | 原生 `<video controls>` 播放，不自动播放 |
| 音频 | `mp3 wav m4a aac flac ogg opus amr` / `audio/*` | 原生 `<audio controls>` 播放 |
| 文本 | `txt md markdown csv tsv json xml yaml yml log ini conf` 与代码扩展名 / `text/*` | 纯文本只读展示，等宽字体；UTF-8 优先、失败回退 GB18030；超过 1 MB 只显示前 1 MB 并提示 |
| Word（docx） | `docx` | 应用内排版预览：解压 OOXML 后用 `docx-preview` 渲染成页面（正文、列表、表格、图片、页眉页脚）；底部工具条显示页码、上一页 / 下一页、缩放（50%–200%）、适应宽度；上限 25 MB，手机 / 窄窗口按容器宽度重排；加密文档、损坏文件与超限文件回退到下载 |
| Excel（xlsx / xlsm） | `xlsx xlsm` | 应用内表格预览：共享字符串、内联字符串、数字 / 百分比 / 日期 / 货币格式、字体加粗 / 颜色、单元格填充、对齐、合并单元格、列宽行高；底部工作表 tab，表头与行号滚动时吸顶；一次最多排 600 行 × 60 列且不超过 3 万个单元格，超出显示「仅显示前 …」；上限 30 MB，加密 / 损坏 / 非 zip 文件回退到下载 |
| 其他 Office | `doc wps rtf odt ofd pages xls et ods numbers ppt pptx dps odp key` | 不解析，提示「暂不支持在线预览」+ 下载 |
| 压缩包 | `zip rar 7z tar gz tgz bz2 xz` | 同上，提示下载后解压 |
| 其他 | 其余类型 | 同上，提示下载后用本地应用打开 |

判断顺序：先看扩展名，扩展名未知时再看媒体 MIME；因此 `产品计划.pdf` 即使
MIME 是 `application/octet-stream` 也能用 PDF 阅读器打开，`预算.xlsx` 即使 MIME 缺失也能解析。

## 交互

- 文件卡片：徽标 + 文件名 + 大小 + 「下载」按钮。点击**卡片主体**（徽标/文件名/大小）打开预览，
  「下载」按钮仍是直接下载，互不影响。
- 卡片大小行追加「· 打开」弱提示，鼠标悬停文件名下划线，键盘可 Tab 到卡片主体回车打开。
- 预览层：
  - 顶部：类型徽标、文件名（超长省略，`title` 显示全名）、`类型 · 大小`、下载、关闭。
  - 内容区按支持矩阵渲染；加载中显示 spinner，失败显示原因 + 重试。
  - `Esc`、关闭按钮、点击预览外圈的空白处都能关闭；打开时锁定页面滚动，焦点进入关闭按钮，
    关闭后焦点回到打开它的卡片。
  - 关闭 / 切换文件时延迟 `URL.revokeObjectURL`（15 秒，避开 PDF / 音视频卸载后的迟到请求），
    不留长期内存泄漏；打开预览不会自动下载。
  - 移动端全屏铺满，`env(safe-area-inset-*)` 留白，不横向溢出。
  - 预览层里的「下载」用已加载的 Blob 直接触发保存，文件名保持原名，不再请求服务端。
- 图片工具条：缩小 / 百分比（点击还原）/ 放大、旋转 90°、还原。双击在 100% 与 250% 之间切换；
  放大后单指 / 鼠标拖动查看；双指捏合以中点为锚点缩放。100% 且未旋转时拖动不移动图片。
- Word 工具条：上一页 / `当前页 / 总页数` / 下一页、缩小 / 百分比 / 放大、适应宽度。
  滚动文档时当前页自动跟随；点击翻页把目标页滚到顶部。
- Excel 工具条：底部工作表 tab（当前 sheet 高亮），左右 / 上下滚动都在表格内部完成；
  列宽行高按原表还原，表头行、行号列在滚动时保持可见。
- 消息本身、侧栏预览、已读/时间显示均不变。

## 客户端改动（只改 `app/src/`）

1. `app/src/files.ts`：
   - `FileContent`、`FileCategory`、`FilePreviewKind` 类型；新增 `xlsx` 预览类型；
   - `fileExtension`、`fileCategory`、`filePreviewKind`、`isXlsxFile`；
   - `formatFileSize`、`downloadBlob`、`readTextPreview`（UTF-8 / GB18030 回退，1 MB 上限）；
   - `DOCX_PREVIEW_LIMIT`（25 MB）、`XLSX_PREVIEW_LIMIT`（30 MB）。
2. `app/src/xlsx.ts`：xlsx / xlsm 解析器。jszip 解包，读取 `workbook.xml` 与 rels 定位工作表，
   解析 sharedStrings、styles（numFmt / font / fill / alignment / theme）、worksheet 的
   单元格、合并单元格、列宽行高；输出按 600 行 / 60 列 / 3 万单元格截断的 `XlsxSheet`。
   公式不重算，只显示缓存值；图表、条件格式、批注、数据透视表不渲染。
3. `app/src/components/XlsxPreview.tsx`：表格视图；工作表 tab、截断提示、解析失败降级。
4. `app/src/components/ImagePreview.tsx`：图片视图；指针 pinch / 拖动、滚轮缩放、双击、旋转、
   工具条；缩放锚点与边界限制避免把图片拖丢。
5. `app/src/components/FilePreviewFallback.tsx`：从 FilePreview 抽出的统一降级卡片，供 xlsx 解析失败复用。
6. `app/src/components/FilePreview.tsx`：全屏预览层，按类型渲染 PDF / 图片 / 视频 / 音频 / 文本 /
   docx / xlsx / 降级卡片；负责加载、错误重试、焦点圈定、Esc 关闭、Blob URL 回收；
   docx 的翻页 / 缩放工具条与页数统计。
   docx 分支在拿到 Blob 后调用 `renderAsync()`（`docx-preview`），渲染完把注入 CSS 里的
   Symbol 私用区符号（U+F0B7 等）换成普通 `•`——macOS 没有 Symbol 字体，不换会显示成方框。
7. `app/src/components/MediaMessage.tsx`：文件卡片改为「可点击主体 + 下载按钮」；
   复用 `files.ts` 的分类、大小格式化与下载工具。
8. `app/src/components/ChatView.tsx`：`MessageBubble` 增加 `onOpenFile`，持有 `filePreview` 状态并渲染 `<FilePreview>`。
9. `app/src/styles.css`：追加 `.file-preview-*`、`.image-preview-*`、`.xlsx-*`、`.file-preview-tools` 样式；
   移动端、安全区与 `prefers-reduced-motion` 适配。
10. `app/src/components/Icon.tsx`：新增 `minus`、`rotate`、`chevronLeft` 三个工具条图标。

## 服务端

零改动。继续使用 `GET /api/media/:id`（文件消息响应带 `attachment` + `nosniff`），
客户端 `fetch` 拿 Blob 后本地预览；不新增接口、不改消息格式、不做转码。

## 依赖

`docx-preview@0.4.1`（含 `jszip`）与直接依赖的 `jszip@3.10.2` 只在客户端打包，
生产 `app.js` 约 207 KB；文件预览拆成独立按需 chunk，首次打开文件时约 537 KB（minify 后、gzip 前）。
没有服务端渲染，也不触网；docx / xlsx 里的图片内联成 data URL，关闭预览时随容器一起回收。

## 验收

- `pnpm build`（`scripts/build.mjs` + server/app `tsc --noEmit`）通过。
- `node --test server/test/*.test.ts` 全绿（服务端无改动，确认不回归）。
- `scripts/test-file-preview.mjs`：
  - 双账号：林一发送 PDF / TXT / WAV / MP4 / XLSX / 损坏的 XLSX / PPTX / PNG，苏晚实时收到；
  - 点 PDF 卡片 → 预览层出现、`[data-testid="file-preview-pdf"]` 挂载且 `blob:` 地址；
  - 点 TXT 卡片 → 文本内容与原文一致；
  - 点 WAV / MP4 卡片 → `<audio controls>` / `<video controls>` 出现且能读元数据；
  - 点 XLSX 卡片 → 表格渲染出标题、`¥128,000`、`32.0%`，三个工作表 tab 可切换；
  - 点损坏的 XLSX → 降级说明 + 预览层内下载；
  - 点 PPTX 卡片 → 降级说明 + 预览层内下载；
  - 点 PNG 卡片 → 放大到 125%、旋转 90°、还原到 100%；
  - Esc 关闭、卡片下载按钮不触发预览、移动端 390px（PDF / XLSX）无横向溢出；
  - 无 console / pageerror。
- `scripts/test-docx-preview.mjs`：docx 渲染、页数标签、放大 / 还原、移动端无横向溢出。
- 截图：`shots/69-file-preview-*.png`（PDF / 文本 / 视频 / XLSX / 降级 / 图片 / 卡片 / 移动端 / 移动端 XLSX）、
  `shots/72-file-preview-docx*.png`。

## 不做

- 不做 pptx / 旧版 .doc / .xls / .wps / .rtf / .odt / 压缩包解析，也不做服务端转码、缩略图、
  断点续传、多文件左右翻页、全文搜索、PDF 自定义阅读器（继续用浏览器内置）；
- xlsx 不重算公式（只显示文件里的缓存值），不渲染图表、条件格式、批注、数据透视表、定义名称筛选；
  超过 600 行 / 60 列 / 3 万单元格只预览前一部分，完整内容请下载；
- docx 还原度有限：分栏、文本框、艺术字、SmartArt、复杂合并单元格、域代码会走样；加密文档直接回退下载；
- 不改文件消息的上传、鉴权、消息格式与 50 MB 上限。
