# 应用图标 · 双泡

> 2026-12-02 顶栏品牌标：选定 G 款「蓝紫 → 青蓝 + Helvetica Neue」，构图与主屏图标一致。8 套主题各用一套颜色，见 `app/src/brandLogo.css` 顶部备注。iPhone 已添加到主屏的旧图标由 iOS 缓存，需用户删除后重新添加，网页无法远程替换。

> 2026-12-02 更新：新增第二组「更有创造力」候选，当前本地已应用 **E · 轨道双泡**（黑金细环 + 珍珠泡 + 暖铜小泡），构建号 `mx5vtr6g-9mrdao`。候选在 `icon-candidates-v2/`：E 轨道、F 月相、G 切面、H 熔金；切换只需把对应目录的文件覆盖到 `app/public/` 与 `build/` 后重新构建。iOS 主屏上已添加的旧图标仍需删除后重新「添加到主屏幕」才会换。
> 状态：**已实现并发布（2026-11-12；公网 19:33 发布、桌面版 19:35 重打、程序坞图标已刷新）**。一份 1024×1024 的 SVG 源文件，生成「泡泡」在浏览器、手机主屏幕、安卓桌面、Windows 桌面、macOS 程序坞 / 启动台里显示的全部图标。
> 2026-11-12 晚补充：发布后发现 **iPhone 主屏幕仍显示旧「心泡」**，根因是图标 URL 固定不变 + 服务端给 `/icons/*`、manifest 发了一天缓存；已改为「图标内容哈希进 URL + 无版本号一律 no-cache」，**20:23 发版已上线**（线上版本 `mwdiqm9i-39zat3`），见「[换图标后手机端为什么还是旧的？](#换图标后手机端为什么还是旧的2026-11-12-修复)」。
> 设计源：`build/icon-source.svg` · 生成脚本：`scripts/build-icons.py` · 相关文档：[PWA_INSTALL_SPEC.md](PWA_INSTALL_SPEC.md)、[DESKTOP.md](DESKTOP.md)、[UI_APPLE.md](UI_APPLE.md)、[品牌提案](design-proposal/icon-refresh/README.md)

## 为什么换

2026-11-11 的「心泡」是「蓝渐变 + 白圆泡 + 暗玫瑰心」。上线一天后用户反馈「太丑」，复盘有三个问题：

1. **三个元素抢一个画面**：蓝底、白泡、玫瑰心，小尺寸发灰；
2. **和模板同构**：心在泡里，和无数聊天 / 恋爱 App 的图标一个模子，没有自己的形；
3. **颜色发浊**：暗玫瑰压在蓝底上像脏粉色，和「温暖」相反。

新图标叫「双泡」：**奶油白大泡泡 + 玫瑰色小泡泡，小泡靠在大泡身后**，大泡带一条小尾巴。只留两个形状、两个颜色，扁平、暖色；蓝底沿用品牌蓝。

- **简洁**：一个形 + 一个泡泡，没有玻璃、厚涂、多重渐变；
- **温暖**：奶油白 + 暖玫瑰，像聊天窗口里的两个气泡；
- **有意义**：两个泡泡 = 两个人，靠在一起 = 一段关系；不靠心形也能读出亲密。

同时刻意和微信图标拉开距离（用户明确问过这一点）：微信是**绿底 + 两个白色气泡**、小泡在前、两个泡都有尾巴；这里是**蓝底 + 奶油 / 玫瑰双色**、小泡在后、只留一条尾巴，构图、配色、明暗都不同。

## 设计规格

| 项 | 规格 |
|---|---|
| 画布 | 全出血 1024×1024（PWA / iOS / 安卓由系统自己裁圆角） |
| 背景 | 线性渐变 `#3E88F8` →（50%）`#1A6FE6` → `#0B55BF`；右上一道很淡的 `#A6D9FF` 径向光（35%→0） |
| 奶油大泡 | 圆心 (420, 560)、半径 228；填充 `#FFFDF9` → `#FFF6EC`（55%）→ `#FFE6D6`；左下小尾巴从 (273,735) 起、经 (296,826) 收，弧度朝下 |
| 玫瑰小泡 | 圆心 (690, 390)、半径 158；填充 `#FF8FA2` → `#F45E7B`（55%）→ `#E24561`；画在大泡身后，只探出右上角 |
| 阴影 | 每层 dy 16 / blur 22 / `#042A63` 34%；全部图形只有这一层阴影 |
| 安全区 | 内容最大半径 381.1px（尾巴尖）< maskable 安全半径 409.6px（40% 边长），余量 28.5px |
| 原则 | 不带文字、不自带圆角底（圆角交给各平台）、两个颜色不再多 |

## 各落点

| 渠道 | 文件 | 说明 |
|---|---|---|
| 网页安装（Chrome / Edge / 安卓 / Mac / Windows） | `app/public/icons/icon-192.png`、`icon-512.png` | manifest `purpose: any`；全出血、无透明角 |
| 安卓自适应图标 | `app/public/icons/icon-maskable-512.png` | manifest `purpose: maskable`；内容留在中间 40% 安全圆内 |
| iPhone / iPad 添加到主屏幕 | `app/public/icons/apple-touch-icon-180.png` | 180px、不透明；iOS 自己加圆角 |
| macOS 原生壳（Electron 程序坞 / 启动台） | `build/icon-1024.png` + `build/icon.iconset/` + `build/icon.icns` | 1024 画布、824 圆角内容、四周各 100 留白、内建柔和投影 |
| 浏览器标签页 | `app/public/icons/favicon-32.png` / `favicon-64.png` / `app/public/favicon.ico` | 32 / 64 圆角 + 透明角；`.ico` 内含 16 / 32 / 48 三层 |
| Windows / Linux 桌面 | 同 manifest 图标 | 由浏览器 / 系统裁切 |
| macOS 上已安装的 Safari 网页应用 | `~/Applications/泡泡.app/Contents/Resources/ApplicationIcon.icns` | Safari「添加到程序坞」时缓存的那份图标，不会跟网站自动更新；换图标后要替换这个文件并重签，或重新「添加到程序坞」。本次已替换为同一份 `icon.icns` 并 ad-hoc 重签 |

## 生成流程

改图标只要「改一个文件 + 跑一条命令」：

```bash
python3 scripts/build-icons.py
```

- **源文件**：`build/icon-source.svg`（全出血 1024×1024，带注释，可直接用设计工具打开）。
- **光栅化**：`scripts/render-icon.mjs` 用 Playwright + Chromium 以 2 倍渲染出 `build/icon-render-2048.png`；只有 SVG 比这张渲染图新时才自动调用，平时重装图标只靠 Pillow，不开浏览器。
- **派生**：`build-icons.py` 用 Pillow 降采样出 PWA 的 192 / 512 / maskable-512 / apple-touch-180，浏览器 favicon 的 32 / 64 / ico（这次补进了脚本，之前是手工导的），以及 macOS 的 824 圆角母图、10 张 iconset、`iconutil` 打出的 `icon.icns`。输出清单每次运行都会打印。
- **依赖**：Python + Pillow + numpy（本机 DSH 自带环境已有）；改 SVG 时额外需要 Node + Playwright 浏览器；`.icns` 需要 macOS 自带 `iconutil`（没有就只生成 iconset 并提示）。
- **兼容入口**：旧命令 `python3 scripts/build-pwa-icons.py` 仍然可用，它只是转调 `build-icons.py`。

生成之后要让新图标真正出现在别人的设备上，还要两步：

```bash
# 1. 网页 / PWA / 公网：构建 + 同步 dist-release + 重启公网实例
bash scripts/deploy.sh

# 2. macOS 桌面版：重新打包 .app（图标打进 Bundle，换图标必须重打）
node scripts/build-desktop.mjs && node scripts/package-macos.mjs
```

### 换图标为什么能立刻生效：图标 URL 带内容版本号

`node scripts/build.mjs` 会读这七张图的字节（6 张 PNG + `favicon.ico`），算一个 10 位内容哈希
（`scripts/pwa-icon-version.mjs`），把 `__PAOPAO_ICON_VERSION__` 替换成它：

| 落点 | 构建后 |
|---|---|
| `app/index.html` 的 `<link rel="icon">` / `<link rel="apple-touch-icon">` | `/icons/favicon-32.png?v=1361fbab65`、`/icons/apple-touch-icon-180.png?v=1361fbab65` |
| `app/public/manifest.webmanifest` 的三个 `icons[*].src` | `/icons/icon-192.png?v=1361fbab65` 等 |
| `app/public/sw.js` 推送通知的 `icon` / `badge` | 同上 |

图一变 → 哈希变 → URL 变，浏览器 / iOS 主屏幕 / CDN 才会把它当新资源重新取；图没变则 URL 不变，
继续吃长缓存。服务端对带 `?v=` 的请求给 `public, max-age=31536000, immutable`，不带版本号的
`/icons/*` 与 `manifest.webmanifest` 改为 `no-cache`（每次回源校验）——两条一起才不会再出现
「换了图标手机端还是旧的」。

```bash
# 换完图标后的回归（构建产物 + 服务端响应头 + 换图必换 URL）
node scripts/test-pwa-icons.mjs
```

## 换图标后手机端为什么还是旧的？（2026-11-12 修复）

**现象**：19:23 把图标换成「双泡」、19:33 发布，桌面版程序坞已经变成新图，iPhone 主屏幕上的
「泡泡」却还是旧「心泡」；线上 `/icons/apple-touch-icon-180.png` 的 sha256 已经是新图
（`8df2fbdf…`），说明不是没发布。

**根因（三点叠加，缺一不会发生）**：

1. **URL 没变（代码缺陷）**：`apple-touch-icon`、manifest 的 `icons[*].src`、`<link rel="icon">`
   全是固定 URL；构建只给 `/assets/*` 注入 `?v=<buildId>`，图标被 `copyPublic()` 原样复制。
2. **iOS 主屏幕图标在添加时按 URL 抓取并缓存（平台机制）**：已添加的 web clip 不会因为网页
   HTML 变了就重新取图标，URL 不变就一直是旧图。
3. **服务端还给固定图标 URL 发长缓存（配置缺陷）**：`server/src/http.ts` 原来对 `/icons/*` 和
   `manifest.webmanifest` 返回 `public, max-age=86400, stale-while-revalidate=604800`，
   删掉重加也可能先命中旧字节（最长 1 天 fresh + 7 天 stale）。

**修复**：

- 构建注入图标内容哈希（见上一节），图变 URL 变；
- 无版本号图标 / manifest 改 `no-cache`，带 `?v=` 的仍 immutable；
- 新增 `scripts/test-pwa-icons.mjs` 回归（47 项：版本号一致性、manifest/sw、服务端响应头、
  图标字节、换图必换 URL、`ICON_FILES` 覆盖检查），`server/test/api.test.ts` 增加缓存头用例，`scripts/test-install.mjs`
  的 manifest / apple-touch-icon 断言也要求带版本号；`scripts/vps-push.sh` 发版验收要求线上
  manifest 的图标 URL 带内容版本号，否则发版失败。

**已经装在 iPhone 主屏幕上的旧图标**：iOS 把它存在系统里，网页改不了，只能
**长按删除 → Safari 打开 `https://paopao0515.com` → 分享 →「添加到主屏幕」**。
修复部署后，新 URL 会立即取到新「双泡」；如果当初是从局域网 IP / 旧隧道域名添加的，
必须换回正式域名重新添加。安卓 Chrome / 桌面浏览器会随新 URL 自动更新（浏览器标签页图标
下次打开页面就会变）。

## 验证

2026-11-12 重建后逐项取证：

- **PWA / iOS 资源**：`icon-192` / `icon-512` / `icon-maskable-512` / `apple-touch-icon-180` 尺寸精确（192 / 512 / 512 / 180），`mode=RGB` 无透明通道；与 `build/icon-render-2048.png` 降采样逐像素 `max|Δ|=0`。
- **favicon**：`favicon-32.png` / `favicon-64.png` 为 RGBA 圆角 + 透明角；`app/public/favicon.ico` 内含 16 / 32 / 48 三层。
- **macOS**：`build/icon-1024.png` 四角 alpha=0、中心 alpha=255，内容区（含投影）bbox `(66,76)-(958,968)`；`build/icon.icns` 用 `iconutil -c iconset` 解出 16→1024 全套 10 层，最大层与母图 `max|Δ|=0`。
- **maskable 安全区**：内容最大半径 381.1px < 安全半径 409.6px（40% 边长），余量 28.5px、越界 0。
- **安装回归**：`PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-install.mjs` → `{"failures":[],"errors":[]}`、exit 0（2026-11-12 19:38，桌面 / iPhone / 安卓三套指引与深色模式全过）。
- **图标缓存回归（2026-11-12 晚，手机端不更新事故）**：`node scripts/build.mjs` → 图标版本 `1361fbab65`，`dist/index.html` / `dist/manifest.webmanifest` / `dist/sw.js` 三处一致、无占位残留；`node scripts/test-pwa-icons.mjs` → `{"checks":47,"failures":[]}`（含「图标字节变了 URL 一定跟着变」和「新增图标必须登记进 ICON_FILES」）；`node --test server/test/*.test.ts` → **500 / 500**；`tsc -p server` / `tsc -p app` 均 0 错误。
- **线上验收（2026-11-12 20:24，发布版本 `mwdiqm9i-39zat3`）**：`https://paopao0515.com/manifest.webmanifest` 的三个 icons、首页 `<link rel="icon">` / `<link rel="apple-touch-icon">`、`sw.js` 通知 icon / badge 全部带 `?v=1361fbab65`；无版本号的 `/icons/icon-192.png`、`/manifest.webmanifest`、`/sw.js` 均返回 `cache-control: no-cache`，带 `?v=` 的图标返回 `public, max-age=31536000, immutable`；线上 `apple-touch-icon-180.png` 的 sha256 `8df2fbdf…` 与本地新图标逐字节一致。
- **线上**：`bash scripts/vps-push.sh` 发布成功，线上与本地 build id 一致（`mwdgzg78-ayzuba`，19:33）；公网 `https://paopao0515.com` 的 manifest + 七张图标 sha256 与本地逐字节一致：`icon-192` `52229aa1…`、`icon-512`/`maskable` `5e4c2cc8…`、`apple-touch` `8df2fbdf…`、`favicon-32` `f4e33641…`、`favicon-64` `051a03c2…`、`favicon.ico` `78a0abd4…`、`manifest` `16982779…`。
- **桌面版**：`build-desktop.mjs` + `package-macos.mjs` 重打成功；`release/泡泡.app` 的 `icon.icns` sha256 `c20df821…`（与 `build/icon.icns` 一致）、`codesign --verify --deep --strict` OK；`release/泡泡-0.1.0-arm64-mac.zip` 已重新生成。
- **已安装的 Safari 网页应用**（`~/Applications/泡泡.app`）：`ApplicationIcon.icns` 已换成同一份 icns 并 ad-hoc 重签，`lsregister` + `killall Dock` 刷新了程序坞；旧图标备份在 `dsh-scratchpad/logo-redesign/backup-2026-11-12/webapp-泡泡.app`。
- **预览**：`shots/icon-refresh-B-hero-2026-11-12.png`（推荐单页）、`shots/icon-sizes-2026-11-12.png`（16–512 阶梯 + 新旧对比）、`shots/icon-dock-2026-11-12.png`（程序坞 64px）。

## 已知限制

- **Windows 原生 .exe 的 `.ico` 还没有**：当前桌面版只打 macOS 包；以后加 Windows 打包时补一张 `.ico`（PWA 走 manifest，不受影响）。
- **换图标后已安装的 iOS 主屏幕图标不会自动换**：iOS 在「添加到主屏幕」时抓一次图标存进系统，网页代码改不了；删除旧图标重新添加即可（新 URL 已带内容版本号，重新添加一定拿到新图；若当初是从局域网 IP / 旧隧道域名添加的，要换回正式域名）。浏览器标签页 / 安卓 PWA / 桌面程序坞会随构建自动更新；macOS 的图标缓存要重登 / 重装 App 或 `killall Dock` 才刷新（本次已 `killall Dock`，并刷新了 Safari 网页应用的 icns）。
- **maskable 裁切形状由系统决定**：圆形、方圆、水滴都可能，所以内容必须留在安全区内——本图标按 PWA maskable 的 40% 安全圆设计，系统怎么裁都不会切到两个泡泡。
- **图标不跟主题联动**：用户切 8 套主题时程序坞 / 主屏幕图标不变，这是有意为之（图标是品牌，不是皮肤）。
