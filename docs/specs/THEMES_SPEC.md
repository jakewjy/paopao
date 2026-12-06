# 多主题皮肤（8 套）功能说明

> 需求：在原有「默认 / 毛玻璃」之外再提供 6 套主题，合计 **8 套可切换皮肤**，参考当下网络设计趋势，
> 同时保持「泡泡」温柔、关系感、Apple HIG 的底子；只改视觉层，不动接口 / 数据库 / 业务逻辑。
> 实现时间：2026-11-11。主题契约见 [themes-contract.md](dsh-scratchpad/themes-contract.md)，
> 毛玻璃细节见 [GLASS_THEME_SPEC.md](GLASS_THEME_SPEC.md)，Apple 设计基线见 [UI_APPLE.md](UI_APPLE.md)。

## 一、概览

### 1.1 八套主题一览

| id | 名称 | 色调 | 深浅支持 | 设计方向（网络趋势） | 设置卡片 hint |
|---|---|---|---|---|---|
| `default` | 默认 | 中性灰白 | 跟随外观 | 现有 Apple HIG 纯色界面，不改 | Apple 纯色 |
| `glass` | 毛玻璃 | 中性灰 | 跟随外观 | 中性磨砂玻璃（已完成，不改） | 中性磨砂 |
| `paper` | 纸感 | 暖灰米色 + 墨蓝 | 浅色 / 深色 | warm paper / editorial print：纸纹、衬线大标题、细线卡片、无模糊 | 暖纸墨蓝 |
| `midnight` | 极夜 | 深蓝黑 | **固定深色** | midnight starfield / aurora gradient：星空、冷蓝强调、深色玻璃 | 星空深蓝 |
| `sakura` | 樱花 | 淡粉 + 玫红 | 浅色 / 深色 | sakura pastel：樱粉渐变、玫瑰强调，轻柔 | 柔粉玫瑰 |
| `mint` | 薄荷 | 鼠尾草绿 | 浅色 / 深色 | sage & mint：清透绿灰、深绿强调，干净 | 鼠尾草绿 |
| `sunset` | 日落 | 蜜桃 + 陶土 | 浅色 / 深色 | terracotta sunset：暖橙陶土、砖红强调，温柔 | 蜜桃陶土 |
| `mono` | 黑白 | 中性灰阶 | 浅色 / 深色 | editorial monochrome：黑白高对比、细锐描边、无彩色 | 编辑灰阶 |

- 注册表唯一事实在 `app/src/themes.ts` 的 `THEMES`：id / label / hint / tone 都以它为准，设置图库、文案和本文档同源。
- 主题只改视觉层：不改接口、数据库、业务逻辑、布局结构；主题切换不产生后端请求、不重建会话。
- 「外观」（浅色 / 深色 / 跟随系统）与主题正交：选中主题后外观继续生效；`midnight` 是唯一例外（固定深色）。

### 1.2 风格来源与参考链接

| 风格 | 落到哪套主题 | 参考 |
|---|---|---|
| warm paper / editorial print | `paper` | [Warm Editorial 设计系统](https://github.com/nexu-io/open-design/blob/de6d2c072a18dfef80ecad4a455b31f0d5aca090/plugins/_official/design-systems/warm-editorial/DESIGN.md)、[Minimalism vs. Textured Design](https://perspectaagency.com/blog/minimalism-vs-textured-design-finding-the-balance/)、[Handcraft Paper UI 参考](https://github.com/pulkitxm/claude-directory/tree/main/ui-design/handcraft-paper-ui) |
| midnight starfield / aurora gradient | `midnight` | [Aurora UI: Gradient Meshes and Ambient Color](https://www.stellae.design/en/learn/aurora-ui-gradient-mesh-design)、[Celestialcore 星空风格参考](https://chrislemke.github.io/website_designs/designs/Celestialcore.html) |
| sakura pastel | `sakura` | [Anatomy of a Light Theme: Sakura](https://codigrate.com/blog/anatomy-of-the-sakura-theme)、[Hanami 樱花色板](https://japanesecoloratlas.com/en/palettes/hanami-color-palette) |
| sage & mint | `mint` | [Sage Green 色值与用法](https://create.vista.com/colors/color-names/sage-green/)、[2026 自然系配色趋势](https://recursoswebyseo.com/diseno-web/paletas-colores-naturaleza-destilada-2026/) |
| terracotta sunset | `sunset` | [Figma · Terracotta 色卡](https://www.figma.com/colors/terracotta/)、[2026 趋势色盘](https://chromacreator.com/trending-colors) |
| editorial monochrome | `mono` | [Monochrome 设计套件](https://github.com/wrongstack/wrongstack/blob/e98dbba6b9c5188258efc68a650aa6b7ffe6ce34/packages/core/design-kits/monochrome/KIT.md)、[2025 网页设计趋势](https://www.wix.com/studio/blog/web-design-trends) |

参考只取「气质与配色方向」，具体色值全部落在 `app/src/themes.css`，不引外部图片、字体或第三方资源。

## 二、实现架构

### 2.1 文件与职责

| 文件 | 职责 |
|---|---|
| `app/src/themes.ts`（新） | 主题注册表：`ThemeId` 联合类型、`ThemeDef { id, label, hint, tone }`、`THEMES` 数组、`isThemeId()` / `getThemeDef()` |
| `app/src/theme.ts`（改） | 持久化与挂载：`Theme = ThemeId`、`getStoredTheme()` 校验全部 id、`setTheme()` 写 `localStorage.paopao-theme`、`paint()` 写 `<html data-skin="<id>">`（default 移除属性）、固定深色主题同步 `color-scheme` 与 `meta[name="theme-color"]` |
| `app/src/themes.css`（新） | 6 套新主题的调色板、背景墙 / 纹理 / 外壳引擎、图库缩略图、主题内聊天区底色与圆角造型差异（第 0 节引擎 + 第 1–6 节主题 + 第 7/9/10 节细节） |
| `app/src/components/ThemeControl.tsx`（改） | 遍历 `THEMES` 渲染 8 张 `button.theme-choice` 预览卡；`role="radio"` + `aria-checked`，可访问名 = label；点击即时切换 |
| `app/src/components/SettingsModal.tsx`（改） | 设置「主题」分组：标题 + 当前主题说明（`label · hint`，固定深色标「（固定深色）」），内嵌 `ThemeControl` |
| `app/src/main.tsx`（改） | 渲染前 `applyStoredTheme()`；样式加载顺序 `glass.css → themes.css → glass-pages.css → device.css` |
| `app/src/appearance.ts`（改） | 新增 `appearanceThemeColor()`；固定深色主题下配合 `theme.ts` 把 `color-scheme` / `meta theme-color` 压深，外观切换后兜底 |
| `app/index.html`（改） | 启动画面内联主题：首屏脚本读 `paopao-theme` → 写 `data-skin` + `--splash-bg/ink/accent`；midnight 启动画面直接深色底（不白闪），默认主题不写变量保持原浅色 |

### 2.2 主题状态契约

```text
ThemeId = "default" | "glass" | "paper" | "midnight" | "sakura" | "mint" | "sunset" | "mono"
ThemeTone = "adaptive"（浅色/深色各一套） | "dark"（固定深色，仅 midnight）

选中 default  → <html> 无 data-skin，localStorage.paopao-theme 删除
选中其它 id   → <html data-skin="<id>">，localStorage.paopao-theme = "<id>"
```

- 首屏：`index.html` 内联脚本在 React 之前就按 `paopao-theme` 写 `data-skin` 与启动画面色
  （`--splash-bg` / `--splash-ink` / `--splash-accent`），midnight 首屏就不会白闪；
  `main.tsx` 再在 `createRoot` 之前调用 `applyStoredTheme()`，刷新 / 重开桌面版都保留上次主题。
  登录页 / 启动页同样按主题渲染（CSS 是全局的，见 `themes.css` 第 0 节对 `.auth-shell` / `.boot-screen` 的覆盖）。
- 组件订阅：`ThemeControl` 用 `useSyncExternalStore(subscribeTheme, getStoredTheme)`，点卡片 → `setTheme()` → 写属性 + 广播 → 全部组件重渲染文案。
- 与外观正交：`theme.ts` 只管 `data-skin`，`appearance.ts` 管 `data-appearance="light|dark"`；两者互不覆盖。

### 2.3 CSS 引擎：一套选择器，8 套皮肤

`themes.css` 分三层：

1. **引擎层（第 0 节）**：只作用于「有 `data-skin` 且不是毛玻璃」的主题
   （`html[data-skin]:not([data-skin="glass"])`），统一消费自定义属性：
   - `--theme-wall` → `body` 背景墙（渐变 / 纯色）；
   - `--theme-overlay`（可选）+ `--theme-overlay-opacity` → `body::before` 静态纹理（纸纹 / 星空 / 网格 / 暗角，全部 CSS 生成，`pointer-events:none`）；
   - `--theme-shell` / `--theme-shell-border` / `--theme-shell-shadow` → `.app-shell` 背景 / 描边 / 阴影；
   - `--theme-ring` → 登录页装饰圆环细线；
   - 同时收掉 `.miniapps-view` 自带的彩色环境光，避免和主题底色打架。
2. **主题层（第 1–6 节）**：每套主题一个 `:root[data-skin="<id>"]` 块，覆盖语义 token（`--paper` / `--surface` / `--cream` / `--ink*` / `--line*` / `--fill-*` / `--material-*` / `--blue*` / `--accent*` / `--couple*` / `--shadow*`）；
   组件样式继续消费这些 token，因此**不需要逐个组件写主题规则**就能自动适配。
3. **细节层（第 7、9、10 节）**：图库缩略图、主题内聊天区底色、圆角 / 选中色 / 焦点环。
   所有主题特有微调都限定在 `:root[data-skin="<id>"] ...` 选择器下，**不影响 default / glass**（它们没有 `data-skin` 或属于 `glass`，引擎选择器自然不命中）。

新增一套主题的最小步骤：`themes.ts` 加一条 `{ id, label, hint, tone }` → `themes.css` 加一个 `:root[data-skin="<id>"]` token 块（浅/深两套，固定深色只写一套）→ 加一张 `.theme-choice-preview-<id>` 缩略图 → 更新验收脚本的期望列表后跑 `scripts/test-themes.mjs`。

### 2.4 设置页图库

- 入口：桌面侧栏底部「账号与设置」/ 手机底部「我」→ 账号卡，打开设置弹窗 →「主题」分组。
- 8 张卡片：`button.theme-choice`，`role="radio"`、`aria-checked`、可访问名 = 主题 label；选中态 `active` + 右上角勾选。
- 卡内是纯 CSS 迷你缩略图（`theme-choice-preview-<id>`：一个窗口 + 2–3 个小块，深色主题用深色底），一眼能区分 8 套配色。
- 栅格：`.theme-choices { grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); }`，桌面约 3 列、手机 390px 下 2 列，不横向滚动。

## 三、浅色 / 深色 / 固定深色

### 3.1 两套调色板 + 一个例外

| 主题 | tone | 浅色外观 | 深色外观 |
|---|---|---|---|
| `default` / `glass` | `adaptive` | 原有浅色 token | 原有深色 token（毛玻璃另有深色玻璃材质） |
| `paper` / `sakura` / `mint` / `sunset` / `mono` | `adaptive` | `themes.css` 浅色 token | 同一主题的深色 token |
| `midnight` | `dark` | **强制深色** | 强制深色（只有一套） |

- 深色 token 与 `theme.css` 一致地写两套选择器：
  `@media (prefers-color-scheme: dark) { :root[data-skin="<id>"]:not([data-appearance="light"]) { … } }`
  和 `:root[data-skin="<id>"][data-appearance="dark"] { … }`；组件级深色覆盖同样写两套。
- `midnight` 只写一套深色 token，并在 CSS 里声明 `color-scheme: dark`；`theme.ts` 的 `paint()` 会把
  `<html>` 的 `color-scheme` 和 `<meta name="theme-color">` 一起压成深色，并订阅外观变化兜底保持深色，
  所以滚动条 / 原生表单控件 / 浏览器状态栏不会在「极夜」下突然变回浅色。
- 切回其它主题时外观继续生效：`midnight` 下改外观只保存偏好，视觉仍是深色；切换到 `paper` 等主题后立刻按当前外观渲染。
  实测：浅色外观 + `midnight` → `getComputedStyle(html).colorScheme === "dark"`，`meta theme-color` 为深色；
  `paper` 等 adaptive 主题跟随外观在 `light / dark` 之间切换。

### 3.2 首屏与登录页

- 登录页没有主题入口，但会按浏览器里保存的偏好直接渲染：`main.tsx` 渲染前 `applyStoredTheme()`，
  `themes.css` 引擎同时作用于 `.auth-shell`（背景墙）、`.auth-card` / `.auth-brand`（细线 / 圆环），启动页 `.boot-screen` 透明化。
- 验收脚本会预置 `localStorage.paopao-theme` 后加载登录页，断言 `data-skin`、`body` 背景墙、`.auth-shell` 与 body 使用同一背景墙，
  以及 `midnight` 登录页的深色底 / 浅色字。

## 四、设计 Token

主题的所有颜色都走 `theme.css` 定义的语义 token，`themes.css` 只覆盖这些 token 的值。
主按钮的 `.primary-btn` 由 `--blue`（`--accent`）驱动、文字为白色，因此每套主题的 `--blue` 都必须压得住白字（见第五节实测）。

### 4.1 五套 adaptive 新主题 · 浅色主色（从 `app/src/themes.css` 抄）

| 主题 | `--paper` | `--surface` | `--cream` | `--ink` | `--blue`（强调） | `--couple` |
|---|---|---|---|---|---|---|
| `paper` | `#f2ece1` | `#fffdf7` | `#f7f1e6` | `#2d2620` | `#2f5d8a` | `#9c4f63` |
| `sakura` | `#fdf3f6` | `#fffbfc` | `#fbf0f3` | `#3a2830` | `#c93a5f` | `#b84a6b` |
| `mint` | `#edf4ee` | `#fcfffc` | `#f1f8f2` | `#1f2b24` | `#1f7a5c` | `#a85f75` |
| `sunset` | `#faf0e4` | `#fffcf8` | `#f8ecdd` | `#35261c` | `#b4562f` | `#a34a58` |
| `mono` | `#f1f1f1` | `#ffffff` | `#f6f6f6` | `#111111` | `#111111` | `#4a4a4a` |

### 4.2 新主题深色主色（`midnight` 只有这一套，即固定深色；其余 5 套为深色外观下的值）

| 主题 | `--paper` | `--surface` | `--cream` | `--ink` | `--blue`（强调） | `--couple` |
|---|---|---|---|---|---|---|
| `paper` | `#12100d` | `#1b1713` | `#171310` | `#f2e9dc` | `#4e84b4` | `#c47e8f` |
| `midnight`（同上，固定深色） | `#06080f` | `#0f141f` | `#0a0e17` | `#e8f0ff` | `#4f80e8` | `#ff7aa2` |
| `sakura` | `#140d12` | `#1d141a` | `#160e14` | `#fbeaf1` | `#d9537a` | `#f07c9d` |
| `mint` | `#0d1511` | `#16211a` | `#101a14` | `#e8f3ec` | `#3f9d78` | `#d08a9c` |
| `sunset` | `#17110d` | `#221913` | `#1b140f` | `#f8ead9` | `#c4663c` | `#c47a86` |
| `mono` | `#0c0c0c` | `#151515` | `#111111` | `#f4f4f4` | `#f0f0f0` | `#e0e0e0` |

> `mono` 深色下 `--blue` 是近白色，同时 `themes.css` 把 `.primary-btn` / `.send-btn` / 自己气泡等「强调底上的白字」统一翻成黑字，
> 保证「白底黑字」的高对比；这是唯一反转文字色的主题。

> 深色主题还额外定义 **`--couple-bubble`**（情侣会话 own 气泡 / 发送按钮的强调底，比 `--couple` 更深、压得住白字）：
> `paper #a06070`、`sakura #c04a6e`、`mint #9c5a6c`、`sunset #b0565f`、`midnight #c14a6f`；
> `mono` 深色不定义该 token（走白底黑字反转）。浅色主题也不定义，继续用 `--couple`，观感不变。

### 4.3 默认 / 毛玻璃（沿用原有 token，不在 themes.css 里）

| 主题 | `--paper` | `--surface` | `--cream` | `--ink` | `--blue` | `--couple` |
|---|---|---|---|---|---|---|
| `default` 浅色 | `#f5f5f7` | `#ffffff` | `#f2f2f7` | `#1d1d1f` | `#007aff` | `#d6355c` |
| `default` 深色 | `#0b0b0d` | `#1c1c1e` | `#161618` | `#f5f5f7` | `#0a84ff` | `#d92d53` |
| `glass` 浅色 | `#e9ebef` | `rgba(255,255,255,.60)` | `rgba(255,255,255,.26)` | 沿用 `#1d1d1f` | `#007aff` | `#d6355c` |
| `glass` 深色 | `#08080d` | `rgba(28,28,34,.62)` | `rgba(255,255,255,.045)` | 沿用 `#f5f5f7` | `#0a84ff` | `#d92d53` |

毛玻璃的玻璃材质 token（`--glass-tint` / `--glass-edge` / `--glass-blur` 等）见 [GLASS_THEME_SPEC.md](GLASS_THEME_SPEC.md)，本主题层不改动 `glass.css`。

### 4.4 主题引擎变量（`themes.css` 第 0 节）

| 变量 | 作用 | 取值示例 |
|---|---|---|
| `--theme-wall` | `body` 背景墙 | `paper`：三层暖纸渐变（`radial-gradient` ×2 + `linear-gradient`）；`midnight`：16 层星点 `radial-gradient` + 2 层星云 + 深蓝线性渐变 |
| `--theme-overlay` / `--theme-overlay-opacity` | `body::before` 静态纹理 | `paper`：1px 纸纹 + 暗角；`mono`：72px 网格；`sakura` / `sunset`：柔和光斑 |
| `--theme-shell` | `.app-shell` 背景 | `paper #fbf7ee`；`midnight rgba(13,18,29,.92)`；`mono #ffffff` |
| `--theme-shell-border` | `.app-shell` 1px 描边 | `paper rgba(120,100,75,.28)`；`midnight rgba(140,170,230,.18)` |
| `--theme-shell-shadow` | `.app-shell` 阴影 | 各主题按底色调整扩散与透明度 |
| `--theme-ring` | 登录页装饰圆环细线 | 跟随主题 `--line` 的同族色 |
| `--font-display` | 大标题字体族（仅 `paper`） | `Songti SC / Noto Serif SC / Source Han Serif / Georgia, serif` |

### 4.5 造型差异（`themes.css` 第 10 节）

| 主题 | 圆角基调（`--r-xs/sm/md/lg/xl/2xl`） | 气泡 | 其它 |
|---|---|---|---|
| `default` / `glass` | 8 / 10 / 12 / 16 / 20 / 26 | 默认 | Apple HIG 基线 |
| `paper` | 4 / 6 / 8 / 12 / 16 / 20 | `10px 10px 10px 3px`（自己相反） | 印刷感直角 + 衬线大标题 |
| `midnight` | 沿用默认，`--r-xl: 22px` | 默认 | 外壳稍大圆角、自己气泡带蓝色光晕 |
| `sakura` / `sunset` | 9 / 12 / 14 / 20 / 24 / 30 | `20px 20px 20px 7px`（自己相反） | 更圆润柔软 |
| `mint` | 默认，`--r-lg: 18px`、`--r-xl: 22px` | 默认 | 略软 |
| `mono` | 3 / 4 / 6 / 8 / 10 / 14 | `6px 6px 6px 2px` + 1px 细描边 | 编辑设计锐利直角 |

另：所有带 `data-skin` 的主题统一把 `::selection` 与 `:focus-visible` 的颜色改为 `--blue` 的 `color-mix`，
选中文字和键盘焦点环也会跟着主题强调色走（默认 / 毛玻璃同样受益）。

## 五、组件适配与可访问性

### 5.1 Token 驱动，组件自动适配

主题只覆盖语义 token，`apple.css` / `moments.css` / `reminders.css` 等组件层继续消费 token，因此
外壳、侧栏、会话行、搜索框、聊天头、气泡、输入区、右栏、弹窗、设置、Toast、下拉菜单、登录页、朋友圈、附近的人、
提醒中心、小程序、表情面板、文件预览、通话浮层等**全部界面随主题变化，无需逐页重写**。
主题层额外统一了少量结构色（第 9 节）：聊天区底色（每套主题一个柔和渐变）、输入区透明化、
文件传输卡片、拖拽提示背景，避免出现「外壳换了、聊天区还是默认白」的半成品。

### 5.2 各主题特有微调

| 主题 | 特有处理 |
|---|---|
| `paper` | 大标题切衬线（`.sidebar-title-row h2` / `.auth-copy h1` / `.modal-head h2` 等）；纸纹 / 暗角纹理；聊天头 / 卡片 / Toast / 弹窗显式 `backdrop-filter: none`（纸感不要模糊）；小圆角、方一点的气泡 |
| `midnight` | 星空 + 星云背景墙；顶栏深色玻璃 `blur(22px) saturate(140%)`；自己气泡带冷蓝光晕；固定深色 token；外壳 `rgba(13,18,29,.92)` 深色玻璃 |
| `sakura` | 樱粉光斑背景墙；玫瑰强调色 + 更亮的情侣色；更圆润的卡片与气泡 |
| `mint` | 清透绿灰背景墙；深绿强调；略软的圆角 |
| `sunset` | 蜜桃暖光背景墙；陶土砖红强调；圆润卡片与气泡 |
| `mono` | 纯灰阶背景 / 细网格纹理；锐利小圆角 + 1px 细描边气泡；无模糊、无彩色阴影；深色下白底黑字反转；小程序页 hero 换灰阶渐变、游戏封面 `filter: grayscale(1)` |
| 深色主题（paper / sakura / mint / sunset / midnight） | 情侣会话 `.chat.is-couple` 的 own 气泡与发送按钮强调底改用更深的 `--couple-bubble`，深色下白字对比度 4.69–5.13（原 2.45–3.24）；mono 深色用白底黑字反转（14.30） |
| 全部 | 主题内聊天区底色（第 9 节）、选中 / 焦点环跟随强调色（第 10 节） |

### 5.3 可访问性与对比度（验收实测）

对比度按 WCAG 相对亮度计算，取页面计算样式：`.primary-btn` 文字 / 背景、`--ink` 对 `--surface`
（毛玻璃的 `--surface` 是半透明，按「叠在 `--paper` 上的合成色」近似，偏保守；见 `scripts/test-themes.mjs` 注释）。
产品沿用 Apple HIG 的主按钮基准：**主按钮 ≥ 3.0，正文 ≥ 4.5**。

| 主题 | 浅色外观 · 正文 | 浅色外观 · 主按钮 | 深色外观 · 正文 | 深色外观 · 主按钮 |
|---|---|---|---|---|
| `default` | 16.83 | 4.02 | 15.63 | 3.65 |
| `glass` | 15.70 | 4.02 | 16.79 | 3.65 |
| `paper` | 14.65 | 6.88 | 14.82 | 3.97 |
| `midnight`（固定深色） | 16.08 | 3.76 | —（同一套） | —（同一套） |
| `sakura` | 13.40 | 4.94 | 15.54 | 3.84 |
| `mint` | 14.59 | 5.25 | 14.58 | 3.33 |
| `sunset` | 14.20 | 4.87 | 14.60 | 3.95 |
| `mono` | 18.88 | 18.88 | 16.60 | 16.57 |

- 正文最低 13.40（sakura 浅色），全部 ≥ 4.5；主按钮最低 3.33（mint 深色），全部 ≥ 3.0，深色基准与默认主题 3.65 同档。
- `midnight`（固定深色）在浅色外观下也是深色底 + 浅色字，并同步压深 `color-scheme` 与 `meta theme-color`。
- 主题卡片是标准 `role="radio"` + `aria-checked`，可访问名就是中文 label，键盘 Tab / 方向操作可选中；
  焦点环颜色随主题强调色（3px `color-mix` 蓝 55%），不会在深色底上消失。
- **深色情侣气泡**：深色主题新增 `--couple-bubble`，`.chat.is-couple` 的 own 气泡 / 发送按钮强调底由 `var(--couple-bubble, var(--couple))` 驱动；
  实测白字对比度：paper **4.77** / sakura **4.72** / mint **5.13** / sunset **4.84** / midnight **4.69**
  （修复前 2.45–3.24，不达标）；浅色主题不定义该 token，保持原 `--couple` 观感；mono 深色走白底黑字反转（14.30）。
- **启动画面**：`index.html` 内联脚本首屏按已存主题设置 `data-skin` 与 `--splash-*`，midnight 启动画面直接深色底不白闪；
  默认主题不写这些变量、启动画面仍是原 Apple 浅色（验收脚本通过「阻断 app.js、只读内联首屏」验证）。
- **mono 小程序灰阶**：黑白主题把小程序 hero 渐变换成灰阶、游戏封面 `filter: grayscale(1)`，不出现蓝紫霓虹在黑白皮肤里跳色。
- 手机 390×844：主题栅格 2 列、页面与弹窗均无横向滚动（验收脚本实测 scrollWidth ≤ clientWidth）。
- 动效：主题层本身不新增动画；`prefers-reduced-motion: reduce` 时既有的背景漂移（毛玻璃）与所有动效照旧停止。
- 文案：设置分组会写明「当前：主题名 · hint（固定深色 / 跟随深浅色）」，用户能预期切换后的外观行为。

### 5.4 聊天顶栏（2026-11-30）

聊天顶栏从「所有主题共用一条 `--material-bar`」改成按主题出皮肤，细节见
[CHAT_HEADER_THEME_SPEC.md](CHAT_HEADER_THEME_SPEC.md)：

| 主题 | 顶栏造型 | 浅色 / 深色底色 |
|---|---|---|
| 默认 | 安静通栏 | `#fff` / `#0d0d10` |
| 毛玻璃 | **上框浮卡**（桌面） | `rgba(252,253,255,.56)` / `rgba(28,28,34,.52)`，24px blur |
| 纸感 | 信笺抬头 | 正常暖纸 `#fbf7ee` / `#1b1713`，底部双线 |
| 极夜 | 星幕玻璃（星点 + 极光下划线） | `#0c1220`（固定） |
| 樱花 | **上框浮卡**（桌面） | 正常近白 `#fffbfc` / `#1d141a`，玫瑰描边 |
| 薄荷 | 通栏（左下签名线） | 正常近白 `#fcfffc` / `#16211a` |
| 日落 | 通栏（底部晚霞线） | 正常近白 `#fffcf8` / `#221913` |
| 黑白 | 版式通栏（1px 硬边） | `#fff` + `#111` / `#0c0c0c` + `#f4f4f4` |

- 上框只在 ≥920px 生效，手机仍是通栏；外框 18px 圆角、1px 描边 + 柔和外阴影。
- 不额外给纸感 / 樱花 / 薄荷 / 日落铺整块主题色：顶栏用各主题的正常底色，靠浮卡 / 通栏、
  描边和一条极细签名线区分（2026-11-30 按用户「正常弄颜色，不用买，不用颜色就可以」收敛）。
- 聊天壁纸下顶栏改吃 `--ch-wall-*`（88%–97% 不透明 + blur），不再统一 78% surface；
  深色壁纸会把顶栏压深、文字转浅。
- 副标题从 `--muted-2` 改为 `ink 42% + muted-2`，8 套主题浅 / 深都 ≥4.5:1。
- 回归：`scripts/test-chat-header-themes.mjs` 121/121 通过（含「默认深色 + 自定义图」灰带、
  浅色外观 + 暮色、桌面 8 主题、手机 390 无溢出）。

## 六、性能

- **零新增图片 / 字体**：纸纹、星空、网格、光斑全部是静态 CSS 渐变；`paper` 的衬线大标题只用系统可用字体栈，不下载 Web Font。
- **无大面积实时滤镜**：除毛玻璃 / 极夜原有的顶栏玻璃外，本轮只给**壁纸模式**的顶栏加 16–24px
  小面积 `blur`（纸感 / 黑白在壁纸下不模糊，默认 18px）；`paper` / `mono` 在普通状态显式关掉聊天头、
  弹窗、Toast、表情面板的模糊。低端机（`html[data-perf="low"]`）会被 `device.css` /
  `chatHeaderTheme.css` 的降级规则统一关闭顶栏 `backdrop-filter`（实测 `midnight` 顶栏在低端机为 `none`），
  主题不会拖慢低端设备。
- **静态纹理不触发重绘**：`body::before` 纹理层 `pointer-events:none`、无动画、无 `.gif`；`body` 背景 `background-attachment: fixed` 只做一次绘制。
- **体积**：`app/src/themes.css` 约 53 KB（gzip 后约 9.5 KB），相对整套 `app.css`（约 536 KB，含 `.br` / `.gz` 预压缩下发）增量很小；
  `themes.ts` 只有注册表（约 1.6 KB），不会显著影响首屏。
- 主题切换只改 `<html>` 属性 + localStorage，不触发网络请求 / 路由 / 数据重拉，切换即时完成。

## 七、验收与截图

### 7.1 运行方式

独立端口 + 全新测试库 + Lead 冻结的多主题构建目录（避免并行会话重建 `dist/` 造成竞态）。

```bash
# 终端 1：启动测试服务（STATIC_DIR 指向冻结构建）
rm -f .data/themes-test.db*
PORT=8896 DB_PATH="$PWD/.data/themes-test.db" STATIC_DIR="$PWD/dsh-scratchpad/themes-dist" \
  node server/src/index.ts

# 跑前确认静态资源就绪（应为 200 text/javascript）
curl -s -o /dev/null -w "%{http_code} %{content_type}\n" http://127.0.0.1:8896/assets/app.js

# 终端 2：跑验收
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
node scripts/test-themes.mjs
```

- `BASE_URL` 可覆盖默认 `http://127.0.0.1:8896`（端口被占用时换 8895 等）。
- 脚本只连接服务，不负责启动 / 构建；失败会打印「主题 id + 断言名 + 期望 + 实际」并以 exit 1 退出，
  最后输出 JSON（`checks` / `passed` / `failed` / `measurements` / `screenshots`）。

### 7.2 覆盖范围（契约第 5 节 1–7）

| 契约条目 | 脚本对应 |
|---|---|
| 1. 8 张主题卡、label 与注册表一致、栅格无溢出 | 分组 / radiogroup 存在、8 张卡、每张卡的 preview class / label / hint / 可访问名、8 张缩略图配色互不相同、初始「默认」选中、桌面栅格无横向滚动 |
| 2. 逐主题切换、属性 / localStorage / body 背景 / 外壳 / console / 截图 | 8 套逐一点击：`data-skin`、`paopao-theme`、body 背景墙、`.app-shell` 背景 / 描边 / 阴影、主题卡选中态、无新增 console error；每套桌面截图 |
| 2b. 深浅色联动 | `midnight` 在浅色外观下仍为深色底 + 浅色字，且 `color-scheme=dark`、`meta theme-color` 深色；adaptive 主题浅色下为深色字 + 浅色 `theme-color` |
| 3. adaptive 主题切深色 | 7 套 adaptive 主题逐一：`--ink` 亮度 > 0.6、主题背景亮度 < 0.3、`color-scheme=dark`、深色 `theme-color`、对比度仍达标、截图 `themes-<id>-dark.png` |
| 4. 切回默认 | `data-skin` 移除、localStorage 清空、body / 外壳样式与默认基线逐字节一致、默认卡选中、截图 |
| 5. 手机 390×844 | 主题栅格 2 列（4 行 × 2 列）、栅格 / 页面 / 弹窗均无横向滚动、4 套主题切换 + 截图 |
| 6. 主题图库截图 | 设置页主题分组元素截图 `themes-gallery.png` |
| 7. 对比度 | 每套主题（浅色 + 深色外观）实测 `.primary-btn` 文字/背景 ≥ 3.0、`--ink` 对 `--surface` ≥ 4.5，并记录到 JSON 的 `measurements` |
| 2c. 启动画面主题化 | 阻断 `app.js` 后只读 `index.html` 内联首屏：paper / midnight 的 `data-skin`、`--splash-bg`、页面底色与文字色、React 未挂载；midnight 不白闪；默认主题启动画面保持原浅色不变量 |
| 3b. 深色情侣气泡 | 打开情侣会话（`.chat.is-couple`）：5 套深色主题的 `--couple-bubble` token 值、own 气泡背景确实使用该 token、白字对比度 ≥ 4.5；mono 深色不定义 token（白底黑字反转）也 ≥ 4.5 |
| 3c. mono 小程序灰阶 | mono 主题下 `.mini-cover` 的 `filter: grayscale(1)`、`.mini-hero` 背景渐变的颜色全部 R=G=B（不含彩色 RGB） |
| 附加（契约第 2 节） | 登录页预置 `paper` / `midnight` 后首屏即按主题渲染（`data-skin`、背景墙、`.auth-shell`、深/浅字、无 console error） |

最近一次全量结果（2026-11-11 12:32，冻结构建 `mwbm9dpu-3pgo54`）：

- **372 项断言全部通过（0 失败）**，全程 0 console error，耗时约 73 秒；
- 21 张截图全部按最终构建重拍且非空；
- 对比度实测见 5.3 节：正文最低 13.40、主按钮最低 3.33、深色情侣气泡最低 4.69。

### 7.3 截图清单（`shots/themes-*.png`）

| 文件 | 内容 |
|---|---|
| `themes-default-light.png` | 默认主题，浅色外观，桌面 1440×960 聊天页 |
| `themes-glass-light.png` | 毛玻璃，浅色外观 |
| `themes-paper-light.png` | 纸感，浅色外观（衬线标题 + 纸纹背景） |
| `themes-midnight-dark.png` | 极夜，固定深色（浅色外观下拍摄，验证固定深色） |
| `themes-sakura-light.png` | 樱花，浅色外观 |
| `themes-mint-light.png` | 薄荷，浅色外观 |
| `themes-sunset-light.png` | 日落，浅色外观 |
| `themes-mono-light.png` | 黑白，浅色外观 |
| `themes-default-dark.png` | 默认主题，深色外观 |
| `themes-glass-dark.png` | 毛玻璃，深色外观 |
| `themes-paper-dark.png` | 纸感，深色外观 |
| `themes-sakura-dark.png` | 樱花，深色外观 |
| `themes-mint-dark.png` | 薄荷，深色外观 |
| `themes-sunset-dark.png` | 日落，深色外观 |
| `themes-mono-dark.png` | 黑白，深色外观（白底黑字反转） |
| `themes-default.png` | 从任意主题切回「默认」后的 Apple 纯色界面 |
| `themes-gallery.png` | 设置 → 主题图库 8 张卡片总览（含缩略图与文案） |
| `themes-mobile-paper.png` | 手机 390×844，纸感，会话列表 |
| `themes-mobile-midnight.png` | 手机 390×844，极夜 |
| `themes-mobile-sakura.png` | 手机 390×844，樱花 |
| `themes-mobile-mint.png` | 手机 390×844，薄荷 |

补充人工探针（不在验收脚本断言内，结果供参考）：`dsh-scratchpad/themes-verify/probe-boundaries.mjs`
用于复核「固定深色 color-scheme」与「低端机极夜顶栏 blur 降级」两个边界。

## 八、已知边界

1. **启动画面已主题化，默认主题是不变量**：`index.html` 的内联脚本在首屏就读取 `paopao-theme`，写 `data-skin` 与
   `--splash-bg` / `--splash-ink` / `--splash-accent`，midnight 启动画面直接深色底、不会白闪；默认主题不写这些变量，
   启动画面仍是原 Apple 浅色。主题壳层（外壳 / 侧栏 / 弹窗等）仍由 `app.js` 在 `createRoot` 前接管，与毛玻璃同一套逻辑。
2. **浏览器状态栏不跟主题色**：`meta theme-color` 只区分浅色 / 深色（固定深色的极夜已压深），
   不会变成粉 / 绿 / 橙等主题色；这是为了和系统外观一致、避免地址栏颜色跳变。
3. **新组件要使用语义 token**：主题靠 token 覆盖；如果新写的样式硬编码颜色，就不会跟随主题。
   新增页面 / 弹窗时请用 `--ink` / `--surface` / `--blue` / `--line` 等 token，复用 `apple.css` 的组件类。
4. **毛玻璃仍由独立文件维护**：`glass.css` / `glass-pages.css` 不归主题引擎管，主题层用
   `:not([data-skin="glass"])` 明确避开；两套主题互不影响，改动玻璃样式时不要套用 `--theme-*` 变量。
5. **极夜顶栏有小面积实时模糊**：只作用于聊天头一条，低端机 `data-perf="low"` 时由全局规则关闭（实测 `none`）；
   若未来改成大面积模糊，需要重新评估性能。
6. **`color-mix()` 依赖较新浏览器**（Chrome 111+ / Safari 16.2+）：旧浏览器下 `::selection` / 焦点环 / 拖拽提示
   会退化为默认颜色，但不影响布局、对比度和功能。
7. **主题偏好只存本机**：`localStorage.paopao-theme` 按浏览器 / 设备保存，不同步账号（与毛玻璃一致）；
   换设备后需要重新选择。
8. **主题预览是纯 CSS 缩略图**：不是实时页面截图，用于快速区分配色；精细观感以实际切换为准。
9. **主题切换不重建业务状态**：不刷新页面、不重连 WebSocket、不打断正在进行的通话 / 上传，只切视觉。
