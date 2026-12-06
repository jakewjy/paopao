# 桌面端「Apple 原生从容」收口层

状态：**已实现（2026-11-11）**。实现集中在新增的 `app/src/native.css`（`main.tsx` 最后引入），
只做视觉收口，不改布局结构、交互或业务逻辑。

## 为什么

第一轮设计提案（`design-proposal/` 里的 macOS 窗口稿）里，和「网页感」最有关的四条：
1. 桌面端套着「四周 12px 留白 + 20px 圆角 + 大阴影」的网页浮卡；
2. 底部快捷栏的朋友圈 / 附近 / 小程序是彩色图标块；
3. 登录页有粉蓝渐变光斑、浮动卡片、WELCOME BACK 眉标和三个彩色功能图标；
4. 大量彩色元素和 Apple 原生的中性材质语言不一致。

本轮把 1–3 收掉；头像低饱和 monogram、文件传输助手改版、聊天背景等由并行任务完成。

## 改了什么

| 区域 | 改动 |
|---|---|
| 桌面窗口 | `min-width: 920px` 时 `.app-shell` 铺满窗口：`width/height: 100%`，`margin/border/radius/shadow` 全部去掉 |
| 桌面快捷栏 | `.sidebar-dock` 的 `discover-icon`（含 nearby / admin / mini 变体）去底色，统一 `var(--muted)` 单色；悬停 `fill-1`，选中 `accent 12%` |
| 心情入口 | emoji 属于内容，保留；底座去底色，悬停/选中才给填充 |
| 登录页 | `.auth-shell` 去掉两层彩色 radial-gradient；隐藏品牌区装饰圆；`.auth-panel` 变成整面 `--surface` 面板 + 左侧 hairline；`.auth-card` 去掉浮卡（透明、无边框、无圆角、无阴影），宽度收在 384px 居中；隐藏 WELCOME BACK 眉标；`.point-icon` 三个彩色图标统一中性；引用块去毛玻璃/底色 |
| 深色 | 面板走 `var(--surface)`，跟随深浅色和主题 token |

## 没改 / 后续

- 右栏关系空间、聊天页头部「已读回执」提示条仍沿用关系模式配色（由关系模式任务维护）；
- Electron 窗口的 `titleBarStyle` 没有动；内容里的「假交通灯」已于 2026-11-11 删除（网页 / PWA 那三颗装饰圆点一起删除，见 `RESTRAINED_NATIVE_SPEC.md` §九）。要做隐藏式标题栏就按 macOS 原生方式（`hiddenInset` + `-webkit-app-region: drag`）改 `electron/main.ts` 并重新打包，不要再画假按钮；
- 移动端不受影响（桌面规则都在 `min-width: 920px` 内）。

## 验收

```bash
node scripts/build.mjs
npx tsc -p app/tsconfig.json --noEmit
# 真实服务截图：登录页 / 桌面 App（浅色、深色）/ 手机
node design-proposal/shoot-native.mjs   # 如存在
```

已核对：1440×900 下 `.app-shell` 的 computed `width/height/margin/borderRadius/boxShadow` 分别为
`1440px/900px/0px/0px/none`；手机 390×844 布局与改版前一致；控制台零报错。
