# 聊天框「氧惢生日快乐」生日特效 · 实现说明

状态：**已实现并发布上线（2026-12-01，构建 `mx400gy2-wrio1k`）**。已重建 `dist/`、纳入 35 项端到端断言，并通过 `vps-push` 推送到线上 `paopao0515.com`；含 Safari / WebKit 标题修复、全屏演出、双方可见（接收方）与 3D 桌宠让位。

需求原话：「增加发送『小氧惢生日快乐』这条消息会在聊天框显示出
『小氧惢生日快乐』的特效，而且该特效有一个大大的生日蛋糕和周围分布着烟花的画面。」

> 2026-11-30 追加：实际口令是「氧惢生日快乐」（不带「小」），而且希望任何时候发都能出现。
> 现在两种写法都认、可放在句子里任意位置；标题按用户实际发的写法显示。
>
> 2026-12-01 追加：**发送方和接收方都要看到**，不能只有发的人能看到。

这是聊天框里的第二套发送彩蛋，和 [FIREWORKS_SPEC.md](FIREWORKS_SPEC.md) 的烟花并列：

| 彩蛋 | 触发 | 表现 |
|---|---|---|
| 烟花（已有） | 消息**包含**「烟花 / 生日 / 生日快乐 / 庆生 / 庆祝」 | 约 3 秒的礼花弹，只在本机播放 |
| 生日会（本次） | 消息里出现「**氧惢生日快乐**」（可带「小」前缀、可放在句子里任意位置，忽略空白 / 标点 / 生日表情） | 约 7.8 秒全屏：逐字标题 + 两层大蛋糕 + 环绕烟花与纸屑；**双方都播** |

两套特效**互斥**：命中生日口令时只放生日会，不会再叠一层普通烟花；
其他带「生日快乐」的消息仍然走原来的轻量烟花。

## 1. 触发规则

| 项 | 规则 |
|---|---|
| 触发方式 | 点发送按钮，或在输入框按 `Enter`（`Shift + Enter` 只是换行） |
| 口令 | 消息里**出现** `氧惢生日快乐` 即可；也认带「小」的完整写法 `小氧惢生日快乐` |
| 允许的装饰 | 空白、中英文标点，以及 `🎂🎉🥳🎁❤️🎈✨` 都不影响判断；可以出现在任意句子里 |
| 示例触发 | `氧惢生日快乐`、`小氧惢生日快乐`、`氧惢生日快乐！`、`氧惢生日快乐🎂`、`祝氧惢生日快乐呀`、`氧惢，生日快乐` |
| 不触发 | `生日快乐`、`氧惢`、`祝你生日快乐`（没有名字）、只输入不发送 |
| 重复触发 | 每发送一次重开一轮；上一轮没播完也会从头开始 |
| 生效范围 | **双方都播放**：发送方点发送立刻播；接收方收到 `message:new` 时，如果正开着这个会话就立刻播，否则等点进这个会话时补播一次 |
| 数据 | 不新增接口、字段或消息类型，不改 `shared/messages.ts` 和服务端（接收方靠消息文本在客户端识别） |
| 会话切换 | 切走会话立即卸载浮层、停掉动画；接收方的待播放口令会保留到点进对应会话 |
| 被拉黑 | 被对方拉黑时这条只会变成失败气泡，两种特效都不触发 |
| 重复触发 | 同一条收到的消息只补播一次（按 messageId 去重）；发送方每次发送重开一轮 |

触发判断在 `app/src/birthdayCakeSpec.ts` 的 `shouldPlayBirthdayCake()` / `birthdayCakePhrase()`；
标题按用户实际发的写法显示（带「小」就显示 `小氧惢生日快乐`，不带就显示 `氧惢生日快乐`）。
以后要换成别的名字，只改这一处，动画不用动。

## 2. 演出时间轴

| 时间 | 画面 |
|---|---|
| 0 ms | 浮层挂载；聊天内容被 `backdrop-filter` 虚化成柔和背景；同刻播放生日号角音效（C-E-G-C 琶音 + 轻长音垫底，≈1.4s，见 MESSAGE_SOUND_SPEC §9；减少动效的静态构图同样会响） |
| 180 ms 起 | 「氧惢生日快乐」（或带「小」的写法）逐字弹出，每字间隔 82 ms |
| 260 ms 起 | 两层蛋糕从下方弹上桌（约 1 秒，带一次过冲回弹），之后轻微浮动 |
| 620 ms | 上层蛋糕落定 |
| 760 ms 起 | 五根蜡烛依次长出来（每根 +150 ms） |
| 980 ms 起 | 火苗依次点亮，随后持续轻微摇晃；蛋糕暖光呼吸 |
| 460–5120 ms | 11 发环绕烟花：左/右两翼升空、上方炸开，避开正中的蛋糕 |
| 780 ms–6.9 s | 彩色纸屑从画面上沿持续飘落 |
| 7.28 s | 开始 520 ms 的整层淡出 |
| 7.8 s | 浮层卸载，画布缩回 1×1，不留残影 |

系统开启「减少动态效果」时：不挂 canvas、不放烟花，标题/蛋糕/蜡烛以静态构图显示 2.8 秒后淡出。

## 3. 画面分层与实现

`app/src/components/BirthdayCake.tsx` 的浮层是**全屏 fixed**（`position: fixed; inset: 0`），铺满整个窗口而不是只盖聊天列；这样左右两栏的底色不会在演出时露出来。

| 层 | 内容 |
|---|---|
| 0 | `.birthday-fx-sky`：深蓝紫夜空 + 暖金地面光；浅色主题下用 `backdrop-filter: blur(18px) brightness(.66)` 把聊天内容虚化压暗，深色主题只补一层轻罩 |
| 1 | `.birthday-fx-canvas`：`birthdayFireworks.ts` 的烟花、星空、纸屑（纯 canvas 2D） |
| 2 | `.birthday-fx-halo`：蛋糕背后的呼吸暖光 |
| 3 | `.birthday-fx-scene`：渐变大标题 + 蛋糕 SVG（两层蛋糕坯、奶油裱花、糖针、金珠、草莓、五根条纹蜡烛、HAPPY BIRTHDAY 字样、四周闪光） |

2026-11-30 动效语言 2.0 打磨（时间轴 / 口令 / 分层全部未动，见 design-proposal/effects-v2/DESIGN.md §D）：

- 火苗从实色三角换成**椭圆 + 径向暖光渐变**（#fff8d2 → #ffd166 → #ff8a3d → 透明），
  呼吸改为微缩放（0.92 → 1.07）而非旋转；类名 `.bd-flame` 不变。
- 两层蛋糕加左上柔白高光（`.bd-highlight`）与底部内侧暗边（`.bd-inner-shade`）+ 柔和外投影；
  静态降级分支保留投影。
- 纸屑 / 火星 / 星空全部换柔光贴图（径向渐变 + 阶梯衰减拖尾），冲击波环升级；
  每帧只 `drawImage`，不逐片 `shadowBlur`。
- 缓动全部换 `effects.css` 的 `--fx-spring / --fx-ease / --fx-exit` token，标题逐字过冲收敛到 ≤8%；
  `html[data-perf="low"]` 下循环呼吸（halo / flame / glow）静止、蛋糕只留一次性入场。

几个约定：

- 整层 `pointer-events: none`、`aria-hidden="true"`，播放时输入框、发送键、侧栏照常可点；
- 层级 `z-index: 52`：盖过 AI 宠物悬浮层（50），低于图片预览（60+）、消息菜单（90）和 toast（100）；
- 演出期间在 `<html>` 上挂 `data-birthday-fx="true"`，让 2D 宠物 `.ai-pet` 与 3D 桌宠 `#paopao-pet3d`
  （独立自定义元素 + shadow DOM）一起淡出，结束后自动恢复；否则骷髅/角色会站在蛋糕前面；
- 三套配色风格：`data-style="starry"`（星空童话，默认）/ `party`（暖光派对）/ `elegant`（极简优雅），
  由 `localStorage["paopao-birthday-style"]` 选择，默认 starry；目前作为内部可调项，没有对用户开放入口；
- 演出开始时播放「生日号角」音效（C-E-G-C 琶音 + 轻长音垫底，≈1.4s，见 MESSAGE_SOUND_SPEC §9）；
- 动画元素的「自然状态」就是演出结束的造型，关键帧只负责「从哪里来」，这样减少动效时关掉动画仍是完整构图；
- 标题渐变**逐字**应用：WebKit（Safari / macOS Web App）不会把父容器的 `background-clip: text` 裁到子元素（逐字 span）的文字上，放在父级会导致整行标题完全不显示（2026-11-30 实测截图里「有蛋糕、没有字」）。现在每个字各自带一段连续渐变的切片，Chromium 和 Safari 都能显示；
- 配色（暖金 / 玫红 / 蜜桃 / 青 / 紫 / 奶油白）写在 `birthdayCakeSpec.ts` 的 `BIRTHDAY_CAKE_PALETTE`，只服务这场演出，不跟主题 token 走。

## 4. 代码位置

| 文件 | 作用 |
|---|---|
| `app/src/birthdayCakeSpec.ts` | 口令常量、触发判断、时长、蜡烛数、配色 |
| `app/src/components/BirthdayCake.tsx` | 浮层组件：生命周期、标题、蛋糕 SVG、减少动效分支 |
| `app/src/birthdayFireworks.ts` | 画布引擎：爆点表、礼花弹、火星、星空、纸屑、ResizeObserver |
| `app/src/birthdayCake.css` | 浮层、标题、蛋糕、蜡烛、退场、深色 / 窄屏 / 减少动效 |
| `app/src/components/ChatView.tsx` | `send()` 里独占触发、切会话清零、接收方补播、渲染 `<BirthdayCake />` |
| `app/src/App.tsx` | `message:new` 里识别对方发来的口令，按会话暂存待播放（不打开该会话就先不打扰） |
| `app/src/main.tsx` | 引入 `birthdayCake.css` |

## 5. 预览

**双击直接看（不需要装依赖 / 起服务）：**

`preview/birthday-cake/preview.html` —— 单文件，内联了真实组件和样式；
在输入框发「氧惢生日快乐」或「小氧惢生日快乐」即可；右上角有「重播特效」「切到深色」「发送口令」。

**通过本地 HTTP 看（可改代码后重构建）：**

```bash
node scripts/build-birthday-preview.mjs
python3 -m http.server 4173 -d preview/birthday-cake
# 打开 http://127.0.0.1:4173
```

**动图 / 截图：**

| 文件 | 内容 |
|---|---|
| `shots/birthday-cake/birthday-cake-preview.gif` | 8fps 动态预览（640×450，约 6.8 秒） |
| `shots/birthday-cake/preview-desktop-light-*.png` | 预览页：标题 / 蛋糕 / 峰值 / 收尾 |
| `shots/birthday-cake/preview-desktop-dark-peak.png` | 深色 |
| `shots/birthday-cake/preview-webkit-peak.png` | WebKit（Safari 同内核）：验证标题真的被画出来 |
| `shots/birthday-cake/preview-mobile-peak.png` | 390×844 |
| `shots/birthday-cake/preview-reduced-motion.png` | 减少动态效果 |
| `shots/birthday-cake/app-*.png` | 真实 App（独立构建 + 独立服务）里的同一套画面 |

重新生成动图：

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
BC_PYTHON="<带 Pillow 的 python3>" \
node scripts/gif-birthday-cake.mjs
```

## 6. 测试

`scripts/test-birthday-cake.mjs` 自带独立服务（端口 18949、独立 DB
`.data/birthday-cake-e2e.db`、独立构建目录 `.cache/birthday-cake-dist`），不会碰 8788：

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node scripts/test-birthday-cake.mjs
```

只验收正式构建产物（`dist/`，不重新构建）：

```bash
BC_SKIP_BUILD=1 BC_STATIC_DIR=dist BC_PORT=18952 \
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  node scripts/test-birthday-cake.mjs
```

覆盖：

1. `生日快乐` 触发原烟花（data-run=1），不触发大特效；
2. 发送「小氧惢生日快乐」后浮层出现、`data-run=1`、烟花不叠层；
3. 标题逐字为口令、蛋糕 SVG 与 5 根蜡烛都在；不带「小」的「氧惢生日快乐」与句中写法也触发；
4. 浮层是全屏 fixed、铺满整个视口、`pointer-events: none`、层级在消息与输入框之上；演出期间 2D / 3D 宠物都让位；
5. canvas 上开场和中段都有大量彩色像素（烟花真的在画）；
6. 播放中还能继续输入；约 7.8 秒后浮层自动卸载；
7. 切走会话立即卸载，不在别的聊天里继续播；
8. 带句末语气符号 / 生日表情（`小氧惢生日快乐！🎂`）、不带「小」、句中出现（`祝氧惢生日快乐呀`）都触发；
9. 深色模式、手机 390×844（无横向溢出）、减少动态效果三套环境；
10. **接收方**：双浏览器上下文（林一 / 苏晚）互发，接收方聊天页出现同一场特效且标题一致；
11. **接收方不在会话时**：切到别的会话收到口令不打扰，点回该会话时补播一次；同一条只播一次；
12. 全程 0 pageerror、0 console.error；
13. 预览脚本额外跑一遍 **WebKit（Safari 同内核）**，对标题区域截图做像素统计，保证「有蛋糕但没标题」这种 Safari 专属问题不会再回归。

## 7. 性能与兼容

- 设备像素比封顶 2；发光用预渲染 64×64 径向渐变贴图，每帧只 `drawImage`；
- 每发 58–78 颗火星 + 纸屑，`requestAnimationFrame` 在浮层卸载 / 切会话时立刻取消；
- 页面切后台时浏览器自动暂停动画，回到前台单帧 `dt` 封顶 50 ms；
- `backdrop-filter` 不被支持时（很老的浏览器）会退回现在的「深色渐变罩」，效果仍然成立；
- iOS Safari / 桌面 Chromium / Electron 壳都走同一套 CSS + canvas，没有平台分支。

## 8. 已知限制 / 可调项

- 接收方的补播依赖 App 运行期间收到 `message:new`：刷新页面后，未打开会话的旧口令不会再补播；
  如果要做「离线未读也回放」，需要把口令做成消息类型或服务端推送事件（这次不做）；
- 接收方如果一直不点进对应会话，不会弹全屏特效（避免打扰）；点进去时补播一次；
- 只认这一个名字的口令；如果以后要换名字 / 增加别名，改 `birthdayCakeSpec.ts` 即可；
- 演出时长 7.8 秒写在 `BIRTHDAY_CAKE_DURATION_MS`，觉得长可以缩短；
- 浅色主题下整块聊天会被虚化压暗约 8 秒，这是为了烟花可见刻意做的；嫌打扰可把 `.birthday-fx-sky` 的 `backdrop-filter` 与渐变透明度调小；
- 已通过 `bash scripts/vps-push.sh --skip-build --no-announce` 发布到线上（东京 VPS，`paopao0515.com`），未同步提醒中心公告；需要公告时再单独跑 `sync-features`。
