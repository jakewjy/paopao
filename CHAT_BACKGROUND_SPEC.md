# 聊天背景个性化 · 实现说明

状态：**已实现（2026-11-11）**。用户要求「聊天框背景应该也可以定制：不同人可以有不同聊天框，
也可以有聊天背景，也可以用同一个聊天背景……让用户可以自己设置」。

## 1. 产品行为

| 场景 | 行为 |
|---|---|
| 没设置 | 跟随主题（现有 8 套主题的聊天背景不变） |
| 给某个人单独设置 | 只有这个会话变：苏晚用暮色、陈默用雾、群聊用纸感……互不影响 |
| 设置「所有聊天」 | 作为默认背景；没单独设置过的会话都用它 |
| 一键「把这套背景用到所有聊天」 | 把当前会话的背景写成全局默认，并清掉所有单独设置 |
| 跟随默认 / 恢复跟随主题 | 会话作用域删掉自己的覆盖、回落到全局或主题；全局作用域清空全局背景 |
| 从相册选择 | 选一张本地图片，客户端压缩后当背景；不经过服务端 |

入口：
- 聊天页右上角新增「聊天背景」按钮（图标为图片，有单独设置时带小圆点）；
- 手机 / 窄屏：入口收进聊天「⋯」菜单里的「聊天背景」（顶栏放不下）；
- 设置 → 聊天样式 → 「聊天背景」入口行（所有聊天的默认背景），以及聊天样式面板里不再重复放全局背景按钮。

## 2. 预置壁纸

| id | 名称 | 说明 | 深色 |
|---|---|---|---|
| `null` | 跟随主题 | 保持当前主题 | — |
| `mist` | 雾 | 冷雾蓝紫 | 浅/深自适应 |
| `sand` | 暖沙 | 奶油暖沙 | 浅/深自适应 |
| `mint` | 薄荷 | 鼠尾草绿雾 | 浅/深自适应 |
| `blossom` | 樱粉 | 淡粉渐变 | 浅/深自适应 |
| `paper` | 纸感 | 暖白纸纹 | 浅/深自适应 |
| `dusk` | 暮色 | 深蓝紫黄昏 | 固定深色，聊天区文字自动转浅色 |
| `night` | 夜色 | 近黑星空 | 固定深色 |
| `aurora` | 极光 | 深色极光渐变 | 固定深色 |

- 浅色预设跟随外观：浅色外观一套、深色外观（含跟随系统深色和固定深色的「极夜」皮肤）用加深版；
- 深色预设永远是深色，并在聊天区覆盖 `--ink / --surface / --line / --fill-*` 等 token，
  保证日期分隔、聊天头部、输入区、对方气泡、已读 banner 都清晰；
- 所有壁纸都是纯 CSS（渐变 + 噪点纹理），无图片请求。

## 3. 实现

### 3.1 文件

| 文件 | 职责 |
|---|---|
| `app/src/chatBackground.ts` | 状态与持久化：全局背景、逐会话覆盖、自定义图库；解析、标签、压缩、淘汰、跨标签页同步 |
| `app/src/chatBackground.css` | 壁纸画法：`.chat[data-chatbg]`、面板缩略图 `.cb-wall`、预览 `.cb-preview`；深色预设 token 覆盖；自定义图 scrim；头部/输入区半透明；消息区透明 |
| `app/src/components/ChatBackgroundModal.tsx` | 聊天背景面板：作用范围、实时预览、预设网格、相册选择、应用到所有聊天、取消还原 |
| `app/src/chatBackgroundModal.css` | 面板样式 + 聊天样式面板里的入口行（`.bs-bg-open`） |
| `app/src/components/ChatView.tsx` | 头部按钮、`⋯` 菜单项、把解析结果写到 `.chat`（`data-chatbg` + `--cb-wall-image`） |
| `app/src/App.tsx` | 面板开关、传入当前会话、toast 回调 |
| `app/src/components/ChatStyleModal.tsx` | 全局入口行（显示当前「所有聊天」背景） |
| `app/src/bubbleStyle.ts` | 停止写 `<html data-chatbg>`（旧全局背景会盖住按人设置） |
| `app/src/main.tsx` | 引入新样式、渲染前读取背景状态 |

### 3.2 数据

保存在 `localStorage["paopao-chat-background"]`（和气泡样式一样是「本机偏好」）：

```json
{
  "global": { "kind": "preset", "preset": "mist" },
  "conversations": { "c_lin_su": { "kind": "preset", "preset": "dusk" } },
  "images": { "cb_xxx": { "url": "data:image/jpeg;base64,…", "addedAt": 1763000000000 } }
}
```

解析顺序：**会话单独设置 > 全局默认 > 跟随主题**。
首次启动会把旧版气泡样式里的全局 `chatBg` 迁移成 `global`，不丢用户设置。

自定义图片：`fileToChatBackgroundDataUrl` 用 canvas 限长边 ≤1800、转 JPEG；超过 1.2MB data URL 时
逐档降尺寸/质量；最多保留 8 张，超限先淘汰未被引用的旧图，再淘汰最旧的一张并清掉其引用；
localStorage 写不下时自动淘汰最旧图片后重试，仍失败则本次会话内存生效、刷新后丢弃（不阻塞主流程）。

### 3.3 CSS 层级

- 选择器统一用 `html:root` 前缀（`(0,3,1)`），压过 `glass.css`（`.chat` 最高 `(0,3,0)`）与 `themes.css`；
- 新样式表在 `main.tsx` 里排在所有皮肤层之后；
- 非毛玻璃皮肤里消息滚动区原本铺一层 `--surface` 会把壁纸吃掉，统一改成
  `.chat[data-chatbg] .message-scroll { background: transparent }`；
- 聊天头部 / 输入区改成半透明 + backdrop blur，让壁纸连续；低端机（`data-perf="low"`）退化为半透明纯色；
  顶栏的底色 / 模糊 / 描边不再是统一的 78% surface，而是消费 `chatHeaderTheme.css` 的
  `--ch-wall-bg / --ch-wall-image / --ch-wall-border / --ch-wall-shadow / --ch-wall-blur`
  （纸感 95%、黑白 97%、樱花 / 薄荷 / 日落 88%、默认 90%–92%、毛玻璃 80% + blur）；
- 固定深色壁纸会覆盖聊天区 token，但关系模式的 `--accent` 不受影响；深色壁纸下顶栏昵称 / 副标题 / 图标
  统一强制跟 `--ink` 走，避免 `familiar` 写死的深色文字压在深色顶栏上；
- 自定义图叠一层用 `--surface` 调出的 scrim，深浅外观下聊天文字对比度都 ≥4.5:1。

## 3.4 优先级与入口位置（2026-11-11 补充）

- 聊天背景是**优先级最高的视觉层**：`chatBackground.css` / `chatBackgroundModal.css` 在所有主题与皮肤层之后加载
  （glass / themes / device / avatar / assistant / bubble / chatStyle / relationship / customRelationship /
  shortcuts / install / resize / dark / native / ai），并且用 `#root:not([data-cb-guard])` 提高特异性——
  即使用户切换任何主题、或以后新增皮肤层，用户自己设置的聊天背景都不会被覆盖。
- 入口位置：设置 → 主题 分组的**最上面**就是「聊天背景」行（缩略图 + 当前背景 + 设置按钮），
  排在所有主题卡片之前；聊天页右上角按钮 / 「⋯ → 聊天背景」仍然只改当前这个人。
- 后加载的收口层（`v5.css`、`familiar.css` 等）不许无条件写死 `.chat` / `.chat-head` / `.composer*`
  的实色背景：必须带 `:not([data-chatbg])`（或同等避免覆盖的条件），否则用户选了壁纸也会被纯黑 / 纯白
  盖回去。2026-11-30「夜色选完还是黑的」就是 v5 的纯黑 `background: … !important` 造成，已按此规则修正。
  新增皮肤 / 收口层时先跑 `scripts/test-chat-background.mjs`。
- 主题切换不会重置聊天背景（8 套主题 × 浅/深共 16 种组合实测背景始终生效）。

### 3.5 聊天顶栏与深色壁纸（2026-11-30 补充）

- 壁纸顶栏的**底色**必须在 `.chat` 上声明，不能在 `:root` 上算好：
  `color-mix(var(--surface) …)` 里的 `var(--surface)` 会在声明所在元素上解析；
  深色壁纸把 `.chat` 里的 `--surface` 压深，如果 token 在 `:root` 就已算成浅色，
  顶栏会变成「浅色栏 + 浅色字」。实现见 `app/src/chatHeaderTheme.css` 第 9 节。
- 深色壁纸（暮色 / 夜色 / 极光）额外把 `.chat-head`、`.chat-name`、`.chat-sub`、`.icon-btn`
  的颜色统一到 `--ink`；否则默认主题的 `--fam-ink` 会留下深色昵称。
- 回归：`scripts/test-chat-header-themes.mjs` 覆盖「默认深色 + 自定义图」的灰带、
  「浅色外观 + 暮色」的深底浅字、8 套主题 × 浅 / 深对比度、手机 390 无溢出，121/121 通过。
- 后加载层仍按 §3.4 规则：不许无条件给 `.chat-head` 写死 `background` / `background-image`；
  需要改顶栏时只覆盖 `--ch-*` / `--ch-wall-*`，或带 `:not([data-chatbg])` 条件。

## 4. 不改的东西

- 服务端、数据库、接口一律不动；聊天背景是本机偏好，不随账号同步（和微信一致）。
- 气泡样式（材质/颜色/圆角/光效）仍是全局设置，不改；「聊天框」的个性化只做背景。
- 主题皮肤、深浅外观、关系模式配色、头像/说明卡等既有视觉不变。
- 文件传输助手聊天没有头部按钮（保持极简），但会跟随「所有聊天」的默认背景。

## 5. 验收

（见 BUGFIXES.md 同日条目「聊天背景个性化」；具体结果补充在下面。）

| 项 | 结果（构建 `mwbrb8gd-3t3o5i` 冻结快照） |
|---|---|
| 类型检查 | app / server `tsc --noEmit` 0 错误 |
| 构建 | `node scripts/build.mjs` 成功 |
| 服务端测试 | 230 pass / 0 fail |
| E2E | `scripts/test-chat-background.mjs` 127 项断言：**0 blocker / 0 major**（6 条 minor 是脚本在「普通模式·不显示已读」的会话里找不到 `.message-status`，其它并行改动调整了已读展示口径，非本功能问题） |
| 主题审计 | 8 套主题 × 浅/深 + 预置/图片/关系模式 + 桌面/手机面板，368 项检查：**0 blocker / 0 major**（3 条 minor 为改版前既有的中性色气泡对比度） |
| 对比度 | 浅色壁纸最低 4.8:1、深色壁纸最低 6.3:1；`default-dark` 日期 13.12:1；自定义图最坏情况（纯白/纯黑图）全部 ≥4.5:1 |
| 回归 | 发消息、气泡样式、主题切换（8 套）、会话列表切换、手机 390 无溢出、全流程 0 console/pageerror |
| 截图 | `dsh-scratchpad/chat-background/final-shots/`（按人不同背景、面板、手机、深色）、`verify/shots/`（E2E 27 + 审计 32 + 改版前 26 张） |

## 6. 已知边界

- 背景只保存在本机浏览器；换设备/清缓存后需要重新设置（与微信一致，后续要做跨设备同步需要服务端接口）。
- 自定义图受 localStorage 配额限制（约 5MB）：最多 8 张、单张压缩后 ≤1.2MB；写不下会自动淘汰最旧的图。
- 相册图在客户端压缩、不上传服务端，因此不会出现在其它设备，也不产生流量/存储费用。
- 气泡样式仍是全局的；如果以后要「每个联系人不同气泡」，需要在 bubbleStyle 上再做一层按会话覆盖。
