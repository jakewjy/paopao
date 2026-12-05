#!/bin/bash
# Safe-Push —— Agent 并发协作专用
# 一条龙：pull 最新 main → merge main 到当前分支 → push → 自动处理生成物冲突
# 用法: bash scripts/safe-push.sh
set -e
cd "$(dirname "$0")/.."

BRANCH=$(git rev-parse --abbrev-ref HEAD)
echo "=== Safe-Push (当前分支: $BRANCH) ==="

# 1. 检查工作区是否干净
if [ -n "$(git status --porcelain)" ]; then
  echo "💾 工作区有未提交改动，先 commit"
  git add -A
  git commit -m "wip: 自动暂存 $(date '+%H:%M')"
fi

# 2. 拉取远程最新（但不要合并）
echo "⬇️  fetch 远程最新..."
git fetch origin

# 3. merge main 到当前分支
echo "🔀 合并 origin/main 到 $BRANCH..."
git merge origin/main --no-edit 2>&1 || true

# 4. 自动解决常见的无意义冲突（生成物/依赖锁）
if git diff --name-only --diff-filter=U | grep -q .; then
  echo "⚠️  有冲突，尝试自动解决生成物/依赖冲突..."
  
  for CONFLICT in $(git diff --name-only --diff-filter=U); do
    case "$CONFLICT" in
      # 生成物：直接用远程的
      dist/*|*.min.js|*.min.css)
        git checkout --theirs "$CONFLICT"
        git add "$CONFLICT"
        echo "   🔧 生成物冲突用远程版: $CONFLICT"
        ;;
      # package-lock：重新生成最稳
      package-lock.json|pnpm-lock.yaml)
        git checkout --theirs "$CONFLICT"
        git add "$CONFLICT"
        echo "   🔧 依赖锁冲突用远程版: $CONFLICT"
        ;;
      # .gitignore：两边都保留
      .gitignore)
        git checkout --ours "$CONFLICT"
        git add "$CONFLICT"
        git commit --amend --no-edit 2>/dev/null || true
        echo "   🔧 .gitignore 冲突用本地版（远程也会有自己的版本）"
        ;;
      # 源码文件：不能自动解决，必须人看
      *)
        echo ""
        echo "❌ 源码冲突！需要人来看：$CONFLICT"
        echo "   跑 git status 看完整冲突列表，逐个决定留 ours 还是 theirs"
        echo "   解决完后：git add . && git commit --no-edit && git push"
        exit 1
        ;;
    esac
  done
  
  # 确认没有未解决的冲突
  if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
    echo "❌ 还有未解决的冲突，上面列出"
    exit 1
  fi
  
  git commit -m "merge: 解决自动冲突" 2>/dev/null || true
fi

# 5. push
echo "⬆️  push 到 origin/$BRANCH..."
git push -u origin "$BRANCH" 2>&1 || {
  echo ""
  echo "❌ push 失败。可能远程有人比你先一步推了。"
  echo "   再跑一次 safe-push 就行（会重新 fetch + merge）"
  exit 1
}

echo ""
echo "✅ 搞定！代码已安全推上 GitHub"
echo "   另一个 Agent 现在 pull 就能拿到最新的"
