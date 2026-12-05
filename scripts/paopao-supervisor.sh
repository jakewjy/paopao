#!/usr/bin/env bash
# 极简守护进程：服务或隧道挂了就自动拉起，并且检查「是不是真的能用」。
#
# 除了「进程还在不在」，还检查三层：
#   - API：连续 6 次（约 30 秒）调不通 /api/version 就重启服务端；
#   - 隧道：新实例先给 45~180 秒建连宽限；宽限过后连续 3 次（约 15~25 秒）
#     /ready 里 readyConnections = 0 就重启 cloudflared；
#   - 网络出口：默认路由/本机 IP 变了（Wi-Fi ↔ iPhone 热点）就主动重启隧道，
#     因为每次切换都会把 cloudflared 到边缘的 4 条连接一起断掉；
#   - 退避：cloudflared 拉起 20 秒内就退出（断网 / 本机 DNS 还没恢复）时，
#     按 5→10→20→40→60 秒退避重试，避免每 5 秒空转一次。
#
# 为什么隧道要查连接数：2026-11-11 20:58 实测 cloudflared 进程还在、metrics 端口
# 也还在响应，但 4 条边缘连接全断了，之后 10 分钟没有发起任何重连（日志停在
# "Connection terminated ... control stream"），访客一直看到 Cloudflare 1033。
# 旧版守护只用 kill -0 看进程存活，于是永远不会重启它 —— 进程活着 ≠ 隧道能用。
# 手动 kill 掉 cloudflared 后 5 秒隧道就恢复，说明重启有效，缺的只是自动判定。
#
# 为什么不用 launchd：项目在 ~/Downloads 下，macOS 的 TCC 会拒绝 launchd
# 启动的进程读取这个目录（报 "Operation not permitted"），守护会一直失败。
# 等把项目挪到 ~/ 下（例如 ~/Paopao），再用 scripts/install-autostart.sh 换成真正的开机自启。
#
#   nohup bash scripts/paopao-supervisor.sh >> logs/supervisor.log 2>&1 &
#   bash scripts/paopao-stop.sh      # 停止
#
# 守护日志：logs/supervisor.log，服务日志：logs/server.log / logs/tunnel.log
set -uo pipefail

cd "$(dirname "$0")/.."
mkdir -p logs
# 日志里有手机号等运营信息：只允许当前用户读写（SECURITY.md 日志隐私）。
umask 077
chmod 700 logs 2>/dev/null || true
chmod 600 logs/*.log 2>/dev/null || true

PIDFILE=".data/paopao-supervisor.pid"

if [ -f "$PIDFILE" ]; then
  old=$(cat "$PIDFILE" 2>/dev/null || true)
  if [ -n "${old:-}" ] && kill -0 "$old" 2>/dev/null; then
    echo "supervisor 已在运行 (pid=$old)，先执行 bash scripts/paopao-stop.sh" >&2
    exit 1
  fi
fi
echo $$ > "$PIDFILE"

SERVER_PID=""
TUNNEL_PID=""

# ---- 健康检查参数 ----
TICK=5                        # 每 5 秒检查一次
API_URL="http://127.0.0.1:8787/api/version"
TUNNEL_READY_URL="http://127.0.0.1:20242/ready"
API_FAIL_LIMIT=6              # API 连续 6 次不通（约 30 秒）就重启
TUNNEL_FAIL_LIMIT=3           # 隧道连续 3 次没有可用连接就重启
TUNNEL_GRACE_BASE=45          # 新拉起的隧道先给 45 秒建连，不判定
TERM_WAIT=5                   # 重启前给 5 秒优雅退出，还不退就 kill -9

API_FAILS=0
TUNNEL_UNREADY=0
TUNNEL_STRIKES=0              # 连续几轮「拉起了却没连上」，用来放大下次宽限
TUNNEL_READY_AFTER=0
TUNNEL_STARTED_AT=0           # 本实例拉起时刻（判断是不是「短命退出」）
TUNNEL_FAST_EXITS=0           # 连续「拉起不到 20 秒就退出」的次数，用来退避
TUNNEL_NEXT_START=0           # 退避期间不允许再拉起隧道
API_RESTARTS=0
TUNNEL_RESTARTS=0
BEAT=0

log() { echo "[supervisor] $(date '+%F %T') $*"; }

api_ok() {
  local code
  code=$(curl -sS -o /dev/null -w '%{http_code}' -m 4 "$API_URL" 2>/dev/null || true)
  [ "$code" = "200" ]
}

# 隧道就绪 = metrics 的 /ready 返回 200 且 readyConnections > 0。
# 可用时：{"status":200,"readyConnections":4,...}
# 掉线但进程还活着：{"status":503,"readyConnections":0,...}
tunnel_ready() {
  local body n
  body=$(curl -sS -m 3 "$TUNNEL_READY_URL" 2>/dev/null || true)
  n=$(printf '%s' "$body" | grep -o '"readyConnections": *[0-9][0-9]*' | head -1 | cut -d: -f2)
  [ -n "${n:-}" ] && [ "$n" -gt 0 ] 2>/dev/null
}

# 当前默认出口：网卡｜网关｜本机 IP。Mac 同时开着 Wi-Fi 和 iPhone 热点时，
# 系统会在两者之间来回切，这个值就会变；每次切换都会把 cloudflared 到边缘的
# 4 条 TCP 连接一起带走，所以要立刻重启隧道换新连接。
net_id() {
  local iface gw ip
  iface=$(route -n get default 2>/dev/null | awk '/interface:/{print $2; exit}')
  gw=$(route -n get default 2>/dev/null | awk '/gateway:/{print $2; exit}')
  [ -n "${iface:-}" ] || { echo "unknown"; return 0; }
  ip=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
  echo "${iface}|${gw:-?}|${ip:-?}"
}

# 先 TERM 再 KILL：连接管理卡死的 cloudflared 收到 TERM 往往不退出，
# 只有 kill -9 才能把 metrics 端口 20242 放出来给新实例。
stop_child() {
  local pid="$1" name="$2" i
  [ -n "$pid" ] || return 0
  kill "$pid" 2>/dev/null || true
  for i in $(seq 1 "$TERM_WAIT"); do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 1
  done
  log "$name (pid=$pid) ${TERM_WAIT}s 内没退出，kill -9"
  kill -9 "$pid" 2>/dev/null || true
  return 0
}

cleanup() {
  trap - INT TERM EXIT
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null || true
  sleep 2
  # 万一是卡死的实例，TERM 不管用，兜底 KILL（SQLite WAL 能自行恢复）。
  [ -n "$SERVER_PID" ] && kill -9 "$SERVER_PID" 2>/dev/null || true
  [ -n "$TUNNEL_PID" ] && kill -9 "$TUNNEL_PID" 2>/dev/null || true
  # 只删自己的 pidfile：stop 后立刻重启时，新 supervisor 可能已经写入了新 pid，
  # 无条件 rm 会把新守护的 pidfile 删掉（今晚实测踩到过一次）。
  if [ "$(cat "$PIDFILE" 2>/dev/null || true)" = "$$" ]; then
    rm -f "$PIDFILE"
  fi
  echo "[supervisor] $(date '+%F %T') 已停止"
  exit 0
}
trap cleanup INT TERM EXIT

NET_ID=$(net_id)
NET_PENDING=""

log "启动 (pid=$$)｜健康检查已启用：API 连续 ${API_FAIL_LIMIT} 次不健康重启，隧道连续 ${TUNNEL_FAIL_LIMIT} 次无连接重启，网络出口 ${NET_ID}"

while true; do
  # ---------- API ----------
  if [ -z "$SERVER_PID" ] || ! kill -0 "$SERVER_PID" 2>/dev/null; then
    [ -n "$SERVER_PID" ] && log "API 进程已退出 (pid=$SERVER_PID)，重新拉起"
    bash scripts/paopao-server.sh >> logs/server.log 2>&1 &
    SERVER_PID=$!
    log "拉起 API (pid=$SERVER_PID)"
    API_FAILS=0
  elif ! api_ok; then
    API_FAILS=$((API_FAILS + 1))
    log "API 健康检查失败 ${API_FAILS}/${API_FAIL_LIMIT}"
    if [ "$API_FAILS" -ge "$API_FAIL_LIMIT" ]; then
      log "API 连续 ${API_FAILS} 次不健康，重启 (pid=$SERVER_PID)"
      tail -3 logs/server.log 2>/dev/null | sed 's/^/    /' || true
      stop_child "$SERVER_PID" "API"
      SERVER_PID=""
      API_FAILS=0
      API_RESTARTS=$((API_RESTARTS + 1))
    fi
  else
    API_FAILS=0
  fi

  # ---------- 网络出口切换 ----------
  # 重启隧道最常见的原因其实是「网络换了」，而不是 cloudflared 崩了：
  # 今晚 20:58 就是 Wi-Fi ↔ iPhone 热点切换后 4 条连接全断、cloudflared 卡着不重连。
  # 这里发现默认出口变了（且新出口连续两轮稳定，避免抖动时反复重启）就主动重启隧道。
  cur_net=$(net_id)
  if [ "$cur_net" != "unknown" ] && [ "$cur_net" != "$NET_ID" ]; then
    if [ "$cur_net" = "$NET_PENDING" ]; then
      log "网络出口切换：${NET_ID} → ${cur_net}，主动重启隧道"
      [ -n "$TUNNEL_PID" ] && stop_child "$TUNNEL_PID" "隧道"
      TUNNEL_PID=""
      TUNNEL_UNREADY=0
      TUNNEL_STRIKES=0
      TUNNEL_FAST_EXITS=0
      TUNNEL_NEXT_START=0
      TUNNEL_RESTARTS=$((TUNNEL_RESTARTS + 1))
      NET_ID="$cur_net"
      NET_PENDING=""
    else
      NET_PENDING="$cur_net"
    fi
  else
    NET_PENDING=""
  fi

  # ---------- 隧道 ----------
  # 短命退出要退避：cloudflared 起不来时（断网 / 本机 DNS 还没恢复）会秒退，
  # 不退避的话守护会每 5 秒空转一次 —— 2026-11-12 凌晨 Mac 睡眠/唤醒期间实测空转 112 次。
  if [ -z "$TUNNEL_PID" ] || ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    if [ -n "$TUNNEL_PID" ]; then
      alive=$((SECONDS - TUNNEL_STARTED_AT))
      log "隧道进程已退出 (pid=${TUNNEL_PID}，只活了 ${alive}s)"
      if [ "$alive" -lt 20 ]; then
        TUNNEL_FAST_EXITS=$((TUNNEL_FAST_EXITS + 1))
        n=$TUNNEL_FAST_EXITS
        [ "$n" -gt 5 ] && n=5
        delay=$((5 * (1 << (n - 1))))
        [ "$delay" -gt 60 ] && delay=60
        TUNNEL_NEXT_START=$((SECONDS + delay))
        log "隧道启动 ${alive}s 就退出（连续 ${TUNNEL_FAST_EXITS} 次），${delay}s 后再试（多半是网络 / DNS 还没恢复）"
      fi
      TUNNEL_PID=""
    fi
    if [ "$SECONDS" -ge "$TUNNEL_NEXT_START" ]; then
      bash scripts/paopao-tunnel.sh >> logs/tunnel.log 2>&1 &
      TUNNEL_PID=$!
      TUNNEL_STARTED_AT=$SECONDS
      TUNNEL_UNREADY=0
      grace=$((TUNNEL_GRACE_BASE + 45 * TUNNEL_STRIKES))
      [ "$grace" -gt 180 ] && grace=180
      TUNNEL_READY_AFTER=$((SECONDS + grace))
      log "拉起隧道 (pid=${TUNNEL_PID}，${grace}s 内应建立连接)"
    fi
  elif [ "$SECONDS" -ge "$TUNNEL_READY_AFTER" ]; then
    if tunnel_ready; then
      if [ "$TUNNEL_UNREADY" -gt 0 ] || [ "$TUNNEL_STRIKES" -gt 0 ] || [ "$TUNNEL_FAST_EXITS" -gt 0 ]; then
        log "隧道已恢复（readyConnections>0）"
      fi
      TUNNEL_UNREADY=0
      TUNNEL_STRIKES=0
      TUNNEL_FAST_EXITS=0
      TUNNEL_NEXT_START=0
    else
      TUNNEL_UNREADY=$((TUNNEL_UNREADY + 1))
      if [ "$TUNNEL_UNREADY" -ge "$TUNNEL_FAIL_LIMIT" ]; then
        log "隧道连续 ${TUNNEL_UNREADY} 次没有可用连接（readyConnections=0），重启 cloudflared (pid=$TUNNEL_PID)"
        echo "[supervisor] $(date '+%F %T') 重启前最后几行隧道日志："
        tail -3 logs/tunnel.log 2>/dev/null | sed 's/^/    /' || true
        stop_child "$TUNNEL_PID" "隧道"
        TUNNEL_PID=""
        TUNNEL_UNREADY=0
        TUNNEL_STRIKES=$((TUNNEL_STRIKES + 1))
        TUNNEL_RESTARTS=$((TUNNEL_RESTARTS + 1))
      fi
    fi
  fi

  # ---------- 心跳（每 5 分钟一条，方便事后回看） ----------
  BEAT=$((BEAT + 1))
  if [ $((BEAT % 60)) -eq 0 ]; then
    if api_ok; then a="ok"; else a="fail"; fi
    if tunnel_ready; then t="ready"; else t="not-ready"; fi
    log "心跳 api=$a tunnel=${t} net=${NET_ID}｜累计重启 api=${API_RESTARTS} tunnel=${TUNNEL_RESTARTS}"
  fi

  sleep "$TICK"
done
