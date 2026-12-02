#!/usr/bin/env bash
# 把泡泡挂到 paopao0515.com 上（Cloudflare 命名隧道）
#
# 前置条件（必须先完成，否则本脚本会失败）：
#   1. 阿里云域名实名认证已通过（否则域名是 clientHold/serverHold，解析被冻结）
#   2. paopao0515.com 已添加到 Cloudflare 账号，且 NS 已改过去、状态 Active
#   3. 本地服务在 8787 端口跑着
#
# 用法：bash scripts/setup-domain.sh
set -euo pipefail

cd "$(dirname "$0")/.."

CF="./.tools/cloudflared"
TUNNEL="paopao"
DOMAIN="paopao0515.com"
LOCAL="http://127.0.0.1:8787"
CFDIR="$HOME/.cloudflared"
CONF="$CFDIR/config.yml"
CRED="$CFDIR/$TUNNEL.json"

say() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }

# ---------------------------------------------------------------- 0
say "0/5 检查本地服务"
if ! curl -fsS -o /dev/null -m 3 "$LOCAL/"; then
  echo "✗ $LOCAL 没有响应。先在另一个终端跑：pnpm lan" >&2
  exit 1
fi
echo "✓ $LOCAL 正常"

# ---------------------------------------------------------------- 1
say "1/5 登录 Cloudflare"
mkdir -p "$CFDIR"
if [ -f "$CFDIR/cert.pem" ]; then
  echo "✓ 已有登录凭证，跳过"
else
  echo "即将打开浏览器，请选中 paopao0515.com 所在的账号"
  "$CF" tunnel login
fi

# ---------------------------------------------------------------- 2
say "2/5 创建隧道 $TUNNEL"
if [ -f "$CRED" ]; then
  echo "✓ 凭证已存在，跳过"
else
  if out=$("$CF" tunnel create "$TUNNEL" 2>&1); then
    echo "$out"
    uuid=$(printf '%s\n' "$out" \
      | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' \
      | head -1)
    if [ -n "$uuid" ] && [ -f "$CFDIR/$uuid.json" ]; then
      mv "$CFDIR/$uuid.json" "$CRED"
    fi
  else
    echo "$out"
    if printf '%s' "$out" | grep -qi "already exist"; then
      echo "隧道同名已存在，复用"
      uuid=$("$CF" tunnel list 2>/dev/null | awk -v n="$TUNNEL" '$2==n {print $1; exit}')
      if [ -n "${uuid:-}" ] && [ -f "$CFDIR/$uuid.json" ]; then
        cp "$CFDIR/$uuid.json" "$CRED"
      fi
    else
      exit 1
    fi
  fi
fi
[ -f "$CRED" ] || { echo "✗ 没找到凭证文件 $CRED" >&2; exit 1; }
echo "✓ 凭证：$CRED"

# ---------------------------------------------------------------- 3
say "3/5 绑定 DNS"
for host in "$DOMAIN" "www.$DOMAIN"; do
  if "$CF" tunnel route dns "$TUNNEL" "$host" 2>&1 | tee /dev/stderr | grep -qi "already exists"; then
    echo "  $host 已存在，跳过"
  fi
  echo "✓ $host"
done

# ---------------------------------------------------------------- 4
say "4/5 写配置"
cat > "$CONF" <<YAML
tunnel: $TUNNEL
credentials-file: $CRED
protocol: http2

ingress:
  - hostname: $DOMAIN
    service: $LOCAL
  - hostname: www.$DOMAIN
    service: $LOCAL
  - service: http_status:404
YAML
echo "✓ $CONF"

# ---------------------------------------------------------------- 5
say "5/5 启动隧道"
echo "地址：https://$DOMAIN"
echo "按 Ctrl+C 停止"
exec "$CF" tunnel --config "$CONF" run "$TUNNEL"
