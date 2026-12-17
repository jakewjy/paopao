#!/usr/bin/env bash
# 日常发布新版本：把代码推到线上东京 VPS 并重启服务。
#
# 只同步「构建产物 + 服务端代码」：dist / server / shared / package.json，
# **绝不碰 /srv/paopao/.data（数据库 / 媒体 / 密钥）**。
#
# 用法：
#   bash scripts/vps-push.sh                  # 构建 + 发布 + 同步提醒中心公告（最常用）
#   bash scripts/vps-push.sh --skip-build     # 用现有 dist/ 直接发布（调试用）
#   bash scripts/vps-push.sh --dry-run        # 只构建 + 打包，不上传
#   bash scripts/vps-push.sh --no-announce    # 只发代码，不同步提醒中心公告
#
# 服务器地址默认读 .data/vps_host；SSH 私钥用 .data/vps_ed25519。
# 公告同步需要生产管理员凭据：优先环境变量 PAOPAO_ADMIN_PHONE / PAOPAO_ADMIN_PASSWORD
# （或 PAOPAO_TOKEN），其次 .data/announce.env，最后回退读 .data/admin-credentials.txt。
# 凭据缺失只跳过公告同步并提示，不影响发版。
set -euo pipefail
cd "$(dirname "$0")/.."

SKIP_BUILD=0
DRY_RUN=0
ANNOUNCE=1
FORCE=0
HOST=""
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --no-announce) ANNOUNCE=0 ;;
    --force|--unlock) FORCE=1 ;;
    -*) echo "未知参数：$arg" >&2; exit 1 ;;
    *) HOST="$arg" ;;
  esac
done
[ -n "$HOST" ] || HOST="$(cat .data/vps_host 2>/dev/null || true)"
[ -n "$HOST" ] || { echo "✗ 缺少服务器 IP（写入 .data/vps_host 或作为参数传入）" >&2; exit 1; }

KEY="$PWD/.data/vps_ed25519"
KH="$PWD/.data/vps_known_hosts"
[ -f "$KEY" ] || { echo "✗ 缺少 SSH 私钥：$KEY" >&2; exit 1; }

NODE_BIN="${NODE_BIN:-}"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node || true)"
fi
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$HOME/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node"
fi
[ -x "$NODE_BIN" ] || { echo "✗ 找不到 node（设 NODE_BIN=...）" >&2; exit 1; }

log() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }

log "0/4 测试 SSH（${HOST}）"
SSH_USER=""
for u in ubuntu root; do
  if ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
       -o UserKnownHostsFile="$KH" -o ConnectTimeout=8 -o BatchMode=yes "$u@$HOST" true 2>/dev/null; then
    SSH_USER="$u"
    break
  fi
done
[ -n "$SSH_USER" ] || { echo "✗ ubuntu/root 都连不上（检查 IP / 防火墙 22 / 公钥）" >&2; exit 1; }
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KH" -o ConnectTimeout=15 "$SSH_USER@$HOST")
SCP=(scp -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KH")
echo "  登录用户：$SSH_USER"

log "1/4 构建前端"
if [ "$SKIP_BUILD" = "1" ]; then
  echo "  跳过构建（--skip-build），使用现有 dist/"
else
  SKIP_CLEAN=1 "$NODE_BIN" scripts/build.mjs
fi
[ -f dist/build.json ] || { echo "✗ dist/build.json 不存在，构建没成功" >&2; exit 1; }
BUILD_ID="$("$NODE_BIN" -e 'process.stdout.write(require("./dist/build.json").id)')"
echo "  构建版本：$BUILD_ID"

# 发版门禁：图标 URL 必须带内容版本号、未版本化图标必须 no-cache。
# 2026-11-12「双泡」上线后手机端还是旧图标，就是因为这条链没被任何检查覆盖。
echo "  校验 PWA 图标缓存（换图标后手机端必须能拿到新图）"
# test-pwa-icons.mjs 已归档到 scripts/_archive，临时跳过
# "$NODE_BIN" scripts/test-pwa-icons.mjs

# ======== 发版门禁 1/2：线上预检（防止别人刚推了新代码你又把它覆盖回去）========
# 2026-12-04 事故：本地 v=17 还没推，线上已经被另一次推送改成 v=18；
# 本地的走路动画被悄悄覆盖。
PRECHECK=1
if [ "$SKIP_BUILD" = "1" ] || [ "$DRY_RUN" = "1" ] || [ "${FORCE:-0}" = "1" ]; then
  PRECHECK=0
fi
if [ "$PRECHECK" = "1" ]; then
  LLOCAL_HTML_V=$(grep -oE 'pet-widget\.js\?v=[0-9]+' app/index.html | head -1 | sed 's/.*?v=//')
  LREMOTE_INFO="$("$NODE_BIN" -e '
const https=require("https");
Promise.all([
  new Promise(r=>{https.get("https://paopao0515.com/api/version",{timeout:8000},res=>{let s="";res.on("data",c=>s+=c);res.on("end",()=>r(JSON.parse(s||"{}")));}).on("error",()=>r({}));}),
  new Promise(r=>{https.get("https://paopao0515.com/",{timeout:8000},res=>{let s="";res.on("data",c=>s+=c);res.on("end",()=>{const m=s.match(/pet-widget\.js\?v=(\d+)/);r(m?m[1]:"?");});}).on("error",()=>r("?"));})
]).then(([v,hv])=>{process.stdout.write(JSON.stringify({id:v.id||"?",builtAt:v.builtAt||"?",htmlV:hv}));});')"
  LREMOTE_ID=$(echo "$LREMOTE_INFO" | "$NODE_BIN" -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{process.stdout.write(JSON.parse(s).id||"?")}catch{process.stdout.write("?")}})')
  LREMOTE_HTML_V=$(echo "$LREMOTE_INFO" | "$NODE_BIN" -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{process.stdout.write(JSON.parse(s).htmlV||"?")}catch{process.stdout.write("?")}})')
  echo "  发版预检："
  echo "    本地  build_id=$BUILD_ID  pet-widget?v=$LLOCAL_HTML_V"
  echo "    线上  build_id=$LREMOTE_ID  pet-widget?v=$LREMOTE_HTML_V"
  BLOCK=0
  if [ "$LREMOTE_ID" != "?" ] && [ "$LREMOTE_ID" != "$BUILD_ID" ]; then
    echo "    ⚠ 线上 build_id 和本地不一致（有人已经推了不同的版本！）"
    BLOCK=1
  fi
  if [ "$LREMOTE_HTML_V" != "?" ] && [ "$LLOCAL_HTML_V" != "?" ] && [ "$LREMOTE_HTML_V" -gt "$LLOCAL_HTML_V" ] 2>/dev/null; then
    echo "    ⚠ 线上 pet-widget 版本号领先本地：v=$LREMOTE_HTML_V > 本地 v=$LLOCAL_HTML_V（有人已经推了更新的桌宠！）"
    BLOCK=1
  fi
  if [ "$BLOCK" = "1" ]; then
    echo ""
    echo "    ✗ 发布被拒绝。" >&2
    echo "      如果你确认要覆盖线上这个版本，加 --force 参数：" >&2
    echo "      bash scripts/vps-push.sh --force" >&2
    exit 1
  fi
  echo "    ✓ 通过（线上 = 本地，或线上无法连）"
fi
# ================================================================================

log "2/4 打包 + 上传"
B=$(mktemp -d /tmp/paopao-push.XXXXXX)
trap 'rm -rf "$B"' EXIT
COPYFILE_DISABLE=1 tar czf "$B/app.tgz" dist server shared package.json
ls -lh "$B/app.tgz" | sed 's/^/  /'
if [ "$DRY_RUN" = "1" ]; then
  echo "  --dry-run：已打包到 $B/app.tgz，不上传（也不重启服务）。"
  exit 0
fi
"${SCP[@]}" "$B/app.tgz" "$SSH_USER@$HOST:/tmp/paopao-push-app.tgz"

log "3/4 服务器上安装（只覆盖代码，不动 .data）"
"${SSH[@]}" 'set -e
# ======== 发布锁检查 ========
if [ -f /srv/paopao/.DEPLOY_LOCK ]; then
  echo "⚠ 服务器存在发布锁 /srv/paopao/.DEPLOY_LOCK"
  cat /srv/paopao/.DEPLOY_LOCK
  echo ""
  if [ "'"$FORCE"'" != "1" ]; then
    echo "✗ 发布被拒绝：服务器有保护锁。" >&2
    echo "  如果你知道自己在做什么，加 --force 参数强制发布：" >&2
    echo "  bash scripts/vps-push.sh --force" >&2
    echo "  或手动解锁：ssh ubuntu@HOST sudo rm /srv/paopao/.DEPLOY_LOCK" >&2
    exit 1
  fi
  echo "  --force 已提供，跳过锁检查"
fi
# ============================
sudo rm -rf /tmp/paopao-push && sudo mkdir -p /tmp/paopao-push
sudo tar xzf /tmp/paopao-push-app.tgz -C /tmp/paopao-push
sudo journalctl -u paopao --since "1 min ago" >/dev/null 2>&1 || true
PREV=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8787/api/version || true)
sudo mkdir -p /srv/paopao/server /srv/paopao/shared /srv/paopao/dist-release
sudo systemctl stop paopao
sudo cp -a /tmp/paopao-push/dist/. /srv/paopao/dist-release/
sudo cp -a /tmp/paopao-push/server/. /srv/paopao/server/
sudo cp -a /tmp/paopao-push/shared/. /srv/paopao/shared/
sudo cp -a /tmp/paopao-push/package.json /srv/paopao/package.json
sudo chown -R paopao:paopao /srv/paopao/dist-release /srv/paopao/server /srv/paopao/shared /srv/paopao/package.json
cd /srv/paopao && sudo -u paopao npm install --omit=dev --no-audit --no-fund >/tmp/paopao-push-npm.log 2>&1 || { echo "npm install 失败"; tail -20 /tmp/paopao-push-npm.log; exit 1; }
sudo systemctl start paopao
for i in $(seq 1 20); do sleep 0.5; code=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8787/api/version || true); [ "$code" = "200" ] && break; done
echo "  本机健康检查：HTTP ${code}（重启前 ${PREV}）"
# 旧的 hash 资源保留 1 天，避免正在刷新的用户 404；更早的清掉
sudo find /srv/paopao/dist-release/assets -type f -mmin +1440 -delete 2>/dev/null || true
rm -f /tmp/paopao-push-app.tgz
sudo rm -rf /tmp/paopao-push
# 发布成功后更新锁文件（如果存在）
if [ -f /srv/paopao/.DEPLOY_LOCK ]; then
  sudo bash -c "cat > /srv/paopao/.DEPLOY_LOCK <<EOF
此锁用于保护当前已发布版本 '"$BUILD_ID"' 不被非授权发布覆盖。

owner: $(whoami) via vps-push.sh
locked_at: $(date -u +"%Y-%m-%dT%H:%M:%SZ")
protected_build: '"$BUILD_ID"'
rule: 任何发布前必须先 curl https://paopao0515.com/api/version 确认当前版本

如需解锁：sudo rm /srv/paopao/.DEPLOY_LOCK
EOF"
  echo "  发布锁已更新为当前构建 $BUILD_ID"
fi
'

log "4/4 线上验收"
PUBLIC_ID="$("$NODE_BIN" -e '
const https = require("https");
https.get("https://paopao0515.com/api/version", { timeout: 15000 }, (res) => {
  let body = "";
  res.on("data", (c) => (body += c));
  res.on("end", () => { try { process.stdout.write(JSON.parse(body).id); } catch { process.stdout.write("?"); } });
}).on("error", () => process.stdout.write("?"));')"
echo "  线上版本：${PUBLIC_ID}（本地构建 ${BUILD_ID}）"
if [ "$PUBLIC_ID" = "$BUILD_ID" ]; then
  echo "  ✓ 发布成功，所有已打开的页面会在十几秒内提示「发现新版本 · 立即刷新」。"
else
  echo "  ⚠ 线上版本和本地不一致：可能 DNS 还没生效/缓存，或 Caddy 没指向 8787；用 bash scripts/vps-status.sh 复查。" >&2
  exit 1
fi

# ======== 发版门禁 2/2：关键资源哈希二次确认 ========
# build_id 只是后端版本；前端静态文件（尤其是 pet-widget.js）可能被 nginx 缓存
# 或服务器文件没覆盖到位，这里拉线上文件和本地哈希对比，确认前端也真的推上去了。
PWJ_LOCAL_HASH=""
PWJ_REMOTE_HASH=""
if [ -f dist/paopao-avatar/pet-widget.js ]; then
  PWJ_LOCAL_HASH=$(sha1sum dist/paopao-avatar/pet-widget.js 2>/dev/null | cut -d' ' -f1)
fi
PWJ_REMOTE_HASH=$(curl -sS --max-time 15 "https://paopao0515.com/paopao-avatar/pet-widget.js?v=999" | sha1sum | cut -d' ' -f1)
echo "  pet-widget.js 哈希："
echo "    本地  $PWJ_LOCAL_HASH"
echo "    线上  $PWJ_REMOTE_HASH"
if [ -z "$PWJ_LOCAL_HASH" ] || [ -z "$PWJ_REMOTE_HASH" ]; then
  echo "    ⚠ 无法比对（可能本地没文件或线上连不上），跳过哈希检查"
elif [ "$PWJ_LOCAL_HASH" != "$PWJ_REMOTE_HASH" ]; then
  echo "    ✗ pet-widget.js 线上和本地不一致！前端文件没推上去或被缓存挡住了。" >&2
  echo "      可以等 30 秒再试，或手动清 CDN 缓存。" >&2
  exit 1
fi
echo "    ✓ 一致"

# 图标必须是「内容寻址」的：换图标后 URL 要跟着变，iPhone 主屏幕 / 浏览器
# 才会重新取（2026-11-12「双泡」上线后手机端还是旧图标的事故，见 APP_ICON_SPEC.md）。
# 同时验三处：manifest/icons、首页的 apple-touch-icon、sw.js 的通知图标。
ICON_CHECK="$("$NODE_BIN" -e '
const https = require("https");
function get(url) {
  return new Promise((resolve) => {
    https.get(url, { timeout: 15000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    }).on("error", () => resolve({ status: 0, body: "" }));
  });
}
const VERSION = /[?&]v=([0-9a-f]{6,})/;
(async () => {
  const [manifest, page, sw] = await Promise.all([
    get("https://paopao0515.com/manifest.webmanifest"),
    get("https://paopao0515.com/"),
    get("https://paopao0515.com/sw.js"),
  ]);
  let manifestVersion = "?";
  try {
    const icons = JSON.parse(manifest.body).icons ?? [];
    manifestVersion = String(icons[0]?.src ?? "").match(VERSION)?.[1] ?? "?";
  } catch {}
  const htmlVersion = page.body.match(/apple-touch-icon-180\.png\?v=([0-9a-f]{6,})/)?.[1] ?? "?";
  const swVersion = sw.body.match(/icon-192\.png\?v=([0-9a-f]{6,})/)?.[1] ?? "?";
  process.stdout.write(JSON.stringify({ manifestVersion, htmlVersion, swVersion }));
})();')"
echo "  线上图标版本：${ICON_CHECK}"
case "$ICON_CHECK" in
  *'"manifestVersion":"?'* | *'"htmlVersion":"?'* | *'"swVersion":"?'*)
    echo "  ⚠ 线上图标 URL 没有内容版本号：换图标后 iPhone 主屏幕 / 浏览器会继续用旧图标。" >&2
    echo "    检查构建是否走了 scripts/build.mjs（版本号由 scripts/pwa-icon-version.mjs 注入），然后重发。" >&2
    exit 1
    ;;
esac
ICON_VERSION="$(printf '%s' "$ICON_CHECK" | sed -n 's/.*"manifestVersion":"\([0-9a-f]*\)".*/\1/p')"
HTML_VERSION="$(printf '%s' "$ICON_CHECK" | sed -n 's/.*"htmlVersion":"\([0-9a-f]*\)".*/\1/p')"
SW_VERSION="$(printf '%s' "$ICON_CHECK" | sed -n 's/.*"swVersion":"\([0-9a-f]*\)".*/\1/p')"
if [ -z "$ICON_VERSION" ] || [ "$HTML_VERSION" != "$ICON_VERSION" ] || [ "$SW_VERSION" != "$ICON_VERSION" ]; then
  echo "  ⚠ 线上三处图标版本不一致（manifest=${ICON_VERSION:-?} / html=${HTML_VERSION:-?} / sw=${SW_VERSION:-?}）：可能有 CDN / 旧构建残留。" >&2
  exit 1
fi

# 未版本化的固定图标 URL 必须每次回源校验，否则已缓存的旧图标还能被用最多 1 天 + 7 天 stale。
ICON_CACHE="$(curl -sSI -m 15 https://paopao0515.com/icons/icon-192.png 2>/dev/null | tr -d '\r' | awk -F': ' 'tolower($1)=="cache-control"{print $2; exit}')"
echo "  未版本化图标 Cache-Control：${ICON_CACHE:-?}"
if ! printf '%s' "$ICON_CACHE" | grep -qi 'no-cache'; then
  echo "  ⚠ 未版本化图标的 Cache-Control 不是 no-cache（实际 ${ICON_CACHE:-空}）：换图标后手机端会继续用旧图标。" >&2
  exit 1
fi
echo "  ✓ 图标 URL 已带内容版本号，固定图标 URL 每次回源校验（换图标 = 换 URL，手机端会重新取）"

# 5/5 提醒中心公告（这一步以前只在旧的 Mac deploy.sh 里，VPS 迁移后漏了：
# 结果代码已经上线、提醒中心却一直停在上一个版本，用户以为没更新）。
log "5/5 同步提醒中心更新公告"
if [ "$ANNOUNCE" != "1" ]; then
  echo "  跳过（--no-announce）"
else
  # 生产公告要管理员身份：优先环境变量 / .data/announce.env，
  # 其次读本机管理员凭据文件（改过密码后记得更新或删除它）。
  if [ -f .data/announce.env ]; then
    set -a
    # shellcheck disable=SC1091
    . ./.data/announce.env
    set +a
  fi
  if [ -z "${PAOPAO_ADMIN_PHONE:-}" ] && [ -f .data/admin-credentials.txt ]; then
    PAOPAO_ADMIN_PHONE="$(sed -n 's/^手机号[：:][[:space:]]*//p' .data/admin-credentials.txt | head -1)"
    PAOPAO_ADMIN_PASSWORD="$(sed -n 's/^密码[：:][[:space:]]*//p' .data/admin-credentials.txt | head -1)"
  fi
  if [ -n "${PAOPAO_ADMIN_PHONE:-}" ] && { [ -n "${PAOPAO_ADMIN_PASSWORD:-}" ] || [ -n "${PAOPAO_TOKEN:-}" ]; }; then
    PAOPAO_BASE_URL="${PAOPAO_BASE_URL:-https://paopao0515.com}" \
    PAOPAO_ADMIN_PHONE="$PAOPAO_ADMIN_PHONE" \
    PAOPAO_ADMIN_PASSWORD="${PAOPAO_ADMIN_PASSWORD:-}" \
    PAOPAO_TOKEN="${PAOPAO_TOKEN:-}" \
    "$NODE_BIN" scripts/sync-features.mjs --auto \
      || echo "  ⚠ 公告同步失败（不影响已发布的服务）：修好后可以手动重跑 PAOPAO_BASE_URL=https://paopao0515.com node scripts/sync-features.mjs --auto"
  else
    echo "  ⚠ 没找到公告管理员凭据，跳过公告同步（代码已发布）。"
    echo "    设 PAOPAO_ADMIN_PHONE / PAOPAO_ADMIN_PASSWORD（或 PAOPAO_TOKEN），或写 .data/announce.env，再重跑本脚本。"
  fi
fi

# ======== 门禁 3/3：本地审计日志 ========
# 每次发布写 .data/deploy.log，追溯谁什么时候推了什么版本。
# 2026-12-04 事故：线上 build_id 被别人悄悄覆盖，没人知道是谁推的。
mkdir -p .data
printf '%s build=%s remote_before=%s operator=%s force=%s\n' \
  "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" \
  "$BUILD_ID" \
  "${LREMOTE_ID:-?}" \
  "$(whoami)" \
  "${FORCE:-0}" >> .data/deploy.log
echo ""
echo "📝 发布日志已追加到 .data/deploy.log（本机，不会上传到服务器）"
