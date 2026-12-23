# Paopao · Colour System（round 05）

> 针对反馈：「配色还是重新参考一下著名的软件；画面设计还可以；要有亮/暗模式。」
> 这一轮保留上一轮的 UI 结构，只重做颜色系统，并把三套结构都补成 Light / Dark。
> 状态：**配色、明暗与圆角细节已补齐，提交评审**；三套结构仍待选定。产品端只同步了「标为未读」功能和圆角 token，尚未切换整体布局。

## 参考

- **配色主参考：Telegram** — 亮色白面板 + 浅蓝画布 + 蓝色强调；暗色深海军蓝而不是纯黑。取的是颜色层次关系，不复制 Telegram 界面。
- **结构与交互参考（延续上一轮）**：WeChat / Apple Messages（Stream）、Discord / Slack（Spaces）、iA Writer / Mela（Focus）。
- **尺寸、字重、圆角与间距基线**：继续沿用 Apple HIG。
- [Apple Design Awards 2025](https://developer.apple.com/design/awards/2025/) / [2024](https://developer.apple.com/design/awards/2024/)：交互原则，不复制画面。

## 主题 token

| Token | Light | Dark |
|---|---|---|
| 页面背景 | `#EDF2F7` | `#0E1621` |
| 面板 | `#FFFFFF` | `#17212B` |
| 正文 | `#12202B` | `#F1F5F9` |
| 次文字 | `#617181` | `#93A4B5` |
| 强调色 | `#2674C2` | `#6DB8F2` |
| 我的气泡 | `#2674C2` | `#2B5278` |
| 对方气泡 | `#FFFFFF` | `#182533` |
| 选中行 | `#E4EFFA` | `#20354A` |
| 暖色点缀 | `#D59E5F` | `#D9A769` |

- 亮色强调色对白文字约 4.8:1，暗色强调色对面板约 7.6:1。
- 亮色不使用纯白满屏；暗色不是纯黑，保留深蓝层次。
- 三套界面结构、信息密度和交互方式不变，只交换语义色板和明暗模式。

## 这一轮补了什么

- 三套 UI 都有 **Light** 与 **Dark** 两套完整桌面 + 手机画面。
- Telegram 式配色：白面板、浅蓝画布、蓝色消息气泡、深蓝暗面。
- 保留上一轮的结构参考：顶栏两栏、四层关系空间、单会话 Focus。
- 适配了颜色切换：文字、线、填充、气泡、面板、阴影、头像照片滤镜和导航态都有两套值。
- 修了暗色品牌图标对比问题（深色下气泡改用白底，避免蓝底上蓝色气泡看不清）。
- 保持亮/暗语义色角色一致，不只是把颜色反转。

## 文件

- [`index.html`](index.html)：可切换界面结构与亮/暗的提案页
- [`assets/compare-light.png`](assets/compare-light.png)：亮色三套对比（1800×1220）
- [`assets/compare-dark.png`](assets/compare-dark.png)：暗色三套对比（1800×1220）
- `assets/{stream,spaces,focus}-{light,dark}-{desktop,chat|home}.png`：12 张完整界面图
- [`source/compare.html`](source/compare.html)：对比板源文件，`?mode=light|dark`
- `source/{stream,spaces,focus}.html`：三套界面源文件，支持 `?screen=...&mode=light|dark`
- [`source/v5.css`](source/v5.css)、[`source/v5.js`](source/v5.js)：沿用上一轮布局与组件，新增 Telegram 亮/暗 token
- [`assets/photos/`](assets/photos)：Unsplash 占位摄影

## 生成方式

```bash
cd design-proposal/commercial-v6
python3 -m http.server 8094
# http://127.0.0.1:8094/index.html
# http://127.0.0.1:8094/source/stream.html?screen=desktop&mode=dark
# http://127.0.0.1:8094/source/compare.html?mode=light
```

截图：桌面 1440×900；手机 390×844 @2x；对比板 1800×1220。

## 检查

- 三套 × 两种模式的所有画面、切换与资源引用均无 404。
- 暗色下品牌图标、头像、气泡、输入框和确认/发送按钮的对比已检查。
- 亮色强调色与白色文字的对比约 4.8:1；暗色强调色与面板约 7.6:1。
- 仍保留上一轮的参考与摄影占位说明。

## 这轮的细节优化

- 统一放大圆角：卡片、会话行、输入框、气泡、图片、手机画面与对比板边框都更圆滑；首页预览与对比板的边缘也同步加大。
- 兼容性：
  - 为不支持 `color-mix()` 的旧 WebKit / Firefox / 微信 WebView 增加降级背景与边框；
  - `backdrop-filter` 保留 `-webkit-` 前缀；
  - 增加 `text-size-adjust`，避免移动端字体被系统放大；
  - 已用 Chromium（Chrome/Edge）和 WebKit（Safari）验证 12 张画面与对比板，无资源 404、无 JS 报错；
  - Firefox 的 CSS 特性有 `@supports` 降级；本机 macOS 27 上 Playwright Firefox 启动受系统权限影响，未做自动截图。
- 产品端同时把全局圆角 token（`--r-*`）和会话行圆角（桌面 10→14、移动 15→18）调大，并补了登录页首屏的 critical CSS 值，避免首屏闪一下旧值。

## 状态

- 当前是三套 UI 结构 × 亮/暗两套颜色；还没有选中最终结构。
- 选定结构后：补齐首页、搜索、设置、会员、空状态、错误状态，再把整套布局迁入产品。
- 本次 PR 已包含上述设计文件、圆角细节和跨浏览器降级。
- 摄影为 Unsplash 占位素材，上线前确认授权并替换。
