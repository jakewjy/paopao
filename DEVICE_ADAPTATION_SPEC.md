# 多设备识别与适配

> 2026-11-11 新增。手机、平板、桌面、横竖屏、刘海安全区、软键盘、触屏/鼠标，现在都先经过一层识别，再决定布局和样式；判断集中在 `shared/device.ts` + `app/src/device.ts`，不再散落在各个组件里。

## 为什么做

改动前的状态：

- 断点判断散在四个地方：`App.tsx` 的 `window.innerWidth >= 920`、⌘B 的 `matchMedia("(max-width: 919px)")`、`ChatView` 的 `matchMedia("(max-width: 520px)")`、CSS 里的 `@media`。
- 只有宽度，没有设备信息：不知道是手机还是平板、触屏还是鼠标、浏览器还是桌面壳。
- 手机横屏时 `100dvh` 不会因为软键盘变矮，输入框可能被键盘挡住。
- 刘海屏横屏时只处理了顶部安全区，左右没有避让。
- iPad 单栏时会话列表被拉成 700 多像素宽，一行预览很长。
- iOS 上搜索框、备注等 12–15px 的输入框一聚焦就自动放大整页。
- 设置里没有任何「我现在是什么设备」的信息，排查问题只能让用户截图。

## 识别结果

`classifyDevice()` 是纯函数，不碰 `window` / `document`，Node 测试可以直接喂 UA 和尺寸。浏览器侧读取真实环境后，把结论写到 `<html>`：

| 属性 | 取值 | 说明 |
|---|---|---|
| `data-device` | `phone` / `tablet` / `desktop` | 设备类型（按 UA + 指针能力） |
| `data-platform` | `ios` / `android` / `harmony` / `macos` / `windows` / `linux` / `chromeos` / `unknown` | 系统；iPadOS 伪装 Mac 时按触点数识别 |
| `data-input` | `touch` / `pointer` | 主输入方式；触屏笔记本有鼠标时算 `pointer` |
| `data-runtime` | `web` / `standalone` / `electron` / `wechat` / `inapp` | 浏览器、添加到主屏幕、桌面客户端、微信内、其它应用内浏览器 |
| `data-viewport` | `compact` / `phone` / `tablet` / `laptop` / `desktop` | 只按宽度分档，给 React / 排查用；CSS 用同一组数值的媒体查询 |
| `data-orientation` | `portrait` / `landscape` | 竖屏 / 横屏 |
| `data-two-pane` | `true` / `false` | 是否左右双栏（会话列表 + 聊天） |
| `data-keyboard` | `open` / `closed` | 软键盘是否弹出（仅触屏） |
| `data-compact-height` | `true` / `false` | 横屏且高度 ≤520 |
| `data-perf` | `low` / `standard` | 低端触屏机（内存/核数） |
| `data-standalone` | `true` / `false` | 是否独立窗口运行 |

另外写了三个 CSS 变量：`--app-height`（真实可视高度）、`--app-width`、`--keyboard-inset`（键盘占掉的高度）。

`useDevice()` 返回同一份快照，视口、横竖屏、指针类型、软键盘变化时组件自动重渲染。`deviceDiagnostics()` 生成一段可复制的诊断文本。

## 分档与布局

| 宽度 | viewport | 布局 |
|---|---|---|
| ≤520 | `compact` | 单栏，输入框最紧凑 |
| 521–767 | `phone` | 单栏 |
| 768–919 | `tablet` | **平板（iPad）触屏：双栏**；桌面窗口：单栏（会话列表收窄居中，左右留 9vw，最多 96px） |
| 920–1023 | `tablet` | **双栏**（任何设备 ≥920 即双栏） |
| 1024–1179 | `laptop` | 双栏，侧栏 300px |
| ≥1180 | `desktop` | 双栏，宽屏留白 |

双栏判断（2026-11-13 三端 UX 十条 · I-01）：`twoPane = (width ≥ 920 || (kind === "tablet" && width ≥ 700)) && !紧凑横屏`。iPad 竖屏 768/810/820 与横屏一样是「左列表 + 右聊天」，底部不再出现手机标签栏；iPad 分屏/台前调度窄窗 <700 仍按 compact width 单栏。桌面浏览器窗口仍按宽度 ≥920 双栏（不受平板规则影响）。

手机横屏特殊处理：**高度 ≤520 且宽度 ≤1100 时强制单栏 + 紧凑横屏**。iPhone 15 Pro Max 横屏是 932×430，按宽度会误入双栏，只剩 600px 聊天区；现在仍然是一整屏聊天。桌面窗口被压到 1000×500 也走同一套规则。

设备类型和布局宽度是分开的：桌面浏览器把窗口拖窄，`data-device` 还是 `desktop`，但 `data-two-pane` 会变 `false`，界面进入单栏。这正是「窗口」和「手机」都该有的行为。

单栏（`data-two-pane="false"`，即 width ≤ 919 或紧凑横屏）使用**底部标签栏**：消息 / 发现 / 我；桌面双栏使用**底部快捷栏**：朋友圈 / 附近的人 / 小程序（审核员多一个审核中心）/ 心情 / 我。两边都把入口从会话列表下方挪走，列表多出 2–3 行。详见下面「9. 手机底部标签栏」和「10. 桌面双栏底部快捷栏」。

## 适配规则

### 1. 安全区

- 顶部：沿用原来的 `env(safe-area-inset-top)`（侧栏、聊天头、登录页）。
- 左右：**新增**。手机横屏时侧栏、聊天头、消息区、输入框都加上 `env(safe-area-inset-left/right)`，不会被刘海压住。
- 底部：侧栏列表补上 `env(safe-area-inset-bottom)`，输入框和底部弹层原有。

`index.html` 的 `viewport-fit=cover` 保持不变；新增 `format-detection telephone=no`，聊天里的手机号不会被 iOS 自动变成蓝色电话链接。

### 2. 软键盘（iOS 重点）

`window.visualViewport.height` 是唯一会跟着键盘变的值，`100dvh` 不会。做法：

1. 记录「没有键盘时」的高度基线；
2. 聚焦输入框后 `visualViewport` 变矮超过 120px，标记 `data-keyboard="open"`；
3. `device.css` 把 `.app-shell` / `.chat` 的高度切成 `var(--app-height)`；
4. 取消输入区底部的 Home 指示条留白（键盘已经占住底部）；
5. `ChatView` 在可视高度变化时，如果用户本来就在底部，重新滚到最新消息；往上翻聊天记录时不强行拉回。

模拟键盘的回归测试会把 `visualViewport.height` 从 844 改到 524，断言 shell、聊天页、输入框底部都跟到 524。

**iOS Safari 的可视视口平移（2026-11-11 补）**：iOS 弹键盘时 `visualViewport` 不只是变矮，
还会在布局视口里整体下移（`visualViewport.offsetTop > 0`，把聚焦的输入框让到键盘上方）。
`position: fixed` 的聊天页仍然按布局视口定位，只跟高度不跟平移，就会出现「聊天头被顶出屏幕、
输入框悬在半空、下面一大块黑底」。所以：

- `device.ts` 同时读 `offsetTop / offsetLeft / scale`，写 `--app-offset-top / --app-offset-left`；
- 平移只发 `visualViewport` 的 **scroll** 事件、不发 resize，因此监听里两个都要接；
- `device.css` 在 `html[data-keyboard="open"][data-viewport-shift="true"]` 时给 `.app-shell`
  加 `transform: translate3d(var(--app-offset-left, 0), var(--app-offset-top, 0), 0)`：
  外壳跟着可视视口走，并成为 `.chat` / 弹窗 / Toast 等 fixed 层的包含块；
- `data-viewport-shift`（2026-11-11 第二轮调整）：`offsetTop > 0` + 未捏合缩放 +（可视视口明显变矮 **或**
  输入框聚焦后 1s 过渡窗口内）时为 `true`——iOS 键盘动画是「先平移、后缩高度」，只看 `keyboardInset`
  会漏掉前几帧，输入条会先窜到屏幕上方再弹回来；桌面（鼠标 / 触控板）的定位上下文不变；
- `data-viewport-shift` 只在**触屏 / iOS** 上可能为 `true`（2026-11-12 调整）：按 `data-input="touch"`
  或平台 `ios` 判断，不再按单双栏判断。桌面页面滚动带来的 `offsetTop` 不会触发平移补偿；
- 瞬时可视高度 < 160px 或 > 布局高度 + 80 时按布局视口高度处理（iOS 动画中偶发上报 0 会让聊天区高度算成 0、输入条贴到屏幕顶）；
- 手机单栏 `.app-shell` / `body:has(.app-shell)` / `#root:has(.app-shell)` 用 `overflow: clip`：
  `hidden` 仍是滚动容器，Safari 聚焦输入框时会把它滚到能看见输入框的位置（外壳被 translate 时整页会先上移再弹回）；
- iOS 26 已知问题「收键盘后 `offsetTop` 偶发不归零」不会顶飞界面：键盘收起后
  `data-keyboard="closed"`，平移规则不再生效；
- 设备诊断信息会显示「可视视口位移 / 缩放」，方便排查。

`scripts/test-mobile-viewport.mjs` 另外覆写 `height + offsetTop`（538 / 260），断言聊天页在可视坐标里
是 0..538、聊天头可见、输入框贴着可视视口底，并覆盖「收键盘 offsetTop 残留」「offsetTop=0 普通键盘」「桌面无平移」。

**键盘态浮层（2026-11-11 第二轮）**：外壳被 translate 后成了 `position: fixed` 子层的包含块，
浮层尺寸上限不能再按 `dvh / vh` 算（键盘态它们比外壳高，会被外壳的 `overflow: hidden` 裁掉）：

- `.modal-card` 键盘态 `max-height: calc(var(--app-height, 100dvh) - 28px)`（底部弹层 / 高弹窗不再裁顶）；
- `.palette-overlay` 键盘态上下 padding 12px、`.palette-card` 键盘态 `max-height: calc(var(--app-height, 100dvh) - 24px)`；
- `.avatar-preview` 是 `createPortal` 到 `body` 的 fixed 层、不随外壳平移：键盘态用
  `top: var(--app-offset-top); bottom: auto; height: var(--app-height)` 钉回可视视口，关闭按钮才点得到；
- 消息长按菜单 / 会话菜单：夹取改用 `visualViewport.width/height`；消息菜单在键盘态用
  「消息行 rect − `.app-shell` rect」换算可视坐标（两种 rect 同源，不受 offsetTop 影响）；
- Modal 的 morph 动画在键盘态把 origin/target 减去外壳 rect，避免动画多叠一次 offsetTop；
- 平移规则的额外守卫（2026-11-12 调整）：`data-viewport-shift="true"` 且 `visualViewport.scale <= 1.01`
  时生效；**不再要求 `data-two-pane="false"`**（见下一条 iPad 双栏），捏合缩放 / 页面滚动带来的
  offsetTop 仍然不算键盘平移。

**iPad 横屏双栏（2026-11-12 用户真机补）**：iPadOS 横屏（1024 / 1180 宽）是双栏布局，
弹软键盘时和 iPhone 一样会把可视视口整体下移。原实现只在单栏补偿（`[data-two-pane="false"]`），
iPad 双栏外壳不跟平移，真机表现和 iPhone 当初的 bug 一模一样：**聊天头被切出屏幕、输入条悬在屏幕中部、
键盘上方露出一大块黑底**（用户照片里只剩顶部约 230px 有内容，其余全黑）。
修复：`device.ts` 的 `data-viewport-shift` 改按「触屏 / iOS」判断、`device.css` 去掉单双栏门控——
双栏外壳同样 `translate3d(0, var(--app-offset-top), 0)`，iPad 横屏键盘态整屏内容回到可视视口
（聊天头在顶、输入条贴键盘上沿）。桌面（鼠标 / 触控板）不受影响。

对应回归在 `scripts/test-mobile-viewport.mjs` 的「键盘态浮层 + iPad/双栏」场景组（搜索面板 / 高弹窗 /
消息菜单 / 头像预览 / 缩放守卫 / iPad 竖屏单栏 / iPad 横屏双栏 / 桌面双栏不应用），
审计数据见 `dsh-scratchpad/mobile-viewport-audit/report-p2-fixes.md`。

**iOS 聚焦时系统自己滚页面（2026-11-12 第二轮）**：除了可视视口平移，iOS / iPadOS Safari
聚焦输入框时还会**自己把页面往上滚**——实测即使文档没有可滚内容（`scrollHeight === clientHeight`）
也能滚出 431~543px，滚动量每次不同、还可能超出文档底部。应用外壳在正常文档流里，被滚多少就上移多少，
于是键盘弹出后输入条停在键盘上方一大段、下方露出页面底色（用户照片里的「大空档」）；系统随候选栏 /
重新聚焦反复补滚时，输入条就在两个位置间来回，表现为「卡、闪」。

- `device.ts` 新增页面滚动钉住：输入框聚焦期间（focus 后前 1.2s 每帧 + 之后每 180ms +
  任意 `window scroll` 事件）一旦发现 `window.scrollY / documentElement.scrollTop / body.scrollTop`
  大于 0.5 就 `scrollTo(0, 0)`；失焦立即停止；登录页等没有 `.app-shell` 的页面不干预；
  `schedule()` 的 rAF 回调里也是先钉滚动、再刷新设备；
- `visualViewport` 在部分 iOS 状态下不派发 resize / 高度停在旧值，所以不能只依赖它；
  「页面滚动」已加进设备诊断信息（设置 → 复制本机设备信息），真机排查时能直接看到滚了多少；
- `device.css` 的「iOS 输入框 ≥16px」从手机扩大到所有 iOS 设备（手机 / 平板 / 平板横屏），
  避免 iOS 对 <16px 输入框的 focus auto-zoom（zoom 会让 `visualViewport.scale > 1`，
  键盘补偿会按捏合缩放规则主动让位，进一步造成跳动）。

**表单抽屉 / 浮层里的输入框（2026-11-12 第三轮，用户反馈）**：iOS 弹键盘时 `visualViewport` 变矮，
但 `position: fixed` 的浮层（关系空间抽屉 `.drawer-overlay` / `.drawer`）不会自动收缩——`data-viewport-shift`
为 false 的真机形态（只缩高度、`offsetTop=0`）下抽屉仍是整屏布局高度。抽屉里的关系面板（`overflow-y:auto`）
滚到底也露不出「输入对方的邀请码」：输入框永远压在键盘下面，长按粘贴没有落点，键盘上方只剩 iOS 原生
↑↓✓ 表单辅助浮条叠在卡片上（用户照片里像一条坏掉的「聊天框」）。

- `device.css`：`:root:is([data-keyboard="open"], [data-viewport-shift="true"]) .drawer-overlay`
  `height: var(--app-height); bottom: auto`，抽屉按真实可视高度收口；键盘态给
  `.drawer .relationship-panel` 留 `padding-bottom: calc(18px + 84px)`，滚到底时输入框停在原生 ↑↓✓ 浮条上方；
- `device.ts` 的 `revealEditingField(element, clearance)`：把正在编辑的输入框滚进最近的可滚动容器。
  关系面板是 fixed 浮层里的内部滚动容器，iOS 不会替它滚，所以 `RelationshipPanel.tsx` 在输入框聚焦
  与 `device.keyboardOpen` 变 true 后分几步（0/120/320/620ms）调用，键盘态 `clearance=76`；
- 回归：`scripts/test-relationship-drawer-keyboard.mjs`（fake visualViewport 两阶段键盘 + `offsetTop=260`
  与 `offsetTop=0` 两种形态；断言抽屉收口到 538、输入框 bottom 在键盘上沿 56px 以上、收键盘恢复、整段邀请语粘贴）。

**全屏首屏（OnboardingInvite）的键盘态（2026-11-26 第四轮，用户反馈「手机版邀请码粘贴不上」）**：
`.onboarding` 也是 `position: fixed; inset: 0`，但它**渲染在 `.app-shell` 外面**，所以前面所有针对外壳的
键盘补偿都覆盖不到它：iOS 弹键盘后可视视口缩矮 / 整体下移，首屏仍按布局视口绘制，正在编辑的邀请码输入框
被顶到可视区上方——用户看不到自己的输入框、长按也没有落点，粘贴就等于没反应。

- `device.css` 补一条和外壳同语义的规则：
  `:root:is([data-keyboard="open"], [data-viewport-shift="true"]) .onboarding { top: var(--app-offset-top, 0px); bottom: auto; height: var(--app-height, 100dvh); }`；
- `OnboardingInvite.tsx` 在输入框聚焦、以及 `device.keyboardOpen` 变 true 后，分几步（0/120/320/620ms）
  调用 `revealEditingField(input, 76)`，把输入框和下面的「绑定」按钮一起滚到 iOS 原生 ↑↓✓ 浮条上方；
- 邀请码输入框抽成 `app/src/components/InviteCodeField.tsx`（首屏 + 关系面板共用），键盘态会隐藏
  「整段邀请语也能粘…」这类通用说明，只保留识别成功 / 失败提示；
- 另外：手机关系空间抽屉打开期间隐藏常驻宠物（`body.relationship-drawer-open .ai-pet { visibility: hidden }`）。
  宠物层 `z-index: 50` / 气泡 `60` 高于抽屉遮罩 `45`，右下角的小泡泡会真实盖住邀请码输入框和「绑定」按钮，
  点按 / 长按都被它接走；关掉抽屉后宠物照常回来（只改 opacity / visibility，不动布局）；
- 回归：`scripts/test-mobile-invite-paste.mjs`（首屏与抽屉两处假键盘几何 + 粘贴矩阵 + 抽屉排版断言）。

**窄屏手机（≤380px，2026-11-11 第三轮）**：

- 输入条只留 表情 / 图片 / 语音 + 发送：文件入口始终隐藏（用 `data-testid="attach-file"` 匹配，别用会变的 title），
  ≤380px 再收起「语音输入 / AI 帮写」，保证 16px 输入框有 ≥100px 宽度放下一行占位文字；
- 设置「外观」、表情面板顶部、朋友圈详情等分段控件统一 `white-space: nowrap`，≤380px 收紧 padding / gap / 字号（表情面板隐藏 tab 图标）；
- 弹窗里含 `textarea` 的网格容器要写 `grid-template-columns: minmax(0, 1fr)`（textarea 默认 `cols=20` 的 min-content ≈315px，会把弹窗撑出屏幕）；
- 发朋友圈的四个工具按钮在 ≤380px 排成 2×2；
- 手机单栏侧栏用 `overflow: clip`，避免负 margin 造成的横向可滚动溢出把底部标签栏挤偏；
- 回归：`scripts/test-mobile-small-screen.mjs`（320/360/402 三种宽度，50 条断言）。

### 3. 触屏

- 去掉点击高亮和双击缩放等待（`-webkit-tap-highlight-color`、`touch-action: manipulation`）。
- 聊天头、侧栏头部按钮的最小触控区域从 34px 提到 38px；设置行按钮至少 34px。
- 触屏没有真正的 hover，桌面端的位移动效收回；`⌘K` 提示在触屏上隐藏。
- iOS 手机上把输入框字号提到 16px，避免聚焦时整页自动放大；桌面和安卓保持原设计。
- ≤380px 的聊天头收起群聊 / 情侣 / 免打扰 chip（副标题里已经有），避免名字把通话按钮挤到重叠。
- 手机（包括 932px 的 Pro Max 横屏）隐藏 `Enter 发送 / Shift + Enter 换行` 提示，接近字数上限时仍然只露出计数。

### 4. 手机横屏

- 隐藏侧栏品牌头部、缩小标题、压缩列表行高和聊天头高度。
- 登录页收起左侧品牌区，表单居中收窄到 520px，可滚动。
- 设置等弹窗限制在 `100dvh - 24px`，内部滚动，底部圆角不会被切掉。

### 5. 平板

- 2026-11-13 起：iPad 触屏竖屏 768/810/820 也走**双栏**（侧栏 304 + 右栏聊天），横竖屏导航一致，不再出现手机底部标签栏；底部快捷栏（dock）作为一级入口。
- iPad 分屏 / 台前调度窄窗（<700）与手机一样走单栏 + 底部标签栏，列表收窄居中、不铺满屏宽。
- 单栏消息气泡最大宽度收一点（74%，最多 620px）。
- 双栏时消息气泡宽度由右栏宽度决定（≥1024 时自动双栏）。

### 6. 桌面

- 保持双栏和左右栏折叠。
- 拖窗口跨过 920px 时：变窄进入单栏后**继续停在当前会话**，不会弹回列表；拉宽恢复双栏。
- ⌘B 只在双栏可用。
- 桌面首次登录自动打开第一个会话的行为保留（仅双栏）。

### 7. 低端机

`navigator.deviceMemory ≤3GB` 或 `hardwareConcurrency ≤2` 的触屏设备标记 `data-perf="low"`，关掉聊天头/弹窗/登录卡的毛玻璃和部分阴影。iPhone 常见的 6 核不会被误判。

### 8. 运行方式

`data-runtime` 区分浏览器、独立窗口、Electron 桌面版、微信内和应用内浏览器。独立窗口禁止页面回弹；设置页显示「独立窗口（已添加到主屏幕）」「桌面客户端」「微信内」等。

### 9. 手机底部标签栏（消息 / 发现 / 我）

改动前手机单栏的侧栏是「会话列表 + 朋友圈/附近的人/小程序 + 心情 + 我」一条长竖排：390×664 的可视区里会话列表只剩 229px，一屏只能看到 3–4 个联系人。

现在单栏（`data-two-pane="false"`，≤919 和 932×430 这类紧凑横屏都算）改成微信式的底部标签栏：

| 标签 | 内容 |
|---|---|
| 消息 | 标题栏（提醒中心 / 发起群聊 / 添加好友）+ 搜索 + 会话列表 |
| 发现 | 内容页：朋友圈动态预览卡片、附近的人 / 关系空间两张小卡片（情侣、兄弟、闺蜜、家人）、小程序游戏封面墙（8 款）、审核中心（仅审核员） |
| 我 | 渐变资料卡（昵称 / 签名 / 好友·群聊·关系统计）、今天的心情 / 提醒中心两张功能卡、最近常聊（最近 6 个联系人）、账号与设置 / 文件传输助手 / 关系空间 / 审核中心；底部连接状态 |

- 会话列表独占剩余高度：一行 64px，390×664 一屏 7 个联系人（改造前 3–4 个），390×844 一屏 10 个，320×568 的小屏也能看到 6 个。
- 「我」页和「发现」页用同一套卡片语言：一张渐变资料卡 + 两张渐变小卡片 + 「最近常聊」卡片（最近 6 个联系人的头像，一点直接进聊天）+ 分组列表；内容不足一屏时连接状态贴页面底部，避免高屏手机下半页空一大块。原有 `.me-button` / `.mood-entry` / `.me-connection` 类名保留，回归脚本点设置、点心情不用改选择器。
- 「发现」页不是微信式的三行入口，而是内容页：朋友圈卡片直接显示最近 1–3 条好友动态（作者、时间、正文前两行、缩略图，打开发现页时才按需拉一次 `/api/moments`）；附近的人和关系空间做成两张渐变小卡片（关系空间支持情侣 / 兄弟 / 闺蜜 / 家人；未绑定时显示入口名，绑定后显示关系名和对方昵称）；玩一玩用小程序的 8 张游戏封面墙，点封面直接进小程序；审核员底部多一张审核中心卡片。整页内容超过一屏时在卡片区内部滚动，标题和底部标签栏固定。
- 三个页面常驻 DOM，用 `.sidebar-pages[data-active]` 只显示当前页；切到「发现」再切回「消息」时列表滚动位置不丢。
- 手机端顶部品牌头部（泡泡 + 已连接）让位给列表，连接状态移到「我」页底部。
- 会话行里的心情从「头像下方标签」改成名字后面的 emoji：`Avatar` 的 `.has-mood` 会预留 20px，行高会从 64 变 84，一屏少一个人；桌面双栏保持原样。
- 底部标签栏自己处理 `env(safe-area-inset-bottom)`，侧栏不再留底部 padding；紧凑横屏时标签栏压成一条「图标 + 文字」横排，把高度留给会话列表。
- 紧凑横屏下补了「朋友圈 / 附近的人 / 小程序打开时聊天页必须隐藏」的规则：之前 932×430 会被聊天空页盖住，点不到返回。
- 桌面双栏不渲染这套标签栏，改用第 10 节的底部快捷栏；`aria-hidden` 只作用在手机端未显示的页上。

### 10. 桌面双栏底部快捷栏

桌面双栏原来把朋友圈 / 附近的人 / 小程序 / 心情 / 我 竖排在会话列表下面（1440×900 下约占 253px，接近 4 个会话的高度）。现在收成一条图标栏（2026-11-12 21:51 用户反馈「太拥挤、好丑」后从「一行 6 格」重做为「两行等宽网格」）：

| 位置 | 内容 |
|---|---|
| 快捷栏 | 朋友圈（带新动态角标）、附近的人、小程序、审核中心（仅审核员，带待处理角标）、心情（emoji 跟随当前心情）、我（自己的头像 + 头像下方的心情标签，点开账号与设置） |

- 入口保持一点直达：不像手机那样先进「发现」页，鼠标用户不用多点一次；
- 会话列表高度：1440×900 从 441px 提到 640px（一屏多约 3 行），1600×1000 提到 740px（11 行），1280×800 提到 540px；
- 类名保留 `.discover-link` / `.mood-entry` / `.me-button` / `.sidebar-foot`，原有的桌面回归脚本点击入口不需要改选择器；`.mood-entry` 的完整文案仍保留在 DOM 里（视觉隐藏），`innerText` 断言照旧通过；
- 小程序的「NEW」角标在桌面快捷栏里去掉：`.discover-badge` 只留新动态/待处理数量，避免红点数量断言取到 "NEW"；
- **2026-11-12 晚重做几何**：正常账号 6 格 → 3 列 × 2 行（每格约 84×46）；审核员 7 格 → 4 列 × 2 行（约 62×46）。每格「28px 圆角图标底座 + 16px 线性图标 + 11px 标签」，不再混用 emoji 彩块，也不再压 9px/8.5px 字或负字距。快捷栏高度 65px → 115px，1440×900 会话列表 594px → 543px，仍远低于改版前的 253px 竖排。样式全部收在 `app/src/dock.css`（`main.tsx` 最后加载，`#root` 作用域，覆盖 dark.css / familiar.css 的旧快捷栏补丁），深浅色 / 大字号（关怀模式）同一套语义；
- 桌面窗口拉窄到单栏后自动切换成第 9 节的手机标签栏，拉宽恢复快捷栏；侧栏折叠成 68px 图标窄条时仍是原来的窄条（不受影响）。

### 11. 手机侧边滑动手势（左滑退出 / 右滑往右看）

手机单栏（触屏 + `data-two-pane="false"`）支持 iOS 式边缘滑动，逻辑集中在 `app/src/components/EdgeSwipe.tsx`：

| 手势 | 行为 |
|---|---|
| 屏幕左边缘（约 26px）向右滑 | 退出当前页：聊天 → 会话列表；朋友圈 → 回列表；附近的人 / 小程序 → 回列表；「这个人的朋友圈」→ 回上一个页面 |
| 屏幕右边缘向左滑 | 往右看：会话列表 → 朋友圈；和某个人的单聊 → TA 的朋友圈（返回回到刚才的聊天）；群聊 → 群信息；「我」页没有右侧内容，不响应 |

- 横向位移超过 68px、且横向分量 ≥ 纵向的 1.1 倍才触发；纵向滚动、图片缩放、表情面板、输入框、游戏棋盘（`touch-action: none`）不会被抢手势；
- 起手后从对应边缘浮出一枚半透明箭头（`.edge-swipe-hint`），随位移淡入，滑过阈值松手触发；取消手势不跳转；
- 弹层（设置、关系面板、提醒中心、图片 / 头像预览等）打开时侧滑不生效，交给弹层自己的关闭按钮；
- 只在触屏 + 单栏启用，桌面双栏和鼠标用户完全不受影响；
- 浏览器自带的边缘返回（iOS Safari / 独立窗口的系统手势）仍然优先；要做成和系统手势完全一致，下一步可以把页面压进 history 用 `popstate` 驱动，当前先不做，避免动到已有路由逻辑。

## 设置页

「账号与设置」新增一张 **本机设备** 卡片：

- 第一行：设备名 + 浏览器 + 系统，例如 `iPhone · Safari · iOS 17.1`、`iPad · Safari · iPadOS 17.1`、`Mac · Chrome · macOS`。
- 第二行：视口、DPR、触屏/鼠标、横竖屏、单双栏，运行方式不是普通浏览器时追加。
- 「复制」把完整诊断信息（含 UA、安全区、可视高度）复制到剪贴板，方便反馈问题。
- 卡片下方说明：同一账号可以在多台设备同时登录，消息、已读、免打扰和备注实时同步。这里展示的是当前设备。

## 代码位置

| 文件 | 作用 |
|---|---|
| `shared/device.ts` | 纯计算：UA 解析、平台/浏览器/运行方式、设备类型、宽度分档、单双栏、软键盘、低端机、文案 |
| `app/src/device.ts` | 浏览器侧：读取环境、`visualViewport` 键盘基线、安全区探针、写 `<html data-*>`、订阅与通知、诊断文本 |
| `app/src/hooks/useDevice.ts` | `useSyncExternalStore` 绑定 |
| `app/src/device.css` | 最后加载的自适应层（安全区、键盘、触屏、横屏、平板、低端机、设置卡） |
| `app/src/main.tsx` | 渲染前 `initDevice()`，最后引入 `device.css` |
| `app/index.html` | `color-scheme`、`format-detection`、添加到主屏幕相关 meta |
| `app/src/App.tsx` | 用 `device.twoPane` 替换 `innerWidth >= 920` 与 ⌘B 的 `matchMedia`；跨断点保持会话 |
| `app/src/components/ChatView.tsx` | `compactComposer` 走设备快照；键盘/旋转时贴底 |
| `app/src/components/SettingsModal.tsx` | 本机设备卡片与复制 |
| `app/src/components/Sidebar.tsx` | 手机底部标签栏（消息 / 发现 / 我 三个标签页）；桌面底部快捷栏 |
| `app/src/components/EdgeSwipe.tsx` | 手机单栏的侧边滑动手势：左滑退出、右滑往右看，含边缘箭头提示与手势冲突排除 |
| `server/test/device.test.ts` | 14 组纯函数单元测试 |
| `scripts/test-device.mjs` | 10 种设备 + 拖窗口 + 模拟软键盘的 Playwright 回归（产出 `shots/device-*.png`） |
| `scripts/test-mobile-nav.mjs` | 手机底部标签栏 + 桌面底部快捷栏回归：6 种单栏尺寸 + 紧凑横屏 + 深色 + 桌面 1440（含列表高度断言，产出 `shots/mobile-nav-*.png`） |
| `scripts/test-edge-swipe.mjs` | 侧边滑动回归：左滑退出聊天/朋友圈/附近/小程序、右滑打开朋友圈/这个人的朋友圈/群信息、箭头提示、弹层屏蔽、桌面不启用（产出 `shots/swipe-*.png`） |

## 测试

```bash
# 纯识别逻辑（不需要起服务）
node --test server/test/device.test.ts

# 浏览器回归（先 pnpm dev，默认打 8787）
pnpm test:device
# 或指定其它地址
BASE=http://127.0.0.1:8790 node scripts/test-device.mjs

# 手机底部标签栏
pnpm test:mobile-nav
# 或指定其它地址
BASE=http://127.0.0.1:8791 node scripts/test-mobile-nav.mjs
```

# 手机侧边滑动
pnpm test:edge-swipe
# 或指定其它地址
BASE=http://127.0.0.1:8791 node scripts/test-edge-swipe.mjs
```

覆盖：

- 桌面 1440 / 笔记本 1024 / 窄窗口 800 / iPad 768 / iPad 横屏 1024 / iPhone 390 / iPhone SE 320 / iPhone 横屏 844 / iPhone Pro Max 横屏 932 / Android 360；
- 每种设备的 `data-device`、`data-input`、`data-two-pane`、`data-viewport`、`data-orientation`；
- 登录页和聊天页无横向溢出、单栏聊天页满宽、输入框不超屏；
- 聊天头名字不会盖住通话按钮（380px 以下收起群聊/情侣/免打扰 chip，副标题里仍保留）；
- 手机上不显示 Enter/Shift 键盘提示；
- 横屏登录页收起品牌区；
- 设置页设备名、视口尺寸和复制诊断信息；
- 拖窗口 1440 → 800 → 1200 时保持当前会话；
- 模拟 iOS 软键盘 844 → 524 → 844。
- 手机侧边滑动（`test-edge-swipe.mjs`）：聊天/朋友圈/附近的人/小程序左边缘右滑都能返回、会话列表右边缘左滑打开朋友圈、单聊右边缘左滑打开「这个人的朋友圈」且返回回到聊天、群聊右滑打开群信息、滑动中出现箭头提示、取消手势不跳转、弹层打开时侧滑不生效、「我」页没有右侧内容、桌面双栏派发同样触摸事件不跳转。
- 手机单栏的底部标签栏 + 桌面快捷栏（`test-mobile-nav.mjs`）：390×664 一屏 ≥7 个会话、390×844 / 360×640 / 320×568 / 768×1024 / 800×900 都有标签栏且无横向溢出、行高一致、发现页三个入口、我的页资料/心情/提醒/设置、朋友圈返回后仍停在发现页、932×430 紧凑横屏能返回、深色模式；桌面 1440 不渲染标签栏、底部快捷栏含朋友圈/附近的人/小程序/心情且高度 ≤124px（两行网格后约 115px）、会话列表高度 ≥520px（重构后约 543px）。

## 边界

- 仍然只是 Web / Electron 壳；没有调用原生 `UIDevice`、`Build.MODEL` 之类，iPhone 型号只能识别到「iPhone」（UA 不带具体型号），Android 能读到 `Pixel 7` 这类型号。
- 没有做「登录设备管理」：同一账号多端在线、消息/已读同步是原来就有的 WebSocket 能力，但服务端没有会话表，不能列出设备或远程下线。需要的话要另加 `sessions` 表和 token 版本号。
- 没有 Web App Manifest：iOS「添加到主屏幕」依靠 `apple-mobile-web-app-capable` 可以独立窗口运行；Android 目前只是快捷方式，不会进 standalone。要补需要图标和 manifest，属于下一步。
- 软键盘高度依赖浏览器暴露 `visualViewport`；老浏览器没有这个 API 时退回 `innerHeight`，不会做键盘避让。
- 安全区数值来自浏览器对 `env()` 的计算；不同 Android 定制浏览器对刘海的支持不一致，识别到的值可能是 0。
- 折叠屏展开/合上会表现为一次普通的窗口尺寸变化，按宽度分档处理，没有用 Fold API 区分内外屏。
