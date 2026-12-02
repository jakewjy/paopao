# 一次性恢复码 · 实现说明

状态：**已实现（2026-11-26）**。

## 0. 为什么加这条通道

2026-11-11 上线「密保问题」后，注册时只是 toast 提示去设置，没有强制。
结果是**老账号批量卡在「忘记密码」页**：生产库 `.data/paopao.db` 里 57 个账号、
21 个已设密码、**0 个设过密保**。公网用户点「忘记密码」只有两条路：

- 密保问题：老账号没有 → 400「还没有设置密保问题」；
- 演示验证码：`/api/auth/reset` 只对服务器本机回环地址开放 → 公网一律 403。

两条都走不通，只能等管理员在「审核中心 → 用户管理」里重置临时密码，
用户拿到的密码不是自己选的，管理员还要人工转发。这是产品缺口，不是单人故障。

修复选了 [FORGOT_PASSWORD_SPEC.md](FORGOT_PASSWORD_SPEC.md) 第 3.4 节里
「一次性恢复码（管理员发）」这条：安全性高、实现成本低，而且不需要短信 / 邮件服务。
恢复码由管理员在审核中心生成，**只显示一次**，用户在自己页面上换成新密码；
管理员始终不知道用户最终密码。

同时修掉两个界面 bug：

1. 公网页面仍然展示「演示验证码」通道，点进去必然 403，白白浪费一次尝试；
2. 密保缺失时的提示是「联系站点管理员在后台重置」「去设置里补密保」——
   用户已经登录不进去，看不到设置页；后台重置的说法也和「审核中心用户管理」不一致。

## 1. 规则

| 项目 | 规则 |
|---|---|
| 字符集 | `23456789ABCDEFGHJKMNPQRSTUVWXYZ`（去掉 0/O/1/I/L 等易混字符） |
| 长度 | 10 位，展示为 `XXXXX-XXXXX` |
| 有效期 | 自生成起 24 小时 |
| 同时有效 | 每个账号只有 1 个：生成新码会把旧码作废 |
| 一次性 | 重置成功立即标记已使用，重放返回 401 |
| 存储 | 只存 scrypt 加盐哈希（和登录密码同一套实现），明文只出现在生成接口的响应里 |
| 限流 | 提交 5 次 / 10 分钟 / 手机号；同一 IP 30 次 / 10 分钟 |
| 成功后 | 写新密码、作废该账号其他未使用的恢复码、清空登录失败计数、`session_epoch + 1`（旧 token 立即失效）、直接返回登录 token |
| 不适用 | AI 助手账号；管理员账号（仍走 `scripts/create-admin.mjs`）；被封禁账号（403 + 封禁原因） |

## 2. 数据模型

```sql
CREATE TABLE IF NOT EXISTS password_recovery_codes (
  id TEXT PRIMARY KEY,             -- rc_<uuid>
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,         -- scrypt$N$r$p$salt$hash
  created_by TEXT,                 -- 生成这条码的管理员 user id（脚本生成时可为 NULL）
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,                 -- 已被使用的时间
  revoked_at INTEGER,              -- 被新码顶掉 / 主动作废的时间
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recovery_codes_user
  ON password_recovery_codes(user_id, created_at DESC);
```

只保留历史，不清理：量很小，审计时需要知道谁什么时候生成 / 使用过。

任何一次改密（本机演示验证码重置、密保重置、设置页改密、管理员临时密码重置）都会把该账号
未使用的恢复码一起作废，避免管理员/用户以为已经失效的旧码还留在库里。

## 3. 服务端

代码位置：

- `server/src/db.ts`：建表 SQL；
- `server/src/recoveryCodes.ts`（新）：字符集、生成、归一化、哈希、签发、核销；
- `server/src/http.ts`：
  - `POST /api/auth/recovery/reset`（公开，放在统一 Bearer 鉴权之前）
  - `POST /api/admin/users/:id/recovery-code`（`requireAdmin`）

### 3.1 生成恢复码（管理员）

```http
POST /api/admin/users/:id/recovery-code
Authorization: Bearer <管理员 token>
Content-Type: application/json

{}
```

成功 `200`：

```json
{
  "user": { "id": "u_…", "name": "策哥", "phone": "135****0525", "...": "AdminUser" },
  "code": "ABCDE-FGHJK",
  "expiresAt": 1795742239342
}
```

- 管理员账号返回 `403 管理员账号请用服务器脚本重置密码`；
- 用户不存在返回 `404 用户不存在`；
- 生成时把该账号所有未使用的旧码标 `revoked_at`；
- 控制台审计：`[admin] <adminId> 给 <targetId>（135****0525）生成了恢复码（24 小时）`。

### 3.2 用恢复码重置（公网）

```http
POST /api/auth/recovery/reset
Content-Type: application/json

{ "phone": "13552780525", "code": "ABCDE-FGHJK", "password": "new-pass-123" }
```

成功 `200`：`{ token, user }`，等同一次登录。

失败：

| 场景 | 状态 | 提示 |
|---|---|---|
| 手机号格式不对 | 400 | 请输入正确的手机号 |
| 新密码不合规 | 400 | 第一条不合规原因 |
| 手机号未注册 | 404 | 这个手机号还没有注册，请先注册 |
| AI 助手账号 | 403 | AI 助手账号不能重置密码 |
| 被封禁 | 403 | 封禁原因（和管理员封禁文案一致） |
| 恢复码错误 / 过期 / 已使用 / 被顶掉 | 401 | 恢复码不正确或已过期，请向管理员重新获取 |
| 10 分钟内第 6 次 | 429 | 恢复码验证太频繁，请 10 分钟后再试 |

实现顺序：读 body → 手机号格式 → 按手机号限流 → IP 限流 → 密码规则 →
账号存在 → AI / 封禁 → 校验并核销恢复码 → 写密码 / 清失败计数 / `session_epoch + 1`。
错误答案也占限流额度。

## 4. 客户端

### 4.1 忘记密码页

「密保问题 / 恢复码 / 演示验证码」三段：

- **密保问题**（默认）：原有逻辑；
- **恢复码**（新增）：一个恢复码输入框 + 新密码 / 确认新密码 +「重置并进入」；
  提示「向站点管理员（群主）要一个一次性恢复码，24 小时内有效，只能用一次」；
  本地先校验格式：去掉空格和连字符后必须是 10 位字符，否则不发请求；
- **演示验证码**：只在服务器本机页面（`127.0.0.1` / `localhost` / `::1`）显示；
  公网页面不再渲染这个 tab，避免用户点了必然 403。

密保查询返回「没有设置」时，除了提示，还给一个「改用恢复码」按钮直接切过去；
文案改为「老账号常见：还没有密保问题。找管理员要一次性恢复码，或登录后到设置里补一套」。

### 4.2 审核中心 → 用户管理

每个普通用户的操作区新增「生成恢复码」按钮：

- 确认弹窗说明「旧码作废；只显示一次；24 小时有效」；
- 生成后显示恢复码卡片：大号 `XXXXX-XXXXX`、复制按钮、到期时间、
  「只显示这一次，请把恢复码发给对方；对方在登录页『忘记密码 → 恢复码』里输入」；
- 关闭卡片后无法再看到这个码，只能重新生成（旧码同时作废）。

### 4.3 设置页

「密保问题」未设置时文案从「忘记密码只能靠验证码或管理员」改为
「未设置 · 忘记密码时可向管理员要一次性恢复码」；登录密码区域补一句
「忘记当前密码：先在『密保问题』里设一套，或退出后用管理员发的恢复码重置」。

## 5. 测试

服务端（`server/test/api.test.ts`，2026-11-26 实测 **72 / 72**）：

- 老账号（没有密保）先确认密保查询为空、密保重置 400；
- 普通用户调生成接口 403；管理员生成 200，格式 `XXXXX-XXXXX`；
- 带 `cf-connecting-ip` 的公网请求可以重置；
- 错误恢复码 401、弱密码 400、未注册手机号 404；
- 正确恢复码 200，返回 token；旧 token 401、旧密码 401、新密码 200；
- 同一个码再用一次 401；重新生成后旧码 401；管理员临时密码重置后旧恢复码 401；
- 管理员账号生成恢复码 403；
- 管理员临时密码重置后，之前发出去的恢复码 401（任何改密都会作废未使用的码）；
- 连续 6 次错误恢复码：前 5 次 401、第 6 次 429。

浏览器（`scripts/test-recovery-code.mjs`，独立数据库，2026-11-26 实测 **27 / 27 项断言通过**）：

```bash
PORT=8919 DB_PATH="$PWD/.data/recovery-code-test.db" node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" PAOPAO_BASE=http://127.0.0.1:8919 \
  node scripts/test-recovery-code.mjs
```

覆盖：注册账号 → 退出 → 忘记密码页有「恢复码」tab 且公网不显示「演示验证码」→
密保缺失提示里有「改用恢复码」→ 管理员生成恢复码（API / 后台 UI）→
用户输入恢复码 + 新密码 → 直接进入应用 → 新密码可登录、旧密码失效、旧 token 失效 →
重放旧码 401 → 第 6 次限流 429；页面无 JS 异常。截图见
`shots/recovery-code-public-no-security.png`、`shots/recovery-code-public-filled.png`、
`shots/recovery-code-admin-issued.png`、`shots/recovery-code-mobile-390.png`。

## 6. 还没做

- 真实短信 / 邮件通道，接入后可以把恢复码作为纯兜底；
- 恢复码的使用位置 / 设备审计（目前只有控制台日志）；
- 让用户自己生成恢复码（目前必须管理员发，避免弱身份自证）；
- 批量给存量无密保账号发一次性恢复码的运营脚本（需要线下确认身份，暂不自动化）。
