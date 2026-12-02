#!/usr/bin/env bash
# 公网实例：不带 --watch 的稳定版本，由 paopao-supervisor.sh 守护（进程死 / API 卡死会自动拉起）。
#
# 为什么不用 pnpm dev:api：--watch 会在每次保存 server/src 下的文件时重启进程，
# 重启期间 127.0.0.1:8787 拒绝连接，公网就会返回 502。
# 开发请另起一份：PORT=8788 DB_PATH=$PWD/.data/dev.db pnpm dev:api
set -euo pipefail

cd "$(dirname "$0")/.."

NODE_BIN="${NODE_BIN:-}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node || true)"
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$HOME/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node"
fi
[ -x "$NODE_BIN" ] || { echo "找不到 node（设 NODE_BIN=... 指定）" >&2; exit 1; }

# 会话签名密钥（APP_SECRET）：生产必须用随机长串。
# auth.ts 里的默认值写在公开源码里，知道它的人可以给任意账号（包括管理员）
# 伪造登录 token —— 所以公网实例不能再用默认值。首次启动自动生成到
# .data/app-secret（权限 600），之后复用；也可以显式 export APP_SECRET 覆盖。
if [ -z "${APP_SECRET:-}" ]; then
  SECRET_FILE="$PWD/.data/app-secret"
  if [ ! -s "$SECRET_FILE" ]; then
    mkdir -p "$PWD/.data"
    (umask 077 && "$NODE_BIN" -e 'console.log(require("node:crypto").randomBytes(48).toString("base64url"))' > "$SECRET_FILE")
    echo "[paopao-server] 已生成新的会话密钥 .data/app-secret（旧登录会全部失效）"
  fi
  APP_SECRET="$(cat "$SECRET_FILE")"
fi
export APP_SECRET

export NODE_ENV=production
# 默认只监听本机：公网流量走 Cloudflare 隧道，不需要把 8787 暴露到局域网。
export HOST="${HOST:-127.0.0.1}"
export PORT="${PORT:-8787}"
export DB_PATH="${DB_PATH:-$PWD/.data/paopao.db}"
# 公网只认 dist-release（由 scripts/deploy.sh 发布），开发时 dist/ 怎么变都不影响线上。
if [ -z "${STATIC_DIR:-}" ]; then
  if [ -d dist-release ]; then
    STATIC_DIR="$PWD/dist-release"
  else
    STATIC_DIR="$PWD/dist"
  fi
fi
export STATIC_DIR

echo "[paopao-server] $(date '+%F %T') node=$NODE_BIN port=$PORT db=$DB_PATH static=$STATIC_DIR"
exec "$NODE_BIN" server/src/index.ts
