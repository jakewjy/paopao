# 桌面端「Apple 原生从容」落地说明

> 参考稿：`design-proposal/shots/proposal-chat-light.png` / `proposal-chat-dark.png` /
> `proposal-login-light.png`（说明板 `proposal-board.png`）。
> 落地日期：2026-11-11。实现方式：**纯视觉收口层**，不新增交互、不改业务逻辑、
> 不动服务端。主要落点是 `app/src/native.css`（main.tsx 里最后一个 CSS）。
>
> 一句话：把颜色收掉 80%，把层级、对齐、材质精度补回来——中性底 + 单一蓝，
> 玫瑰只做签名色。

## 一、改了哪六处

| # | 提案 | 落地 |
|---|---|---|
| 1 | 头像：彩虹底色 → 低饱和 monogram | 已是上一轮实现（`avatarTint.ts` + `avatar.css`），本轮沿用 |
| 2 | 图标：emoji 色块 → 单色线性 | 左栏快捷栏彩色圆块 → 中性线性；设置弹窗分组图标同处理 |
| 3 | 气泡：整块玫红 → 系统蓝，时间戳内嵌 | 自己 = `#0a72e8`（深色 `#0a84ff`）实色；对方 = `#f1f1f4`（深色 `#26262a`）；时间戳 9.5px 收进气泡右下角；连续消息 10px、换人 16px（原定 3px / 12px，但相邻选择器没命中包裹层，实测一直贴在一起、间距 0px，2026-11-11 按用户反馈修，见 [BUGFIXES.md](BUGFIXES.md)）；圆角 17px（尾巴侧 6px） |
| 4 | 右栏：粉色卡片堆 → 检查器式分组 | 卡片底色/阴影去掉，改成 17px 分组 + hairline 分隔；`541` 从玫红改墨色 50px；主题色点纯圆点；开关 macOS 蓝；图标块隐藏 |
| 5 | 壳层：网页浮卡 → macOS 窗口 | 桌面 ≥920px 铺满窗口（无 12px 留白 / 无 20px 圆角 / 无大阴影）；三栏统一 52px 工具条 + hairline。（当初在网页 / PWA 左上角画过三个装饰性窗口按钮，2026-11-11 下午已按用户反馈删除，见 §九） |
| 6 | 材质：发灰毛玻璃 → 克制的实色 | 主界面不再用 `--material-bar` 毛玻璃（实色 + hairline）；毛玻璃仍留在「设置 → 主题」里 |

### 另外两处按提案收的

- **左栏**：搜索框在标题上方；会话行 58px；快捷栏从「五格图标」变成竖排行（图标 16px、
  文案 12.5px、右侧 chevron）；「我」回到一行（头像 + 名字 + 心情 + 齿轮）。
  > 2026-11-11 晚按用户「方便选择聊天人」反馈回退：竖排快捷栏（258px）恢复为一行图标栏（65px），
  > 「消息」大标题改为「消息 / 联系人」分段，并新增置顶分组、未读筛选与 A-Z 联系人。见
  > [SIDEBAR_UX_SPEC.md](SIDEBAR_UX_SPEC.md)。
- **登录页**：左边品牌墙 / 右边整面表单（不再是一张浮动卡片），去 `WELCOME BACK` 眉标、
  去彩色功能图标块、引用块改成左侧一条细线。

## 二、默认值变更（会影响新用户观感）

- `app/src/bubbleStyle.ts` 的 `DEFAULT_BUBBLE_STYLE.skin`：`jelly` → `classic`。
  依据是提案 §6.5 第 6 条「默认永远是最素的那款」。九种拟物材质、7 套色板、
  圆角 / 光效 / 聊天背景都还在，用户主动选才生效。
- 情侣模式不再自动上「蓝→玫瑰」渐变；玫瑰只出现在心形、主题色点、纪念日。
  （用户自己选了材质 / 色板时，仍按所选渲染。）

## 三、窗口按钮（交通灯）的边界

**2026-11-11 下午按用户反馈删除。** 原实现有三个问题：

- 网页 / PWA 左上角用 `::before` 画的三颗圆点只是装饰（`pointer-events: none`，点不动）——
  用户原话「要是这个三个点没有用的话就删掉」；
- `native.css` 里同时还留着一份 `data-runtime="electron"` 的绘制规则，和本节「Electron 有系统原生
  标题栏、不重复画」的设计意图相反，桌面端会出现两套窗口按钮；
- 为了给圆点让位，`.sidebar-head` 预留了 `padding-left: 78px`。侧栏宽度拖到最小值 264px 时，
  顶栏右侧的提醒铃铛（带红色未读角标）直接压在「泡泡」品牌字上——这就是用户截图里「这里的界面有问题」。

现在三处绘制规则（Electron 侧栏 / 网页-PWA 侧栏 / 登录页 `auth-shell`）已全部删除，`.sidebar-head`
恢复 16px 左内边距（不再需要 `position: relative`：右侧动作按钮的包含块一直是带 transform 的
`.sidebar-full`，与工具条无关）。264px 下品牌右边界 98.6px、动作按钮左边界 127px，互不重叠。

如果以后真要做「隐藏式标题栏」，必须按 macOS 原生方式实现：`BrowserWindow` 改
`titleBarStyle: "hiddenInset"`，52px 工具条加 `-webkit-app-region: drag`、按钮加 `no-drag`，
并接受系统原生按钮叠在内容左上角——不要再画假按钮。

## 四、动到的文件

| 文件 | 改动 |
|---|---|
| `app/src/native.css` | 主落地层，130 → 950 行。新增 §4–§11：token、52px 工具条、左栏、气泡、右栏、压过 relationship.css 的强调色、字阶收口、登录页细节 |
| `app/src/bubbleStyle.ts` | 默认材质 `jelly` → `classic` |
| `app/src/components/ChatView.tsx` | 聊天头部头像 `size` 42 → 28（内联宽度，CSS 压不过） |
| `app/src/main.tsx` | 无需改动（`native.css` 原本就在最后引入） |

没有改：`server/`、`shared/`、主题皮肤（`themes.css` / `glass.css` 仍生效）、
文件传输助手页、朋友圈 / 附近 / 小程序 / 电话等二级页。

## 五、验收（1440×900 @2x）

```bash
# 1) 构建
node scripts/build.mjs

# 2) 起一个带演示数据的本地实例（不要直接压公网）
PORT=8891 DB_PATH=$PWD/.data/apple-verify.db STATIC_DIR=$PWD/dist \
  NODE_ENV=production node server/src/index.ts

# 3) 截图对比
node dsh-scratchpad/apple-ref-check/verify-8891.mjs     # 浅色 / 深色 / 手机
node dsh-scratchpad/apple-ref-check/regress.mjs         # 设置弹窗 / 朋友圈 / 手机列表

# 4) 上线
bash scripts/deploy.sh
```

产物：`dsh-scratchpad/apple-ref-check/v2-chat-light.png`、`v2-chat-dark.png`、
`v2-login-light.png`、`r-mobile-*.png`。线上实例 `http://127.0.0.1:8787`。

## 六、已知差异（不改）

- 聊天头部工具条比提案多两个入口（聊天背景、聊天样式）——它们是真功能，不删。
- 输入条比提案多几个图标（表情包 / 图片 / 语音输入）——同上，只做了单色 30px 收敛。
- 侧栏宽度 304px、右栏 320px：提案是 320 / 300，但面板宽度刚做了可拖拽
  （`PANEL_RESIZE_SPEC.md`），不为此改默认值。
- 配色 token 仍来自 `theme.css`；`native.css` 只加了一组 `--rn-*` 局部 token，
  8 套主题皮肤继续正常工作。

## 七、第二轮逐处对齐（2026-11-11 下午，按参考稿再抠一遍）

第一轮只做到「结构和配色像」，第二轮把参考稿里逐个小部件对齐：

| 区域 | 改动 |
|---|---|
| 品牌标 | 两个空心圆 → 玫红圆角方块 + 白色气泡（`brand-mark` 伪元素，登录页同款） |
| 顶栏 | 「铃铛 / 发起群聊 / 加好友」从「消息」标题行搬到 52px 顶栏右侧；隐藏 `已连接` 文案和 `?` 快捷键入口 |
| 消息标题 | 新增「N 条未读」小字（`Sidebar.tsx`，用已有的 `unreadTotal`） |
| 会话行 | 名字 13 / 预览 11.5 / 时间 10.5，行高 58 |
| 聊天头 | 去掉「情侣」胶囊，名字后改一颗玫红小心形（伪元素）；副标题改成「第 541 天 · 已读回执已开启」（`chatStatus` + `readReceipts`）；头像去掉玫瑰描边；**删掉聊天区那条已读横幅**（信息已在副标题 + 右栏） |
| 消息 | 一对一不再挂头像；气泡列宽收窄到 430；自己的消息只留一处「已读」，不再逐条「未读」 |
| 输入条 | 只留 表情 / 附件 / 语音 三颗图标；发送键改成圆形上箭头（`::after` 遮罩） |
| 右栏 | 头像组改成并排叠放 + 右上角心形徽标；名字行「林一 与 苏晚」；`541` 后面接小号「天」；分组标题改成参考稿的「粗标题/小灰标签」两级；删掉多余长注释（只留「边界」一段）；底部加「你们的故事，从一句晚安开始。」引用 |
| 深色 | `dark.css` 给右栏每个分组画了深色卡片（优先级很高），单独用同权重覆盖成透明 + hairline |
| 文案 | `shared/relationships.ts` 情侣模式：`chatStatus` → `第 N 天`，`themeTitle` → 情侣主题，`boundaryTitle` → 边界，`readReceiptsHint` 补「任何一方都能关闭」 |

### 这一轮动到的文件（除 §4 那张表以外）

- `app/src/components/Sidebar.tsx`（未读小字）
- `app/src/components/ChatView.tsx`（`.is-group` 类、副标题、头部头像尺寸）
- `app/src/components/RelationshipPanel.tsx`（名字行、天、引用、日期输入 `lang="zh-CN"`）
- `shared/relationships.ts`（情侣模式文案）
- `app/src/native.css` §12–§13（对齐层）

## 八、已知差异（第二轮后仍存在）

- 侧栏 / 右栏宽度 304 / 320：提案是 320 / 300，面板宽度已支持拖拽（`PANEL_RESIZE_SPEC.md`），不为此改默认值。
- 聊天头右侧比提案多「聊天背景 / 聊天样式」两颗图标：是真功能入口，只做了单色收敛。
- 左栏顶栏除三颗动作图标外还能看到侧栏折叠按钮（提案没有这一颗）。
- 纪念日仍是原生 `input[type=date]`，浏览器决定显示成 `05/20/2025` 还是「2025 年 5 月 20 日」。

## 九、与并行会话的合并（2026-11-11 14:29）

落地期间有另一个会话在同一个工作区开发「好友心情 / TA 此刻的心情 / 发个抱抱」，
动到了 `RelationshipPanel.tsx`、`ChatView.tsx`、`Sidebar.tsx`、`App.tsx` 等文件，
和本轮的组件级改动重叠。处理方式：

- 视觉层 `native.css` 是独立文件，不受影响；
- 组件级改动（名字行 / 天 / 引用 / 副标题 / 未读小字 / `.is-group`）在对方停笔后重新打了一遍；
- 对方新增的 `friends-mood-entry` 快捷栏行按本套规则补了样式（图标 22 / 文案 12.5 / chevron）；
- 「TA 此刻的心情」卡片保留在右栏，只做中性化（hairline 分组），不删功能；
- 收窄了两条批量规则（`panel-note` / `panel-card-title small` 的隐藏），用
  `:not(.couple-mood):not(:has(.switch))` 排除新卡片和「已读回执」那一组，避免误伤。

> 以后若还有并行会话写同一批文件，建议先确认它停笔再改，或把视觉改动都留在
> `native.css` 这一个文件里（它只被本特性使用）。

## 九、第四轮（2026-11-11 下午）：删掉假窗口按钮 + 修 264px 顶栏重叠

用户用 Safari Web App 打开生产站点后指出：左栏顶栏「界面有问题」，三颗窗口按钮没用就删掉。复现结论：

- 264px（侧栏最小宽度）下，`.sidebar-head` 的 78px 左内边距 + 20px 品牌字 + `right: 36px` 的绝对定位
  动作按钮，导致提醒铃铛（未读 25）覆盖「泡泡」二字（品牌右 160.6px、动作按钮左 127px）；
- 三颗圆点是纯 CSS 伪元素装饰，网页 / PWA 点不动，Electron 版又和系统原生标题栏重复。

修复（`app/src/native.css`）：删除 Electron / 网页-PWA / 登录页三处交通灯规则与 `--rn-show-lights`；
`.sidebar-head` 左内边距回到 16px（不再需要 `position: relative`：动作按钮的包含块是 `.sidebar-full`
的 transform，`right: 36px` 不变）。264px 下品牌右 98.6px、动作按钮 127–215px、折叠按钮 219–247px，均不重叠。

验收：web / standalone / electron 三种 runtime 均无伪元素按钮；登录页无圆点；264 / 304 / 420 三档宽度
× 深 / 浅色无重叠、无横向滚动；1440 桌面与 390 手机无 console error。过程记录见
`BUGFIXES.md`「左栏顶栏：假窗口按钮删除 + 264px 品牌/铃铛重叠」一节。

## 十、深色模式补课：未绑定的关系面板（2026-11-11 16:09）

反馈：「深色模式不像你做的，好丑。」定位到原因：之前只做了**已绑定**状态的
「我们的空间」，**未绑定**的「关系模式 / 邀请对方」那一屏还留着旧配色，在深色下
尤其刺眼（玫红大圆球、四张彩色关系卡、玫红渐变大按钮）。

按同一套语言收口（`native.css` §15）：

| 元素 | 之前 | 现在 |
|---|---|---|
| 顶部心形圆球 | 玫红渐变方块 + 彩色光晕 | 中性 `fill-1` 方块 + hairline，只有心形本身是玫瑰色（签名色） |
| 关系模式卡片 | 四张模式色渐变卡（玫瑰 / 蓝 / 紫 / 橙）+ 彩色图标章 | 中性面 + 透明描边；选中态 = 系统蓝描边 + 蓝勾 |
| 「添加关系」 | 彩色虚线卡 | 同款中性虚线卡 |
| 生成邀请码 | 玫红渐变大按钮 | 系统蓝渐变（和发送键同一套） |
| 邀请码盒子 / 输入框 | 模式色渐变 + 虚线 | `fill-1` + hairline |
| 输入条 AI 星标 | 高饱和蓝底 + 渐变小点 | 中性灰，悬停变深，打开时蓝 |

浅色模式同步生效（同一套 token），关系模式的图标 / 文案 / 交互都没动。
