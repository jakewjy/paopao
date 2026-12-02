# 左右两栏宽度调节（拖拽调宽） · 实现说明

状态：**已实现（2026-11-11）**。桌面双栏下，左侧会话列表和右侧信息 / 关系面板都可以直接拖拽
分隔条改宽：左 264–420px、右 272–460px，中间聊天区最少保留 400px；宽度记在本机，
刷新 / 重开桌面版保持；双击分隔条、或键盘 Enter 恢复默认（左 304px / 右 320px）；
聚焦分隔条后可以用 ← → 每次 24px 微调、Home / End 跳到最小 / 最大。
> **2026-11-13 口径补充**：右侧信息栏默认是**收起**的（「顺手版」为了把宽度还给聊天，
> `app/src/App.tsx` 的 `infoPanelCollapsed` 默认 true）；点右侧窄轨上的「展开…」按钮（或 ⌘K）
> 展开后，右手柄才出现并可拖拽。默认收起不违反本规格的「≥1180px 且右栏可见时显示右手柄」。

手机（<920px 单栏）没有手柄；920–1179px 只有左侧会话列表可拖（右栏此时隐藏）；≥1180px 两栏都能拖。两栏收成窄条时手柄自动隐藏，展开后宽度照旧。

验证：Lead 冒烟 25/25 通过；独立 verifier 在冻结构建 + 全新 DB 上跑 `scripts/test-panel-resize.mjs`
**227 项断言全绿**（含 P1 / P2 修复后的回归项）、全程零 console error；服务端全量测试 **214/214**、
`tsc -p server` / `tsc -p app`、`node scripts/build.mjs` 均通过；桌面 1440 / 平板 1024 / 1179 / 1180 /
手机 390、深色与毛玻璃截图见 `shots/panel-resize-lead-*.png`，报告见 `dsh-scratchpad/panel-resize-verify.md`。

代码位置：
`app/src/hooks/usePanelResize.ts`（宽度状态、localStorage 记忆、上下限与窗口缩放回收、复位）、
`app/src/components/PanelResizeHandle.tsx`（拖拽 / 键盘 / 双击复位 / aria separator）、
`app/src/resize.css`（手柄定位与视觉、拖拽期关闭过渡、设备断点）、
`app/src/App.tsx`（`--sidebar-w` / `--panel-w` 行内变量、data-* 状态与两个手柄接线）、
`app/src/main.tsx`（最后加载 `resize.css`）。

## 1. 目标

- 右侧关系面板 / 群信息栏、左侧会话列表不再被写死宽度：用户拖一下就能让聊天区更宽或更窄；
- 记住用户的选择，刷新、重开桌面版、换页面都保持；
- 不破坏现有折叠（窄条）能力：收起来仍然是 68px / 58px 窄条，展开恢复用户自己拖的宽度；
- 只在真正有双栏的桌面启用：手机上两栏都是整屏，没有“拖宽”的概念，不显示手柄；
- 可发现、可恢复、可键盘操作，而不是只有一个隐藏的鼠标热区。

## 2. 行为

| 场景 | 行为 |
|---|---|
| 左栏分隔条 | 位于会话列表右侧边缘，出现三颗小圆点；向右拖变宽，向左拖变窄 |
| 右栏分隔条 | 位于右侧信息 / 关系面板左侧边缘；向左拖变宽，向右拖变窄 |
| 宽度范围 | 左栏 264–420px；右栏 272–460px；中间聊天区至少 400px（拖到极限会顶住，不会把聊天区挤没） |
| 记忆 | 宽度存 localStorage（`paopao:sidebar-width` / `paopao:panel-width`），刷新、重开桌面版保持；换设备按默认 |
| 复位 | 双击分隔条，或聚焦后按 Enter，恢复默认左 304px / 右 320px |
| 键盘 | 聚焦分隔条后 ← → 每次 24px；Home 最小、End 最大；方向与「拖动方向」一致（左手柄 → 变宽，右手柄 ← 变宽） |
| 窗口缩小 / 旋转 | 视口变化后自动把超限宽度收回到合法范围（聊天区始终 ≥400px） |
| 折叠 | 任一侧收起成窄条时该侧手柄隐藏；展开恢复收起前的宽度（自定义宽度不会被折叠覆盖） |
| 视图 | 朋友圈 / 附近的人 / 小程序页右栏隐藏，右手柄同步隐藏；主聊天视图恢复 |
| 断点 | ≥920px 显示左手柄；≥1180px 且右栏可见时显示右手柄；<920px（手机 / 单栏）两柄都隐藏；920–1179px 只有左手柄 |
| 拖拽中 | `.app-shell[data-resizing="true"]`：两栏关闭宽度过渡、整页 `cursor: col-resize`、禁止选中文字，避免拖动一顿一顿 |
| 可访问性 | `role="separator"` + `aria-orientation="vertical"` + `aria-label`（调整会话列表宽度 / 调整右侧信息栏宽度）+ `aria-valuenow/min/max`；键盘焦点圈；`title` 提示拖动与双击复位 |

## 3. 实现要点

- 设计层本来就有两个 token：`--sidebar-w`（304px，会话列表）和 `--panel-w`（320px，右栏），
  apple.css 里的 `.sidebar` / `.couple-panel` 已经用 `var(--sidebar-w)` / `var(--panel-w)` 取宽度。
  所以实现不需要改 Sidebar / RelationshipPanel 组件：App 把用户宽度作为行内 CSS 变量写到
  `.app-shell`（`style={{ "--sidebar-w": ..., "--panel-w": ... }}`），两栏自然跟着变，
  主题皮肤、毛玻璃、深色、抽屉里的旧规则全部不受影响。
- 手柄是 `.app-shell` 的绝对定位子元素（`left: calc(var(--sidebar-w) - 8px)` /
  `right: calc(var(--panel-w) - 8px)`），不占布局宽度，也不会挤压聊天区；
  `.app-shell` 补 `position: relative`（resize.css），层级 46，位于面板内容之上、弹窗 / 抽屉之下。
- 拖拽用 Pointer Events + `setPointerCapture`：鼠标拖出分隔条、拖出窗口也能继续，松手结束；
  拖动期间只更新本地 state（每帧 clamp），持久化由 hook 的 effect 落盘，避免频繁写存储。
- 逻辑放在 `usePanelResize`，手柄只负责“起手 / 位移 / 结束 / 键盘”四件事，方便单测与复用。
- 920–1179px（平板横屏 / 窄桌面）设计层原本把会话列表钉死在 300px，resize.css 用
  `.sidebar:not(.collapsed) { width: var(--sidebar-w) }` 把这个区间交还给变量，否则会出现
  「手柄能拖、栏宽不动、手柄脱离子栏边缘」的问题（独立验证时抓到的 P1，已修）；
- 左栏拖到最小 264px 时，群会话行的「群名 + chip + 时间戳」nowrap 内容会顶出主列、时间戳被裁半截；
  resize.css 给会话行的 main / top / bottom / name 补 `min-width: 0` 并允许名字列收缩，极限宽度下
  时间戳保持完整、超长名称走省略（独立验证发现的 P2，已修复并回归）；
- 上下限的计算和窗口尺寸有关：`可用宽度 = min(1600, innerWidth - 32) - 另一栏宽 - 400`；
  右栏在 <1180px 时本身不显示，计算左栏上限时不计入右栏宽度。
- 复位默认值和 theme.css 的两个尺寸 token 保持一致（304 / 320），以后改 token 时改一处即可
  （见 `usePanelResize.ts` 的 `SIDEBAR_WIDTH` / `PANEL_WIDTH`）。

## 4. 边界与不做的事

- 只影响**本机**布局，不同步到服务端、不影响对方和其他设备；
- 不做“宽度百分比”或“拖到某处吸附停靠”，保持简单的像素记忆；
- 不改变折叠（68px / 58px）的宽度和动画，也不改手机端整屏布局；
- 不涉及消息、关系、已读等任何业务数据；
- 右侧面板宽度在抽屉（手机）里始终 100%，手柄不出现。

## 5. 测试

- Lead 冒烟（`.cache/resize-check.mjs`，25 项）：桌面手柄可见 / 默认宽度 / 拖拽 / 持久化 / 双击 /
  键盘 / 最小最大限 / 两栏拉满聊天区 ≥400px / 折叠互动 / 手机与 1024px 断点 / 深色 / 毛玻璃 / 零报错；
- 独立验证 `scripts/test-panel-resize.mjs`：冻结构建 + 全新 DB，覆盖同上行为并回归关系模式面板
  （自定义宽度下未绑定视图模式卡、右栏标题不被裁切），**227 项断言全绿**，报告见 `dsh-scratchpad/panel-resize-verify.md`；
  过程中发现并修复了 P1（920–1179px 拖拽不生效 / 手柄悬空）和 P2（264px 时时间戳被裁切），均已回归；
- 上线与冒烟：2026-11-11 13:32 随构建 `mwbomsdd-cnx2eo` 发布到 `http://127.0.0.1:8787`（公网 `https://paopao0515.com`），
  线上冒烟 16/16 通过（桌面拖拽 / 刷新保持 / 双击复位 / 1024 实拖生效 / 手机无手柄 / 零 console error），
  截图 `shots/panel-resize-live-01-desktop.png`、`-02-tablet.png`、`-03-mobile.png`；
  提醒中心已发布 0.9.16「左右两栏宽度调节（拖拽调宽）」公告；
- 类型与构建：`tsc -p app && tsc -p server`、`node scripts/build.mjs`；
- 服务端全量测试：`node --test server/test/*.test.ts`（本功能无服务端改动，作为回归）。

## 6. 用法

1. 桌面端把鼠标移到左侧会话列表的右边缘，看到三颗小圆点后左右拖动；
2. 右侧信息栏同理，移到它左边缘拖动；
3. 想恢复默认：双击分隔条（或聚焦后按 Enter）；
4. 键盘党：Tab 到分隔条，← → 微调，Home / End 拉到极限；
5. 收起 / 展开左右栏不会丢宽度，刷新页面宽度还在。
