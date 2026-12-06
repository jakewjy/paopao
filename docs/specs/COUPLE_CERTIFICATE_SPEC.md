# 情侣证书 / 恋爱天数卡 · 实现说明

> 版本 V1 · 2026-11-12 · 状态：**已实现**（服务端零新增 + 客户端 Canvas 绘制 + 单测 + E2E）
>
> 需求：「加入绑定成功生成『情侣证书/恋爱天数卡』，可保存、可分享给伴侣（默认不公开）的功能到泡泡里。」
> 实现契约：[dsh-scratchpad/couple-certificate-contract.md](dsh-scratchpad/couple-certificate-contract.md)

## 一、用户看到什么

1. **绑定成功那一刻**：注册后第一屏的「你们绑定了」成功页，在奖励卡下面新增一张
   「你们的情侣证书已生成」卡（`把第 1 天存下来，以后每一年都能重新领取`）→ 点「查看我们的证书」
   打开证书弹层。首屏不会被提前关掉，关掉弹层还停在成功页。
2. **已经绑定的情侣**：任意一次打开和另一半的聊天，右侧「我们的空间」面板 hero 下面第一张卡是
   「我们的情侣证书」（`在一起第 N 天 · 可保存、可发给 TA`）→ 点「查看证书」打开同一个弹层。
   手机端从聊天头部「⋯ → 我们的空间」抽屉里也能看到。
3. **证书弹层**：
   - 顶部两枚 tab：**情侣证书**（横版 3:2）/ **恋爱天数卡**（竖版 3:4），切换即时重绘；
   - 画布里有：品牌标、两种样式的标题、双方头像（有头像图用图，没有就配色圆 + 名字首字）、
     名字、在一起第 N 天、绑定日期、纪念日（设置过才显示）、稳定证书编号、圆形印章、隐私说明；
   - 画布下方 DOM 行：`证书编号 PP-XXXX-XXXX · 在一起第 N 天`；
   - 隐私行：`只有你们两个人能看到 · 不会公开到朋友圈或广场`；
   - 两个按钮：**保存图片**（PNG 下载）、**发给 TA**（作为一条普通图片消息发到你们的单聊）。
4. **默认不公开**：没有任何「公开 / 分享到朋友圈 / 广场 / 生成链接 / 二维码」入口；图片只进入
   两个人的单聊（复用现有媒体鉴权），保存只落到用户本机。证书不是新消息类型、没有公开页面。

## 二、边界（明确不做）

- 不新增服务端表 / 接口 / 数据库字段：证书完全由客户端从已有的 `RelationshipState` 推导；
- 只有情侣模式有证书；兄弟 / 闺蜜 / 家人 / 自建关系不显示入口（避免把「情侣证书」塞给兄弟）；
- 不做公开链接、二维码、朋友圈卡片、排行榜、亲密度、动态证书；
- 不做「证书已生成」的持久化状态：天数、纪念日、主题都是实时的，任何时候打开都是最新的一天。

## 三、数据与推导

输入全部来自 `RelationshipState`（`bindingId` / `mode` / `partner` / `since` / `days` / `anniversary` / `theme`）。
所有推导都是 `shared/coupleCertificate.ts` 里的纯函数：

| 函数 | 规则 |
|---|---|
| `coupleCertificateSerial` | `PP-XXXX-XXXX`：取 bindingId 字母数字末 8 位（`b_`+uuid 天然是 16 进制）；不足 8 位时用 `since + partner.id` 的 FNV-1a 折叠补足。双方读同一段关系得到同一个编号；不是安全凭证 |
| `coupleCertificateDays` | 服务端 `days` 优先；缺失 / 0 / 负数 → 第 1 天 |
| `coupleCertificateBoundDate` | `since`；缺失 / 非法 → 当前时间兜底 |
| `coupleCertificateAnniversaryText` | `YYYY-MM-DD` → `每年 M 月 D 日`；非法日期（13 月 / 2 月 30 日等）→ null |
| `formatCertificateDateCn` / `...Dot` | `2026 年 11 月 12 日` / `2026.11.12` |
| `coupleCertificateFileName` | `泡泡情侣证书-林一×苏晚-2026-11-12.png`；非法文件名字符、空白 → `-`，名字截 12 字 |
| `isCoupleCertificateEligible` | `active && mode=couple && partner` |

文案、尺寸（证书 1200×800、天数卡 900×1200、导出 ×2）、tab 名、toast 文案全部集中在
`shared/coupleCertificate.ts` 的 `COUPLE_CERTIFICATE_COPY`，弹层与绘制层不出现裸中文字符串。

## 四、代码位置

**共享 / 客户端**
- `shared/coupleCertificate.ts`：唯一文案 / 尺寸 / 编号 / 日期 / 文件名来源（纯函数，node 可直接 import）；
- `app/src/coupleCertificateRenderer.ts`：Canvas 绘制（预览与导出共用同一份代码；先同步画头像占位、
  图片加载完成再补画，最多等 1.2s，加载失败回落「配色圆 + 首字」）；
- `app/src/components/CoupleCertificateModal.tsx`：证书弹层（tab / 保存 / 发给 TA / Esc / 焦点归还 / 失败重试）；
- `app/src/coupleCertificate.css`：弹层、关系面板入口卡、绑定成功页入口卡（颜色走语义 token，深色 / 毛玻璃适配）；
- `app/src/components/RelationshipPanel.tsx`：已绑定情侣面板入口卡（`data-testid="couple-certificate-card"`，
  只有 `boundMode === "couple"` 渲染）；
- `app/src/components/OnboardingInvite.tsx`：绑定成功页入口卡（`data-testid="onboarding-certificate-card"`）；
- `app/src/App.tsx`：`certificateRelationship` 状态、两个入口的跨层打开、解绑 / 换绑后自动关闭、
  `shareCoupleCertificate`（找到或创建与另一半的单聊 → `uploadMedia` → `sendMessage(type="image")`）；
- `app/src/api.ts`：`sendMessage` 增加可选 `type` 参数（默认 `text`，所有老调用行为不变）；
- `app/src/main.tsx`：新增 `coupleCertificate.css` import。

**服务端**：无改动。发送图片消息复用现有
`POST /api/conversations/:id/media` + `POST /api/conversations/:id/messages`（`type=image`），
服务端 `message:new` 广播后双方气泡 / 会话列表按普通图片更新。

## 五、保存 / 发送的具体行为

- **保存**：等待当前样式的最终绘制（含头像补画）→ `canvas.toBlob("image/png")` → `<a download>` 点击 →
  对象 URL 1.5s 后回收；成功 toast「证书已保存到本地」，失败 toast「保存失败，请重试」。
- **发给 TA**：同一张 PNG 包成 `File` → 找与另一半的单聊（bootstrap 里没有就 `POST /api/conversations` 幂等创建）
  → 上传 → 发一条 `image` 消息（content 里带 `mediaId / mime / size / width / height`）→ toast「已发给〈对方〉」。
  busy 期间两个按钮都 disabled，不会重复发；失败 toast「发送失败，请再试一次」。
- **解绑**：面板入口随关系解除消失；如果弹层开着（例如另一台设备解绑），实时同步后弹层自动关闭。
- **无障碍**：`role="dialog" aria-modal="true"`、Esc 关闭、遮罩关闭、打开聚焦关闭按钮、关闭焦点还给入口、
  Tab 在弹层内循环、两个 tab `role="tab" aria-selected`、按钮 aria-label。

## 六、验证

（详细结果见 §七；此处列命令）

```bash
# 单测（shared 纯函数）
node --test server/test/couple-certificate.test.ts

# 类型（只跑证书相关文件时；全项目见下）
node_modules/.bin/tsc -p app/tsconfig.json --noEmit
node_modules/.bin/tsc -p server/tsconfig.json --noEmit

# 独立 E2E（自带构建 / 独立服务 / 全新临时库 / 双账号 / 截图）
BUILD_OUT=.cache/cert-verifier node scripts/build.mjs
STATIC_DIR="$PWD/.cache/cert-verifier" PORT=18944 DB_PATH="$PWD/.data/cert-verifier.db" node server/src/index.ts
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BASE_URL=http://127.0.0.1:18944 node scripts/test-couple-certificate.mjs
```

验证范围：
- 单测 28 个用例：编号稳定性 / 格式 / 双方一致 / 缺失稳定、天数兜底、CN/DOT 日期、anniversary 合法与非法、
  文件名 sanitize / 截断 / 双前缀、eligibility、文案 key 与逐字文案、变体尺寸；
- E2E：新用户绑定链路（成功页入口 → 弹层 → 编号与 API bindingId 派生一致 → 天数=1）、演示账号面板链路、
  保存下载（文件名 / PNG 魔数 / 大小）、发给 TA（发送端 toast + 会话 image 消息 + 苏晚第二 context 真收到）、
  默认不公开（无公开按钮 / 未登录取媒体 401 / 无公开证书接口）、解绑后入口消失 + 弹层关闭、长名字边界、
  390×844 深色与桌面浅色、零 console error、截图。

## 七、验证结果（2026-11-12，独立验收者 cert-verifier 执行）

| 验收项 | 命令 | 结果 |
|---|---|---|
| shared 纯函数单测 | `node --test server/test/couple-certificate.test.ts` | **28 / 28 pass**（116 条 assert，契约 §11.1 七组全覆盖），exit 0 |
| 服务端类型 | `tsc -p server/tsconfig.json --noEmit` | 0 错误 |
| 客户端类型 | `tsc -p app/tsconfig.json --noEmit` | 0 错误 |
| 全量服务端回归 | `node --test server/test/*.test.ts` | **475 / 475 pass**，0 fail，exit 0 |
| 前端构建 | `BUILD_OUT=.cache/cert-verifier node scripts/build.mjs` | exit 0 |
| 独立 E2E（§11.2 A–J） | `PLAYWRIGHT_BROWSERS_PATH=... BASE_URL=http://127.0.0.1:18944 node scripts/test-couple-certificate.mjs` | **113 / 113 ✔，0 ✘**，8 张截图，0 pageerror / console.error，exit 0 |

E2E 断言分布：前置 7 / A 新用户绑定链路 28 / B 演示账号面板+弹层 25 / C 保存 6 / D 发给 TA 真双端 14 /
E 默认不公开 9 / B2 兄弟无入口 3 / G 长名字+reducedMotion 6 / H 390×844 深色 12 / J 截图 2 / I 零报错 1。

关键实测值：
- 新用户 A→B 绑定：编号与 API `bindingId` 派生一致（如 `b_ceac…` → `PP-9198-7964`）、天数 = 1、canvas 2400×1600 非空白、隐私文案含「不会公开」；
- 演示账号林一×苏晚：面板入口「在一起第 542 天」、编号 `PP-B1BA-B3D8`（与 Lead 独立库烟测跨库一致）、关闭再开编号稳定、tab 切换 2400×1600 ↔ 1800×2400；
- 保存：`泡泡情侣证书-林一×苏晚-2026-11-12.png`，PNG 魔数，约 2.36MB，toast 正确；
- 发给 TA：toast「已发给苏晚」，image content `{ mime:"image/png", size:2418612, width:2400, height:1600 }`，苏晚第二个浏览器 context 收到同一 message id / mediaId，图片自然尺寸 2400×1600；
- 默认不公开：未登录 `GET /api/media/:id` → 401、非会话成员 → 403、伴侣 → 200 同字节 PNG；`/api/certificates` → 404（未登录 401）；弹层内 0 个公开类按钮 / 外链；
- 解绑：A 解绑后 B 的入口消失、开着的弹层自动关闭、API 变 inactive；
- 长名字（12 字）canvas 非空无报错；`prefers-reduced-motion` 下无限动画 0；390×844 深色不横向溢出、按钮可点、隐私文案可见。

验收中发现并修复的 1 个集成 bug：绑定成功页打开证书弹层后按 Esc，会同时触发首屏 `handleFinish` 提前结束成功页
（违反契约 §8.2）。修法：`OnboardingInvite` 增加 `certificateOpen` prop 并在证书弹层开着时完全让出 Esc / Tab；
另加 DOM 兜底 `[data-testid="couple-certificate-modal"]` 覆盖弹层刚打开那一帧。修复后用定向回归脚本
`dsh-scratchpad/cert-lead-escape.mjs` 与 E2E 硬断言复验通过（Esc 后仍停留 success 页、`onboardingSeen=false`、焦点回入口）。

截图：`shots/couple-certificate/`（8 张：01 成功页入口 / 02 成功页弹层 / 03 面板入口 / 04 桌面证书 /
05 桌面天数卡 / 06 苏晚端收到图片消息 / 07 手机深色证书 / 08 手机深色天数卡）。
详细报告：`dsh-scratchpad/couple-certificate-verify-report.md`。

### 范围外 / 已知问题

1. 旧 E2E `scripts/test-relationship-modes.mjs` 在「给全新注册账号建页」步骤被注册后首屏（onboarding，本次改动之前
   16:53 已上线）遮罩挡住而失败；失败前 85 项（含新增证书卡后的关系面板断言）全部通过，与本次证书改动无关。
   该脚本 owner 需要补一步「新账号先关掉 onboarding」。
2. `shots/couple-certificate/03-panel-entry-desktop-light.png` 右侧被 AI 宠物全局浮层遮住一部分，属既有 AI 宠物层，
   与证书功能无关。
3. 证书内「颁发于」取**绑定日**（这是这段关系被认证的日期，不会随保存时间变化），下载文件名里的日期取**保存当天**；
   两者语义不同，按此保留。

## 八、已知限制 / 待拍板

1. 证书在客户端生成、不落库：换设备 / 换账号看不到「历史证书」，只在打开时按当前关系实时生成（编号稳定）；
2. 图片消息本身可以被转发（沿用现有图片消息能力），「默认不公开」指的是没有公开入口、默认只发给伴侣；
3. 未做「把证书设为聊天背景 / 头像挂件 / 桌面小组件」；
4. 未做公开分享链接 / 二维码（如以后要做，需要新接口 + 可见性开关 + 服务端存储，属于下一版范围）；
5. 兄弟 / 闺蜜 / 家人 / 自建关系暂无对应「关系证书」，如需要可复用同一套 Canvas 模板另开需求。
