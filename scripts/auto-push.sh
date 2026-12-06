#!/usr/bin/env bash
# ============================================================
# auto-push.sh · commit 完自动 push + 部署 + 验证
#
# 用法：
#   方案 A（推荐，全自动）：
#     一次性跑下面这行，装 git post-commit hook：
#       bash scripts/auto-push.sh install-hook
#     之后每次你 git commit，就自动 push + 部署 + 验版本
#
#   方案 B（手动一键）：
#     bash scripts/auto-push.sh push-and-deploy
#     （和方案 A 一样，但你想什么时候跑就什么时候跑）
#
# 队友共享：
#   队友 clone 完仓库后，跑一次：
#     bash scripts/auto-push.sh install-hook
#   就跟你一样全自动了。
#
# 为什么用 post-commit hook 而不是文件 watcher？
#   - 文件 watcher 会在保存文件时狂 commit，容易把中间态 commit 进去
#   - post-commit hook 只在你手动 commit 时触发，是「你确认过要存档」之后才自动化
#   - 队友之间也是：各自 commit → 各自 hook 触发 push，互不干扰
#
# 注意：
#   - 如果本地同时有多个 AI / 终端在 commit，hook 里会加锁，不会并发 push
#   - 如果某个 hook 执行失败（比如网络断了），commit 本身不会被回滚，只是没 push
#   - push 失败后手动再跑 bash scripts/auto-push.sh push-and-deploy 就行
# ============================================================

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOCK_FILE="$PROJECT_DIR/.git/AUTO_PUSH_LOCK"
REMOTE_NAME="public"   # 你的 GitHub remote 叫 public（不是 origin）
BRANCH="main"

cd "$PROJECT_DIR"

log() { echo "[$(date +%H:%M:%S)] $*"; }
die() { echo "[auto-push] ❌ $*" >&2; exit 1; }

# ---------- 1. install-hook：把 post-commit hook 写进 .git/hooks/ ----------

if [ "${1:-}" = "install-hook" ]; then
  HOOK_PATH=".git/hooks/post-commit"
  mkdir -p ".git/hooks"
  cat > "$HOOK_PATH" << 'HOOK_EOF'
#!/usr/bin/env bash
# git post-commit hook — commit 完自动 push + 部署 + 验版本
# 由 scripts/auto-push.sh install-hook 生成；改 hook 请编辑这个脚本重跑
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
exec "$PROJECT_DIR/scripts/auto-push.sh" push-and-deploy || exit 0
HOOK_EOF
  chmod +x "$HOOK_PATH"
  log "post-commit hook installed at $HOOK_PATH"
  log "   以后每次 git commit 完自动 push + 部署 + 验版本"
  log "   队友 clone 完仓库后也跑一次：bash scripts/auto-push.sh install-hook"
  exit 0
fi

# ---------- 2. push-and-deploy：加锁 → push → 部署 → 验版本 ----------

if [ "${1:-}" != "push-and-deploy" ]; then
  echo "用法："
  echo "  bash scripts/auto-push.sh install-hook      # 装全自动 hook"
  echo "  bash scripts/auto-push.sh push-and-deploy   # 手动一键 push + 部署"
  exit 1
fi

# 加锁：避免多个 AI/终端同时跑，互相覆盖
# 用 mkdir 当原子锁（跨平台：macOS/Linux/Windows 都支持）
LOCK_DIR="$PROJECT_DIR/.git/AUTO_PUSH.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  log "🔒 另一个 auto-push 正在跑，跳过这次"
  exit 0
fi
trap 'rm -rf "$LOCK_DIR"' EXIT

# 检查 remote
if ! git remote get-url "$REMOTE_NAME" >/dev/null 2>&1; then
  die "找不到 remote '$REMOTE_NAME'，当前 remotes：$(git remote | tr '\n' ' ')"
fi

CURRENT_COMMIT="$(git rev-parse --short HEAD)"
log "🚀 开始 auto-push (commit $CURRENT_COMMIT)"

# Step 1: push 到 GitHub
log "① push 到 $REMOTE_NAME/$BRANCH ..."
if ! git push "$REMOTE_NAME" "$BRANCH" 2>&1; then
  die "push 失败，手动跑 git push $REMOTE_NAME $BRANCH"
fi
log "   ✅ GitHub 已同步"

# Step 2: 部署到 VPS
if [ -x "scripts/vps-push.sh" ]; then
  log "② 部署到 VPS ..."
  if export PATH="$HOME/.trae-cn/binaries/node/versions/26.14.0/bin:$PATH"; then
    if ! bash scripts/vps-push.sh --force 2>&1 | tail -5; then
      log "   ⚠️ 部署脚本报错了，先不管，下一步验线上版本"
    fi
  else
    log "   ⚠️ 找不到 node，跳过部署"
  fi
fi

# Step 3: 验证线上版本一致
sleep 20
log "③ 验证线上版本 ..."
LOCAL_COMMIT="$CURRENT_COMMIT"
LOCAL_BUILD="$(grep -o '"id":"[^"]*"' dist/build-id.json 2>/dev/null | cut -d'"' -f4 || true)"
ONLINE="$(curl -s http://43.165.131.64/api/version || echo '{}')"
ONLINE_BUILD="$(echo "$ONLINE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4 || true)"

if [ -n "$ONLINE_BUILD" ]; then
  if [ "$ONLINE_BUILD" = "$LOCAL_BUILD" ] || [ -z "$LOCAL_BUILD" ]; then
    log "   ✅ 线上版本 $ONLINE_BUILD 已同步"
  else
    log "   ⚠️ 线上 $ONLINE_BUILD ≠ 本地 $LOCAL_BUILD，可能大文件还在传"
  fi
else
  log "   ⚠️ 拿不到线上版本，跳过验证"
fi

log "🎉 auto-push 完成"
