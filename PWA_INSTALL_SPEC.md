# 安装到桌面 / 手机主屏幕（PWA）

> 状态：已实现（2026-11-11）。网页版「泡泡」可以直接装成桌面 / 主屏幕图标：安卓落到手机桌面，Mac 落到程序坞和启动台，Windows 落到桌面，iPhone / iPad 落到主屏幕。不经过应用商店，也不需要先做原生壳。
> 设计契约：[APP_README.md](APP_README.md) · 图标生成：`scripts/build-icons.py`（设计与验收见 [APP_ICON_SPEC.md](APP_ICON_SPEC.md)）

## 功能

- 登录页和设置页都能把泡泡安装成桌面 / 主屏幕图标，不用去应用商店下载安装包
- 安卓装到手机桌面，Mac 装到程序坞和启动台，Windows 装到桌面，iPhone / iPad 装到主屏幕
- Chrome / Edge 点一下直接弹系统安装框；Safari、iPhone、微信里会给出对应浏览器菜单的分步指引
- 装好后入口变成「已安装」，下次打开网页不会重复引导；删掉图标也不影响账号和聊天记录
- 装到桌面的泡泡是独立窗口，登录状态、消息和浏览器里完全一致

## 交互规则

- **入口位置**：登录卡片最下方一行「安装到程序坞 / 手机桌面 / 主屏幕」；登录后的「账号与设置 → 本机设备」下面也有一行。桌面版（Electron）本身已经是装好的 App，入口自动隐藏。
- **文案按平台走**：`installTarget()` 决定落点（Android / HarmonyOS「手机桌面」、iOS「主屏幕」、macOS「程序坞」、Windows / Linux / ChromeOS「桌面」），`installHint()` 决定一句话说明。按钮上直接写「安装到程序坞」，不是笼统的「安装 App」。
- **能一键安装时直接弹系统框**：Chrome / Edge / Samsung Internet 满足安装条件后会派发 `beforeinstallprompt`。我们拦住 Chrome 自己的迷你安装条，把事件存下来，等用户主动点入口时再 `prompt()`。
- **没有系统安装框时给分步指引**：Safari、iOS 上的浏览器、微信 / QQ 内置浏览器、桌面 Firefox 走 `installGuide.ts`。iOS 是「分享 → 添加到主屏幕」，Mac Safari 是「文件 → 添加到程序坞」，安卓 Chrome 是「⋮ → 安装应用 / 添加到主屏幕」；微信里先「⋯ → 在浏览器打开」。
- **已安装状态**：独立窗口运行（`display-mode: standalone`）、本次会话收到 `appinstalled`、或本机记过 `localStorage.paopao:installed` 时，入口显示「已安装」并禁用。若浏览器又重新派发安装事件（说明之前卸载过），以可安装为准，恢复安装入口。
- **不打断登录**：安装入口默认不弹任何系统框；只有用户主动点才弹。装好后设置页会 toast 一句「已加入程序坞，下次点泡泡图标直接打开」。

## 支持矩阵

| 平台 | 浏览器 | 安装方式 | 装到哪 |
|---|---|---|---|
| Android / HarmonyOS | Chrome、Edge、Samsung Internet | 系统安装框；或 `⋮` →「安装应用」 | 手机桌面 |
| Android | Firefox | `⋮` →「添加到主屏幕」 | 手机桌面 |
| iOS / iPadOS | Safari（其他浏览器按指引换 Safari） | 分享 →「添加到主屏幕」 | 主屏幕 |
| macOS | Chrome、Edge、Opera | 地址栏安装图标 / 浏览器菜单「安装 泡泡」 | 程序坞、启动台 |
| macOS | Safari 17+ | 菜单「文件」→「添加到程序坞」 | 程序坞、启动台 |
| Windows | Chrome、Edge | 地址栏安装图标 / 浏览器菜单 | 桌面、开始菜单 |
| Linux / ChromeOS | Chrome、Edge | 地址栏安装图标 / 浏览器菜单 | 应用列表 |
| 桌面 Firefox | — | 不支持 PWA 安装，提示换 Chrome / Edge / Safari | — |
| 微信 / QQ 等内置浏览器 | — | 先「⋯ → 在浏览器打开」，再按系统浏览器安装 | 同系统浏览器 |

> iPhone / iPad 没有 `beforeinstallprompt`，只能手动「添加到主屏幕」；这是 iOS 的限制，不是页面没做好。网页不能给 iOS 直装 ipa，上架仍然只能走 App Store。

## 实现

- **安装清单**：`app/public/manifest.webmanifest` —— `id` / `start_url` 都是 `/`，`display: standalone`，`theme_color` / `background_color` 跟登录页一致（`#f5f5f7`）；图标 192、512、maskable-512，另加 `apple-touch-icon-180`。
- **Service Worker**：`app/public/sw.js`。只做三件事：`install` 时 `skipWaiting()`、`activate` 时清掉旧缓存并 `clients.claim()`、挂一个空的 `fetch` 监听器。**故意不缓存任何请求**——聊天要实时拿最新页面，装了却看到旧版本是最糟的体验；空 `fetch` 只为满足浏览器「可安装」判定。
- **构建**：`scripts/build.mjs` 把 `app/public/` 复制到 `dist/` 根目录（manifest、`/sw.js` 的**文件名**必须固定），复制后把图标内容哈希注入 URL：`index.html` 的 favicon / apple-touch-icon、manifest 的 `icons[*].src`、`sw.js` 通知图标都带 `?v=<哈希>`（`scripts/pwa-icon-version.mjs`）。文件名可以固定，但 URL 必须随图标内容变化，否则 iOS 主屏幕 / 浏览器会一直用旧图标；回归见 `scripts/test-pwa-icons.mjs`。`app/index.html` 里加 `<link rel="manifest">`、图标与 `apple-touch-icon`。
- **服务端**：`server/src/http.ts` 为 `.webmanifest` 返回 `application/manifest+json`。之前会落到 `application/octet-stream`，Chrome 直接判定 manifest 无效，安装入口永远不会出现。
- **前端状态**：`app/src/install.ts` 管理 `beforeinstallprompt` / `appinstalled`、`promptInstall()` 和 Service Worker 注册；`useSyncExternalStore` 让入口跟随状态刷新。登录页只加载这一小段，安装步骤弹窗（`components/InstallGuide.tsx`）用 `lazy()` 懒加载，不拖慢首屏。
- **文案生成**：`app/src/installGuide.ts` 是纯函数（不碰 DOM），输入 `platform` / `browser` / `wechat` / `inapp`，输出落点、说明和步骤；`server/test/install-guide.test.ts` 直接覆盖。
- **图标生成**：`scripts/build-icons.py` 从 `build/icon-source.svg`（全出血 1024×1024，设计说明见 [APP_ICON_SPEC.md](APP_ICON_SPEC.md)）一次生成 PWA 的 192 / 512 / maskable-512 / apple-touch-180 和 macOS 的 `build/icon.icns`。PWA 这几张必须全出血、不带透明角（系统会自己裁形状）；`maskable` 的内容留在中间安全区，`apple-touch-icon` 不透明。SVG 改动后的第一次生成会调 `scripts/render-icon.mjs`（Playwright）重新光栅化，之后只用 Pillow 降采样。

## 测试与验证

- **单元测试**：`server/test/install-guide.test.ts`，13 条用例全部通过。覆盖 8 种平台 × 10 种浏览器组合的落点、文案、步骤非空；iPhone Safari「分享 → 添加到主屏幕」、Mac Safari「文件 → 添加到程序坞」、安卓 Chrome「⋮ → 安装应用」、Samsung「≡」、安卓 Firefox 仍可添加、微信 / 内置浏览器先换浏览器、桌面 Firefox 不支持、未知环境兜底。
- **端到端测试**：`scripts/test-install.mjs`（`pnpm test:install`），自带独立服务端和临时数据库，不依赖公网和 8787 端口。覆盖：
  - `/manifest.webmanifest` 200 + `application/manifest+json`，字段完整，四张图标都返回 `image/png`；
  - `/sw.js` 200 + JavaScript MIME，页面里 Service Worker 注册成功且 scope 是站点根；
  - `index.html` 带 manifest / apple-touch-icon；
  - Mac Chrome 登录页入口文案「安装到程序坞」；点开是 3 步分步指引；「知道了」能关闭；
  - iPhone 入口「安装到主屏幕」，指引含「分享」「添加到主屏幕」；
  - 安卓入口「安装到手机桌面」，指引含「⋮」「安装应用 / 添加到主屏幕」；
  - 登录后设置页出现「安装到程序坞」入口；
  - `appinstalled` 后入口变「已安装到程序坞」；
  - 合成 `beforeinstallprompt` + `accepted` 时点击入口会调用 `prompt()` 并切到已安装；
  - 深色模式下入口有足够点击高度；
  - 全程无 console error / pageerror。
- **图标缓存回归**：`node scripts/test-pwa-icons.mjs`（47 项）验证构建产物里 `index.html` / `manifest.webmanifest` / `sw.js` 的图标 URL 都带图标内容版本号、图标字节与 `app/public` 一致、服务端对带 `?v=` 的图标给 `immutable` 长缓存、不带版本号的图标 / manifest 给 `no-cache`，并验证「图标字节变了 URL 一定跟着变」；`server/test/api.test.ts` 也补了缓存头用例（2026-11-12 换「双泡」后 iPhone 主屏幕仍是旧图标的事故回归）。
- **Chrome 官方可安装性检查**：测试里用 CDP `Page.getInstallabilityErrors` 拿到 `installabilityErrors: []`，`Page.getAppManifest` 的 `errors: []` —— 即 Chrome 自己认为这个站点可以安装（安卓 Chrome 和桌面 Chrome 同一套条件）。
- 截图（`shots/`）：`install-auth-desktop.png`、`install-guide-desktop.png`、`install-auth-dark.png`、`install-auth-installed.png`、`install-guide-iphone.png`、`install-guide-android.png`、`install-settings-desktop.png`。
- 运行方式：

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-install.mjs
```

## 已知限制

- **iOS 只能手动添加**：没有系统安装框，也没有网页直装 ipa；必须在 Safari 里「分享 → 添加到主屏幕」。iPadOS 同理。
- **换图标后已安装的 iOS 主屏幕图标要删掉重加**：iOS 在「添加到主屏幕」时按图标 URL 抓取并存入系统，网页改不了已有快捷方式的图标；构建已让图标 URL 带内容版本号（见上「构建」），删除旧图标后从正式域名 `https://paopao0515.com` 重新添加就是新图。安卓 Chrome / 桌面浏览器会随新 URL 自动更新。
- **微信 / QQ 内置浏览器不能装**：先「⋯ → 在浏览器打开」，否则只能看到指引。桌面 Firefox 不支持 PWA 安装。
- **安卓 Chrome 的 `beforeinstallprompt` 并非立刻派发**：Chrome 需要站点满足安装条件、且用户与站点有一定互动后才给事件。事件没到时点入口会看到分步指引（「⋮ → 安装应用」同样能装），不影响最终结果。
- **已安装标记是本地记录**：`localStorage.paopao:installed` 只在这台设备这个浏览器里；换浏览器 / 清除站点数据后会重新提示安装。卸载后如果浏览器没有再派发安装事件，入口可能仍显示「已安装」，刷新或重新点按可恢复引导。
- **PWA 不等于原生 App**：没有 APK / ipa / App Store 包，推送、CallKit、后台保活、应用商店曝光都没有替代；正式上架仍需原生壳与资质（APP 备案等）。PWA 只是「网页版多一个图标入口」。
- **需要 HTTPS**：Service Worker 和安装判定都要求 HTTPS（`localhost` / `127.0.0.1` 例外）。本机 `pnpm dev` 能装，公网走 `paopao0515.com` 的 Cloudflare HTTPS。
- **图标脚本有依赖**：`scripts/build-icons.py` 需要 Python 的 Pillow + numpy（本机 DSH 自带环境已有），改 SVG 时还需要 Node + Playwright 浏览器；生成 `.icns` 需要 macOS 的 `iconutil`。只有换应用图标时才需要重跑，命令和输出清单见 [APP_ICON_SPEC.md](APP_ICON_SPEC.md)。
- 装成图标后仍受浏览器能力限制：iOS 的独立窗口没有地址栏，某些浏览器权限（通知、摄像头）仍走系统设置；卸载只需删掉图标，不影响账号和聊天记录。
