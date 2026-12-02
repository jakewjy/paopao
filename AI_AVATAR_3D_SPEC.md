# AI 助手 3D 角色页 · 接入说明（2026-11-30）

> 来源：手交包 `assistant-avatar/dist/paopao-avatar/`（v3：10 个 CC0 VRM 角色，
> three.js + @pixiv/three-vrm，MIT 运行时；逐模型授权见
> `assistant-avatar/OPEN_SOURCE_LIBRARY.md`）。
> 已原样拷入 `app/public/paopao-avatar/`，构建时由 `scripts/build.mjs` 搬到站点根目录，
> 线上地址 `/paopao-avatar/index.html`。

## 接入方式

- **入口**：AI 助手会话（`isAiConversation`）聊天头部新增「✨ 3D 角色」按钮
  （`data-testid="ai-avatar3d-toggle"`），点开/收起浮层面板。
- **面板**：`ChatView` 内 `data-testid="ai-avatar3d-panel"`，浮在聊天面板右下角、
  composer 之上；头部有角色下拉（10 个角色中文名）与关闭按钮。
- **iframe**：`/paopao-avatar/index.html?embed=1&char=<slug>`，
  `embed=1` 只留 3D 舞台 + 动作条；高度桌面 420px / 手机 46vh；宽度自适应不溢出。
- **角色记忆**：当前角色存 `localStorage paopao:ai-avatar3d-char`（默认 agnes 小骸）。
- **页面内 API / postMessage** 与手交包一致（`window.PAOPAO_AVATAR.list/select/play`）。

## 安全响应头调整

`/paopao-avatar/` 这棵路径的响应头由 `server/src/http.ts` 的 `serveStatic` 单独放宽：
`X-Frame-Options: SAMEORIGIN` + `frame-ancestors 'self'`（允许同源 iframe 嵌入），
App 其它页面仍保持 `DENY` / `'none'`。`server/test/security-hardening.test.ts` 不受影响
（它校验的是 /api 路由）。

## 体积 / 部署注意

- `app/public/paopao-avatar/` 约 57MB（models 54MB + bundle 1.3MB），会原样进 dist，
  `vps-push` 上传体积相应变大；模型按角色懒加载（只下当前角色）。
- 需要 WebGL2（Chrome / Edge / Safari 15+）；`file://` 打不开 VRM，必须走 http(s)。

## 验证（2026-11-30）

- 构建：`node scripts/build.mjs` 通过；`tsc` app / server 0 错误。
- 真机 Playwright（headless + WebGL2 软渲染）：AI 会话点「✨ 3D 角色」→ 面板出现 →
  iframe 内 canvas 1 个、`window.PAOPAO_AVATAR` 可用、`current = agnes`、
  `models/agnes.vrm` 200、面板内不横向溢出、0 console error。
- 截图：`shots/fx-demo/ai-avatar3d.png`。
