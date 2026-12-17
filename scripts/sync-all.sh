#!/usr/bin/env bash
# sync-all —— 一键同步所有改动到 GitHub + 部署线上
# 用法: bash scripts/sync-all.sh [--msg "提交信息"]
# 任何人/任何 AI 改完代码，跑这一个脚本就完事。
set -euo pipefail
cd "$(dirname "$0")/.."

# ========== -1. 安全自检（任何机器开工前先过 guard） ==========
# origin 错 / 非 git 仓库 / 找不到 Node → 直接 exit 1 阻止继续
bash scripts/guard.sh 2>&1 || { echo "❌ 自检未通过，先跑 bash scripts/guard.sh --check-only 看看哪项红了"; exit 1; }

# ========== 0. 自动找 node ==========
NODE_FOUND=false
for NODE_BIN in \
  "$HOME/.trae-cn/binaries/node/versions/26.14.0/bin/node" \
  "$HOME/.workbuddy/binaries/node/versions/22.23.4-6/bin/node" \
  "$HOME/.nvm/versions/node/22/bin/node" \
  "$HOME/.nvm/versions/node/20/bin/node" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$HOME/.volta/bin/node"; do
  if [ -x "$NODE_BIN" ]; then
    export PATH="$(dirname "$NODE_BIN"):$PATH"
    echo "✅ Node: $NODE_BIN ($("$NODE_BIN" -v))"
    NODE_FOUND=true
    break
  fi
done
if ! $NODE_FOUND; then
  echo "❌ 找不到 node！装一个 https://nodejs.org/ 或用 Trae/WorkBuddy 自带的"
  echo "   export PATH=\"\$HOME/.trae-cn/binaries/node/versions/26.14.0/bin:\$PATH\""
  exit 1
fi

# ========== 1. npm registry ==========
npm config set registry https://registry.npmmirror.com/ 2>/dev/null || true

# ========== 2. 自动修 package-lock 里的腾讯镜像（如果有） ==========
if [ -f package-lock.json ] && grep -q "tencentyun" package-lock.json 2>/dev/null; then
  echo "🔧 package-lock.json 里有腾讯镜像 URL，自动替换..."
  sed -i '' 's|http://mirrors.tencentyun.com/npm/|https://registry.npmmirror.com/|g' package-lock.json
fi

# ========== 3. 参数 ==========
MSG="sync: $(date '+%Y-%m-%d %H:%M')"
for arg in "$@"; do
  case "$arg" in --msg) shift; MSG="${1:-$MSG}" ;; *) MSG="${arg:-$MSG}" ;; esac
done

# ========== 4. 确认仓库 ==========
REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || echo "")
if [ -z "$REPO_ROOT" ]; then echo "❌ 不是 git 仓库"; exit 1; fi

# ========== 5. 保存本地改动 ==========
echo ""
echo "📦 第 1 步：保存本地改动"
if [ -n "$(git status --porcelain)" ]; then
  git add -A
  git commit -m "$MSG" 2>/dev/null || git commit -m "sync: $(date '+%H:%M')"
  echo "   ✅ commit: $(git log --oneline -1 | cut -c1-50)"
else
  echo "   ℹ️ 没有未提交的改动"
fi

# ========== 6. 拉 + 合并 ==========
echo ""
echo "⬇️  第 2 步：拉取 GitHub 最新"
BRANCH=$(git rev-parse --abbrev-ref HEAD)
git fetch origin 2>&1

LOCAL_HASH=$(git rev-parse HEAD)
REMOTE_HASH=$(git rev-parse origin/main 2>/dev/null || echo "")

if [ "$LOCAL_HASH" != "$REMOTE_HASH" ]; then
  echo "   🔀 合并 origin/main 到 $BRANCH..."
  git merge origin/main --no-edit 2>&1 || {
    echo "   ⚠️ 有冲突，自动解生成物..."
    for CONFLICT in $(git diff --name-only --diff-filter=U 2>/dev/null); do
      case "$CONFLICT" in
        dist/*|*.min.js|*.min.css|package-lock.json|pnpm-lock.yaml|yarn.lock)
          git checkout --theirs "$CONFLICT" && git add "$CONFLICT"
          echo "      🔧 自动解决: $CONFLICT" ;;
        *)
          echo "      ❌ 源码冲突！需要人看: $CONFLICT"
          exit 1 ;;
      esac
    done
    git commit -m "merge: 自动解决冲突 $(date '+%H:%M')"
  }
  echo "   ✅ 合并完成"
else
  echo "   ℹ️ 已经是最新"
fi

# ========== 7. push GitHub ==========
echo ""
echo "⬆️  第 3 步：推送到 GitHub"
git push -u origin "$BRANCH" 2>&1 || { echo "❌ push 失败！再跑一次"; exit 1; }
GITHUB_HASH=$(git rev-parse origin/main)
echo "   ✅ GitHub $(echo $GITHUB_HASH | cut -c1-7)"

# ========== 8. 构建 ==========
echo ""
echo "🚀 第 4 步：构建"
if [ -f package.json ] && grep -q '"build"' package.json 2>/dev/null; then
  npm install --prefer-offline --no-audit --no-fund 2>&1 | tail -3
  npm run build 2>&1 | tail -5 || { echo "❌ 构建失败"; exit 1; }
  echo "   ✅ 构建完成"
else
  echo "   ℹ️ 没有 build script，跳过"
fi

# ========== 9. 部署 VPS ==========
echo ""
echo "🌐 第 5 步：部署 VPS"

# 找 VPS 凭据（.data 可能是软链）
VPS_HOST=""
VPS_KEY=""
for DATA_DIR in ".data" "$HOME/WorkBuddy/2026-12-02-15-29-40/paopao/.data"; do
  if [ -f "$DATA_DIR/vps_host" ] && [ -f "$DATA_DIR/vps_ed25519" ]; then
    VPS_HOST=$(cat "$DATA_DIR/vps_host")
    VPS_KEY="$DATA_DIR/vps_ed25519"
    break
  fi
done

if [ -z "$VPS_HOST" ]; then
  echo "❌ 找不到 VPS 凭据！.data/vps_host 和 .data/vps_ed25519 必须存在"
  echo "   GitHub 已同步，部署被跳过"
  exit 0
fi

chmod 600 "$VPS_KEY" 2>/dev/null || true

K="$VPS_KEY"
V="ubuntu@$VPS_HOST"
SSH="ssh -i $K -o StrictHostKeyChecking=no"

# SSH 测试
if ! $SSH $V "echo ok" 2>/dev/null | grep -q ok; then
  echo "❌ SSH 连不上 $VPS_HOST！跳过部署，GitHub 已同步"
  exit 0
fi
echo "   ✅ SSH 通 ($VPS_HOST)"

# 备份旧 dist-release
$SSH $V "sudo cp -r /srv/paopao/dist-release /srv/paopao/dist-release.bak-$(date '+%Y%m%d-%H%M%S') 2>/dev/null; echo 备份完成" 2>&1 | tail -2

# rsync（用 sudo，因为 /srv/paopao 是 paopao 用户的）
echo "   📤 rsync 文件..."
rsync -az --rsync-path="sudo rsync" --delete-delay -e "ssh -i $K -o StrictHostKeyChecking=no" dist/ $V:/srv/paopao/dist-release/ 2>&1 | tail -3
rsync -az --rsync-path="sudo rsync" --delete-delay -e "ssh -i $K -o StrictHostKeyChecking=no" server/ $V:/srv/paopao/server/ 2>&1 | tail -3
rsync -az --rsync-path="sudo rsync" --delete-delay -e "ssh -i $K -o StrictHostKeyChecking=no" shared/ $V:/srv/paopao/shared/ 2>&1 | tail -3
rsync -az --rsync-path="sudo rsync" -e "ssh -i $K -o StrictHostKeyChecking=no" package.json $V:/srv/paopao/ 2>&1

# 修权限（rsync sudo 传的文件 owner 是 root，systemd 用 paopao 用户跑读不了）
$SSH $V "sudo chown -R paopao:paopao /srv/paopao/" 2>/dev/null

# 重启 systemd 服务
echo "   🔄 restart paopao (systemd)..."
$SSH $V "sudo systemctl restart paopao" 2>&1

# 轮询等待服务真的起来（最多等 30 秒），代替固定 sleep 4
echo -n "   ⏳ 等待服务就绪"
for i in $(seq 1 30); do
  if ONLINE_HASH=$($SSH $V "curl -s http://localhost:8787/api/version" 2>/dev/null) && \
     echo "$ONLINE_HASH" | grep -q '"id"'; then
    echo " ✓"
    break
  fi
  echo -n "."
  sleep 1
done
if [ "$i" -eq 30 ]; then
  echo " ⚠️ 30 秒内没起来，继续往下走但可能有问题"
fi
SERVICE_STATE=$($SSH $V "sudo systemctl is-active paopao" 2>/dev/null || echo "unknown")

echo ""
echo "═══════════════════════════════════════════"
echo "✅ 全部完成！"
echo "═══════════════════════════════════════════"
echo "   GitHub:   $(echo $GITHUB_HASH | cut -c1-7)"
echo "   线上:     $ONLINE_HASH"
echo "   服务:     $SERVICE_STATE"
echo "   访问:     http://$VPS_HOST:8787"
echo "═══════════════════════════════════════════"
