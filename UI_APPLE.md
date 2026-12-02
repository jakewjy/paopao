# 界面与外观 · Apple 设计语言

> 这一版把「泡泡」的奶油＋玫红杂志风整体换成 Apple HIG 风格：
> 中性底色、单一系统蓝、系统字体、hairline 分隔、12–20px 圆角、
> 克制的多层阴影，以及完整的浅色 / 深色 / 跟随系统三态外观。
>
> 视觉基线在 `app/src/theme.css`，组件外观在 `app/src/apple.css`，
> 页面级样式在 `moments.css` / `nearby.css` / `reminders.css` / `sticker.css`，
> 毛玻璃主题层在 `app/src/glass.css` + `app/src/glass-pages.css`，
> 多主题皮肤层在 `app/src/themes.css`（8 套主题，见第 7 节与 [THEMES_SPEC.md](THEMES_SPEC.md)）。

## 1. 布局

| 区域 | 规则 |
|---|---|
| 应用窗口 | 桌面端 `min(1560px, 100% - 24px)`，四周 12px 留白，20px 圆角，hairline 边框 + 大阴影；窗口本身是一张「桌面 App 卡片」 |
| 三栏 | 左侧会话栏 304px（可收成 68px 图标条）；中间聊天区自适应；右侧情侣空间 320px（≥1180px 显示） |
| 内容宽度 | 聊天消息区两侧安全留白 `clamp(20px, 6vw, 64px)`；朋友圈信息流 620–680px 居中 |
| 移动端 | ≤919px 单栏：会话列表整屏，点进会话后聊天页全屏覆盖；≤720px 弹窗变成可下拉关闭的底部 Sheet |
| 间距 | 8px 网格：8 / 12 / 16 / 20 / 24 / 32；卡片内 14–16，卡片间 10–12 |

## 2. 配色

只保留一个强调色：Apple 系统蓝 `#007AFF`（深色 `#0A84FF`）。玫瑰色降级为「情侣模式」的次要强调。

| Token | 浅色 | 深色 | 用途 |
|---|---|---|---|
| `--paper` | `#F5F5F7` | `#0B0B0D` | 页面底色 |
| `--surface` | `#FFFFFF` | `#1C1C1E` | 卡片、弹窗、聊天背景 |
| `--cream` | `#F2F2F7` | `#161618` | 侧栏、右栏 |
| `--ink` | `#1D1D1F` | `#F5F5F7` | 主文字 |
| `--muted` / `--muted-2` | `#6E6E73` / `#8E8E93` | 半透明白 62% / 44% | 次要、三级文字 |
| `--line` | `rgba(60,60,67,.12)` | `rgba(235,235,245,.12)` | hairline 分隔 |
| `--fill-1…4` | 灰 8% / 12% / 18% / 26% | 灰 18% / 24% / 32% / 40% | 填充、hover、轨道 |
| `--blue` | `#007AFF` | `#0A84FF` | 主按钮、选中、未读 |
| `--couple` | `#D6355C` | `#D92D53` | 情侣模式强调（白字对比 ≥4.5:1） |
| `--red` / `--green` / `--orange` | `#FF3B30` / `#34C759` / `#FF9500` | `#FF453A` / `#30D158` / `#FF9F0A` | 功能色 |

头像底色也统一到系统色：旧的玫红 / 藏青 / 墨绿会在展示层映射成
`#FF2D55`、`#5E5CE6`、`#30B0C7`、`#FF9F0A`、`#AF52DE`、`#0A84FF`、`#30D158`…
（映射表在 `components/Avatar.tsx`，不改数据库；新注册用户直接用新色板）。

## 3. 排版

- 字体：`-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC"…`，不再使用宋体；`--serif` 直接指向系统栈。
- 字阶：正文 13–15px（聊天气泡 15px、行高 1.5）；次要信息 11.5–13px；标题 17–26px / 600；不出现小于 11px 的正文。
- 字重：400 / 500 / 590 三档；大标题不粗，字距 `-0.02em ~ -0.04em`。
- 对齐：侧栏行、设置行左对齐；时间、计数右对齐；聊天气泡左右分置。

## 4. 圆角 / 材质 / 阴影

- 圆角：控件 10–12，卡片 16，面板 20，弹窗 26，胶囊 999。
- 材质：只用在顶栏、浮层、Toast —— `--material-bar` / `--material-thick` + `blur(24px) saturate(180%)`；默认不做全屏玻璃，设置 → 主题可切换 8 套皮肤：默认 / 毛玻璃 / 纸感 / 极夜 / 樱花 / 薄荷 / 日落 / 黑白（见第 7 节与 [THEMES_SPEC.md](THEMES_SPEC.md)）。
- 阴影：`--shadow-xs/sm/md/lg` 均为「1px 紧贴 + 大范围扩散」的多层低透明阴影，没有纯黑硬影。
- 分隔：一律 1px hairline，不用色块或粗线。

## 5. 动效

- 时长：hover 140–180ms，按压 100ms，面板/弹窗 240–300ms。
- 曲线：`--ease: cubic-bezier(.32,.72,0,1)`（Apple 标准），不使用回弹过冲。
- 反馈：所有可点元素有 hover、`:active` 缩到 0.97、禁用态降透明；键盘焦点用 3px 蓝色 ring。
- 动效分三层：`motion.css`（倾斜、流体展开、共享元素、橡皮筋抽屉）、
  `polish.css`（把时长 / 幅度收到 Apple 区间）、`motion-final.css`（8 个交互的最终参数）。
  其中 `motion-final.css` 最后加载，保留了用户指定的 8 个物理动效；
  如果只想保留最纯粹的 HIG 观感，去掉 `main.tsx` 里这两行的 import 即可回到静态界面。
  所有动效在 `prefers-reduced-motion: reduce` 下会自动停止。

## 6. 外观（浅色 / 深色 / 跟随系统）

- `app/src/appearance.ts`：读写 `localStorage`（键 `paopao-appearance`），把结果写到 `<html data-appearance="light|dark">`；选择「跟随系统」时移除属性，交给 `prefers-color-scheme`。
- 首屏：`main.tsx` 在 `createRoot` 之前调用 `applyStoredAppearance()`，避免深色用户看到白屏闪烁；同时同步 `<meta name="theme-color">`。
- 入口：
  - 登录页右上角圆形按钮（浅 ⇄ 深）；
  - 设置 → 外观：`跟随系统 / 浅色 / 深色` 三段控件，即时生效并持久化。
- 所有组件优先使用语义 token；确实需要半透明时用 `color-mix(in srgb, var(--ink) X%, transparent)`，保证随主题变化。

## 7. 主题：8 套皮肤（默认 / 毛玻璃 / 纸感 / 极夜 / 樱花 / 薄荷 / 日落 / 黑白）

- **8 套主题与风格**（注册表 `app/src/themes.ts`，设置 →「主题」图库切换，风格来源与调色板见 [THEMES_SPEC.md](THEMES_SPEC.md)）：

  | 主题 | 色调 / 设计方向 | 深浅支持 |
  |---|---|---|
  | 默认 `default` | 现有 Apple HIG 纯色界面 | 跟随外观 |
  | 毛玻璃 `glass` | 中性灰磨砂玻璃 + 半透明面板 | 跟随外观 |
  | 纸感 `paper` | 暖纸米色 + 墨蓝、纸纹、衬线大标题、细线卡片、无模糊 | 浅色 / 深色 |
  | 极夜 `midnight` | 星空深蓝 + 冷蓝强调 + 深色玻璃 | **固定深色** |
  | 樱花 `sakura` | 樱粉渐变 + 玫瑰强调，轻柔圆润 | 浅色 / 深色 |
  | 薄荷 `mint` | 清透绿灰 + 深绿强调，干净 | 浅色 / 深色 |
  | 日落 `sunset` | 蜜桃 + 陶土、砖红强调，温柔圆润 | 浅色 / 深色 |
  | 黑白 `mono` | 黑白高对比、锐利细描边、无彩色、无模糊；小程序页 hero / 游戏封面灰度化 | 浅色 / 深色 |

- **与外观正交**：`app/src/theme.ts` 只负责主题，把结果写到 `<html data-skin="<id>">`（默认主题时移除该属性）；
  `appearance.ts` 继续负责 `data-appearance="light|dark"`。除固定深色的「极夜」外，每套主题在浅色、深色外观下各有一套 token，
  「跟随系统」时也自动跟随。
- **入口与持久化**：设置 →「主题」8 张带缩略预览的卡片（桌面 auto-fill 约 3 列、手机 390px 2 列，不横向滚动），
  点击立即生效；选中卡加 `active` 类与 `aria-checked="true"`，可访问名就是主题中文 label。偏好存在 `localStorage` 键
  `paopao-theme`，刷新、重开桌面版都保留。登录页没有主题入口，按已保存偏好直接渲染
  （`main.tsx` 在 `createRoot` 之前调用 `applyStoredTheme()`，登录页 / 启动页同样套主题背景与外壳）。
- **主题引擎**：`app/src/themes.css` 在 `glass.css` 之后、`glass-pages.css` 之前加载。引擎只作用于
  `html[data-skin]:not([data-skin="glass"])`：`--theme-wall` → body 背景墙、`--theme-overlay` → `body::before`
  静态纹理（纸纹 / 星空 / 网格，全部 CSS 生成）、`--theme-shell` / `--theme-shell-border` / `--theme-shell-shadow` → 应用外壳。
  每套主题再用 `:root[data-skin="<id>"]` 覆盖语义 token（`--paper` / `--surface` / `--ink` / `--blue` / `--couple` / 阴影等），
  `apple.css` 等组件层继续消费 token 自动适配；所有主题特有微调都限定在该主题选择器下，**不影响默认与毛玻璃**。
- **主题造型差异**：纸感切衬线大标题 + 小圆角 + 方一点的气泡；极夜顶栏深色玻璃、外壳稍大圆角；樱花 / 日落更圆润；
  薄荷略软；黑白锐利直角 + 1px 细描边气泡。主题内聊天区各有自己的柔和底色，`::selection` 与 `:focus-visible`
  统一跟随主题强调色。
- **固定深色的极夜**：只写一套深色 token，选它时界面始终深色；`theme.ts` 的 `paint()` 会同步压深 `<html>` 的
  `color-scheme` 与 `<meta name="theme-color">`，并订阅外观变化兜底，原生控件 / 滚动条 / 浏览器状态栏不会跳回浅色。
  外观选择仍保留，切回其它主题后继续生效。
- **启动画面与主题配套细节**：`index.html` 内联脚本在 React 之前就按已存主题写 `data-skin` 与
  `--splash-bg` / `--splash-ink` / `--splash-accent`，极夜启动画面直接深色底、不会白闪（默认主题 splash 保持原浅色不变量）；
  深色主题的情侣会话 own 气泡 / 发送按钮强调底改用更深的 `--couple-bubble`（白字对比度 4.69–5.13，修复前 2.45–3.24）；
  黑白主题的小程序页 hero 换灰阶渐变、游戏封面 `filter: grayscale(1)`。
- **毛玻璃（glass）细节**（沿用 `glass.css` + `glass-pages.css`，多主题引擎不改动它）：
  - **浅色 / 深色玻璃 token**（`glass.css` 覆盖 `theme.css` 的语义 token，其余 token 继续沿用）：

    | Token | 浅色玻璃 | 深色玻璃 | 用途 |
    |---|---|---|---|
    | `--paper` | `#e2e5ea` | `#0a0b0d` | 页面底色 |
    | `--surface` | `rgba(255,255,255,.50)` | `rgba(255,255,255,.08)` | 卡片、面板 |
    | `--cream` | `rgba(255,255,255,.16)` | `rgba(255,255,255,.03)` | 侧栏、右栏 |
    | `--glass-tint` | `rgba(255,255,255,.22)` | `rgba(16,17,20,.34)` | 外壳磨砂层 |
    | `--glass-edge` | `rgba(255,255,255,.75)` | `rgba(255,255,255,.14)` | 玻璃高光边 |
    | `--glass-blur` | `blur(22px) saturate(120%)` | `blur(22px) saturate(115%)` | 外壳模糊强度 |

  - **层次（v2）**：中性灰白背景墙（多层 `radial-gradient` 云 + SVG 颗粒，静止不漂移，只保留明暗、不加彩色）→
    外壳薄白膜 `.22` + `backdrop-filter: blur(22px)`（放在 `.app-shell::before`，不直接放在 `.app-shell` 上，
    避免创建定位上下文把 fixed 的弹窗 / Toast 困在外壳里；`::after` 做顶部反光和内阴影）→ 侧栏 / 聊天 / 右栏
    降到 .12–.14 的白，卡片 .46、弹窗 .90（关键：`message-scroll` 必须透明，否则内容区又会叠一层白）→
    细深描边（`rgba(36,40,46,.1)`）+ 近距阴影。v2 修正前内容区三层白叠成近不透明、背景墙又几乎纯色，
    导致「看不到玻璃、发灰发闷」，修正记录见 [GLASS_THEME_SPEC.md](GLASS_THEME_SPEC.md) 3.4。
  - **不新造配色**：文字、强调色、功能色继续用 `theme.css` 的 `--ink` / `--muted` / `--blue` / `--couple`；
    需要半透明时用玻璃 token 或 `color-mix`。
  - **深色玻璃写两套选择器**：`@media (prefers-color-scheme: dark) :root[data-skin="glass"]:not([data-appearance="light"])`
    和 `:root[data-skin="glass"][data-appearance="dark"]`，组件级深色覆盖同样写两套。
  - **低端机降级**：`html[data-perf="low"]` 时 `--glass-blur: none`，并统一关闭所有元素的 `backdrop-filter`；
    外壳 / 侧栏 / 聊天 / 卡片换不透明实色、光斑不流动；`data-skin="glass"` 保留（静态玻璃，不退回默认主题）。
    判定在 `shared/device.ts`：触屏设备且 `deviceMemory ≤ 3GB` 或 `hardwareConcurrency ≤ 2`。
  - **其它兜底**：不支持 `backdrop-filter` 的浏览器用 `#f4f7fd` 不透明底（`@supports not (...)`）。
  - **二级页面**：`glass-pages.css` 覆盖朋友圈 / 附近的人 / 提醒中心 / 小程序 / 表情 / 文件预览 / 通话浮层等
    页面级不透明背景（在 `glass.css` 之后、`themes.css` 与 `device.css` 之前）；新增页面要补 `:root[data-skin="glass"]` 规则，
    否则会出现「中间玻璃、四周纯白」的半成品。

## 8. 文件与加载顺序

```text
app/src/styles.css      旧组件骨架（已改为消费语义 token）
app/src/moments.css     朋友圈 / 审核中心
app/src/nearby.css      附近的人
app/src/reminders.css   提醒中心
app/src/theme.css       ★ 设计 token、深浅色、基础元素
app/src/apple.css       ★ Apple 风格组件层
app/src/motion.css      物理动效层（倾斜 / 流体弹窗 / 共享元素）
app/src/polish.css      ★ 动效收敛层
app/src/motion-final.css  8 个交互的最终参数（最后加载，可按需移除）
app/src/glass.css       ★ 毛玻璃主题层（背景墙、外壳/侧栏/聊天/弹窗、登录页、低端机降级）
app/src/themes.css      ★ 多主题皮肤层（6 套新主题 token、背景墙/纹理/外壳引擎、图库缩略图、造型差异；在 glass.css 之后）
app/src/glass-pages.css 二级页面毛玻璃覆盖层（在 glass.css 之后）
```

`main.tsx` 按上述顺序 import；`apple.css`、`theme.css` 必须是「后加载」，
这样旧样式中没有媒体查询的规则会被设计层覆盖，媒体查询也在 `apple.css` 末尾补齐。
主题层加载顺序固定为 `glass.css → themes.css → glass-pages.css`（在全部基础样式之后，才能压住旧的不透明背景），
`device.css` 必须最后加载，保证断点与低端机规则优先级最高。

## 9. 自检脚本

```bash
# 浅色全屏：登录 / 聊天 / 朋友圈 / 附近 / 设置 / 手机
node scripts/shot-audit.mjs shots/check

# 深色全屏
node scripts/shot-dark.mjs

# 手机（浅色 / 深色）
node scripts/shot-mobile.mjs
node scripts/shot-mobile.mjs --dark

# 弹窗、浮层、通话、审核
node scripts/shot-modals.mjs [--dark]
node scripts/shot-overlays.mjs [--dark]
node scripts/shot-admin.mjs [--dark]

# 外观切换与持久化
node scripts/test-appearance.mjs

# 毛玻璃主题：切换 / 持久化 / 深色 / 手机 / 低端机降级（断言 + 产出 shots/glass-*.png）
# 建议独立端口 + 全新数据库：
#   rm -f .data/glass-test.db* && PORT=8896 DB_PATH="$PWD/.data/glass-test.db" node server/src/index.ts
node scripts/test-glass-theme.mjs

# 多主题皮肤：8 套切换 / 深浅色 / 固定深色极夜 / 切回默认 / 手机 2 列 / 图库 / 对比度
# （断言 + 产出 shots/themes-*.png；用 Lead 冻结的 themes-dist 构建目录）
#   rm -f .data/themes-test.db* && PORT=8896 DB_PATH="$PWD/.data/themes-test.db" \
#     STATIC_DIR="$PWD/dsh-scratchpad/themes-dist" node server/src/index.ts
node scripts/test-themes.mjs

# 深色下是否还有大面积浅色块 / 各断点是否横向溢出
node scripts/audit-dark.mjs
node scripts/audit-responsive.mjs
```

运行前需要：

```bash
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
```

## 10. 提示词优化建议

- **把「关系」写进一句话**：不要写「点击分类后卡片退出」，写「点分类 → 当前类卡片 180ms 淡出 → 剩余卡片 240ms 平滑重排 → 列表滚动位置回到顶部」。
- **先定约束，再谈风格**：明确「正文 15px / 行高 1.5 / 单行 50–75 字符 / 主色只用于主按钮和未读」比堆形容词更能得到稳定的 Apple 观感。
- **深浅色当成两套交付**：直接要求「同一套 token，浅色背景 `#F5F5F7`、深色 `#0B0B0D`，卡片 `#FFF` / `#1C1C1E`，并给出切换入口与持久化方式」。
- **给动效写死预算**：`200–300ms`、`cubic-bezier(.32,.72,0,1)`、禁止回弹 / 无限闪烁 / 装饰粒子；否则模型很容易加弹簧和光圈。
- **点名要复用 token**：要求「不要新造颜色，所有颜色 / 圆角 / 阴影 / 时长从 theme.css 取」，能避免同一个蓝色出现五种。
- **验收要可执行**：附上「1440 / 1024 / 390 三个宽度截图 + 深色截图 + 控制台零报错」，比「做得精致一点」有效。
- **毛玻璃先定降级策略**：写清「低端机 / 不支持 `backdrop-filter` / `prefers-reduced-motion` 时分别怎么退化」，
  再要求「磨砂只放在外壳 / 弹窗 / 侧栏等大面，正文卡片保持清晰」，比笼统的「加个毛玻璃」更可控；
  同时明确「磨砂层放伪元素上，别给容器直接加 `backdrop-filter`」，否则 fixed 弹窗会被困在容器里。
