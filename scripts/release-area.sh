#!/bin/bash
# 释放占用
# 用法: bash scripts/release-area.sh "jakewang"
set -e
cd "$(dirname "$0")/.."

WHO="$1"
if [ -z "$WHO" ]; then
  echo "用法: bash scripts/release-area.sh <你的名字>"
  exit 1
fi

# 把 CLAIM.md 里 $WHO 相关的行标记为完成
sed -i.bak "s/🚧 占用中 |/✅ 完成 |/g; /| $WHO |/d" CLAIM.md || true
# 如果表空了，填回占位行
grep -q "| 时间" CLAIM.md && grep -vq "占用中" CLAIM.md && \
  sed -i.bak "/| 时间 /a\\
| （暂无占用） | | | |" CLAIM.md || true
rm -f CLAIM.md.bak

echo "✅ [$WHO] 的占用已释放"
