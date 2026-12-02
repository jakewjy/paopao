# 多账号切换 · 实现说明

状态：**已实现（2026-11-11）**
验证：构建 + `tsc -p app` / `tsc -p server` 0 错误；服务端回归 283/283 通过；`scripts/test-account-switch.mjs` Playwright E2E（独立 18974 服务 + 全新库）全绿；另有 Lead 冒烟 29 项与独立回归报告 `dsh-scratchpad/account-switch-regression.md`。

相关：[DESKTOP.md](DESKTOP.md)（桌面版「新建聊天窗口（切换账号）」）、[SECURITY.md](SECURITY.md)（token 与改密失效）、
[LOGIN_PERFORMANCE.md](LOGIN_PERFORMANCE.md)（登录页拆包与首屏关键 CSS）。

## 1. 目标

- 登录过的账号会留在本机「最近登录」列表里：登录页和设置页都能看到头像、昵称、手机号，点一下就能切过去，不用重新输密码。
- 登录页最上方新增「最近登录」：有登录状态的账号点一下直接进入；登录状态过期 / 已退出的账号点一下会把手机号填好、光标放在密码框，补一次密码就行。
- 「账号与设置」新增「切换账号」：不退出登录就能切到本机另一个账号；「添加账号」去登录页再登一个；最多记住 6 个，超了替换最久没用的那个。
- 切换后界面完全换成新账号的数据（会话、未读、朋友圈、通话、通知角标都是新账号的），旧账号的数据不会串号。
- 「退出登录」保留：退出后账号还留在最近登录里，但本机不再保存它的登录状态，下次要输密码；「注销账号」会把账号从列表里彻底删掉。
- 安全边界：切换不输密码是本机便利功能，和浏览器「记住登录」同级；token 30 天有效，公共电脑上请退出登录并移除账号。

## 2. 数据（本机 localStorage）

`paopao_accounts`（版本化 JSON，最多 6 个账号）：

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "u_xxx",
      "phone": "13800000001",
      "name": "林一",
      "avatarColor": "#C2185B",
      "avatarUrl": "/api/avatars/u_xxx?v=...",
      "token": "会话 token，或 null（需要重新登录）",
      "savedAt": 1794400000000,
      "lastUsedAt": 1794400000000
    }
  ]
}
```

- `token === null` 表示本机不保存这个账号的登录状态（退出登录 / token 失效），UI 标「需密码」。
- 活跃账号 = `token` 等于 `localStorage.paopao_token` 的那条；登录页只在没有活跃 token 时出现，所以列表里不会出现「当前」。
- 上限 `MAX_ACCOUNTS = 6`：登录新账号超限时，删掉 `lastUsedAt` 最旧且不是当前账号的一条（连 token 一起删）。
- 所有读写 `try/catch` 兜底：隐私模式 / 配额满时退化成「不记忆账号」，绝不阻塞登录。
- 主题、气泡、聊天背景、通知偏好是设备级偏好，不随账号切换（这一点和现有本机偏好设计一致）。

## 3. 行为

| 操作 | 入口 | 效果 |
|---|---|---|
| 登录成功（密码 / 验证码 / 注册 / 重置密码） | 登录页 | upsert 账号 + 本次 token，`lastUsedAt = now` |
| 应用启动 bootstrap 成功 | App | 用服务端最新资料（昵称 / 头像）刷新列表中自己；老版本用户升级后当前账号自动出现在列表里 |
| 切换账号 | 登录页卡片 / 设置弹窗 | 用保存的 token 带 Bearer 请求 `GET /api/me` 校验：有效 → 写回活跃 token，Root 以 token 为 key 重挂载 App；401 → 清该账号 token，去登录页预填手机号；网络错误 → 保持当前账号，提示重试 |
| 添加账号 | 切换弹窗 | 当前账号 token 保留在列表里；清掉活跃 token → 登录页（提示「已保留当前账号」） |
| 退出登录 | 设置弹窗 | 当前账号 token 置空（下次要密码）但保留资料；清活跃 token → 登录页 |
| 注销账号 | 设置弹窗 | 从最近登录列表移除该账号 + 清活跃 token → 登录页 |
| 移除账号 | 切换弹窗 / 列表行 | 二次确认后从本机列表删除（只删本机记录，不删服务端账号） |
| 保存的 token 过期 | 任意入口 | 视为「需密码」：卡片状态更新，去登录页预填手机号并聚焦密码框 |
| 同浏览器多标签 | 任一标签切换 / 退出 | 其它标签监听 `storage` 的 `paopao_token` 变化，跟随切换（Root 重挂载 App），不会出现两个账号共用一个 token |
| 同一账号再次登录（换 token） | 登录页 | 覆盖该账号条的 token，不新增重复行 |

## 4. 界面与选择器

### 4.1 登录页（`app/src/components/AuthScreen.tsx`）

- 位置：`mode === "login"` 时在 auth-card 最上方（登录 / 注册 tabs 之上）新增「最近登录」区块；`mode === "register" | "reset"` 不显示。
- 视觉复用登录页已有的演示账号样式（`.demo-block` / `.demo-title` / `.demo-list` / `.demo-account` / `.demo-avatar` / `.demo-meta` / `.demo-label`），**不新增首屏 CSS**，不需要重新生成 `critical-login.css`。
- 结构契约：
  - 区块根：`data-testid="recent-accounts"`；
  - 每行：`<button class="demo-account" data-testid="recent-account" data-account-id="<id>" data-state="ready|needs-login">`；
  - 右侧 `.demo-label`：ready =「一键进入」，needs-login =「需密码」；
  - 有 pending 登录请求时在区块下方显示提示条：`data-testid="recent-hint"`（例：「已退出当前账号，登录另一个账号后可一键切回」/「这个账号需要输入密码登录」）。
- 点击 ready 行 → 校验 token：成功直接进入应用；过期 → 该行变 needs-login，手机号预填、切到密码登录、密码框聚焦，并显示过期提示。
- 点击 needs-login 行 → 手机号预填、切到密码登录、密码框聚焦，显示「请输入这个账号的密码」。
- 空列表（新设备第一次打开）→ 整个区块不渲染，登录页其余布局与行为不变。
- 登录页不提供删除账号入口（避免退出状态下误删）；删除在设置弹窗里做。
- 手机号输入框仍是 `input[name=tel]`、密码框仍是 `input[name=password]`、提交按钮仍是 `.auth-submit`（E2E 兼容）。

### 4.2 设置页（`app/src/components/SettingsModal.tsx`）

- 在最后的分组之后、`.settings-actions` 之前新增一组「切换账号」：
  - 行：`Icon users` +「切换账号」+ 副标题「本机已记住 N 个账号 · 点一下换人，不用重新输密码」+ 按钮「切换」；
  - 按钮：`data-testid="settings-switch-account"`；点击打开切换弹窗（不关闭设置页，弹窗叠在设置页上）。
- 退出登录按钮加 `data-testid="settings-logout"`；底部脚注补一句：退出登录后账号仍会留在最近登录里，但下次要重新输密码；公共电脑请退出后到「切换账号」里移除。

### 4.3 切换账号弹窗（新组件 `app/src/components/AccountSwitchModal.tsx`）

- 用现有 `Modal` 组件，宽 `sm`，标题「切换账号」，副标题「本机最多记住 6 个账号。切换后会话和未读都是新账号的。」
- 根节点 `data-testid="account-switch-modal"`。
- 每行：头像（`Avatar`）+ 名字 + 手机号 + 状态 +（非当前行的）「移除」。
  - 行：`data-testid="account-row"`、`data-account-id`、`data-state="current|ready|needs-login"`；
  - 当前行：`disabled`，右侧 `.account-current` 徽标「当前」；
  - ready 行：右侧「一键进入」小字；
  - needs-login 行：右侧「需密码」小字，点击 → 登录页预填手机号；
  - 移除按钮：`data-testid="account-remove"`，`window.confirm("从本机移除「name」的登录记录？不会注销账号")` 后删除；当前行不显示移除。
- 底部：`data-testid="account-add"`「添加账号」（保留当前账号 token → 登录页）+「关闭」。
- 错误提示：`data-testid="account-error"`；操作中 busy 行显示「切换中…」。
- 顶部或底部固定一条安全提示：切换不输密码是这台设备的便利功能；公共电脑请先退出登录并移除账号。

### 4.4 入口发现

- 设置页「切换账号」（4.2）；
- ⌘K 搜索面板「功能」新增「切换账号」项（`App.tsx` 的 `paletteActions`，`keywords: ["切换账号","多账号","账号","换账号"]`，`run: () => setModal("accountSwitch")`）；
- 登录页「最近登录」（4.1）。

## 5. 技术实现

- **新模块 `app/src/accounts.ts`**（唯一读写下表的地方，其余组件只调函数）：
  - `listAccounts(): SavedAccount[]`、`listActiveAccounts()`；
  - `rememberAuth({ token, user })`（登录成功后调用）；
  - `rememberCurrentSession(user)`（bootstrap 成功后调用，保留/刷新当前 token 并同步资料）；
  - `refreshAccountProfile(user)`（改昵称 / 头像后更新列表资料）；
  - `activateSavedAccount(id): Promise<"ok" | "expired" | "needs-login" | "missing">`（校验 token + 写活跃 token + 广播）；
  - `signOutAccount(id)`（退出登录：token 置空）；
  - `forgetAccount(id)`（注销 / 移除：删除整条）；
  - `setPendingLogin(request)` / `takePendingLogin()`（去登录页时的手机号与提示，内存传递，登录页消费一次）；
  - `announceSessionChanged()` / `SESSION_CHANGED` 事件名，`ACCOUNTS_STORAGE_KEY`、`MAX_ACCOUNTS`。
- **`app/src/api.ts`**：导出 `TOKEN_STORAGE_KEY`；新增 `fetchUserWithToken(token)`（`GET /api/me` + `Authorization: Bearer <token>`，401 抛 `ApiError(401)`，**不清理当前活跃 token**，带超时与网络错误文案）。
- **`app/src/Root.tsx`**：改为会话状态的唯一拥有者——
  - `<AppLoader key={token ?? "anon"} />`：token 变化时重新挂载 App，所有状态重新 bootstrap，天然不会串号（不整页刷新）；
  - 监听 `SESSION_CHANGED` 自定义事件 + `window.storage` 事件（`TOKEN_STORAGE_KEY`）→ `setToken(api.getToken())`；
  - 登录页需要的最近账号数据由 AuthScreen 自己从 `accounts.ts` 读，不需要新增 props。
- **`app/src/App.tsx`**：
  - `ModalName` 增加 `"accountSwitch"`，渲染 `<AccountSwitchModal>`；
  - `paletteActions` 增加切换账号；
  - `logout()`：先 `signOutAccount(me?.id)` 再 `api.clearToken()`，最后 `announceSessionChanged()`；
  - 删除账号成功：先 `forgetAccount(me.id)` 再 logout（新回调传给 SettingsModal 的 `onDeleted`）；
  - `applyBootstrap`：`rememberCurrentSession(data.me)`（顺带刷新资料）；
  - App 内部登录 / 注册 / 重置密码成功处：`rememberAuth(...)`（App 内登录页只在 bootstrap 401 等边缘路径出现，但保持一致）。
- **`app/src/components/SettingsModal.tsx`**：加 `onOpenAccountSwitch` prop、切换账号行、退出登录 testid 与脚注文案。
- **`app/src/components/AuthScreen.tsx`**：最近登录区块（自包含：直接读 store、自己处理切换 / 过期 / 预填 / 聚焦、消费 pending 登录请求）。
- **样式**：新增 `app/src/accountSwitch.css`（只服务切换弹窗行/徽标/移除按钮），在 `main.tsx` 主题层之后引入；登录页复用现有 `.demo-*`，不改 `critical-login.css`。
- **无服务端接口改动**：切换只复用现有 `GET /api/me` Bearer 校验；不发新接口、不新增表、不改 token 格式。

## 6. 边界与安全

- token 仍只存本机 localStorage（与现状单 token 相同）；不新增任何服务端可枚举的「账号列表」接口。
- 「退出登录」只删本机 token，不撤销服务端 token（与现状一致）；真正吊销靠改密 / 重置密码（`session_epoch + 1`，服务端已实现）。
- 保存的 token 被服务端作废（改密、管理员重置、账号注销）→ 切换时 401，条目标「需密码」，不会进错账号。
- localStorage 损坏 / 不可用 / 配额满：列表为空或功能降级为单账号，登录本身不受影响。
- 切换中网络失败：保持当前账号不切换，弹窗内提示「网络失败，请重试」。
- 同账号换 token 再次登录：覆盖旧 token，不产生重复条目。
- Electron 桌面版：每个窗口独立浏览器会话分区（`persist:paopao-guest-N`），最近登录列表按窗口独立；桌面菜单「文件 → 新建聊天窗口（切换账号）」行为不变。

## 7. 不做的事

- 不做服务端「登录设备列表 / 远程下线 / 会话管理」接口；
- 不做切换二次验证（密码、Touch ID）——需要的话作为后续独立需求；
- 不改桌面版「新建聊天窗口」与多窗口 session 分区策略；
- 不做「记住密码」自动登录，不保存明文密码；
- 不迁移 / 不支持超过 6 个账号。

## 8. 验收标准（`scripts/test-account-switch.mjs`）

独立服务（默认端口 18974）+ 全新 SQLite 库 + 独立构建目录（`BUILD_OUT=.cache/account-e2e-dist`），不改用户正在用的 `.data/` 与 `dist/`；全程 0 条 pageerror / console error（忽略 favicon）。

| # | 用例 | 断言 |
|---|---|---|
| 1 | 全新设备打开登录页 | 没有 `recent-accounts` 区块；原有登录表单 / 演示账号可用 |
| 2 | 林一登录成功后打开设置 | 设置页有 `settings-switch-account`；打开弹窗：1 行，林一为 current |
| 3 | 添加账号 → 登录页 | `recent-accounts` 显示林一（`data-state="ready"`），点它一键回到林一（没有密码输入步骤） |
| 4 | 再登录苏晚 | 设置弹窗 2 行：苏晚 current、林一 ready；点林一 → 应用重挂载，`/api/me` = 林一，会话/未读属于林一 |
| 5 | 刷新页面 | 仍停在林一（token 持久化），弹窗仍 2 行 |
| 6 | 退出登录 | 登录页：林一 needs-login、苏晚 ready；点苏晚直接进入；林一 → 手机号预填、密码框聚焦、提示需密码 |
| 7 | token 过期模拟 | 把某账号 localStorage token 改成坏值，点卡片 → 该行变 needs-login，出现过期提示，手机号预填，不进入应用 |
| 8 | 移除账号 | 弹窗移除苏晚（confirm）→ 行消失；刷新后仍消失；localStorage 里只剩林一 |
| 9 | 退出登录后登录页预填 | 点 needs-login 账号后 `input[name=tel]` 值 = 该账号手机号，`input[name=password]` 有焦点 |
| 10 | 上限 6 个 | 依次登录 7 个账号，列表长度 ≤ 6，当前账号一定在，最久未用的被替换 |
| 11 | 注销账号 | 注销当前账号 → 登录页最近登录里不再出现该账号 |
| 12 | 同浏览器双标签 | 两个标签同账号；A 切到另一个账号后，B 跟随切换（`/api/me` 一致），不出现串号 |
| 13 | 手机 390×844 | 最近登录区块可见、一键进入可用、无横向溢出 |
| 14 | ⌘K 搜索「切换账号」 | 功能入口命中并打开切换弹窗 |

## 9. 验证记录（2026-11-11）

| 项 | 结果 |
|---|---|
| 构建 | `node scripts/build.mjs` 通过；E2E 使用独立 `BUILD_OUT=.cache/account-e2e-dist`（两轮 build id `mwbuptwu-huaqdv`，Lead 复跑 build id `mwbuva9h-rhx16m`） |
| 类型检查 | `tsc -p app/tsconfig.json --noEmit`、`tsc -p server/tsconfig.json --noEmit` 均 0 错误 |
| 服务端回归 | `node --test server/test/*.test.ts` **283 / 283 通过**（首次）；最终复跑 **299 / 299 通过 / 0 失败**（期间并行会话补充了 push / call 测试，无服务端接口改动，纯回归） |
| E2E | `scripts/test-account-switch.mjs` **99 / 99 项通过，连跑三轮全绿**（成员 2 轮 + Lead 最终 1 轮）；0 条 pageerror / console error；20 张截图 `shots/account-switch-01…20.png`；报告见 `dsh-scratchpad/account-switch-verify.md`，最终日志 `.cache/account-e2e-logs/lead-final.log` |
| Lead 冒烟 | 本地 29 项主链路（登录 → 添加账号 → 一键切回 → 退出登录 → 需密码预填聚焦 → 移除 → 坏 token 过期 → 手机 390 布局）全过；线上 8787 冒烟 6 项全过（登录 / 弹窗「当前」/ 添加账号 / 最近登录一键切回 / 退出后「需密码」/ 0 报错） |
| 独立回归 | `dsh-scratchpad/account-switch-regression.md`：**通过 150 项检查 + 安装脚本全绿，与本次改动相关的失败 0 项**。忘记密码 17/17、改密 11/11、密保问题 15/15、键盘 63/63、安装入口全绿、补充回归 34/34、桌面侧栏探针 10/10；唯一红的 `test-mobile-nav` 桌面 2 条（快捷栏高度 / 会话列表高度）已定位为「脚本预期过期」——快捷栏已按 `RESTRAINED_NATIVE_SPEC.md` 改成竖排（`native.css` 16:07，早于本次改动），与多账号切换无关。深色 / 毛玻璃 / 极夜主题下最近登录区块与切换弹窗对比度 3.84–16.08:1、手机 390×844 无横向溢出 |
| 线上发布 | 8787 线上先是 `mwbute8r-07t0gb`（16:25 并行部署包含本功能），最终为 `mwbv36pz-ncrv6m`（16:33 部署本次最终构建）；提醒中心公告 **v0.9.23「多账号切换：登录过的账号一键切」** 已发布（audience=all，4 条 items，管理员接口复核存在）；两次构建均用 Playwright 线上冒烟 6/6 通过 |

已知非阻塞观察（均不影响契约）：

1. 「坏 token」用例会触发 `GET /api/me` 401，Chrome 在网络层记一条 `Failed to load resource … 401` 的 console 日志；这是用例的预期行为，应用自身 pageerror / console.error 仍为 0。
2. 「退出登录」不弹 `recent-hint` 提示条（只在「添加账号 / 切到需密码账号 / 登录状态过期」时提示），与 §5 实现一致。
3. 切换弹窗副标题实现文案比 §4.3 多了「登录过的 / 朋友圈」两个词，语义一致（E2E 按语义断言）。
