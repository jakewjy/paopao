# 毛玻璃主题（Glassmorphism）功能说明

> 需求：给「泡泡」加一套可切换的毛玻璃主题——中性灰白磨砂背景 + 半透明磨砂面板 +
> `backdrop-filter` 模糊 + 高光描边；浅色 / 深色都适配；低端机自动降级。
> 实现时间：2026-11-11。默认主题（Apple HIG 纯色界面）保持原样，两套主题随时可切。

## 一、功能概览

| 项目 | 说明 |
|---|---|
| 主题种类 | `default`（默认，现有 Apple HIG 纯色界面）/ `glass`（毛玻璃） |
| 切换入口 | 设置弹窗「账号与设置」→「外观」下方的「主题」分组，两张带缩略预览的卡片 |
| 生效方式 | 点击立即生效，不需要保存按钮、不刷新页面 |
| 持久化 | 存在 `localStorage`（键 `paopao-theme`），刷新、重开桌面版都保留 |
| 与深浅色关系 | **正交**：浅色 / 深色 / 跟随系统三种外观下，毛玻璃都各有一套玻璃样式 |
| 覆盖范围 | 登录页、启动页、应用外壳、侧栏、聊天区、右栏、弹窗、设置、Toast、
朋友圈、附近的人、提醒中心、小程序、表情面板、文件预览、通话浮层等全部界面 |
| 低端机 | `html[data-perf="low"]` 时自动退化为不透明底色、不加模糊、背景不流动 |
| 减少动效 | 墙本身静态（v2 已移除漂移动画）；`prefers-reduced-transparency` 下关闭颗粒与模糊 |
| 浏览器兜底 | 不支持 `backdrop-filter` 时用更不透明底色（`@supports not (...)`） |

实现上只改视觉层：不动接口、数据库、业务逻辑，也不改 `meta[name="theme-color"]`
（浏览器状态栏颜色仍由浅色 / 深色外观决定）。

## 二、入口与交互

1. 登录后点侧栏底部的「账号与设置」打开设置弹窗（手机端在「我」页点设置）。
2. 「外观」分组下方新增「主题」分组：标题「主题」，右侧一行两张预览卡片：
   - **默认**：纯色 Apple 界面；
   - **毛玻璃**：磨砂半透明 + 中性灰白背景。
3. 点卡片立即切换：
   - 选毛玻璃：`<html>` 加上 `data-skin="glass"`，写入 `localStorage.paopao-theme = "glass"`；
   - 选默认：移除 `data-skin` 属性，并删除 `localStorage` 里的值（与「从没设置过」同一种状态）。
4. 选中态：卡片加 `active` 类、`aria-checked="true"`，右上角出现勾选标记。
5. 登录页没有主题入口：登录页只保留右上角的浅色 / 深色切换；如果这台浏览器之前选过
   毛玻璃，登录页会直接以毛玻璃渲染（`applyStoredTheme()` 在 `createRoot` 之前执行，
   首屏不会先闪一下默认主题）。

## 三、视觉设计

### 3.1 背景墙

浅色玻璃是**中性灰白磨砂墙**：白→浅灰的多层柔光云（`radial-gradient` 叠一条 150° 灰渐变，
不带任何彩色），再叠一层细颗粒（SVG feTurbulence 生成的静态噪点，`soft-light` 混合）；
深色玻璃换成近黑的深灰云层（`#0b0c0f → #060709`），同样没有彩色。墙是静止的（v2 去掉了原先
52 秒的缓慢漂移，避免整块界面长期轻微游动加重视觉疲劳）。颗粒让磨砂层 blur 之后仍然有细微质感，
而不是糊成一片纯色。

### 3.2 玻璃层

- 应用外壳 `.app-shell`：背景透明，磨砂放在 `.app-shell::before`
  （`backdrop-filter: blur(22px) saturate(120%)` + 半透明 tint），`::after` 负责
  顶部反光 / 四边内高光 / 边缘内阴影。**磨砂必须放在伪元素上**：直接给 `.app-shell` 加
  `backdrop-filter` 会创建新的定位上下文，把 `position: fixed` 的弹窗 / Toast 困在外壳里。
- 侧栏、右栏、会话行、搜索框、聊天气泡、输入框、聊天头部：半透明底 + 细高光边；
  聊天区本身留空，让外壳磨砂和中性磨砂墙透上来。
- 弹窗、Toast、下拉菜单、表情面板：`blur(24px) saturate(...)` + 半透明底。
- 登录页 `.auth-card`：`backdrop-filter: blur(40px) saturate(180%)`。

### 3.3 设计 Token（glass.css 覆盖）

浅色玻璃（`:root[data-skin="glass"]`）：

| Token | 值 | 用途 |
|---|---|---|
| `--paper` | `#e2e5ea` | 页面底色 |
| `--surface` / `--surface-2` | `rgba(255,255,255,.50)` / `rgba(255,255,255,.38)` | 卡片、面板 |
| `--cream` | `rgba(255,255,255,.16)` | 侧栏、右栏 |
| `--line` / `--hairline` | `rgba(36,40,46,.12)` / `rgba(36,40,46,.09)` | 分隔线 |
| `--glass-tint` | `rgba(255,255,255,.22)`（v2 外壳只留一层薄白膜） | 外壳磨砂层 |
| `--glass-edge` | `rgba(255,255,255,.75)` | 玻璃高光边 |
| `--glass-blur` | `blur(22px) saturate(120%)` | 外壳模糊强度 |

深色玻璃（`@media (prefers-color-scheme: dark)` + `[data-appearance="dark"]` 两套）：

| Token | 值 | 用途 |
|---|---|---|
| `--paper` | `#0a0b0d` | 页面底色 |
| `--surface` / `--surface-2` | `rgba(255,255,255,.08)` / `rgba(255,255,255,.06)` | 卡片、面板 |
| `--cream` | `rgba(255,255,255,.03)` | 侧栏、右栏 |
| `--glass-tint` | `rgba(16,17,20,.34)` | 外壳磨砂层 |
| `--glass-edge` | `rgba(255,255,255,.14)` | 玻璃高光边 |
| `--glass-blur` | `blur(22px) saturate(115%)` | 外壳模糊强度 |

`--ink`、`--muted`、`--blue` 等文字 / 强调色继续沿用 `theme.css` 的深浅色 token，
所以玻璃主题下仍然是「浅色玻璃配深色字、深色玻璃配浅色字」。

### 3.4 v2 材质修正：之前为什么「不耐看」

首版中性灰玻璃上线后观感发闷，实测定位到 4 个原因，v2 逐条修掉：

1. **看不到玻璃**：内容区叠了三层白——外壳白膜 `.46` + `.message-scroll` 白 `.60` + 卡片白 `.60`，
   合成后接近不透明，背景墙只在外壳 12px 边缘露出来。→ v2 把外壳白膜降到 `.22`、
   `message-scroll` 改透明、卡片降到 `.46`，并给聊天区一层很淡的白色底，背景终于能透上来。
2. **没有东西可模糊**：背景墙是几乎均匀的灰色（实测边缘取样只有 3 种颜色、亮度极差 2.9/255），
   `backdrop-filter` 等于在糊一块纯色。→ v2 给墙加了 5–6 层不同尺度的中性明暗云 + 细颗粒，
   模糊之后仍有层次（实测聊天空白区亮度极差 3.1 → 11.1，墙边缘 2.9 → 22.2）。
3. **明度层次被压平**：墙 ≈227、面板 ≈242–246，只差 15–19/255；白色高光边叠在白底上不可见。
   → v2 拉开「墙 → 外壳 → 侧栏/聊天 → 卡片 → 弹窗」的明度阶梯，改用 `rgba(36,40,46,.1)` 的
   深色细描边 + 白色顶部反光 + 近距阴影，边界终于看得出来。
4. **大面积高亮空白 + 没有质感细节**：聊天区整片 L≈246 的均匀白，久看刺眼、单调。
   → v2 在墙和玻璃上各加一层极淡的静态颗粒（`soft-light` 混合，手机端自动关闭），
   并去掉缓慢漂移的动画；同时压低顶部反光强度，避免「白得发亮」。

## 四、深浅色与低端机适配

### 4.1 深浅色

- 外观仍由 `appearance.ts` 管：`<html data-appearance="light|dark">`，跟随系统时无该属性。
- 深色玻璃写了两套选择器，与 `theme.css` 的两种深色来源一致：
  ```css
  @media (prefers-color-scheme: dark) {
    :root[data-skin="glass"]:not([data-appearance="light"]) { ... }
  }
  :root[data-skin="glass"][data-appearance="dark"] { ... }
  ```
- 组件级的深色覆盖同样写两套（glass.css 第 10 节），避免「手动深色时只有背景变黑、
  面板还是浅色玻璃」。

### 4.2 低端机降级

判定来自 `shared/device.ts` 的 `detectPerformance()`：**触屏设备**且
`navigator.deviceMemory` ≤ 3GB 或 `navigator.hardwareConcurrency` ≤ 2 核 →
`html[data-perf="low"]`（桌面浏览器即使配置低也不会降级，避免误伤）。

`glass.css` 第 11 节在 `:root[data-perf="low"][data-skin="glass"]` 下：

- 低端机降级用一条全局规则统一关闭实时模糊：
  ```css
  :root[data-perf="low"][data-skin="glass"] *,
  :root[data-perf="low"][data-skin="glass"] *::before,
  :root[data-perf="low"][data-skin="glass"] *::after {
    backdrop-filter: none !important;
  }
  ```
  所有元素的 `backdrop-filter` 一律关闭（含二级页面工具条、表情面板等固定 blur），
  再逐层换成不透明实色；
- 外壳 / 侧栏 / 聊天 / 卡片换成不透明实色（浅色 `#f4f5f7` 系、深色 `#141418` 系，同样是中性灰，不带彩色）；
- 墙上的颗粒与光斑层关闭（v2 墙本身是静态的，没有漂移动画）；
- `data-skin="glass"` 保留：视觉上仍是「玻璃主题的静态版」，不是退回默认主题。

### 4.3 其它兜底

- 不支持 `backdrop-filter` 的浏览器：`@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))`
  下用 `#f4f7fd` 不透明底替代磨砂层。
- `prefers-reduced-motion: reduce`：关掉光斑漂移动画。
- 所有规则以 `:root[data-skin="glass"]`（或 `html[data-skin="glass"]`）开头，默认主题
  完全不受影响。

## 五、实现位置

| 文件 | 作用 |
|---|---|
| `app/src/theme.ts` | 主题状态：`Theme` 类型、`STORAGE_KEY = "paopao-theme"`、`getStoredTheme()` / `applyStoredTheme()` / `setTheme()` / `subscribeTheme()`；只写 `<html data-skin>` |
| `app/src/main.tsx` | 在 `createRoot` 之前调用 `applyStoredTheme()`；按顺序加载 `glass.css` → `glass-pages.css`（在全部基础样式之后、`device.css` 之前） |
| `app/src/components/ThemeControl.tsx` | 设置页「主题」控件：`useTheme()`（`useSyncExternalStore`）+ `[role="radiogroup"][aria-label="主题"]` 两张 `button.theme-choice` 卡片 |
| `app/src/components/SettingsModal.tsx` | 在「外观」分组下方插入 `section.settings-group.theme-settings` |
| `app/src/apple.css` | 主题选择卡片样式（`.theme-choices` / `.theme-choice` / `.theme-choice-preview*` / `.theme-choice-check`） |
| `app/src/glass.css` | 全站玻璃层：token、背景墙、外壳、侧栏 / 聊天 / 右栏、弹窗 / Toast / 浮层、设置、登录页 / 启动页、深色覆盖、低端机降级、无 blur 兜底、减少动效 |
| `app/src/glass-pages.css` | 二级页面覆盖层（朋友圈、附近的人、提醒中心、小程序、表情、文件预览、通话浮层等），只补页面级显式不透明 / 硬编码颜色 |
| `app/src/device.css` | 设备自适应层，最后加载；毛玻璃本身的低端机降级集中在 `glass.css` |

加载顺序（`main.tsx`）：`styles.css` → 各页面 css → `theme.css` → `apple.css` →
`motion*.css` → **`glass.css` → `glass-pages.css`** → `device.css`。
玻璃层必须在基础样式之后，才能压住旧样式里的不透明背景；`device.css` 必须最后，
保证断点 / 低端机规则优先级最高。

## 六、验收方式

独立端口 + 独立数据库起服务（不污染开发库，也不会重复使用旧数据）：

```bash
# 终端 1：先删旧测试库，保证演示账号是全新种子数据
rm -f .data/glass-test.db*
PORT=8896 DB_PATH="$PWD/.data/glass-test.db" node server/src/index.ts

# 终端 2：
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
node scripts/test-glass-theme.mjs
```

- 默认地址 `http://127.0.0.1:8896`；8896 被占用时换端口并 `BASE_URL=http://127.0.0.1:8895 ...` 覆盖。
- 脚本只连接服务，不负责启动 / 构建；`dist/` 由 `node scripts/build.mjs --watch` 自动重建。
- 失败项会打印断言名 + 实际计算样式，并以退出码 1 结束；成功输出 JSON 汇总。
- 脚本会断言 58 项（当前版本），覆盖：

| # | 场景 | 关键断言 |
|---|---|---|
| 1 | 登录页预置 `paopao-theme=glass` | `data-skin=glass`、localStorage 值、`.auth-card` 含 `blur`、body（含伪元素）有渐变、无横向溢出 |
| 2 | 登录 → 设置 → 主题分组 | 分组 / radiogroup / 两张卡片 / 可访问名「默认」「毛玻璃」/ 选中态；点毛玻璃后属性、localStorage、`.app-shell` 磨砂含 `blur`（`.app-shell` 或 `::before`）、`.sidebar` 与 `.chat` 背景 alpha<1 |
| 3 | 刷新 | DOMContentLoaded 首帧即带 `data-skin`（不闪默认主题）、刷新后仍是毛玻璃、磨砂仍在 |
| 4 | 深色 + 毛玻璃 | `data-appearance=dark`、`--ink` 为浅色、body 深色、外壳磨砂层半透明深色 |
| 5 | 切回「默认」 | 移除 `data-skin`、localStorage 清空、`.app-shell` 与 `::before` 的 `backdrop-filter` 回到 `none`、默认卡片选中 |
| 6 | 手机 390×844 | 无横向滚动、玻璃层仍在、磨砂含 `blur`、渐变背景仍在 |
| 7 | 低端机（touch + `deviceMemory=2` / `hardwareConcurrency=2`） | `data-perf=low`、`.app-shell` 与 `::before` 均无 `backdrop-filter`、`.sidebar` / `.chat` 不透明底、仍保留 `data-skin=glass` |
| 8 | 控制台 / 截图 | 全程无 console error / 未捕获异常；六张截图存在且非空 |

截图产物：

```text
shots/glass-login.png     登录页（毛玻璃）
shots/glass-light.png     浅色毛玻璃主界面（含聊天区）
shots/glass-settings.png  设置 → 主题（毛玻璃选中态）
shots/glass-dark.png      深色毛玻璃主界面
shots/glass-mobile.png    手机 390×844 毛玻璃聊天页
shots/glass-reset.png     切回默认主题后的 Apple 纯色界面
```

## 七、已知边界

- 主题偏好按浏览器本地保存，**不随账号跨设备同步**；同一账号在另一台设备上默认仍是默认主题。
- 低端机判定要求同时是触屏设备（`touch`）且内存 / 核心数达标；桌面浏览器即使
  `deviceMemory` 很低也不降级，避免把正常电脑误判成低端机。
- 低端机降级是「静态玻璃」：保留玻璃的配色和层级，但不模糊、不透明、不流动；
  设备信息在启动时识别一次，浏览器中途改不了 `deviceMemory` / `hardwareConcurrency`。
- `backdrop-filter` 的兜底是**不透明底色**，不是其它模糊方案；Safari 需要
  `-webkit-backdrop-filter`（已加前缀），但自动化验收目前只在 Chromium（Playwright）里跑。
- 浏览器地址栏 / 系统状态栏颜色仍由深浅色外观决定，不会跟随毛玻璃的 tint 变化。
- 毛玻璃只覆盖已有界面：以后新增二级页面 / 浮层时，需要在 `glass-pages.css` 里补一条
  `:root[data-skin="glass"]` 规则，否则会出现「外壳是玻璃、新页面还是纯色」的半成品。
- 桌面版（Electron）窗口本身没有系统级 vibrancy，玻璃效果完全由网页层模拟；
  macOS 窗口标题栏保持系统原生样式。
- 开发期契约与断言清单在 `dsh-scratchpad/glass-theme-contract.md`（内部文档，不属于用户文档）。
