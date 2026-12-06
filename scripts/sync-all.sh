#!/usr/bin/env bash
# sync-all —— 一键同步所有改动到 GitHub + 部署线上
# 用法: bash scripts/sync-all.sh [--msg "提交信息"]
# 任何人改完代码，跑这一个脚本就完事。
set -euo pipefail
cd "$(dirname "$0")/.."

# ========== 0. 自动找 node（支持多种来源） ==========
for NODE_BIN in \
  "$HOME/.trae-cn/binaries/node/versions/26.14.0/bin/node" \
  "$HOME/.workbuddy/binaries/node/versions/22.23.4-6/bin/node" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$HOME/.nvm/versions/node/22/bin/node" \
  "$HOME/.nvm/versions/node/20/bin/node"; do
  if [ -x "$NODE_BIN" ]; then
    export PATH="$(dirname "$NODE_BIN"):$PATH"
    echo "✅ 使用 Node: $NODE_BIN ($("$NODE_BIN" -v))"
    break
  fi
done
if ! command -v node &>/dev/null; then
  echo "❌ 找不到 node！去 https://nodejs.org/ 装一个 LTS 版本"
  exit 1
fi
if ! command -v npm &>/dev/null; then
  echo "❌ 找不到 npm"
  exit 1
fi

# npm registry 确保可用
if ! npm config get registry | grep -q npmmirror && ! npm config get registry | grep -q "npmjs.org"; then
  npm config set registry https://registry.npmmirror.com/ 2>/dev/null || true
fi

# ========== 1. 参数 ==========
MSG=""
for arg in "$@"; do
  case "$arg" in
    --msg) shift; MSG="${1:-自动同步}" ;;
    *) MSG="${arg:-自动同步}" ;;
  esac
done
[ -z "$MSG" ] && MSG="sync: $(date '+%Y-%m-%d %H:%M')"

# ========== 2. 确认我们在正确的仓库 ==========
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
if [ -z "$REPO_ROOT" ] || ! grep -q "jakewjy/jake" <(git remote -v 2>/dev/null || echo ""); then
  echo "❌ 当前目录不是 paopao 的 git 仓库"
  exit 1
fi

# ========== 3. 保存所有本地改动 ==========
echo ""
echo "📦 第 1 步：保存本地改动"
if [ -n "$(git status --porcelain)" ]; then
  git add -A
  git commit -m "$MSG" 2>/dev/null || git commit -m "sync: 自动同步 $(date '+%H:%M')"
  echo "   ✅ commit: $(git log --oneline -1)"
else
  echo "   ℹ️ 没有未提交的改动"
fi

# ========== 4. 拉远程 + 合并 ==========
echo ""
echo "⬇️  第 2 步：拉取 GitHub 最新"
BRANCH=$(git rev-parse --abbrev-ref HEAD)
git fetch origin 2>&1

LOCAL_HASH=$(git rev-parse HEAD)
REMOTE_HASH=$(git rev-parse origin/main 2>/dev/null || echo "")

if [ "$LOCAL_HASH" != "$REMOTE_HASH" ]; then
  echo "   🔀 合并 origin/main 到 $BRANCH..."
  git merge origin/main --no-edit 2>&1 || {
    echo "   ⚠️ 有冲突，先自动解决生成物..."
    # 自动解决无意义冲突
    for CONFLICT in $(git diff --name-only --diff-filter=U 2>/dev/null); do
      case "$CONFLICT" in
        dist/*|*.min.js|*.min.css|package-lock.json|pnpm-lock.yaml|yarn.lock)
          git checkout --theirs "$CONFLICT" && git add "$CONFLICT"
          echo "      🔧 自动解决: $CONFLICT" ;;
        *)
          echo "      ❌ 源码冲突！需要人看: $CONFLICT"
          echo "         解决完 git add . && git commit --no-edit"
          exit 1 ;;
      esac
    done
    git commit -m "merge: 自动解决冲突 $(date '+%H:%M')"
  }
  echo "   ✅ 合并完成"
else
  echo "   ℹ️ 已经是最新的"
fi

# ========== 5. push GitHub ==========
echo ""
echo "⬆️  第 3 步：推送到 GitHub"
git push -u origin "$BRANCH" 2>&1 || {
  echo "❌ push 失败！再跑一次就行"
  exit 1
}
GITHUB_HASH=$(git rev-parse origin/main)
echo "   ✅ GitHub 已同步 $(echo $GITHUB_HASH | cut -c1-7)"

# ========== 6. 部署线上 ==========
echo ""
echo "🚀 第 4 步：部署线上 VPS"

# 找 VPS 凭据
DATA_DIR=".data"
[ ! -f "$DATA_DIR/vps_host" ] && DATA_DIR="/Users/jakewang/WorkBuddy/2026-12-02-15-29-40/paopao/.data"
if [ ! -f "$DATA_DIR/vps_host" ]; then
  echo "❌ 找不到 VPS 凭据！应该在 .data/vps_host 和 .data/vps_ed25519"
  echo "   部署被跳过，但 GitHub 已同步"
  exit 0
fi

VPS_HOST=$(cat "$DATA_DIR/vps_host")
VPS_KEY="$DATA_DIR/vps_ed25519"

# 确保凭据权限正确
chmod 600 "$VPS_KEY" 2>/dev/null || true

# SSH 连通性测试
echo "   🔌 测试 SSH ($VPS_HOST)..."
if ! ssh -i "$VPS_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=5 ubuntu@"$VPS_HOST" "echo ok" 2>/dev/null | grep -q ok; then
  echo "❌ SSH 连不上 $VPS_HOST！跳过部署"
  echo "   GitHub 已同步，线上稍后手动部署"
  exit 0
fi
echo "   ✅ SSH 通"

# 构建
echo "   📦 npm install + build..."
npm install --prefer-offline --no-audit --no-fund 2>&1 | tail -5
npm run build 2>&1 | tail -10 || {
  echo "❌ 构建失败！检查上面的报错"
  exit 1
}
echo "   ✅ 构建完成"

# 同步代码到 VPS（不传 .data 和 node_modules）
echo "   ⬆️  rsync 到 VPS..."
rsync -az --delete \
  --exclude='node_modules/' \
  --exclude='.data/' \
  --exclude='dist/' \
  --exclude='.git/' \
  dist/ server/ shared/ package.json \
  -e "ssh -i $VPS_KEY -o StrictHostKeyChecking=no" \
  ubuntu@"$VPS_HOST":/srv/paopao/ 2>&1 | tail -3
echo "   ✅ rsync 完成"

# 安装依赖 + 重启
echo "   🔄 重启服务..."
ssh -i "$VPS_KEY" -o StrictHostKeyChecking=no ubuntu@"$VPS_HOST" "
  cd /srv/paopao
  npm install --production --no-audit --no-fund 2>&1 | tail -3
  pm2 restart paopao 2>&1 || pm2 start server/src/index.ts --name paopao 2>&1
" 2>&1 | tail -10

# 验证
sleep 3
ONLINE_HASH=$(ssh -i "$VPS_KEY" -o StrictHostKeyChecking=no ubuntu@"$VPS_HOST" "curl -s http://localhost:8788/api/version 2>/dev/null" 2>/dev/null || echo "{}")

echo ""
echo "═══════════════════════════════════════════"
echo "✅ 全部完成！"
echo "═══════════════════════════════════════════"
echo "   GitHub:  $(echo $GITHUB_HASH | cut -c1-7)"
echo "   线上:    $ONLINE_HASH"
echo "   访问:    http://$VPS_HOST:8788"
echo "═══════════════════════════════════════════"
