#!/usr/bin/env node
/**
 * 泡泡 · UDP 延迟代理（仅本机实验用）
 *
 * 用途：把浏览器访问 TURN 的 UDP 流量先经过本代理，按「单向延迟 + 抖动 + 丢包」
 * 转发给本地 dev TURN，用来模拟真实中继媒体路径的 RTT / 弱网表现。
 *
 * 拓扑：
 *   浏览器 ICE `turn:127.0.0.1:<proxyPort>?transport=udp`
 *     → 本代理（每个客户端一条独立 upstream socket，保持 TURN 5 元组不变）
 *       → dev TURN 127.0.0.1:3478
 *
 * 延迟口径：--delay-ms 是「每个数据包每次经过代理」增加的单向延迟。
 * - 双端都强制 relay 时，媒体单向要穿过两次代理（A→代理→TURN→代理→B），
 *   所以 媒体 RTT ≈ 4 × delay；
 * - 只有单端 relay 时 ≈ 2 × delay。
 * 为了方便，也可以用 --media-rtt-ms 按「双端 relay 的媒体 RTT」直接换算
 * （delay = rtt / 4），启动日志会打印换算结果。
 *
 * 用法：
 *   node scripts/udp-delay-proxy.mjs                       # 3479 → 3478，无延迟
 *   node scripts/udp-delay-proxy.mjs --delay-ms 20          # 双端 relay 媒体 RTT ≈ 80ms
 *   node scripts/udp-delay-proxy.mjs --media-rtt-ms 150 --jitter-ms 10
 *   node scripts/udp-delay-proxy.mjs --port 3479 --target 127.0.0.1:3478 --loss 1 --stats-interval 5000
 *
 * 启动后把 TURN_URLS 换成 `turn:127.0.0.1:<proxyPort>?transport=udp` 再启动服务端即可。
 * 仅监听 127.0.0.1，仅供本机实验；不用于生产。
 */
import dgram from "node:dgram";
import process from "node:process";

function parseArgs(argv) {
  const options = {
    host: "127.0.0.1",
    port: 3479,
    targetHost: "127.0.0.1",
    targetPort: 3478,
    delayMs: null,
    mediaRttMs: null,
    jitterMs: Number(process.env.UDP_PROXY_JITTER_MS || 0),
    lossPercent: Number(process.env.UDP_PROXY_LOSS_PERCENT || 0),
    statsIntervalMs: 0,
    idleTimeoutMs: 900_000,
    verbose: false,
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
      case "--target": {
        const value = next();
        const [host, port] = value.split(":");
        if (!host || !port) throw new Error(`--target 格式应为 host:port，收到 ${value}`);
        options.targetHost = host;
        options.targetPort = Number(port);
        break;
      }
      case "--delay-ms":
        options.delayMs = Number(next());
        break;
      case "--media-rtt-ms":
        options.mediaRttMs = Number(next());
        break;
      case "--jitter-ms":
        options.jitterMs = Number(next());
        break;
      case "--loss":
        options.lossPercent = Number(next());
        break;
      case "--stats-interval":
        options.statsIntervalMs = Number(next());
        break;
      case "--idle-timeout":
        options.idleTimeoutMs = Number(next());
        break;
      case "--verbose":
        options.verbose = true;
        break;
      case "--help":
      case "-h":
        console.log(
          "用法: node scripts/udp-delay-proxy.mjs [--host 127.0.0.1] [--port 3479] " +
            "[--target 127.0.0.1:3478] [--delay-ms N | --media-rtt-ms N] [--jitter-ms N] " +
            "[--loss 0-100] [--stats-interval ms] [--idle-timeout ms] [--verbose]",
        );
        process.exit(0);
        break;
      default:
        throw new Error(`未知参数: ${arg}（--help 看用法）`);
    }
  }
  if (options.delayMs !== null && options.mediaRttMs !== null) {
    throw new Error("--delay-ms 与 --media-rtt-ms 只能选一个（前者是单向延迟，后者按双端 relay 媒体 RTT 换算）");
  }
  if (options.delayMs === null) {
    options.delayMs =
      options.mediaRttMs === null ? 0 : Math.max(0, Math.round(options.mediaRttMs / 4));
  }
  for (const [name, value] of [
    ["port", options.port],
    ["targetPort", options.targetPort],
    ["delayMs", options.delayMs],
  ]) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`${name} 不合法: ${value}`);
  }
  if (!Number.isFinite(options.jitterMs) || options.jitterMs < 0) {
    throw new Error(`--jitter-ms 不合法: ${options.jitterMs}`);
  }
  if (!Number.isFinite(options.lossPercent) || options.lossPercent < 0 || options.lossPercent > 100) {
    throw new Error(`--loss 应为 0-100: ${options.lossPercent}`);
  }
  return options;
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`[UDP-PROXY] ${error.message}`);
  process.exit(1);
}

const stats = {
  startedAt: Date.now(),
  packetsUp: 0,
  packetsDown: 0,
  bytesUp: 0,
  bytesDown: 0,
  droppedUp: 0,
  droppedDown: 0,
  clients: 0,
};

/** @type {Map<string, {socket: import("node:dgram").Socket, ready: boolean, queue: Buffer[], lastSeen: number}>} */
const clients = new Map();
const mainSocket = dgram.createSocket("udp4");
let closing = false;

function verboseLog(message) {
  if (options.verbose) console.log(`[UDP-PROXY] ${message}`);
}

/** 每个报文独立的随机抖动（±jitter），返回本次要延迟的毫秒数。 */
function nextDelayMs() {
  let delay = options.delayMs;
  if (options.jitterMs > 0) {
    delay += (Math.random() * 2 - 1) * options.jitterMs;
  }
  return Math.max(0, Math.round(delay));
}

/** 概率丢包（模拟弱网）；返回 true 表示这个包丢掉。 */
function shouldDrop() {
  return options.lossPercent > 0 && Math.random() * 100 < options.lossPercent;
}

/** 延迟发送；延迟为 0 时立即发。统一 try/catch，socket 关了不炸进程。 */
function sendLater(socket, payload, port, address, delayMs) {
  const send = () => {
    if (closing) return;
    try {
      socket.send(payload, port, address);
    } catch (error) {
      verboseLog(`发送失败 ${address}:${port}: ${error.message}`);
    }
  };
  if (delayMs <= 0) {
    send();
    return;
  }
  const timer = setTimeout(send, delayMs);
  timer.unref?.();
}

function dropClient(key) {
  const client = clients.get(key);
  if (!client) return;
  client.socket.removeAllListeners();
  try {
    client.socket.close();
  } catch {
    // 已关闭。
  }
  clients.delete(key);
  stats.clients = clients.size;
  verboseLog(`客户端断开 ${key}（剩余 ${clients.size}）`);
}

/** 为一个新的下游客户端建立独立 upstream socket，保持 TURN 的 5 元组一一对应。 */
function ensureClient(key, clientAddress, clientPort) {
  const existing = clients.get(key);
  if (existing) {
    existing.lastSeen = Date.now();
    return existing;
  }

  const socket = dgram.createSocket("udp4");
  const client = { socket, ready: false, queue: [], lastSeen: Date.now() };
  clients.set(key, client);
  stats.clients = clients.size;
  verboseLog(`新客户端 ${key} → ${options.targetHost}:${options.targetPort}（共 ${clients.size}）`);

  socket.on("message", (message) => {
    // TURN → 浏览器方向：同样加延迟/抖动/丢包。
    client.lastSeen = Date.now();
    stats.packetsDown += 1;
    stats.bytesDown += message.length;
    if (shouldDrop()) {
      stats.droppedDown += 1;
      return;
    }
    sendLater(mainSocket, Buffer.from(message), clientPort, clientAddress, nextDelayMs());
  });

  socket.on("error", (error) => {
    verboseLog(`upstream 错误 ${key}: ${error.message}`);
    dropClient(key);
  });

  socket.on("listening", () => {
    client.ready = true;
    for (const packet of client.queue.splice(0)) {
      stats.packetsUp += 1;
      stats.bytesUp += packet.length;
      if (shouldDrop()) {
        stats.droppedUp += 1;
        continue;
      }
      sendLater(socket, packet, options.targetPort, options.targetHost, nextDelayMs());
    }
  });

  socket.bind(0, options.host);
  return client;
}

mainSocket.on("message", (message, rinfo) => {
  // 浏览器 → TURN 方向。
  const key = `${rinfo.address}:${rinfo.port}`;
  const client = ensureClient(key, rinfo.address, rinfo.port);
  const packet = Buffer.from(message);
  if (!client.ready) {
    client.queue.push(packet);
    return;
  }
  stats.packetsUp += 1;
  stats.bytesUp += packet.length;
  if (shouldDrop()) {
    stats.droppedUp += 1;
    return;
  }
  sendLater(client.socket, packet, options.targetPort, options.targetHost, nextDelayMs());
});

mainSocket.on("error", (error) => {
  console.error(`[UDP-PROXY] 监听失败: ${error.message}`);
  shutdown(1);
});

mainSocket.bind(options.port, options.host, () => {
  const expectedRelayRtt = options.delayMs * 4;
  const expectedSingleRelayRtt = options.delayMs * 2;
  console.log("");
  console.log("┌─ 泡泡 UDP 延迟代理（仅本机实验用）───────────────────────────────────");
  console.log(`│ 监听      ${options.host}:${options.port}/udp`);
  console.log(`│ 转发到    ${options.targetHost}:${options.targetPort}/udp（dev TURN）`);
  console.log(`│ 单向延迟  ${options.delayMs}ms ± ${options.jitterMs}ms 抖动，丢包 ${options.lossPercent}%`);
  console.log(`│ 预期媒体 RTT   双端 relay ≈ ${expectedRelayRtt}ms   单端 relay ≈ ${expectedSingleRelayRtt}ms`);
  console.log("├─ 让服务端走代理：把 TURN_URLS 端口换成代理端口 ──────────────────────");
  console.log(`│ TURN_URLS="turn:${options.host}:${options.port}?transport=udp" \\`);
  console.log('│ TURN_USERNAME="paopao" TURN_CREDENTIAL="paopao-dev-turn" ...');
  console.log("│ （dev TURN 那边不用改，它仍然监听 3478）");
  console.log("└───────────────────────────────────────────────────────────────────────");
  console.log("[UDP-PROXY] 已启动；Ctrl+C 停止");
});

function printStats() {
  const seconds = Math.max(1, Math.round((Date.now() - stats.startedAt) / 1000));
  console.log(
    `[UDP-PROXY] 统计 ${seconds}s：上行 ${stats.packetsUp} 包/${(stats.bytesUp / 1024).toFixed(1)}KB ` +
      `下行 ${stats.packetsDown} 包/${(stats.bytesDown / 1024).toFixed(1)}KB ` +
      `丢包 ${stats.droppedUp + stats.droppedDown}/${stats.packetsUp + stats.packetsDown} ` +
      `客户端 ${stats.clients}`,
  );
}

let statsTimer = null;
if (options.statsIntervalMs > 0) {
  statsTimer = setInterval(printStats, options.statsIntervalMs);
  statsTimer.unref?.();
}

// 定期清理长时间没流量的客户端，避免 upstream socket 泄漏；
// 默认 15 分钟，比 TURN 分配生命周期（600s）长，不会误杀还在刷新的分配。
const idleTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, client] of clients) {
    if (now - client.lastSeen > options.idleTimeoutMs) dropClient(key);
  }
}, 60_000);
idleTimer.unref?.();

function shutdown(exitCode = 0) {
  if (closing) return;
  closing = true;
  if (statsTimer) clearInterval(statsTimer);
  clearInterval(idleTimer);
  printStats();
  for (const key of [...clients.keys()]) dropClient(key);
  try {
    mainSocket.close();
  } catch {
    // 已关闭。
  }
  process.exit(exitCode);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
