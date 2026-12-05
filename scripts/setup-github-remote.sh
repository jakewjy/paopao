#!/bin/bash
# 设置 GitHub 远程仓库 —— 只需填入你的仓库 URL，然后：bash scripts/setup-github-remote.sh
# 用法: bash scripts/setup-github-remote.sh https://github.com/你的用户名/paopao.git

set -e
cd "$(dirname "$0")/.."

if [ -z "$1" ]; then
  echo "❌ 请在命令后面跟上你的 GitHub 仓库 URL"
  echo "   例: bash scripts/setup-github-remote.sh https://github.com/yourname/paopao.git"
  exit 1
fi

REPO_URL="$1"

echo "当前 remote 配置:"
git remote -v
echo ""

# 备份旧的 origin 为 local-backup（指向原来的本地路径）
OLD_URL=$(git remote get-url origin 2>/dev/null || echo "")
if [ -n "$OLD_URL" ]; then
  git remote rename origin local-backup
  echo "✅ 旧 origin ($OLD_URL) → local-backup"
fi

# 设置新 origin
git remote add origin "$REPO_URL"
echo "✅ 新 origin → $REPO_URL"

echo ""
echo "即将推送 main 分支到 GitHub..."
git push -u origin main 2>&1 || {
  echo ""
  echo "⚠️ 推送失败。常见原因："
  echo "   1) 没配置 Git 凭证 —— 用 GitHub 网页登录后点推送，浏览器会弹授权"
  echo "   2) 仓库 URL 不对 —— 确认是 HTTPS 以 .git 结尾"
  echo "   3) 仓库不是空的 —— 在 GitHub 仓库 Settings 里点 'Delete repository' 重建一个空仓库"
  exit 1
}

echo ""
echo "🎉 完成！仓库已推送到 GitHub。"
echo "   队友现在可以 clone:  git clone $REPO_URL"
