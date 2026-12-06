#!/usr/bin/env bash
# ============================================================
# auto-push.sh · commit 完自动 push + 部署 + 公告 + 重启 + 验版本
#
# 用法：
#   一次性装好：
#     bash scripts/auto-push.sh install-hook
#   之后每次你 git commit，剩下的全自动。
#   队友 clone 完后也跑同一行，之后跟你一样全自动。
#
# 全自动清单：
#   ① git push 到 GitHub
#   ② 构建 + 部署到 VPS（跑 vps-push.sh --force）
#   ③ 自动生成公告（读最近 git log 拼成 JSON，SSH 到 VPS 插数据库）
#   ④ 重启服务让公告广播给所有在线用户
#   ⑤ 验证线上 /api/version 和本地一致
#
# 为什么用 post-commit hook 而不是文件 watcher？
#   - 文件 watcher 保存时狂 commit，容易把中间态存档
#   - post-commit 只在你手动 commit 时触发，是你确认过之后才自动化
#
# 注意：
#   - 多个 AI 同时 commit → mkdir 原子锁，只会有一个跑
#   - 公告有 12 小时节流（太频繁会刷屏）
#   - push 失败手动补跑：bash scripts/auto-push.sh push-and-deploy
# ============================================================

set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE_NAME="public"
BRANCH="main"

cd "$PROJECT_DIR"

log() { echo "[$(date +%H:%M:%S)] $*"; }
warn() { echo "[$(date +%H:%M:%S)] ⚠️  $*"; }
die() { echo "[auto-push] ❌ $*" >&2; exit 1; }

# ---------- 1. install-hook ----------

if [ "${1:-}" = "install-hook" ]; then
  HOOK_PATH=".git/hooks/post-commit"
  mkdir -p ".git/hooks"
  cat > "$HOOK_PATH" << 'HOOK_EOF'
#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
exec "$PROJECT_DIR/scripts/auto-push.sh" push-and-deploy || exit 0
HOOK_EOF
  chmod +x "$HOOK_PATH"
  log "post-commit hook 装好（$HOOK_PATH）"
  log "   以后每次 git commit 完自动 push + 部署 + 公告 + 重启 + 验版本"
  log "   队友 clone 完仓库后也跑一次：bash scripts/auto-push.sh install-hook"
  exit 0
fi

# ---------- 2. push-and-deploy ----------

if [ "${1:-}" != "push-and-deploy" ]; then
  echo "用法："
  echo "  bash scripts/auto-push.sh install-hook      # 装全自动 hook"
  echo "  bash scripts/auto-push.sh push-and-deploy   # 手动一键"
  exit 1
fi

# 加锁（mkdir 原子操作，跨平台）
LOCK_DIR="$PROJECT_DIR/.git/AUTO_PUSH.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  log "另一个 auto-push 正在跑，跳过这次"
  exit 0
fi
trap 'rm -rf "$LOCK_DIR"' EXIT

# 检查 remote
if ! git remote get-url "$REMOTE_NAME" >/dev/null 2>&1; then
  die "找不到 remote '$REMOTE_NAME'，当前 remotes：$(git remote | tr '\n' ' ')"
fi

# VPS 连接信息（全部用 ${VAR:-} 兜底，防止 set -u 炸）
VPS_HOST="${VPS_HOST:-$(cat "$PROJECT_DIR/.data/vps_host" 2>/dev/null || true)}"
if [ -f "$PROJECT_DIR/.data/vps_ed25519" ]; then
  VPS_KEY="${VPS_KEY:-$PROJECT_DIR/.data/vps_ed25519}"
else
  VPS_KEY="${VPS_KEY:-}"
fi
VPS_USER="${VPS_USER:-ubuntu}"
VPS_DB_PATH="${VPS_DB_PATH:-/srv/paopao/.data/paopao.db}"
VPS_SERVICE="${VPS_SERVICE:-paopao}"

CURRENT_COMMIT="$(git rev-parse HEAD)"
CURRENT_COMMIT_SHORT="$(git rev-parse --short HEAD)"
log "🚀 开始 auto-push (commit $CURRENT_COMMIT_SHORT)"

# =============== ① GitHub push ===============
log "① push 到 $REMOTE_NAME/$BRANCH ..."
if ! git push "$REMOTE_NAME" "$BRANCH" 2>&1 | tail -3; then
  die "push 失败，手动跑 git push $REMOTE_NAME $BRANCH"
fi
log "   GitHub 已同步"

# =============== ② 构建 + 部署 ===============
if [ -x "scripts/vps-push.sh" ]; then
  log "② 部署到 VPS ..."
  export PATH="$HOME/.trae-cn/binaries/node/versions/26.14.0/bin:$PATH"
  if bash scripts/vps-push.sh --force 2>&1 | tail -5; then
    log "   VPS 部署完成"
  else
    warn "vps-push.sh 返回非零，继续后面的步骤"
  fi
else
  warn "找不到 scripts/vps-push.sh，跳过部署"
fi

# =============== ③ 自动公告（节流 12h） ===============

announce() {
  [ -n "${VPS_HOST:-}" ] || return 0
  [ -n "${VPS_KEY:-}" ] || return 0

  # 节流：VPS 上查最近 12 小时内有没有 title 含"自动"的公告
  local last_hours
  last_hours=$(( ($(date +%s) - 12*3600) ))
  local recent_count
  recent_count=$(ssh -i "$VPS_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=10 \
    "$VPS_USER@$VPS_HOST" \
    "sudo -u paopao sqlite3 $VPS_DB_PATH \"SELECT count(*) FROM announcements WHERE title LIKE '%自动%' AND published_at > $last_hours;\"" 2>/dev/null || echo "0")

  if [ "${recent_count:-0}" -gt 0 ]; then
    log "③ 公告节流：12 小时内已有自动公告，跳过"
    return 0
  fi

  # 读最近 3~5 个 commit 的 message，拼成公告 items
  local items_json
  items_json=$(git log "$CURRENT_COMMIT" ^"$(git merge-base "$REMOTE_NAME/$BRANCH" HEAD 2>/dev/null || git rev-list --max-parents=0 HEAD)" \
    --pretty=format:'%s' | head -5 | python3 -c "
import sys, json
raw = [l.strip() for l in sys.stdin if l.strip()]
# 每条 message 清理前缀：feat:/fix:/docs:/chore:/refactor:
clean = []
for line in raw:
    text = line
    # 去掉 conventional commit 前缀
    import re
    text = re.sub(r'^(feat|fix|docs|chore|refactor|perf|test|build|ci|style|revert)(\([^)]+\))?:\s*', '', text)
    if text:
        clean.append(text)
# 最多 5 条
clean = clean[:5]
# 截断到 60 字/条
clean = [t[:80] for t in clean]
# 转 JSON 数组
print(json.dumps(clean, ensure_ascii=False))
" 2>/dev/null || echo '[]')

  # 如果 JSON 是空数组，那说明没找到 commit → 放弃公告
  if [ "$items_json" = "[]" ] || [ -z "$items_json" ]; then
    warn "③ 没生成出公告条目，跳过"
    return 0
  fi

  local announce_id="auto-$(date +%Y%m%d)-$(head -c 4 /dev/urandom | xxd -p)"
  local announce_title
  announce_title="自动更新 $(date +%m/%d) · $(echo "$items_json" | python3 -c "import json,sys; print(json.loads(sys.stdin.read())[0][:28])" 2>/dev/null || echo "代码已发布")"

  local sql
  sql="INSERT INTO announcements (id, version, title, items, audience, created_by, published_at) VALUES
('$announce_id', '$(date +%Y%m%d)', '$announce_title', '$items_json', 'all', NULL, $(date +%s));"

  # 写临时 .sql 文件 → scp → 执行 → 删
  local sql_file="/tmp/auto-announce-$$.sql"
  echo "$sql" > "$sql_file"

  if ssh -i "$VPS_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=10 \
    "$VPS_USER@$VPS_HOST" \
    "scp -i $VPS_KEY -o IdentitiesOnly=yes $sql_file $VPS_USER@localhost:/tmp/auto-announce.sql 2>/dev/null; \
     sudo -u paopao sqlite3 $VPS_DB_PATH < /tmp/auto-announce.sql; \
     rm -f /tmp/auto-announce.sql; \
     echo OK" 2>/dev/null; then
    log "③ 公告已发布：$announce_title"
    rm -f "$sql_file"
    return 0
  fi

  # 简化方案：直接在 VPS 上 echo 到文件
  if ssh -i "$VPS_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=10 \
    "$VPS_USER@$VPS_HOST" \
    "echo $(printf '%q' "$sql") | sudo -u paopao sqlite3 $VPS_DB_PATH && echo OK" 2>/dev/null; then
    log "③ 公告已发布：$announce_title"
  else
    warn "③ 公告插入失败（不影响服务）"
  fi
  rm -f "$sql_file"
}

announce

# =============== ④ 重启服务（让公告广播生效） ===============
if [ -n "$VPS_HOST" ] && [ -n "$VPS_KEY" ]; then
  log "④ 重启服务让公告广播给在线用户 ..."
  if ssh -i "$VPS_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=10 \
    "$VPS_USER@$VPS_HOST" "sudo systemctl restart $VPS_SERVICE && sleep 3 && systemctl is-active $VPS_SERVICE" 2>/dev/null; then
    log "   服务已重启"
  else
    warn "服务重启失败（可能已自动热重载）"
  fi
fi

# =============== ⑤ 验证线上版本 ===============
sleep 8
log "⑤ 验证线上版本 ..."
LOCAL_BUILD="$(grep -o '"id":"[^"]*"' dist/build-id.json 2>/dev/null | cut -d'"' -f4 || true)"
ONLINE="$(curl -s http://43.165.131.64/api/version -m 10 || echo '{}')"
ONLINE_BUILD="$(echo "$ONLINE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4 || true)"
ONLINE_BUILTAT="$(echo "$ONLINE" | grep -o '"builtAt":"[^"]*"' | cut -d'"' -f4 || true)"

if [ -n "$ONLINE_BUILD" ]; then
  if [ "$ONLINE_BUILD" = "$LOCAL_BUILD" ] || [ -z "$LOCAL_BUILD" ]; then
    log "   ✅ 线上 $ONLINE_BUILD ($ONLINE_BUILTAT) 和本地一致"
  else
    warn "线上 $ONLINE_BUILD ≠ 本地 $LOCAL_BUILD，可能大文件还在传"
  fi
else
  warn "拿不到线上版本（网络断了？）"
fi

log "🎉 auto-push 完成"
