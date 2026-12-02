#!/usr/bin/env bash
# 安装/更新开机自启：com.paopao.server（API + 静态页）与 com.paopao.tunnel（Cloudflare 隧道）。
#
#   bash scripts/install-autostart.sh
#
# 之后：
#   launchctl kickstart -k gui/$(id -u)/com.paopao.server   重启 API（发布新代码）
#   launchctl kickstart -k gui/$(id -u)/com.paopao.tunnel   重启隧道
#   bash scripts/paopao-status.sh                           看状态
# 卸载：
#   launchctl bootout gui/$(id -u)/com.paopao.server
#   launchctl bootout gui/$(id -u)/com.paopao.tunnel
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
AGENTS="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"

mkdir -p "$AGENTS" logs
chmod +x scripts/paopao-server.sh scripts/paopao-tunnel.sh

for name in com.paopao.server com.paopao.tunnel; do
  sed "s|__ROOT__|$ROOT|g" "scripts/launchd/$name.plist" > "$AGENTS/$name.plist"
  launchctl bootout "gui/$UID_NUM/$name" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_NUM" "$AGENTS/$name.plist"
  launchctl enable "gui/$UID_NUM/$name"
  echo "✓ $name 已安装并启动"
done

echo
echo "看状态：bash scripts/paopao-status.sh"
