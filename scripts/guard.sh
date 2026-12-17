#!/usr/bin/env bash
# guard.sh —— Agent / 机器开工前的安全自检
# 设计原则：**只检查 + 报错 + 阻止执行**，绝不自动改仓库（除非通过显式开关）
# 用法: source scripts/guard.sh [--auto-fix]   # 失败时 exit 1
#       bash scripts/guard.sh --check-only      # 只打印结果不退出
set -euo pipefail

FAIL=0
WARN=0
CHECK_ONLY=false
AUTO_FIX=false
for a in "$@"; do
  case "$a" in --check-only) CHECK_ONLY=true ;; --auto-fix) AUTO_FIX=true ;; esac
done

BOLD="\033[1m"; RED="\033[31m"; YEL="\033[33m"; GRN="\033[32m"; RST="\033[0m"

pass() { printf "  ${GRN}✓${RST} %s\n" "$1"; }
warn() { printf "  ${YEL}!${RST} %s\n" "$1"; WARN=$((WARN+1)); }
fail() { printf "  ${RED}✗${RST} %s\n" "$1"; FAIL=$((FAIL+1)); }

cd "$(dirname "$0")/.."

echo ""
echo "${BOLD}Paopao 安全自检$( [ "$CHECK_ONLY" = true ] && echo '（仅检查）' || true )${RST}"
echo "─────────────────────────────"

# ─── 1. Git 仓库 ───
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  pass "在 git 仓库里"
else
  fail "不是 git 仓库！必须在 paopao 主仓库目录执行"
fi

# ─── 2. origin 必须是主仓库 ───
EXPECTED_ORIGIN="git@github.com:jakewjy/paopao.git"
ACTUAL_ORIGIN=$(git remote get-url origin 2>/dev/null || echo "")
# HTTPS 形式也允许
EXPECTED_ORIGIN_HTTPS="https://github.com/jakewjy/paopao.git"

if [ "$ACTUAL_ORIGIN" = "$EXPECTED_ORIGIN" ] || [ "$ACTUAL_ORIGIN" = "$EXPECTED_ORIGIN_HTTPS" ]; then
  pass "origin 正确: $ACTUAL_ORIGIN"
elif [ -z "$ACTUAL_ORIGIN" ]; then
  fail "origin 还没配置！"
else
  fail "origin 指向错误仓库: $ACTUAL_ORIGIN"
  fail "  期望: $EXPECTED_ORIGIN"
  if [ "$AUTO_FIX" = true ]; then
    echo "  ${BOLD}自动修复：set-url origin ...${RST}"
    git remote set-url origin "$EXPECTED_ORIGIN"
    git fetch origin 2>/dev/null || warn "fetch origin 失败（网络 / private repo 权限？）"
    pass "origin 已修正"
  fi
fi

# ─── 3. 本地 HEAD 落后 origin/main ───
if [ -n "$ACTUAL_ORIGIN" ] && { [ "$ACTUAL_ORIGIN" = "$EXPECTED_ORIGIN" ] || [ "$ACTUAL_ORIGIN" = "$EXPECTED_ORIGIN_HTTPS" ]; }; then
  git fetch origin --quiet 2>/dev/null && {
    LOCAL=$(git rev-parse HEAD 2>/dev/null || echo "none")
    REMOTE=$(git rev-parse origin/main 2>/dev/null || echo "none")
    if [ "$LOCAL" = "$REMOTE" ] && [ "$LOCAL" != "none" ]; then
      pass "本地 HEAD 与 origin/main 同步 ($(echo $LOCAL | cut -c1-7))"
    else
      warn "本地与 origin/main 有差异 — 跑 sync-all.sh 会自动合并"
      echo "  local:  $(echo $LOCAL | cut -c1-7)"
      echo "  remote: $(echo $REMOTE | cut -c1-7)"
    fi
  } || warn "fetch origin 失败 — 可能是网络 / private repo / 未授权"
fi

# ─── 4. 是否有未提交改动 ───
DIRTY=$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')
if [ "$DIRTY" -eq 0 ]; then
  pass "工作区干净"
else
  warn "有 $DIRTY 个未提交改动 — sync-all.sh 第 1 步会自动 commit"
fi

# ─── 5. Node 版本 ───
NODE_BIN=""
for CAND in \
  "$HOME/.trae-cn/binaries/node/versions/26.14.0/bin/node" \
  "$HOME/.workbuddy/binaries/node/versions/22.23.4-6/bin/node" \
  "$HOME/.nvm/versions/node/22/bin/node" \
  "$HOME/.nvm/versions/node/20/bin/node" \
  "/opt/homebrew/bin/node"; do
  if [ -x "$CAND" ]; then NODE_BIN="$CAND"; break; fi
done
if [ -n "$NODE_BIN" ]; then
  pass "Node: $NODE_BIN ($($NODE_BIN -v))"
else
  fail "找不到 Node！跑 export PATH=\"\$HOME/.trae-cn/binaries/node/versions/26.14.0/bin:\$PATH\""
fi

# ─── 汇总 ───
echo "─────────────────────────────"
if [ "$FAIL" -eq 0 ] && [ "$WARN" -eq 0 ]; then
  echo "  ${GRN}全部通过 ✓${RST}"
elif [ "$FAIL" -eq 0 ]; then
  echo "  ${YEL}⚠  $WARN 个警告（不阻塞）${RST}"
else
  echo "  ${RED}✗  $FAIL 个错误 + $WARN 个警告${RST}"
  if [ "$CHECK_ONLY" != true ]; then
    echo ""
    echo "  ${BOLD}请先修好上面的 ✗ 项，再继续${RST}"
    echo "  自动修复: bash scripts/guard.sh --auto-fix"
    echo ""
    exit 1
  fi
fi
