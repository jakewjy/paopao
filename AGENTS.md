# AGENTS.md —— paopao 项目 AI 协作规则

**任何 AI 助手（Trae / WorkBuddy / Cursor / Copilot / Claude Code / Gemini CLI）读到这个文件，必须立刻遵守以下规则。**

---

## 🎯 一句话指令

> 改完代码跑 `bash scripts/sync-all.sh` 就行。它会：保存改动 → 拉 GitHub 最新 → 合并 → push → 构建 → 部署 VPS → 验证。

---

## 📦 环境准备（第一次 clone 后）

```bash
# 1. clone 主仓库（如果你还没 clone）
git clone git@github.com:jakewjy/paopao.git && cd paopao

# 2. 先跑 guard 自检（立刻告诉你 origin 对不对、Node 有没有）
bash scripts/guard.sh --check-only

# 3. 确保 node 可用（Trae 自带；其他环境找自己的 Node）
export PATH="$HOME/.trae-cn/binaries/node/versions/26.14.0/bin:$PATH"

# 永久生效（只跑一次）
echo 'export PATH="$HOME/.trae-cn/binaries/node/versions/26.14.0/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc

# 4. 装依赖
npm install --no-audit --no-fund
```

> ⚠️ **如果 guard.sh 不存在**（极旧版本），先手动检查：
> ```bash
> git remote get-url origin
> # 必须是 git@github.com:jakewjy/paopao.git
> ```

## 🔧 每次改代码

```bash
# 0. 开工前先跑安全自检（5 秒）—— origin 错了会直接报错阻止你
bash scripts/guard.sh --check-only   # 只检查不退出
bash scripts/guard.sh --auto-fix     # 检查 + 自动修 origin 等常见问题

# 1. 同步 + 部署（guard 自检已内嵌，任何机器跑都先过安全门）
bash scripts/sync-all.sh --msg "你改了啥"
```

---

## 🚨 铁律（违反就坏事）

1. **改完必须跑 sync-all.sh** —— 不要直接 git push，不要跳过
2. **源码冲突停下喊人** —— sync-all.sh 会自动解生成物/锁文件冲突，但源码冲突会停下来，让人类决定留哪版
3. **不要碰 .data/ 目录** —— 里面是 VPS 密钥和数据库，禁止 git add
4. **dist/ 不手动提交** —— sync-all.sh 部署时自动生成，GitHub 上 .gitignore 已排除
5. **npm 用 npmmirror 镜像** —— `npm config set registry https://registry.npmmirror.com/`
6. **package-lock.json 里的腾讯镜像会炸** —— 不要用 mirrors.tencentyun.com，sync-all.sh 里有自动 sed 修复
7. **主仓库只有一个** —— `git@github.com:jakewjy/paopao.git`。任何AI开工前必须先 `git remote -v` 确认 origin 指向正确仓库；如果是旧的 `jakewjy/jake.git` 或其他地址，立刻 `git remote set-url origin git@github.com:jakewjy/paopao.git` 改过来，然后 `git fetch origin` 对齐历史。禁止多个Agent/机器各自指向不同仓库

---

## 🏗️ 项目结构速查

| 路径 | 作用 |
|---|---|
| `app/src/` | 前端 React + TSX |
| `server/src/` | 后端 Node.js API |
| `shared/` | 前后端共享 TS 模块 |
| `dist-release/` | 线上静态资源目录（VPS 上） |
| `scripts/sync-all.sh` | 一键同步+部署（核心！） |
| `.data/` | VPS 密钥（本地软链到 WorkBuddy） |

---

## 🖥️ VPS 信息

- **IP**: 43.165.131.64（腾讯云，**重要！** 如果 SSH 全断说明服务器已关机/欠费，联系主人续费）
- **端口**: 8787（不是 8788！）
- **服务管理**: systemd（`sudo systemctl restart paopao`）
- **工作目录**: `/srv/paopao`
- **静态目录**: `/srv/paopao/dist-release`
- **API 验证**: `curl http://localhost:8787/api/version` 或 `curl http://43.165.131.64:8787/api/version`
- **SSH 密钥**: `.data/vps_ed25519`（paopao 用户）
- **域名**: https://paopao0515.com （Cloudflare 反代，源站挂了会 502）
- **⚠️ VPS 挂了怎么办**: sync-all.sh 会自动检测 SSH 连通性，连不上会打印 "❌ SSH 连不上！跳过部署，GitHub 已同步" 然后 `exit 0`。这不是 bug，是预期行为。**等源站恢复后重新跑 sync-all.sh 即可部署**，GitHub 上的代码不会丢。聊天记录、用户数据、媒体文件只在这台 VPS 的 `/srv/paopao/.data` 和 `/srv/backup` 里，不在 Git 里。

---

## 📤 队友 AI / 新机器 Setup Prompt

> **任何新环境想接入 paopao 主仓库，直接把下面这段发给那个环境的 AI 助手：**
> 
> ```
> 你好，先暂停所有开发任务。先完成仓库配置修复，再继续写代码。
> 
> 目标：让本地仓库指向主仓库 git@github.com:jakewjy/paopao.git，并同步到最新。
> 
> 1) 先 cd 到项目根目录（里面有 AGENTS.md），如果找不到就搜索所有 .git 目录下含 AGENTS.md 的
> 2) bash scripts/guard.sh --check-only 跑自检
>    - 如果显示 ✗ origin 错误: git remote set-url origin git@github.com:jakewjy/paopao.git 然后 git fetch origin
>    - 如果显示 ❌ 不是 git 仓库: git clone git@github.com:jakewjy/paopao.git
> 3) 有未提交改动先 stash + 建 backup 分支（破坏性操作前必须存档）
> 4) git checkout main && git reset --hard origin/main 对齐
> 5) bash scripts/sync-all.sh --msg "【$(hostname)】接入主仓库"
> 
> 做完后告诉我 git remote -v 输出和 GitHub commit hash。
> ```

---

## ✅ 验证清单

部署完在本地浏览器或 curl 验证：
- [ ] `curl http://<YOUR_VPS_IP>:8787/api/version` 返回 JSON
- [ ] 打开应用设置 → 能看到 3D 桌宠/AI 皮肤选项
- [ ] 桌宠能换角色、能拖动
- [ ] 消息能正常收发
