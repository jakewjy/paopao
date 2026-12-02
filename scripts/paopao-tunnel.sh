#!/usr/bin/env bash
# Cloudflare 隧道：由 paopao-supervisor.sh 守护（掉线 / 无可用连接 / 网络切换会自动重启）。
# 配置在 .cfhome/config.yml：protocol http2 + edge-ip-version 4。
set -euo pipefail

cd "$(dirname "$0")/.."

CF="./.tools/cloudflared"
[ -x "$CF" ] || { echo "找不到 $CF" >&2; exit 1; }

# 有残留实例占着 metrics 端口时，新实例会直接退出（address already in use），
# 表现成守护进程每 5 秒重启一次。先把占端口的旧实例清掉。
for pid in $(lsof -nP -iTCP:20242 -sTCP:LISTEN -t 2>/dev/null || true); do
  [ "$pid" = "$$" ] || kill "$pid" 2>/dev/null || true
done
sleep 1

echo "[paopao-tunnel] $(date '+%F %T') starting"
exec "$CF" --config .cfhome/config.yml tunnel run
