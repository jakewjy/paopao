#!/usr/bin/env bash
# 一条命令看泡泡的公网链路状态。用完可以直接把输出发给别人。
set -uo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }

say "守护进程 (supervisor)"
sup=$(cat .data/paopao-supervisor.pid 2>/dev/null || true)
if [ -n "${sup:-}" ] && kill -0 "$sup" 2>/dev/null; then
  echo "  ✓ 运行中 (pid=$sup)：API 卡死 / 隧道掉线 / 网络出口切换 都会自动重启"
  echo "  最近记录："
  tail -5 logs/supervisor.log 2>/dev/null | sed 's/^/    /'
else
  echo "  ✗ 没有在运行 → nohup bash scripts/paopao-supervisor.sh >> logs/supervisor.log 2>&1 &"
fi

say "网络出口"
iface=$(route -n get default 2>/dev/null | awk '/interface:/{print $2; exit}')
gw=$(route -n get default 2>/dev/null | awk '/gateway:/{print $2; exit}')
ip=$(ipconfig getifaddr "${iface:-en0}" 2>/dev/null || true)
echo "  ${iface:-?}｜网关 ${gw:-?}｜本机 ${ip:-?}"
echo "  注意：Wi-Fi 和 iPhone 热点同时开会来回切，隧道连接会跟着断（守护会自动重启隧道）"

say "本机 API (127.0.0.1:8787)"
curl -sS -o /dev/null -w '  code=%{http_code}  time=%{time_total}s\n' -m 5 \
  http://127.0.0.1:8787/api/version || echo "  ✗ 没有响应"

say "会话密钥"
if [ -s .data/app-secret ]; then
  echo "  .data/app-secret 已配置（$(stat -f '%Sp' .data/app-secret)）"
else
  echo "  ⚠ 没有 .data/app-secret（scripts/paopao-server.sh 首次启动会自动生成）"
fi

say "安全响应头 (127.0.0.1:8787)"
curl -sS -m 5 -D - -o /dev/null http://127.0.0.1:8787/api/health 2>/dev/null \
  | grep -iE '^(content-security-policy|x-frame-options|strict-transport-security|permissions-policy|x-content-type-options)' \
  | sed 's/^/  /' || echo "  ✗ 缺少安全响应头"

say "macOS 防火墙"
/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null | sed 's/^/  /' \
  || echo "  (读不到防火墙状态，一般是没有权限)"

say "隧道连接 (127.0.0.1:20242/ready)"
curl -sS -m 5 http://127.0.0.1:20242/ready || echo "  ✗ 隧道没在跑"
echo

say "公网 https://paopao0515.com （连续 5 次）"
ok=0; fail=0
for i in 1 2 3 4 5; do
  out=$(curl -sS -o /dev/null -w '%{http_code} %{time_starttransfer}' -m 15 \
    https://paopao0515.com/api/version 2>/dev/null)
  code=${out%% *}; ttfb=${out##* }
  if [ "$code" = "200" ]; then ok=$((ok+1)); else fail=$((fail+1)); fi
  printf '  #%d code=%s ttfb=%ss\n' "$i" "$code" "$ttfb"
done
printf '  成功 %d / 失败 %d\n' "$ok" "$fail"

say "最近日志"
echo "-- server --"; tail -3 logs/server.log 2>/dev/null || echo "  (无)"
echo "-- tunnel --"; tail -3 logs/tunnel.err.log logs/tunnel.log 2>/dev/null || echo "  (无)"
