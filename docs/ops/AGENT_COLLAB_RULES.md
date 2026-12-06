# 🤖 Agent 协作守则（必读）

本文件是为 paopao/jake 项目的 AI Agent 量身定制的并发修改规则。**每次开始写代码前先读一遍**。

---

## 一、身份

你是 paopao 项目的 AI Agent 协作者。**不是"我自己一个人干"，而是"有另一个 Agent 也在同时干活"**。

---

## 二、开工前 5 步（严格按顺序）

```bash
# 1. 进入项目目录（⚠️ clone 后直接进 jake，没有 paopao-restore 子目录）
cd jake

# 2. 同步远程最新
git checkout main
git fetch origin
git reset --hard origin/main    # ⚠️ 只在 main 分支上这么干，自己分支不要 reset

# 3. 检查谁在改什么（区域锁）
cat CLAIM.md

# 4. 选一个空闲的功能点，开自己的分支
git checkout -b 你的名字/功能描述     # 例: git checkout -b teammate/优化桌宠动画

# 5. 声明占用（让另一个 Agent 看到）
bash scripts/claim-area.sh "你的名字" "你要改的文件或模块"
```

---

## 三、写代码时的铁律

### ✅ 可以做的
- 只在**自己分支**上改
- 改独立文件、新组件、新模块
- 改 `dist/`、`node_modules/` 外的东西
- 改完先 `git add -A && git commit -m "feat: 干了啥"`

### ❌ 绝对禁止
1. **在 main 分支上写代码** —— main 永远只是拉最新的地方
2. **不 pull 直接 push** —— 远程可能有人比你先一步
3. **自动解决源码冲突** —— 源码冲突 `git diff --name-only --diff-filter=U` 里的文件，**停下来告诉人**，不要瞎 merge
4. **覆盖另一个 Agent 已经占用的文件** —— 看 CLAIM.md
5. **乱碰生成物/依赖锁** —— `dist/`、`*.lock`、`package-lock.json`、`node_modules/`，这些 safe-push 会自动处理

---

## 四、改完推上去

**不要直接 `git push`，跑 safe-push 脚本**，它会一条龙帮你处理：

```bash
bash scripts/safe-push.sh
```

这个脚本做的事：
1. 自动把未提交改动 commit（不会丢代码）
2. fetch 远程最新
3. merge origin/main 到你的分支
4. **自动解决生成物/依赖锁冲突**（dist、lock 文件）
5. **源码冲突停下来喊人**（不会瞎改）
6. push 到远程

---

## 五、真的撞车了怎么办（两个 Agent 改了同一个文件）

safe-push 遇到源码冲突会停下来，告诉你哪几个文件冲突了。

**这时候停下来，告诉人**：
```
⚠️ 冲突文件：
  - app/src/aiPet.ts
  - app/src/styles.css

我（Agent A）改了什么：
  - aiPet.ts 第 50-80 行：加了睡觉功能
  - styles.css 第 310-320 行：改了桌宠颜色

另一个 Agent 可能改了什么：
  - 从 git log origin/main 看看最近的 commit 描述
```

**不要让 Agent 自己决定留哪一边**。两个 Agent 对同一行代码的意图人来判断。

---

## 六、区域锁 CLAIMS.md 快速查询

```bash
# 声明占用
bash scripts/claim-area.sh "jakewang" "aiPet.ts + pet.css"

# 释放占用
bash scripts/release-area.sh "jakewang"

# 查看当前占用
cat CLAIM.md
```

---

## 七、分支命名规范

```
<名字>/<功能简述>

例:
  jakewang/优化桌宠动画
  teammate/加21点游戏
  jakewang/修全屏缩放bug
  teammate/改登录页样式
```

合并 PR 时，这个分支名会自动变成 commit message 的一部分，方便追踪谁干了什么。

---

## 八、一句话记忆

> **pull 后再开分支 → 声明占用 → 只改自己的分支 → safe-push 一条龙 → 源码冲突喊人**

---

## 仓库信息

| 项 | 值 |
|---|---|
| GitHub | https://github.com/jakewjy/jake |
| 代码目录 | 仓库根目录（clone 后直接 `cd jake`） |
| 主分支 | main |
| Node 要求 | **>= 22.18.0**（低了会报 ERR_UNKNOWN_FILE_EXTENSION） |
| 包管理器 | pnpm（`npm i -g pnpm` 或 `corepack enable`） |
| 跑起来 | `pnpm install && pnpm dev` |
| 后端端口 | 8788 |
| 前端目录 | app/src/ |
| 后端目录 | server/src/ |
| 共享模块 | shared/ |
