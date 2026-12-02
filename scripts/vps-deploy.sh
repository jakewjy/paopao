#!/usr/bin/env bash
# 从这台 Mac 把泡泡的代码 + 数据推到云服务器，并在服务器上装好 systemd 服务。
#
# 用法：
#   bash scripts/vps-deploy.sh <服务器公网IP>
#
# 前提：
#   - .data/vps_ed25519 私钥存在，且公钥已装进服务器的 ubuntu 用户
#   - 腾讯云控制台防火墙已放行 22
set -euo pipefail
cd "$(dirname "$0")/.."

HOST="${1:-}"
[ -n "$HOST" ] || { echo "用法: bash scripts/vps-deploy.sh <服务器公网IP>" >&2; exit 1; }

KEY="$PWD/.data/vps_ed25519"
KH="$PWD/.data/vps_known_hosts"
[ -f "$KEY" ] || { echo "✗ 缺少 SSH 私钥：$KEY" >&2; exit 1; }

# 自动判断登录用户：云镜像默认 ubuntu；如果公钥装到了 root 名下也能用
SSH_USER=""
for u in ubuntu root; do
  if ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
       -o UserKnownHostsFile="$KH" -o ConnectTimeout=8 -o BatchMode=yes "$u@$HOST" true 2>/dev/null; then
    SSH_USER="$u"; break
  fi
done
[ -n "$SSH_USER" ] || { echo "✗ ubuntu/root 都连不上（检查 IP、防火墙 22、公钥是否装好）" >&2; exit 1; }
echo "  登录用户：$SSH_USER"

SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KH" -o ConnectTimeout=10 "$SSH_USER@$HOST")
SCP=(scp -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KH")
log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }

log "0/4 测试 SSH"
if ! "${SSH[@]}" 'echo "✓ $(whoami)@$(hostname)  $(. /etc/os-release && echo $PRETTY_NAME)"'; then
  cat >&2 <<'EOF'
✗ 连不上服务器，检查三件事：
  1. 公网 IP 是否填对（控制台 → 轻量实例列表里的「公网 IP」）
  2. 控制台「防火墙」是否放行 22 端口
  3. 公钥是否已装进 ubuntu 用户（在控制台网页终端里执行过那行 authorized_keys 命令）
EOF
  exit 1
fi

# 安全护栏（2026-11-12 迁移完成后加）：服务器已经在跑线上服务时，再跑本脚本
# 会把本机 .data/paopao.db 整库覆盖到线上——而本机库已是迁移前的旧快照，
# 会把迁移后产生的消息/媒体全部冲掉。日常发版请用 scripts/vps-push.sh。
if "${SSH[@]}" 'systemctl is-active --quiet paopao' 2>/dev/null && [ "${VPS_ALLOW_DB_OVERWRITE:-0}" != "1" ]; then
  cat >&2 <<'EOF'
✗ 服务器上 paopao.service 已经在跑。
  本脚本是「首次迁移 / 数据恢复」用的，会用本机 .data/paopao.db 覆盖线上数据库。
  日常发版请用：bash scripts/vps-push.sh
  确实要覆盖线上数据（危险）：VPS_ALLOW_DB_OVERWRITE=1 bash scripts/vps-deploy.sh <IP>
EOF
  exit 1
fi

log "1/4 本机打包（热备份数据库 + 代码 + 媒体）"
B=$(mktemp -d /tmp/paopao-bundle.XXXXXX)
trap 'rm -rf "$B"' EXIT
sqlite3 .data/paopao.db ".backup '$B/paopao.db'"
cp -p .data/app-secret .data/ai-enc.key "$B/"
COPYFILE_DISABLE=1 tar czf "$B/app.tgz" dist-release server shared package.json
COPYFILE_DISABLE=1 tar cf "$B/media.tar" -C .data media
COPYFILE_DISABLE=1 tar czf "$B/ai-dist.tgz" -C .data ai-dist
ls -lh "$B" | sed 's/^/  /'

log "2/4 上传到服务器 /tmp（媒体 $(du -sh .data/media | cut -f1)，第一次会慢一点）"
"${SCP[@]}" "$B/app.tgz" "$B/media.tar" "$B/ai-dist.tgz" "$B/paopao.db" "$B/app-secret" "$B/ai-enc.key" "ubuntu@$HOST:/tmp/"

log "3/4 服务器上安装（Node 24 / Caddy / systemd / 防火墙）"
"${SSH[@]}" 'sudo bash -s' < scripts/vps-bootstrap.sh

log "4/4 完成"
echo "$HOST" > .data/vps_host
cat <<EOF

服务器已装好（应用只监听 127.0.0.1:8787，公网暂时还访问不到，正常）。

接下来两步：
  1) 腾讯云控制台 → 轻量实例 → 防火墙：放行 22 / 80 / 443
  2) Cloudflare DNS：把 paopao0515.com 和 www 的 CNAME 改成
       A 记录 → $HOST
     代理状态切到「仅 DNS」（灰云）
     改完告诉我，我跑 scripts/vps-cutover.sh 做最后同步 + 开 HTTPS + 验收
EOF
