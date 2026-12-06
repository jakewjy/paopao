# 头像体系与文件传输助手 · 视觉改版说明

状态：**已实现（2026-11-11）**。本文记录「头像语言」和「文件传输助手」两块视觉改版的契约、实现与验收，
实现细节分散在 `app/src/avatarTint.ts`、`app/src/avatar.css`、`app/src/assistant.css` 与相关组件里。

> 用户反馈（2026-11-11 11:55，附线上截图）：
> 1. 会话列表头像太违和：`#FF2D55`/`#AF52DE`/`#FF9F0A` 这类高饱和纯色圆盘 + 白字，
>    和 Apple 风格的界面不是一个语言；
> 2. 自带账号（文件传输助手）的头像也要重新设计；
> 3. 文件传输助手上传说明卡「看着好丑」——70 个格式做成 70 个描边小方块，一屏全是框。

## 1. 为什么这么改

旧实现对每个账号随机分配一个 Apple 系统色，白字直接压在饱和色上；在浅色/毛玻璃界面里：

- 色块饱和度高、面积大（列表 48px），比界面本身抢眼，像贴纸；
- 白字在 `#FF9F0A` 这类底色上对比度不足（实测 2.06–2.57:1，低于 WCAG AA 4.5:1）；
- 文件传输助手用同一套高饱和 `#30b0c7` 方块，和真人头像之间既没有形状区分感、也没有层次；
- 说明卡把「支持格式」逐项描边成 chip，信息量没错，但视觉噪音盖过了文字本身。

改版方向：**Restrained Native（Apple 原生从容）**。头像用「色纸底 + 同色系深字」的低饱和 monogram，
全部对比度 ≥4.5:1；系统对象（助手）用安静的奶白青圆角方块；说明卡收成一条阅读线。

## 2. 头像体系

### 2.1 结构

| 文件 | 职责 |
|---|---|
| `app/src/avatarTint.ts` | 任意历史颜色 → 8 个低饱和 tint 的**展示层**映射（数据库不动） |
| `app/src/avatar.css` | 16 个 token（浅色 + 三套深色上下文）、`.avatar` 底色/字色/hairline、预览/管理后台/登录页出口 |
| `app/src/components/Avatar.tsx` | 加 `data-tint` / `avatar-image`，行内只留 `width/height/fontSize` |
| `app/src/components/AvatarPreview.tsx` | 大圆盘共用同一 tint |
| `ModerationModal.tsx` / `AdminStats.tsx` / `AuthScreen.tsx` | 管理列表、最近加入、登录演示账号复用同一 tint |

### 2.2 调色板

浅色（默认 / 浅色外观）：

| tint | 底色 `--av-bg` | 字色 `--av-fg` | 对比度 |
|---|---|---|---|
| rose | `#FBE7EA` | `#A63A4E` | 5.31 |
| indigo | `#E9E8F7` | `#4E4B9B` | 6.19 |
| violet | `#F2E6F8` | `#8442A6` | 5.27 |
| teal | `#E1F1F4` | `#1F7181` | 4.84 |
| amber | `#F9EEDF` | `#8F5F16` | 4.80 |
| blue | `#E4EEFA` | `#2A5EA8` | 5.49 |
| green | `#E4F2E7` | `#2E6B40` | 5.51 |
| slate | `#EAECF0` | `#555C67` | 5.70 |

深色（`#1C1C1E` 底上，半透明底让毛玻璃透出来）：

| tint | 底色 `--av-bg` | 字色 `--av-fg` | 对比度 |
|---|---|---|---|
| rose | `rgba(255,69,97,.20)` | `#FFA0AE` | 6.91 |
| indigo | `rgba(94,92,230,.20)` | `#A8A6FF` | 6.38 |
| violet | `rgba(175,82,222,.18)` | `#D2A0F0` | 6.65 |
| teal | `rgba(48,176,199,.18)` | `#6FD6E8` | 7.48 |
| amber | `rgba(255,159,10,.18)` | `#FFC46B` | 7.63 |
| blue | `rgba(10,132,255,.18)` | `#7DBAFF` | 6.75 |
| green | `rgba(48,209,88,.16)` | `#6FE08E` | 7.61 |
| slate | `rgba(235,235,245,.10)` | `rgba(235,235,245,.72)` | 6.53 |

深色 token 覆盖三种上下文：`data-appearance="dark"`、跟随系统深色
（`prefers-color-scheme: dark` 且未显式选浅色）、固定深色皮肤 `data-skin="midnight"`。

### 2.3 颜色映射

服务端/历史数据里的颜色不改，展示层按固定表归到 tint；未知颜色按 HSL 色相落到最近 tint，
同一输入永远得到同一 tint（列表刷新不跳色）。已知颜色表见 `app/src/avatarTint.ts` 的 `KNOWN_TINTS`，
覆盖服务端随机色板（`server/src/db.ts` 的 `AVATAR_COLORS`）、老数据里出现过的玫红/藏青/墨绿等，
以及登录页演示账号颜色。

### 2.4 形状与细节

- 真人/群聊头像仍是圆形，尺寸、在线绿点、心情标签、情侣 ring、点击大图预览行为全部不变；
- 取消行内渐变背景，色纸底由 CSS token 提供；统一 hairline 内描边放在 `::before`
  （`::after` 留给情侣 ring），照片头像用图片自身圆角裁切，**不给 `.avatar` 加 `overflow:hidden`**
  （否则会裁掉框外的心情标签和贴角的在线绿点）；
- 层级：照片 < hairline < 在线绿点 < 心情标签；
- 深色 chrome（通话浮层、群通话浮层、大图预览本来就是深色背景）里的头像固定使用深色 tint，
  避免浅色 pastel 圆盘在暗底上发白。实现是在 `avatar.css` 里给 `.call-overlay`、`.group-call-overlay`、
  `.avatar-preview` 覆盖同一套深色 token（不依赖当前外观）。

## 3. 文件传输助手

### 3.1 助手头像

- 和真人圆头像区分：圆角方形（`border-radius: 30%`），但不使用高饱和纯色块；
- 浅色：奶白青渐变底（`#F4FCFD → #DFF3F8`）+ 深青描边/内高光 + 深青图形；
- 深色：半透明青底（`rgba(76,200,224,.22) → rgba(30,110,140,.14)`）+ 亮青图形（`#8BE6F7`）；
- 图形换成新的 `uploadTray`（上传托盘 + 向上箭头，24×24 stroke 1.8），语义「发给自己、换设备取回」；
- 尺寸档位不变（侧栏 48、窄条/聊天头部 42、说明卡 46），仍不可点击、不参与头像大图预览。

### 3.2 上传说明卡

从「70 个描边小方块」收成一条阅读线：

```
标题行（助手头像 + 文件传输助手 + 给自己发文件，换设备继续下载）
限制区（浅填充单容器：单个文件最大 200MB / 一次最多选择 9 个文件 / 分片上传说明）
支持格式（6 行纯文本：文档 · 图片 · 音视频 · 压缩包 · 代码 · 其他，用「 · 」连接）
脚注（不支持的可执行格式 + 隐私说明，hairline 分隔）
```

- 所有数字/文案仍取自 `shared/fileTransfer.ts`，`data-testid` 与 `innerText` 顺序不变
  （E2E 依赖 `/单个文件最大\s*200MB/`、`/一次最多选择\s*9\s*个文件/`、「文档/图片/…/PDF/Word/ZIP」、「不支持 + exe」）；
- 卡片 `width: min(600px, 100%)`、`border-radius: 20px`；≤919px 占满消息区，≤520px 收成单列限制区、
  字号降一档，390px 下无横向溢出；
- 毛玻璃皮肤沿用玻璃半透明 + blur，深色 `rgba(255,255,255,.05)`；非玻璃主题用 `var(--surface-2)`。

### 3.3 空状态提示

「选个文件发给自己吧，换设备也能下载」从裸文字改成带 `uploadTray` 图标的小胶囊：
`background: var(--fill-1)`、`border-radius: 999px`、11.5px muted；毛玻璃深浅各一套，
最终只有一个胶囊、不叠第二个框（`glass.css` 的 `.chat-day span` 规则被高优先级覆盖）。

## 4. 不改的东西

- 服务端、数据库、`shared/fileTransfer.ts` 数值、API 一律不动；
- `FILE_TRANSFER_ASSISTANT_COLOR` 仍由服务端写入会话 `avatar_color`，客户端展示层已不再使用；
- 头像预览、在线绿点、心情标签、情侣 ring、免打扰、会话排序等行为不变；
- 登录/注册、消息发送、文件上传链路不变；
- 不引入新依赖，不新增路由。

## 5. 验收

- `node scripts/build.mjs`、`tsc -p app/tsconfig.json --noEmit`、`tsc -p server/tsconfig.json --noEmit` 通过；
- `node --test server/test/*.test.ts` 全绿；
- `scripts/test-avatar-preview.mjs` 全绿（顺手修掉它会选中「文件传输助手」行却没有 `.avatar` 的过时选择器）；
- `scripts/test-file-transfer-assistant.mjs` 全绿（说明卡文案/testid/溢出断言不变）；
- 视觉审计（`dsh-scratchpad/design-avatars/verify/`）：8 套主题 × 桌面/手机无 console/pageerror、
  无横向溢出、头像/卡片/空状态契约成立；头像文字对比度 ≥4.5:1；
- 截图：`dsh-scratchpad/design-avatars/shots/`（before/after）、`.../verify/shots/`（多主题）。

### 验收结果（2026-11-11，构建 `mwbnlvov-6vn162`）

| 项 | 结果 |
|---|---|
| 类型检查 | app / server `tsc --noEmit` 0 错误 |
| 服务端测试 | 214 pass / 0 fail |
| E2E | `test-avatar-preview.mjs` failures 0；`test-file-transfer-assistant.mjs` ok:true（手机溢出 0、0 console error） |
| 视觉审计 | 8 主题 × 桌面/手机/深色 chrome = 16 组合、512 checks / 0 failure / 0 warning |
| 对比度 | 8 主题 0 失败 / 0 警告（头像最低 4.80:1，说明卡小字最低 4.86:1） |
| 改版前后对比图 | `dsh-scratchpad/design-avatars/compare/final-{card-dark,card-light,list-dark,mobile}.png` |

详细记录见 [BUGFIXES.md](BUGFIXES.md) 同日条目「头像体系与文件传输助手视觉改版」。

## 6. 已知边界

- `app/src/styles.css` 里旧的 `.file-transfer-card-*`/`.file-transfer-rule*`/`.file-transfer-chip` 规则
  已成为死代码（新样式全部在 `assistant.css`），后续重构可清理；
- 头像 tint 是展示层映射，不迁移数据库；老账号颜色值仍保留在 `users.avatar_color` 里；
- 照片头像保持用户原图，不做滤镜/降饱和处理。
