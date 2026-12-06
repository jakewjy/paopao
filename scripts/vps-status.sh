#!/usr/bin/env bash
# 从 Mac 远程检查东京服务器（不用登录服务器）。用法：bash scripts/vps-status.sh
set -uo pipefail
cd "$(dirname "$0")/.."

HOST="${1:-$(cat .data/vps_host 2>/dev/null || echo <YOUR_SERVER_IP>)}"
KEY="$PWD/.data/vps_ed25519"
KH="$PWD/.data/vps_known_hosts"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
  -o UserKnownHostsFile="$KH" -o ConnectTimeout=10 -o BatchMode=yes "ubuntu@$HOST")
say() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }

say "服务器 $HOST"
if ! "${SSH[@]}" true 2>/dev/null; then
  echo "  ✗ SSH 连不上（服务器挂了？网络断了？）"
  exit 1
fi
"${SSH[@]}" 'echo "  系统: $(. /etc/os-release && echo $PRETTY_NAME)  运行: $(uptime -p)"; echo "  负载: $(cut -d" " -f1-3 /proc/loadavg)"; free -m | awk "/Mem:/{printf \"  内存: %s/%s MB\n\", \$3, \$2}"; df -h / | awk "NR==2{printf \"  磁盘: %s/%s (%s 已用)\n\", \$3, \$2, \$5}"'

say "服务"
"${SSH[@]}" 'for s in paopao caddy cloudflared-paopao; do printf "  %-22s %s\n" "$s" "$(systemctl is-active "$s" 2>/dev/null)"; done'

say "服务器本机自检"
"${SSH[@]}" 'curl -sS -m 5 -o /dev/null -w "  Node API  code=%{http_code}\n" http://127.0.0.1:8787/api/version; curl -sS -m 5 -o /dev/null -w "  HTTPS     code=%{http_code}\n" --resolve paopao0515.com:443:127.0.0.1 https://paopao0515.com/api/version; sqlite3 /srv/paopao/.data/paopao.db "select \"  消息数    \" || count(*) from messages;"'

say "公网（从这台 Mac 直连）"
ok=0; fail=0
for i in 1 2 3 4 5; do
  out=$(curl -sS -o /dev/null -m 15 -w '%{http_code} %{time_starttransfer} %{remote_ip}' https://paopao0515.com/api/version 2>/dev/null || echo "000 0 超时")
  code=${out%% *}; rest=${out#* }; ttfb=${rest%% *}; ip=${rest##* }
  [ "$code" = "200" ] && ok=$((ok + 1)) || fail=$((fail + 1))
  printf '  #%d code=%s ttfb=%ss ip=%s\n' "$i" "$code" "$ttfb" "$ip"
done
printf '  成功 %d / 失败 %d\n' "$ok" "$fail"

say "最近日志"
"${SSH[@]}" 'journalctl -u paopao -n 5 --no-pager | tail -5'
