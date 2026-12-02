#!/usr/bin/env bash
# 停掉 supervisor、API、隧道（只停本项目的进程，不碰别的 node）。
set -uo pipefail

cd "$(dirname "$0")/.."

PIDFILE=".data/paopao-supervisor.pid"

if [ -f "$PIDFILE" ]; then
  pid=$(cat "$PIDFILE" 2>/dev/null || true)
  if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    # 等它真的退出再返回：supervisor 的 cleanup 要先 TERM/KILL 子进程（最多约 8 秒），
    # 不等就立刻重启会撞上旧 cleanup 的 rm，把新 supervisor 的 pidfile 删掉。
    for i in $(seq 1 16); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.5
    done
    if kill -0 "$pid" 2>/dev/null; then
      echo "⚠ supervisor (pid=$pid) 8 秒内没退出，强制 kill -9"
      kill -9 "$pid" 2>/dev/null || true
    fi
    echo "✓ 已停止 supervisor (pid=$pid)"
  fi
  [ "$(cat "$PIDFILE" 2>/dev/null || true)" = "$pid" ] && rm -f "$PIDFILE"
else
  echo "· 没有 supervisor pid 文件"
fi

# 兜底：paopao-server.sh / paopao-tunnel.sh 会 exec 成 node / cloudflared，
# pkill 按脚本名匹配不到，所以先按端口清理（8787 生产 API、20242 隧道 metrics）。
for port in 8787 20242; do
  for p in $(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null || true); do
    kill "$p" 2>/dev/null || true
    sleep 1
    kill -0 "$p" 2>/dev/null && kill -9 "$p" 2>/dev/null || true
    case "$port" in
      8787) echo "✓ 已停止 API (pid=$p)" ;;
      20242) echo "✓ 已停止隧道 (pid=$p)" ;;
    esac
  done
done

# 再按启动脚本的特征清理一遍（防止子进程还没 exec 完就被抓到的极短窗口）
pkill -f 'paopao-server.sh' 2>/dev/null && echo "✓ 已停止 API" || true
pkill -f 'paopao-tunnel.sh' 2>/dev/null && echo "✓ 已停止隧道" || true
sleep 1
echo "完成"
