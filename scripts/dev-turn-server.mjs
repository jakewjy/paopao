#!/usr/bin/env node
/**
 * 泡泡 · 本地开发用 TURN 服务器（仅本机实验，不要用于生产！）
 *
 * 用途：方案 C「TURN 中继」实验环境 —— 让本机浏览器能真的走 relay 候选，
 * 用来测「有 TURN 时接通速度」「TURN 不可达时的失败表现」「中继媒体 RTT 影响」。
 * 生产环境的 TURN（Cloudflare TURN / 静态 TURN）配置见 TURN_SETUP.md，
 * 本脚本不会也绝不应该被服务端自动加载。
 *
 * 实现基于 npm 包 node-turn@0.0.6（devDependency），默认：
 *   监听 127.0.0.1:3478/udp，long-term 认证，realm=paopao，账号 paopao / paopao-dev-turn
 *
 * 用法：
 *   node scripts/dev-turn-server.mjs
 *   node scripts/dev-turn-server.mjs --port 3478 --username paopao --password paopao-dev-turn
 *   node scripts/dev-turn-server.mjs --verbose          # 打印分配/权限等 TURN 细节
 *   TURN_PORT=3478 TURN_USERNAME=paopao TURN_CREDENTIAL=... node scripts/dev-turn-server.mjs
 *
 * 启动后打印「服务端 env + 浏览器 URL +（可选）延迟代理」的完整实验命令，
 * 直接复制到另一个终端即可。
 *
 * 限制（重要）：
 * - node-turn@0.0.6 只实现 UDP，不监听 TCP/TLS；浏览器 ICE 必须用
 *   `turn:127.0.0.1:3478?transport=udp`，配 `?transport=tcp` 会连不上。
 * - 只监听 127.0.0.1，仅供本机浏览器实验；局域网设备连不上（也不想暴露）。
 * - 中继地址用 127.0.0.1（relayIps），只对「本机浏览器」有效。
 *
 * 生产 TURN 选型与配置建议（本脚本只做实验，生产不要用它）：
 *
 * 为什么生产必须单独部署 TURN：本项目公网入口走 Cloudflare Tunnel（cloudflared），
 * 隧道只能转发 HTTP/HTTPS/WebSocket（TCP），而 WebRTC 媒体与 TURN 主要走 UDP；
 * 隧道无法承载 UDP/TURN，所以生产必须给 TURN 一个独立、公网可达的端点
 * （独立域名/端口），不能挂在同一条 Cloudflare 隧道后面。只配 STUN 时，
 * 对称 NAT / 手机热点 / 跨运营商会一直卡「正在接通」，必须靠 TURN 中继兜底。
 *
 * 三种选型：
 * 1) Cloudflare TURN（托管，MVP 首选）：服务端用 env
 *    CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN，server/src/rtc.ts 会向
 *    Cloudflare 换取短期凭证并通过 /api/rtc-config 下发（客户端直接拿到 turn 候选）。
 *    免运维、按量计费（有免费额度，以 Cloudflare 官网当期为准），TURN 端点由
 *    Cloudflare 提供、和本项目隧道无关。
 *      export CLOUDFLARE_TURN_KEY_ID=...
 *      export CLOUDFLARE_TURN_API_TOKEN=...
 * 2) 自建 coturn（有公网服务器时，可控且无第三方依赖）：需要固定公网 IP 的 VPS，
 *    开放 UDP/TCP 3478 与中继端口段（默认 49152-65535/TCP+UDP），建议同时开
 *    TLS 443/5349（turns:，配证书）以穿透只放行 443 的网络。配置走
 *    rtc.config.json 或 env 均可（优先级：Cloudflare TURN > 静态 TURN > 仅 STUN）：
 *      rtc.config.json:
 *        {
 *          "turn": {
 *            "urls": ["turn:turn.example.com:3478?transport=udp",
 *                     "turns:turn.example.com:5349?transport=tcp"],
 *            "username": "...",
 *            "credential": "..."
 *          }
 *        }
 *      或 env:
 *        export TURN_URLS="turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp"
 *        export TURN_USERNAME=...
 *        export TURN_CREDENTIAL=...
 *    coturn 关键参数：external-ip=<公网 IP>、realm、user=（或临时凭证）、
 *    min-port/max-port 与安全组/防火墙保持一致。
 * 3) 第三方 TURN（Twilio / Metered / Xirsys 等）：API 申请固定或短时凭证，
 *    同样按静态 TURN 配置；起步快，但跨境延迟和计价要单独评估。
 *
 * 部署/运维要点：
 * - 默认保持 iceTransportPolicy=all（P2P 优先、relay 自动兜底）；`?ice=relay`
 *   只是诊断开关，不要在生产默认强制 relay（媒体全走中继，成本和延迟都更高）。
 * - TURN 要做健康检查与备份配置（如 Cloudflare TURN + 自建 coturn 同时配）；
 *   实验证明：强制 relay 且 TURN 不可达时 App 会一直「正在接通」直到超时。
 * - 中继 RTT 直接计入接通耗时：本机实测媒体 RTT≈86ms 时 T_connected 从
 *   142ms 涨到 367ms，RTT≈153ms 且带抖动时 p90 到 ~995ms；TURN 要靠近用户部署。
 */
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const Turn = require("node-turn");

function parseArgs(argv) {
  const options = {
    host: process.env.TURN_HOST || "127.0.0.1",
    port: Number(process.env.TURN_PORT || 3478),
    username: process.env.TURN_USERNAME || "paopao",
    password: process.env.TURN_CREDENTIAL || process.env.TURN_PASSWORD || "paopao-dev-turn",
    realm: process.env.TURN_REALM || "paopao",
    debugLevel: "WARN",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`${arg} 需要一个值`);
      }
      index += 1;
      return value;
    };
    switch (arg) {
      case "--host":
        options.host = next();
        break;
      case "--port":
        options.port = Number(next());
        break;
      case "--username":
        options.username = next();
        break;
      case "--password":
        options.password = next();
        break;
      case "--realm":
        options.realm = next();
        break;
      case "--verbose":
        options.debugLevel = "INFO";
        break;
      case "--trace":
        options.debugLevel = "DEBUG";
        break;
      case "--help":
      case "-h":
        console.log("用法: node scripts/dev-turn-server.mjs [--host 127.0.0.1] [--port 3478] [--username paopao] [--password paopao-dev-turn] [--realm paopao] [--verbose|--trace]");
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数: ${arg}（--help 看用法）`);
    }
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error(`端口不合法: ${options.port}`);
  }
  return options;
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`[TURN] ${error.message}`);
  process.exit(1);
}

/** 代理端口：约定 TURN 端口 + 1（udp-delay-proxy 默认也这么算，方便记忆）。 */
const proxyPort = options.port + 1;
const turnUrl = `turn:${options.host}:${options.port}?transport=udp`;
const viaProxyUrl = `turn:${options.host}:${proxyPort}?transport=udp`;
const iceServersJson = JSON.stringify(
  {
    iceServers: [
      { urls: [turnUrl], username: options.username, credential: options.password },
    ],
  },
  null,
  2,
);

const server = new Turn({
  listeningIps: [options.host],
  listeningPort: options.port,
  relayIps: [options.host],
  authMech: "long-term",
  realm: options.realm,
  credentials: { [options.username]: options.password },
  debugLevel: options.debugLevel,
  debug: (level, message) => {
    // node-turn 的 debug 回调是同步的；TRACE/DEBUG 在 --trace 时才出现。
    if (level === "WARN" || level === "ERROR" || level === "FATAL") {
      console.error(`[TURN][${level}] ${message}`);
      return;
    }
    console.log(`[TURN][${level}] ${message}`);
  },
});

server.start();

console.log("");
console.log("┌─ 泡泡 dev TURN（仅本机实验用，勿用于生产）────────────────────────────");
console.log(`│ 监听      ${options.host}:${options.port}/udp（node-turn 不支持 TCP）`);
console.log(`│ 认证      long-term  realm=${options.realm}  用户=${options.username}  密码=${options.password}`);
console.log(`│ 中继地址  ${options.host}（只对本机浏览器有效）`);
console.log(`│ 浏览器 URL（直接连 TURN）  ${turnUrl}`);
console.log(`│ 浏览器 URL（经延迟代理）   ${viaProxyUrl}  ← 先启动 udp-delay-proxy`);
console.log("├─ 服务端启动 env（直接连 TURN）─────────────────────────────────────────");
console.log(`│ TURN_URLS="${turnUrl}" \\`);
console.log(`│ TURN_USERNAME="${options.username}" \\`);
console.log(`│ TURN_CREDENTIAL="${options.password}" \\`);
console.log('│ PORT=19288 DB_PATH=/tmp/paopao-relay.db STATIC_DIR=/tmp/paopao-relay-build \\');
console.log("│ node server/src/index.ts");
console.log("├─ 经延迟代理（模拟中继媒体 RTT，先起 proxy）───────────────────────────");
console.log(`│ node scripts/udp-delay-proxy.mjs --port ${proxyPort} --target ${options.host}:${options.port} --delay-ms 20`);
console.log(`│ TURN_URLS="${viaProxyUrl}" \\`);
console.log(`│ TURN_USERNAME="${options.username}" TURN_CREDENTIAL="${options.password}" ...`);
console.log("├─ 浏览器强制 relay 做诊断 ─────────────────────────────────────────────");
console.log("│ 打开 http://127.0.0.1:19288/?ice=relay");
console.log("│ 或 localStorage['paopao:ice-policy']='relay' 后刷新（取消：?ice=all）");
console.log("├─ /api/rtc-config 应返回的 iceServers JSON ─────────────────────────────");
console.log(iceServersJson.split("\n").map((line) => `│ ${line}`).join("\n"));
console.log("└───────────────────────────────────────────────────────────────────────");
console.log("[TURN] 已启动；Ctrl+C 停止");

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log("[TURN] 正在停止…");
  try {
    server.stop();
  } catch (error) {
    console.error("[TURN] 停止失败:", error.message);
  }
  // node-turn stop() 是异步关闭 socket，留一点时间让进程优雅退出。
  setTimeout(() => process.exit(0), 100);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
