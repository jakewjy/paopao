#!/usr/bin/env bash
# DNS 已经指向新服务器之后执行：冻结本机写入 → 最后一次数据同步 → 开 Caddy HTTPS → 验收。
#
# 用法：bash scripts/vps-cutover.sh <服务器公网IP>
set -euo pipefail
cd "$(dirname "$0")/.."

HOST="${1:-}"
DOMAIN=paopao0515.com
[ -n "$HOST" ] || { echo "用法: bash scripts/vps-cutover.sh <服务器公网IP>" >&2; exit 1; }

KEY="$PWD/.data/vps_ed25519"
KH="$PWD/.data/vps_known_hosts"
SSH_USER=""
for u in ubuntu root; do
  if ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
       -o UserKnownHostsFile="$KH" -o ConnectTimeout=8 -o BatchMode=yes "$u@$HOST" true 2>/dev/null; then
    SSH_USER="$u"; break
  fi
done
[ -n "$SSH_USER" ] || { echo "✗ 连不上服务器（检查 IP / 防火墙 22 / SSH 公钥）" >&2; exit 1; }
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KH" -o ConnectTimeout=10 "$SSH_USER@$HOST")
SCP=(scp -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KH")
RSYNC_SSH="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$KH"
log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }

log "0/5 DNS 检查"
dns_ip=$(dig +short A "$DOMAIN" 2>/dev/null | tail -1)
echo "  $DOMAIN -> ${dns_ip:-（无 A 记录）}"
if [ "$dns_ip" != "$HOST" ]; then
  echo "⚠ 本地 DNS 还没更新（TTL 内正常）。下面用 --resolve 强制指向新服务器来验证；" \
       "如果 5 分钟后 dig 还不是 ${HOST}，说明 Cloudflare 记录没改对（要 A 记录 + 灰云）。"
fi

log "1/5 冻结本机写入（停 API + 隧道；访客会短暂看到 502/1033，约 2~3 分钟）"
bash scripts/paopao-stop.sh || true

log "2/5 最后一次同步数据库 + 媒体"
sqlite3 .data/paopao.db ".backup '/tmp/paopao-final.db'"
"${SSH[@]}" 'mkdir -p /tmp/paopao-media-delta'
"${SCP[@]}" /tmp/paopao-final.db "$SSH_USER@$HOST:/tmp/paopao-final.db"
rsync -az --delete -e "$RSYNC_SSH" .data/media/ "$SSH_USER@$HOST:/tmp/paopao-media-delta/"
rm -f /tmp/paopao-final.db
echo "  ✓ 数据已同步（媒体 $(du -sh .data/media | cut -f1)）"

log "3/5 服务器落库 + 重启 + 配置 Caddy"
"${SSH[@]}" 'sudo bash -s' <<'REMOTE'
set -euo pipefail
systemctl stop paopao
cp /tmp/paopao-final.db /srv/paopao/.data/paopao.db
chown paopao:paopao /srv/paopao/.data/paopao.db
rsync -a --delete /tmp/paopao-media-delta/ /srv/paopao/.data/media/
chown -R paopao:paopao /srv/paopao/.data
systemctl start paopao
cat > /etc/caddy/Caddyfile <<'CADDY'
paopao0515.com, www.paopao0515.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8787
}
CADDY
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy 2>/dev/null || systemctl restart caddy
REMOTE

log "4/5 等 HTTPS 证书（Let's Encrypt，最多约 2 分钟）"
code=""
for i in $(seq 1 60); do
  code=$(curl -sS -o /dev/null -w '%{http_code}' -m 5 \
    --resolve "$DOMAIN:443:$HOST" "https://$DOMAIN/api/version" 2>/dev/null || true)
  [ "$code" = "200" ] && break
  sleep 2
done
if [ "$code" != "200" ]; then
  echo "✗ 证书/HTTPS 没起来（code=${code}）。在服务器上查：journalctl -u caddy -n 80 --no-pager" >&2
  echo "  数据已经在新机器上了；修好 Caddy 后重跑本脚本的第 4/5 步即可。"
  exit 1
fi
echo "  ✓ https://$DOMAIN/api/version = 200"

log "5/5 验收"
ok=0; fail=0
for i in 1 2 3 4 5; do
  c=$(curl -sS -o /dev/null -w '%{http_code}' -m 15 --resolve "$DOMAIN:443:$HOST" "https://$DOMAIN/api/version" 2>/dev/null || true)
  w=$(curl -sS -o /dev/null -w '%{http_code}' -m 15 --resolve "www.$DOMAIN:443:$HOST" "https://www.$DOMAIN/api/version" 2>/dev/null || true)
  [ "$c" = "200" ] && ok=$((ok+1)) || fail=$((fail+1))
  printf '  #%d apex=%s www=%s\n' "$i" "$c" "$w"
done
echo "==== 结果：apex 成功 $ok / 失败 $fail ===="
[ "$fail" -eq 0 ] || { echo "✗ 有失败，先不要关旧环境，查日志：journalctl -u paopao -u caddy -n 80 --no-pager" >&2; exit 1; }

cat <<EOF

✅ 切换完成：
  - 新服务器：${HOST}（Node 服务 + Caddy HTTPS，systemd 自动重启）
  - 本机 Mac 的 API / 隧道已停止（不会再 1033）

还需要你确认的事：
  1) 手机 4G 打开 https://$DOMAIN 登录、收发消息、通话试一下
  2) Cloudflare DNS 里 apex/www 都是 A 记录 + 灰云（不是橙色代理、不是 CNAME 到 cfargotunnel）
  3) 观察 24 小时；要回滚随时把 DNS 改回隧道 CNAME、Mac 上跑：
       nohup bash scripts/paopao-supervisor.sh >> logs/supervisor.log 2>&1 &
EOF
