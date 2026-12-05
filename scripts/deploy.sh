#!/usr/bin/env bash
# 发布：构建前端 → 同步到 dist-release → 重启公网 API。
#
# 为什么要有 dist-release：公网实例不能被 `pnpm dev` 的 build --watch 影响。
# 开发时 dist/ 随时在变（可能是半成品），只有跑过这个脚本才会进 dist-release。
#
#   bash scripts/deploy.sh            # 构建 + 发布
#   bash scripts/deploy.sh --no-build # 只同步现有 dist/
#   bash scripts/deploy.sh --no-warm  # 发布后不预热表情缩略图的边缘缓存
set -euo pipefail

cd "$(dirname "$0")/.."

NO_BUILD=0
WARM=1
for arg in "$@"; do
  case "$arg" in
    --no-build) NO_BUILD=1 ;;
    --no-warm) WARM=0 ;;
    *) echo "未知参数：$arg（支持 --no-build / --no-warm）" >&2; exit 1 ;;
  esac
done

NODE_BIN="${NODE_BIN:-}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node || true)"
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$HOME/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node"
fi

if [ "$NO_BUILD" != "1" ]; then
  echo "== 构建前端 =="
  "$NODE_BIN" scripts/build.mjs
fi

[ -f dist/build.json ] || { echo "✗ dist/ 里没有构建产物" >&2; exit 1; }

echo "== 同步到 dist-release =="
# 不能先 rm -rf：部署瞬间还有用户的旧 index.html 在请求上一版 chunk-<hash>，
# 删掉会 404（页面卡在「主界面加载失败」）。这里原地覆盖新文件、保留旧 hash
# 资源；cp -p 保留 mtime —— 预压缩的 .br/.gz 靠 mtime ≥ 源文件判断能否直接用，
# cp -R 会把 mtime 改成复制时间，导致服务端误判过期、运行期重新压缩（包还更大）。
mkdir -p dist-release
cp -Rp dist/. dist-release/
# 只清理一天前的旧资源，避免版本堆积占满磁盘（旧页面最长活几小时）。
find dist-release/assets -type f -mmin +1440 -delete 2>/dev/null || true
cat dist-release/build.json

echo "== 重启公网 API =="
pid=$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null || true)
if [ -n "$pid" ]; then
  kill "$pid" 2>/dev/null || true
  echo "已停止旧实例 (pid=$pid)，supervisor 会在 5 秒内拉起"
else
  echo "8787 上没有实例，等待 supervisor 拉起"
fi

for i in $(seq 1 30); do
  sleep 1
  code=$(curl -sS -o /dev/null -w '%{http_code}' -m 2 http://127.0.0.1:8787/api/version 2>/dev/null || true)
  if [ "$code" = "200" ]; then
    echo "✓ 新版本已上线（$(date '+%T')）"
    echo "== 同步提醒中心更新公告（新功能自动公告，内部更新只发给管理员）=="
    "$NODE_BIN" scripts/sync-features.mjs --auto \
      || echo "⚠ 更新公告同步失败（不影响服务）：可手动跑 node scripts/sync-features.mjs"
    # 表情搜索缩略图现在带 .jpg 后缀 + 长缓存，可被 Cloudflare 边缘缓存。
    # 每次发版后台把 136 张热梗缩略图各回源一次，把边缘缓存「焐热」：
    # 用户之后搜表情就不用每张图都跨境回源（这是「搜索表情包特别慢」的主要修复）。
    # 后台跑，不阻塞部署；失败也不影响发布结果。
    if [ "$WARM" = "1" ]; then
      mkdir -p logs
      nohup "$NODE_BIN" scripts/warm-sticker-cdn.mjs \
        --base "${PAOPAO_PUBLIC_BASE:-https://paopao0515.com}" \
        >> logs/warm-sticker-cdn.log 2>&1 &
      echo "== 已后台预热表情缩略图边缘缓存（日志 logs/warm-sticker-cdn.log）=="
    fi
    exit 0
  fi
done
echo "✗ 30 秒内没起来，看 logs/server.log" >&2
exit 1
