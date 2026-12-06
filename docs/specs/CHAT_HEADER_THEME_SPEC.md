# 聊天顶栏主题化 · 实现说明

状态：**已实现（2026-11-30）**。

> 用户反馈：「上面这个显示栏有点奇怪啊。应该不同的主题就可以显示不同的显示栏，比如上框显示栏；
> 不同的背景颜色也是。」

## 0. 需求对照

| 用户要求 | 落点 | 状态 |
|---|---|---|
| 「上面这个显示栏有点奇怪」 | 深色 / 壁纸下 v5 的 80% 白高光 + 模糊叠成灰带；见 §1.2 | ✅ 已修，回归断言「顶栏上下亮度差 <0.12」 |
| 「不同的主题显示不同的显示栏」 | 8 套主题各自 token / 结构；见 §2 | ✅ 毛玻璃、樱花是上框浮卡；纸感、薄荷、日落、黑白各有描边或签名线 |
| 「比如上框显示栏」 | 桌面端浮卡：10px / 12px 缩进、18px 圆角、1px 描边 + 外阴影 | ✅ 毛玻璃 / 樱花；手机 390 自动落回通栏 |
| 「不同的背景颜色也是」 | 各主题正常底色 + 壁纸 88%–97% 遮罩 | ✅ 第二轮按「正常颜色」收敛，不再铺整块主题色 |
| 「正常弄颜色，不用买，不用颜色就可以」 | 不额外染色；全部主题免费，无购买入口 | ✅ 默认 / 黑白白底，纸感暖纸，樱花 / 薄荷 / 日落近白；只留描边、浮卡、细签名线 |
| 「检查一下要求，方便工作」 | 本对照表 + §5 验收 + `test:chat-header` / `preview:chat-header` 命令 | ✅ 见 §6 日常使用 |

> 说明：如果连描边 / 浮卡 / 签名线也不想要，切「默认」主题即可得到一条完全安静的通栏；
> 不需要购买，也没有任何主题付费入口。

## 1. 问题与根因

### 1.1 现象

- 默认主题 + 深色外观 + 自定义聊天背景图时，聊天顶栏变成一条**上白下黑 / 上灰下黑**的渐变：
  昵称是白字，但落在浅灰上；副标题几乎看不见。
- 其余 7 套主题的顶栏虽然换了 token，但几乎都是同一条 `--material-bar` 半透明栏，
  只差几个色阶；「主题」只体现在侧栏和聊天区，顶栏仍然像默认皮肤。
- 纸感 / 黑白主题本该是实色 / 硬边，顶栏却仍带模糊；没有一套主题有「上框」造型。

### 1.2 根因

1. `v5.css`（默认主题收口层）给 `.chat-head` 写了：

   ```css
   :root:not([data-skin]) #root .chat-head {
     background-image: linear-gradient(180deg, rgba(255, 255, 255, 0.8), transparent) !important;
   }
   ```

   这条高光只在「默认主题」出现，且没有判断深浅外观。没有壁纸时，后面有一条
   `:not([data-chatbg])` 的纯黑规则把它压掉；一旦用户选了聊天背景图，纯黑规则不生效，
   **80% 白渐变就留了下来**。深色背景 + 半透明深色顶栏 + `backdrop-filter` 把壁纸糊开，
   三者叠成用户截图里的灰带。
2. 这条渐变带 `!important`，普通主题层无法覆盖；且顶栏的 `background` / `border` / `blur`
   散落在 `apple.css`、`familiar.css`、`dark.css`、`glass.css`、`themes.css`、`v5.css` 六层，
   没有一套「顶栏只有一处事实」的机制。
3. `chatBackground.css` 把所有主题的壁纸顶栏统一写成
   `color-mix(var(--surface) 78%, transparent)`，主题自己的颜色、纸感实色、黑白硬边
   在壁纸下全部丢失。

### 1.3 修法

- 新增最终皮肤层 `app/src/chatHeaderTheme.css`（排在 `v5.css` 之后），把顶栏视觉收成一份 token：
  底色 / 叠加层 / 描边 / 阴影 / 模糊 / 上框造型 / 签名线。
- 删掉 `v5.css` 里默认顶栏的实色、白渐变、`::after` 流光和 `border-bottom !important`；
  默认主题也交给同一套 token。
- `chatBackground.css` 的壁纸顶栏改为消费 `--ch-wall-*`，不再统一刷 78% surface。
- 深色壁纸（暮色 / 夜色 / 极光）下，顶栏文字 / 图标统一跟 `--ink` 走，避免
  `familiar` 写死的深色昵称压到深色顶栏上。
- 副标题从 `--muted-2` 改成 `ink 42% + muted-2`，浅色主题下也 ≥ 4.5:1。

## 2. 八套主题的顶栏

| 主题 | 造型 | 浅色顶栏 | 深色顶栏 | 签名细节 |
|---|---|---|---|---|
| 默认 | 安静通栏 | `#ffffff` + 极淡 hairline | `#0d0d10` + 4.5% 白内高光 | 无（保留 Apple 的克制） |
| 毛玻璃 | **上框浮卡** | `rgba(252,253,255,.56)` + `blur(24px)` | `rgba(28,28,34,.52)` + 同款模糊 | 桌面 margin `10px 12px 4px`、18px 圆角、白色玻璃边 + 外阴影 |
| 纸感 | 信笺抬头 | 正常暖纸 `#fbf7ee` | `#1b1713` | 底部双线：1px 墨线 + 3px 处第二条淡线；无模糊 |
| 极夜 | 星幕玻璃 | —（固定深色） | `#0c1220` + 4 颗星点 + 深蓝玻璃 | 底部 1px 极光渐变线（蓝 → 青 → 透明） |
| 樱花 | **上框浮卡** | 正常近白 `#fffbfc` | `#1d141a` | 桌面同上框；玫瑰色描边 + 低饱和外阴影，不额外铺粉色 |
| 薄荷 | 通栏 | 正常近白 `#fcfffc` | `#16211a` | 左下 56×2px 固定薄荷绿签名线（不跟关系模式变色） |
| 日落 | 通栏 | 正常近白 `#fffcf8` | `#221913` | 底部 2px 晚霞线（橙 → 玫红 → 透明） |
| 黑白 | 版式通栏 | `#ffffff` + `1px solid #111` | `#0c0c0c` + `1px solid #f4f4f4` | 不加模糊、不加圆角，纯编辑设计 |

「上框」= 桌面端顶栏从窗口边缘缩进（上 10px / 左右 12px / 下 4px），18px 圆角，
带 1px 描边和柔和外阴影，像一张浮在聊天区上方的卡片；手机 390 自动落回通栏，
避免吃掉本来就紧张的标题宽度。

> 2026-11-30 第二轮按用户反馈「正常弄颜色，不用买，不用颜色就可以」收敛：
> 不再给纸感 / 樱花 / 薄荷 / 日落额外铺整块主题色，顶栏只用各主题**本来就有的正常底色**，
> 通过形状（浮卡 / 通栏）、描边粗细和一条极细签名线区分；所有主题免费，没有购买入口。

## 3. Token 契约

定义在 `app/src/chatHeaderTheme.css`，`<html data-skin>` 只负责切换 token：

| token | 作用 |
|---|---|
| `--ch-bg` / `--ch-image` | 普通状态底色 / 叠加层（仅极夜星点、毛玻璃高光；其它主题为 `none`） |
| `--ch-border` | 底部描边；上框主题用作整圈描边 |
| `--ch-shadow` | 普通状态阴影（含 `inset` 顶部高光） |
| `--ch-blur` | 普通状态 `backdrop-filter`（绝大多数是 `none`） |
| `--ch-wall-alpha` | 有壁纸时底色的不透明度（88%–97%） |
| `--ch-wall-image` | 有壁纸时的叠加层（仅极夜星点 / 毛玻璃高光；其它主题为 `none`） |
| `--ch-wall-border` | 有壁纸时的描边（深色壁纸下自动转浅） |
| `--ch-wall-shadow` | 有壁纸时的阴影（上框主题保留外阴影） |
| `--ch-wall-blur` | 有壁纸时的 `backdrop-filter` |
| `--ch-bg-solid` | 低端机 / 不支持 `backdrop-filter` 时的实色兜底 |

### 3.1 为什么壁纸底色要在 `.chat` 上声明

`--ch-wall-bg` 的值里引用了 `var(--surface)`。深色聊天壁纸会把 **`.chat` 子树**里的
`--surface / --ink` 覆盖成深色；如果 `--ch-wall-bg` 声明在 `:root`，`var(--surface)`
会在根节点就解析成浅色 surface，深色壁纸下顶栏就变成浅色栏 + 浅色字。

因此 `chatHeaderTheme.css` 在 `.chat` 这一层再声明一次：

```css
:root[data-resolved-appearance] .chat {
  --ch-wall-bg: color-mix(in srgb, var(--surface) var(--ch-wall-alpha, 90%), transparent);
}

:root[data-skin="glass"] .chat {
  --ch-wall-bg: color-mix(in srgb, var(--paper) var(--ch-wall-alpha, 80%), transparent);
}
```

毛玻璃用实色 `--paper`，避免 `--surface` 本身是半透明白时叠出「透明浅膜」。

### 3.2 壁纸层

`chatBackground.css` 的顶栏规则改成：

```css
html:root #root:not([data-cb-guard]) .chat[data-chatbg] > .chat-head {
  background-color: var(--ch-wall-bg, ...);
  background-image: var(--ch-wall-image, none);
  border-bottom-color: var(--ch-wall-border, var(--line));
  box-shadow: var(--ch-wall-shadow, none);
  backdrop-filter: var(--ch-wall-blur, blur(20px) saturate(150%));
}
```

- 默认主题壁纸顶栏从 78% surface 提到 90%–92%，不再把壁纸糊成灰膜；
- 纸感 95% / 黑白 97%，保留「纸 / 硬边」的实色感；
- 樱花 / 薄荷 / 日落 88% 正常 surface（不再叠整块彩色）；
- 毛玻璃 80% `--paper` + 24px blur；
- 极夜固定 `rgba(11,15,25,.9)`。

深色壁纸下额外加一条：

```css
.chat:is([data-chatbg="dusk"], [data-chatbg="night"], [data-chatbg="aurora"])
  .chat-head :is(.chat-name, .chat-sub, .icon-btn, .chat-actions button) {
  color: var(--ink);
}
```

## 4. 降级

- `html[data-perf="low"]`：保留主题颜色和描边，关闭顶栏 `backdrop-filter`，用 `--ch-bg-solid`。
- 不支持 `backdrop-filter`：毛玻璃换成 `--ch-bg-solid` 实色；壁纸层仍用 `--ch-wall-bg`。
- `prefers-reduced-transparency: reduce`：毛玻璃换实色。
- `prefers-reduced-motion`：顶栏没有动画，无需额外处理。
- 上框只在 `min-width: 920px` 生效；手机 / 窄窗口仍是一条通栏。
- 会话有礼物徽章（头像下沿的小挂坠）时，上框主题多留 6px 底距（`margin-bottom: 10px`），
  徽章不会盖住第一条消息。

## 5. 验证

### 5.1 自动化

```bash
export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
BASE_URL=http://127.0.0.1:8896 pnpm test:chat-header
# 等价写法：BASE_URL=http://127.0.0.1:8896 node scripts/test-chat-header-themes.mjs
```

`scripts/test-chat-header-themes.mjs`：

- **121 项断言全部通过**（0 失败）；
- 8 套主题 × 浅 / 深：顶栏存在、上框 / 通栏造型、内部无横向溢出、昵称 / 副标题对比度 ≥4.5；
- 浅色下至少 5 种不同顶栏底色，纸感 / 樱花 / 薄荷 / 日落互不相同，黑白有 `#111` 硬边；
- 默认深色 + 自定义图：`background-image: none`（无 80% 白高光）、底色 alpha ≥0.8、
  仍保留 blur、昵称对比度 ≥4.5，顶栏上下亮度差 <0.12（灰带回归）；
- 浅色外观 + 暮色：顶栏亮度 <0.2、昵称亮度 >0.5、对比度 ≥4.5；
- 手机 390×844：无上框、无横向溢出；
- 全程 `pageerror = 0`（404 / 429 不计）。

### 5.2 矩阵抽查

8 套主题 × 浅 / 深 × 4 种壁纸（跟随主题 / 自定义图 / 暮色 / 雾）共 60 组截图，
按真实渲染像素采样昵称 / 副标题对比度：**最低也 ≥4.5**；截图目录
`dsh-scratchpad/header-audit/matrix/`。

- 桌面 1440 / 1200 / 1024 / 920：顶栏内部 `scrollWidth ≤ clientWidth`，无横向溢出；
- 手机 390：8 套主题顶栏均贴边、无圆角、无横向溢出；
- `tsc -p app/tsconfig.json --noEmit`：0 错误；
- 构建 `dsh-scratchpad/header-dist` 成功。

### 5.3 截图

| 文件 | 内容 |
|---|---|
| `shots/chat-header-<theme>-<light|dark>.png` | 8 套主题浅 / 深顶栏 |
| `shots/chat-header-default-dark-image.png` | 用户截图场景（深色 + 自定义图）修复后 |
| `shots/chat-header-default-light-dusk.png` | 浅色外观 + 暮色壁纸（文字自动转浅） |
| `shots/chat-header-mobile-<theme>.png` | 手机 390 通栏 |
| `dsh-scratchpad/header-audit/hi/*.png` | 2× 高清顶栏 |
| `dsh-scratchpad/header-audit/matrix/*.png` | 8 主题 × 4 壁纸矩阵 |

## 6. 日常使用 / 交接

```bash
# 看 8 套主题浅 / 深顶栏对照图（需要先有一个服务）
BASE_URL=http://127.0.0.1:8896 pnpm preview:chat-header

# 跑顶栏验收（121 项）
BASE_URL=http://127.0.0.1:8896 pnpm test:chat-header
```

- 预览产物：`dsh-scratchpad/header-preview/contact-light.png` / `contact-dark.png`，以及每条顶栏的 2× 截图。
- 验收产物：`shots/chat-header-*.png`。
- 新增主题时：先在 `app/src/themes.ts` 注册 id，再在 `themes.css` 加主题 token；
  顶栏可选地在 `chatHeaderTheme.css` 加一组 `--ch-*` / `--ch-wall-*`；不写就继承默认安静通栏。
- 改顶栏只允许改 `chatHeaderTheme.css` 的 token，或改 `chatBackground.css` 的 `--ch-wall-*` 消费；
  不要再在 `v5.css` / `familiar.css` / `glass.css` 给 `.chat-head` 写死 `background` / `background-image`，
  否则深色 + 壁纸会再次出现灰带（见 §1.2）。
- 手机端 390 目前 7 个动作按钮会挤昵称，这是改动前就有的布局问题（旧包同样有），
  不属于顶栏皮肤；浮卡本身已在 920px 以下关闭。

## 7. 不改的东西

- 只改 `.chat > .chat-head`；侧栏、朋友圈、小程序、设置页的顶栏不动。
- 不改聊天头的高度 / padding / 字体 / 按钮布局；上框只加 margin / 圆角 / 描边。
- 不改主题注册表、主题卡片缩略图（仍是原来三根色条）、关系模式配色、气泡样式。
- 默认主题仍是「安静通栏」，不为了差异化加装饰。

## 8. 后续（未包含）

- 主题选择卡片可以按新顶栏画缩略图（当前仍是三根色条）。
- 可以再加一个「顶栏样式：跟随主题 / 通栏 / 上框」的用户开关；本轮按用户要求
  「不同主题显示不同顶栏」做成自动。
- 自定义主题若只定义配色、不定义 `--ch-*`，顶栏会继承默认主题的安静通栏；
  需要新增 `chatHeaderTheme.css` 里的一组 token 才会获得专属造型。
