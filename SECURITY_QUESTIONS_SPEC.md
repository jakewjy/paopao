# 密保问题 · 实现说明

状态：**已实现（2026-11-11）**。忘记密码页新增「密保问题」通道：输入手机号、答对自己设的那套题，
就能换一个新密码并直接登录。演示验证码（`123456`）那条通道保留，仍然只对服务器本机开放。
2026-11-26 补充：没有密保问题的老账号走「一次性恢复码」通道（管理员在审核中心生成），
见 [RECOVERY_CODE_SPEC.md](RECOVERY_CODE_SPEC.md)；密保问题不再是公网找回的唯一入口。

产品规则（服务端强制，前端只是提前拦一次）：

- 每位用户一套自己的问题；
- **用户自己出题**：至少 1 道；
- **用系统预设题**：至少 3 道；
- 两种模式二选一，最多 5 道。

代码位置：服务端 `server/src/securityQuestions.ts`（题库、校验、归一化、哈希、验证）、
`server/src/http.ts`（`/api/auth/security/questions`、`/api/auth/security/reset`、
`/api/security-questions`）、`server/src/db.ts`（`user_security_questions` 表）；
客户端 `app/src/components/AuthScreen.tsx`（忘记密码的密保 / 恢复码两条公网通道）、
`app/src/components/SettingsModal.tsx`（设置 / 修改）、`app/src/api.ts`；
测试 `server/test/api.test.ts`、`scripts/test-security-questions.mjs`（Playwright）。

## 1. 目标

- 公网用户忘记密码时能自己找回，不用等管理员；
- 验证用的是**这个人自己设的题**，不是所有人共用一套；
- 答案不落明文，接口任何响应都不回传答案；
- 密保是弱凭据，所以限流、锁定、审计一个都不能少。

## 2. 数据模型

```sql
CREATE TABLE user_security_questions (
  id TEXT PRIMARY KEY,             -- sq_<uuid>
  user_id TEXT NOT NULL,
  position INTEGER NOT NULL,       -- 展示顺序，从 0 开始
  source TEXT NOT NULL,            -- 'preset' | 'custom'
  preset_id TEXT,                  -- 预设题在题库里的 id；自定义题为 NULL
  prompt TEXT NOT NULL,            -- 题干快照（自定义题就是用户写的那句）
  answer_hash TEXT NOT NULL,       -- scrypt$N$r$p$salt$hash（盐编码在串里）
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX idx_security_user_position
  ON user_security_questions(user_id, position);
```

- 保存是**覆盖式**：先删这个用户的旧行，再写入新的一套，同一个事务；
- 删账号时外键级联清理，不留孤儿答案；
- 预设题库在 `securityQuestions.ts` 里，共 8 道：

  | id | 题干 |
  |---|---|
  | `birth_city` | 你出生的城市是哪里？ |
  | `first_school` | 你的第一所学校叫什么名字？ |
  | `first_teacher` | 你小学班主任姓什么？ |
  | `childhood_street` | 你小时候住的那条街叫什么？ |
  | `first_pet` | 你养的第一只宠物叫什么名字？ |
  | `childhood_food` | 你小时候最爱吃的一道菜是什么？ |
  | `first_job` | 你的第一份工作是什么？ |
  | `first_trip` | 你第一次独自出远门去的城市是哪里？ |

## 3. 校验规则

| 模式 | 题数 | 题干 | 答案 |
|---|---|---|---|
| 自定义（`custom`） | 1–5 | 必填，2–40 字，不能重复，不能含「密码 / password」 | 1–64 字，归一化后不能为空 |
| 预设（`preset`） | 3–5 | 从题库按 `presetId` 选，不能重复；题干以服务端题库为准 | 同上 |

其余约束：

- 答案在**哈希之前**先归一化：`NFKC`（全角转半角）→ 小写 → 去掉所有空白、标点、符号；
  比较时对用户新输入做同样处理，所以「 杭州。」和「杭州」算同一个答案；
- 保存用 `hashPasswordAsync`（scrypt，随机盐），和登录密码同一套实现；
- 题数不够、题目重复、答案为空、题干太短等一律 400，并把原因说清楚。

## 4. 接口

### 4.1 公开：按手机号取题干

```http
GET /api/auth/security/questions?phone=13900000001
```

```json
{
  "mode": "preset",
  "questions": [
    { "id": "sq_…", "source": "preset", "prompt": "你出生的城市是哪里？", "presetId": "birth_city" },
    { "id": "sq_…", "source": "preset", "prompt": "你的第一所学校叫什么名字？", "presetId": "first_school" },
    { "id": "sq_…", "source": "preset", "prompt": "你养的第一只宠物叫什么名字？", "presetId": "first_pet" }
  ]
}
```

- 公网可用，按手机号限流 **30 次 / 10 分钟**；
- 手机号没注册或没设密保时返回 `{ "mode": null, "questions": [] }`，
  不区分两者，避免被拿来批量探测哪些手机号注册过；
- **绝不返回答案**：`answer`、`answer_hash` 都不会出现。

### 4.2 公开：答对全部问题后重置

```http
POST /api/auth/security/reset
Content-Type: application/json

{
  "phone": "13900000001",
  "password": "new-pass-123",
  "answers": [
    { "id": "sq_…", "answer": "杭州" },
    { "id": "sq_…", "answer": "育才小学" },
    { "id": "sq_…", "answer": "小白" }
  ]
}
```

成功返回 `{ token, user }`，等同一次登录。失败：

| 场景 | 状态 | 提示 |
|---|---|---|
| 手机号格式不对 | 400 | 请输入正确的手机号 |
| 新密码不合规 | 400 | 第一条不合规原因 |
| 手机号未注册 | 404 | 这个手机号还没有注册，请先注册 |
| 没设密保 | 400 | 这个手机号还没有设置密保问题… |
| 有题答错 / 少答 | 401 | 密保问题答案不正确，再想想当时的答案 |
| 10 分钟内第 6 次 | 429 | 密保验证太频繁，请 10 分钟后再试 |

实现顺序：读 body → 手机号格式 → 限流 → 密码规则 → 账号存在 → 校验答案 → 写密码。
所以「密码不合规」也会占一次限流额度，避免被拿来刷题。

### 4.3 登录后：读取 / 保存自己的一套

```http
GET /api/security-questions
```

```json
{
  "mode": "custom",
  "questions": [{ "id": "sq_…", "source": "custom", "prompt": "我的第一只宠物叫什么？" }],
  "presets": [{ "id": "birth_city", "prompt": "你出生的城市是哪里？" }],
  "limits": { "minCustom": 1, "minPreset": 3, "max": 5 }
}
```

```http
PUT /api/security-questions
Content-Type: application/json

{ "mode": "custom", "items": [{ "prompt": "我的第一只宠物叫什么？", "answer": "小白" }] }
```

`mode=preset` 时 `items` 用 `presetId` 而不是 `prompt`。保存成功后返回新的题干列表；
每个账号每小时最多改 10 次（`security-set:<userId>`），防止拿 scrypt 当压力测试工具。

## 5. 安全边界

密保问题本身是弱凭据（为什么弱见 [FORGOT_PASSWORD_SPEC.md](FORGOT_PASSWORD_SPEC.md) 第 3.2 节），
所以这条通道按「弱通道」来管：

- **限流**：查题干 30 次 / 10 分钟 / 手机号；提交答案 5 次 / 10 分钟 / 手机号，错误也计数；
- **不泄露细节**：答错统一提示，不说是哪道题错；查询接口对「未注册」和「没设密保」返回同样结构；
- **答案安全**：只存 scrypt 哈希，接口和日志里都没有明文；
- **改密即踢人**：重置成功后 `session_epoch + 1`，别人手里的旧 token 立即失效；
- **审计**：服务端控制台记一行「谁（手机号打码）在什么时候用什么方式重置」；
- **封禁不被绕过**：密码重置成功也登不进去——登录、HTTP、WebSocket 都会检查 `disabled_at`；
- **不影响本机通道**：演示验证码仍要求回环地址 + `Origin`/`Host` 同源，公网请求照旧 403。

需要接受的风险：知道答案的人（同学、家人）可以重置密码，这是「预设问题」这个方案自带的，
不是实现缺陷。正式上线建议叠加短信验证码或一次性恢复码，密保只做第一道。
没有设置密保的老账号 / 忘记答案的用户不要卡死：用管理员发的
[一次性恢复码](RECOVERY_CODE_SPEC.md) 完成重置，这条通道不依赖答案。

## 6. 界面

- **设置 → 密保问题**：未设置时显示「未设置 · 忘记密码只能靠验证码或管理员」；
  点「设置」展开编辑器，两种模式用分段按钮切换：
  - 预设：8 道题带复选框，勾上后出现答案输入框；
  - 自定义：每行「问题 + 答案」，可以「再加一道」（最多 5 道），多余的可以删；
  - 保存成功后显示「已保存 N 道题」，并提示旧答案立即失效；
- **忘记密码页**：顶部「密保问题 / 恢复码」（本机页面再多一个「演示验证码」），默认密保问题；
  - 填手机号 → 点「获取我的密保问题」→ 逐题回答 → 设新密码 → 「重置并进入」；
  - 没设密保时给出提示：本机可切到验证码，公网联系管理员；
  - 验证码通道的界面和说明保持原样（含「仅本机」提示）；
- **注册后**：toast 提示去「设置 → 密保问题」设一套，不强制阻断（演示账号和老账号没有密保，
  强制会让它们无法登录）；
- 深色模式、390px 手机宽度与其他设置项共用同一套栅格。

## 7. 测试

服务端（`node --test server/test/api.test.ts`）：

- `security questions: 1 custom or 3 presets, then public self-service reset`：
  自定义 0 道 400、1 道 200；预设 2 道 400、3 道 200；响应不含答案；
  公网（带 `cf-connecting-ip`）可查题干、可重置；答错/少答 401；答对 200；
  旧 token 401、旧密码 401、新密码 200；没设密保 400；未注册 404；
- `security question reset is rate limited per phone`：连续 5 次错误答案后第 6 次 429。

浏览器（`scripts/test-security-questions.mjs`，建议独立数据库）：

```bash
PORT=8918 DB_PATH="$PWD/.data/security-questions-test.db" node server/src/index.ts &
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" PAOPAO_BASE=http://127.0.0.1:8918 \
  node scripts/test-security-questions.mjs
```

覆盖：注册 → 设置里保存 1 道自定义题 → 预设模式少于 3 道被前端拦 → 退出 →
忘记密码默认密保通道 → 取回自己的题 → 答错 401 → 答对 200 并进入应用 →
新 token、旧 token 失效、旧密码失效、新密码可登录、页面无 JS 异常。

## 8. 还没做

- 注册时**强制**设置（现在只是提示 + 设置页入口；强制会影响演示账号、老账号和现有测试）；
- 修改密保问题时要求输入旧答案或登录密码（现在有登录会话就能覆盖）；
- 限流是单进程内存计数，重启清零；多进程部署要换成 Redis 或数据库计数；
- 答案相似度 / 语义匹配（例如「育才小学」和「育才」当前算不同答案）；
- 真实短信作为第二因子；恢复码通道见 [RECOVERY_CODE_SPEC.md](RECOVERY_CODE_SPEC.md)；
- 管理员查看「谁设了密保」的运营视图。
