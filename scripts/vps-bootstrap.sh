#!/usr/bin/env bash
# 在腾讯云轻量（Ubuntu 24.04）上执行：装 Node 24 / Caddy，落盘程序和数据，注册 systemd 服务。
#
# 正常不需要手动跑：在 Mac 上执行 `bash scripts/vps-deploy.sh <公网IP>` 会自动上传文件并调用本脚本。
# 前提：/tmp 下已有 app.tgz、paopao.db、app-secret、ai-enc.key、ai-dist.tgz、media.tgz
set -euo pipefail

APP_DIR=/srv/paopao
DATA_DIR=$APP_DIR/.data
BACKUP_DIR=/srv/backup
DOMAIN=paopao0515.com

log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
die() { echo "✗ $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 root / sudo 执行"
for f in app.tgz paopao.db app-secret; do
  [ -f "/tmp/$f" ] || die "找不到 /tmp/${f}（先在 Mac 上跑 scripts/vps-deploy.sh 上传）"
done

log "1/7 系统依赖"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl gnupg ca-certificates rsync sqlite3 ufw

log "2/7 Node 24（服务端用 node:sqlite，要求 >= 22.18；跟本机生产同一个大版本）"
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node -v

log "3/7 Caddy（自动 HTTPS）"
if ! command -v caddy >/dev/null 2>&1; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

log "4/7 用户和目录"
id paopao >/dev/null 2>&1 || useradd -m -s /bin/bash paopao
mkdir -p "$APP_DIR" "$DATA_DIR/media" "$BACKUP_DIR"
chown -R paopao:paopao "$APP_DIR" "$BACKUP_DIR"

log "5/7 落盘代码和数据"
tar xzf /tmp/app.tgz -C "$APP_DIR"
[ -f /tmp/ai-dist.tgz ] && tar xzf /tmp/ai-dist.tgz -C "$DATA_DIR"
if [ -f /tmp/media.tar ]; then tar xf /tmp/media.tar -C "$DATA_DIR"; fi
cp -p /tmp/paopao.db "$DATA_DIR/paopao.db"
cp -p /tmp/app-secret "$DATA_DIR/app-secret"
[ -f /tmp/ai-enc.key ] && cp -p /tmp/ai-enc.key "$DATA_DIR/ai-enc.key"
chmod 600 "$DATA_DIR/app-secret" "$DATA_DIR/ai-enc.key" 2>/dev/null || true
chown -R paopao:paopao "$APP_DIR"

log "6/7 安装依赖 + systemd"
cd "$APP_DIR"
sudo -u paopao npm install --omit=dev --no-audit --no-fund
printf 'APP_SECRET=%s\n' "$(cat "$DATA_DIR/app-secret")" > "$APP_DIR/.env"
chown paopao:paopao "$APP_DIR/.env"
chmod 600 "$APP_DIR/.env"

cat > /etc/systemd/system/paopao.service <<'UNIT'
[Unit]
Description=Paopao API (Node)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=paopao
Group=paopao
WorkingDirectory=/srv/paopao
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=8787
Environment=DB_PATH=/srv/paopao/.data/paopao.db
Environment=STATIC_DIR=/srv/paopao/dist-release
# BYOK-only：平台默认 AI Key 不再替普通用户兜底，用户在自己的设备里接入自己的 API Key。
# 想恢复平台额度兜底，把这里改成 1（或删掉这行）后 systemctl daemon-reload && restart paopao。
Environment=AI_SHARED_KEY=0
EnvironmentFile=/srv/paopao/.env
ExecStart=/usr/bin/node server/src/index.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable paopao >/dev/null 2>&1
systemctl restart paopao

log "7/7 防火墙 + 自检"
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

code=""
for i in $(seq 1 25); do
  code=$(curl -sS -o /dev/null -w '%{http_code}' -m 2 http://127.0.0.1:8787/api/version 2>/dev/null || true)
  [ "$code" = "200" ] && break
  sleep 1
done
if [ "$code" != "200" ]; then
  echo "✗ 本机 API 没起来（code=${code}），日志："
  journalctl -u paopao -n 60 --no-pager || true
  exit 1
fi
echo "✓ 本机 API 200"
echo "✓ 数据：$(du -sh "$DATA_DIR" | cut -f1)  程序：$(du -sh "$APP_DIR/dist-release" | cut -f1)"

cat <<EOF

下一步（在 Mac 上做）：
  1) 腾讯云控制台 → 轻量实例 → 防火墙：放行 22 / 80 / 443
  2) Cloudflare DNS：把 paopao0515.com 和 www 的 CNAME 改成 A 记录 → 本机公网 IP，代理状态关掉（灰云）
  3) 改完在 Mac 上跑：bash scripts/vps-cutover.sh <公网IP>
EOF
