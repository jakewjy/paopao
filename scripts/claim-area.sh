#!/bin/bash
# 声明占用文件/模块 —— 让另一个 Agent 看到
# 用法: bash scripts/claim-area.sh "jakewang" "shared/chess.ts + app/src/chess UI"
set -e
cd "$(dirname "$0")/.."

WHO="$1"
WHAT="$2"
if [ -z "$WHO" ] || [ -z "$WHAT" ]; then
  echo "用法: bash scripts/claim-area.sh <你的名字> <你在改什么>"
  exit 1
fi

NOW=$(date "+%Y-%m-%d %H:%M")

# 检查是否已被占用
if grep -q "$WHAT" CLAIM.md && grep -q "占用中" CLAIM.md; then
  echo "⚠️  [$WHAT] 已被占用！检查 CLAIM.md 确认一下。"
  exit 1
fi

# 在表格里插入新行（插在表头分隔线 |---|---|---| 下面，第一行数据的位置）
sed -i.bak "/| （暂无占用）/d" CLAIM.md || true
LINE="| $NOW | $WHO | $WHAT | 🚧 占用中 |"
# 找到 ## 占用中的文件/模块 → 往下找表格分隔线 → 在分隔线后面插入
awk -v line="$LINE" '
  /## 占用中的文件\/模块/,/## 空闲区域/ {
    print
    if (/^\| --- \|/) { print line }
    next
  }
  { print }
' CLAIM.md > CLAIM.md.tmp && mv CLAIM.md.tmp CLAIM.md
rm -f CLAIM.md.bak

echo "✅ 已声明：[$WHO] 占用 [$WHAT]"
echo "   另一个 Agent 看到 CLAIM.md 就不会碰这块了"
