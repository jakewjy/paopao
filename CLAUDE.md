# 泡泡（paopao）· 服务器开发副本

这是从张弼夏的 Mac 同步到东京服务器（`ubuntu@<YOUR_SERVER_IP>`）的**开发副本**，路径 `/home/ubuntu/paopao`。
线上生产**不在这里**：`/srv/paopao`，用户 `paopao`，systemd `paopao.service`，Caddy 反代 `127.0.0.1:8787`，站点 `https://paopao0515.com`。

## 三条红线

1. **不要动 `/srv/paopao/.data/`**：线上 SQLite（`paopao.db`）、媒体、`app-secret`、`ai-enc.key` 都在那里。需要看数据就只读查询，需要改就先问。
2. **未经用户明确同意，不部署、不重启线上**：不跑 `systemctl restart/stop paopao`，不往 `/srv/paopao` 覆盖文件。改完代码先本地构建、测试，把命令给用户确认。
3. **不要把密钥写进代码或提交**：本副本没有 `.data/`，也不该有。不要从 `/srv/paopao/.env` 复制 `APP_SECRET` 过来。

## 技术栈与命令

- 前端 React 19 + esbuild，无路由库；入口 `app/src/main.tsx`
- 后端 Node 24 直跑 TypeScript（type stripping）+ `node:sqlite`；入口 `server/src/index.ts`
- 构建：`node scripts/build.mjs` → `dist/`（8 秒，很快）
- 类型检查：`NODE_OPTIONS=--max-old-space-size=1024 npm run build`（build + 前后端 tsc）
  - ⚠️ 服务器只有 1G 内存，直接 `npm run build` 会因 V8 默认 ~512MB 堆而 **OOM**。已在本机 `~/.claude/settings.json` 与 `~/.bashrc` 里设了 `NODE_OPTIONS`，但显式带上更稳。
- 单测：`node --test server/test/*.test.ts`（55 个文件）
- 本地起服务：`mkdir -p .data && PORT=8788 DB_PATH=$PWD/.data/dev.db node server/src/index.ts`
- 包管理：npm（依赖已装在 `node_modules/`，别再全量重装；需要时加 `ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`）

## 目录

| 路径 | 内容 |
|---|---|
| `app/src/` | 前端 351 个 tsx/ts/css |
| `app/public/` | 静态资源、PWA、`paopao-avatar/`（56M 3D 素材，别压） |
| `server/src/` | 后端 32 个模块 + `ai/`、`asr/`；无 migration，建表在 `db.ts` |
| `shared/` | 前后端共享类型、20+ 小游戏规则、消息/礼物/关系定义 |
| `scripts/` | 构建、`vps-*.sh` 部署、`test-*.mjs` 浏览器验收 |
| 根目录 `*.md` | 117 份规格书 + `OPERATIONS.md`、`ADMIN.md`、`SECURITY.md` |

改功能前先看同名 `*_SPEC.md`；改共享逻辑（`shared/`）会同时影响前后端。

## 部署到线上（必须用户同意后）

> 这份副本没有 `.data/vps_ed25519`，所以 `scripts/vps-push.sh` 在这里跑不了；用下面的本机直发命令（服务器自己连自己不需要走 SSH）。

```bash
cd /home/ubuntu/paopao
NODE_OPTIONS=--max-old-space-size=1024 npm run build
sudo systemctl stop paopao
sudo cp -a dist/. /srv/paopao/dist-release/
sudo cp -a server/. /srv/paopao/server/
sudo cp -a shared/. /srv/paopao/shared/
sudo cp -a package.json /srv/paopao/package.json
sudo chown -R paopao:paopao /srv/paopao/dist-release /srv/paopao/server /srv/paopao/shared /srv/paopao/package.json
cd /srv/paopao && sudo -u paopao npm install --omit=dev --no-audit --no-fund
sudo systemctl start paopao
curl -s http://127.0.0.1:8787/api/version
```

- 不要用 `rsync --delete` 清 `dist-release/`：旧 hash 资源要留一天，避免在线用户 404。
- 发版前记下 `curl -s localhost:8787/api/version` 的旧构建号，出问题好回滚。
- `sudo` 是免密的，所以每条 `sudo` 命令都等于直接动线上，执行前先确认。

## 约定

- UI 文案用中文；视觉风格看 `UI_APPLE.md`、`THEMES_SPEC.md`。
- 小步改、小步提交：这个仓库没有远端，`git commit` 就是唯一回滚手段，改之前先确认工作区干净。
- 浏览器验收脚本（`node scripts/test-*.mjs`）依赖 playwright 浏览器，这台机器**没装**；要跑先问用户，别自己下载几百 MB。
- 服务器内存 1G（有 4G swap）：别并行跑多个构建/多个 Claude 会话。

## 已知限制

- 这份副本来自 2026-12-03 的 Mac 快照，**之后 Mac 上的改动不会自动过来**；用户用 `服务器接入/同步源码到服务器.sh` 从 Mac 推。
- 没有 `.data/`、`shots/`、`design-proposal/`、`assistant-avatar/`、`交接包/`。
- 没有 git 远端；不要 `git push`。
