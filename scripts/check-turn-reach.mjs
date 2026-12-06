#!/usr/bin/env node
/**
 * 从「当前这台机器 / 这个网络」检查 TURN 服务器的 3478 端口是否真的可达。
 *
 * 为什么单独做这个：服务端 /api/rtc-config 返回 relay:true 只代表「配置里有 TURN」，
 * 不代表客户端能连上。云服务器常见的坑是：
 *   - 系统防火墙（ufw / iptables）已经放行 3478；
 *   - 云厂商控制台的「安全组 / 防火墙」没放行；
 *   - 结果 coturn 监听正常、UFW 计数为 0，外网 TCP/UDP 全部超时。
 * 这时通话只会在 P2P 能打通的网络里成功，手机流量 / 对称 NAT 下必失败。
 *
 * 检查内容：
 *   1. TCP connect 到 host:port（对应 turn:...?transport=tcp）；
 *   2. UDP 发一个 STUN Binding Request（对应 turn:...?transport=udp）；
 *   3. 任何一个通，就说明至少有一条中继路径。
 *
 * Usage:
 *   node scripts/check-turn-reach.mjs <YOUR_SERVER_IP> 3478
 *   TURN_HOST=... TURN_PORT=3478 node scripts/check-turn-reach.mjs
 *   TIMEOUT_MS=6000 node scripts/check-turn-reach.mjs <host> <port>
 *
 * 退出码：0 = TCP 或 UDP 至少一条通；1 = 两条都不通。
 */
import dgram from "node:dgram";
import net from "node:net";
import crypto from "node:crypto";

const host = process.argv[2] ?? process.env.TURN_HOST ?? "";
const port = Number(process.argv[3] ?? process.env.TURN_PORT ?? 3478);
const timeoutMs = Number(process.env.TIMEOUT_MS ?? 4500);

if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.log("用法: node scripts/check-turn-reach.mjs <host> <port>");
  console.log("例如: node scripts/check-turn-reach.mjs <YOUR_SERVER_IP> 3478");
  process.exit(2);
}

function probeTcp() {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const socket = net.connect({ host, port });
    let settled = false;
    const done = (ok, detail) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, detail, ms: Date.now() - startedAt });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true, "connected"));
    socket.once("timeout", () => done(false, `timeout ${timeoutMs}ms`));
    socket.once("error", (error) => done(false, error.code ?? error.message));
  });
}

function probeUdp() {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const socket = dgram.createSocket("udp4");
    let settled = false;
    const done = (ok, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve({ ok, detail, ms: Date.now() - startedAt });
    };
    const timer = setTimeout(() => done(false, `timeout ${timeoutMs}ms`), timeoutMs);
    socket.once("error", (error) => done(false, error.code ?? error.message));
    socket.once("message", (message) => {
      // STUN Binding Success Response = 0x0101；错误响应也说明端口可达。
      const type = message.length >= 2 ? message.readUInt16BE(0) : 0;
      done(true, `stun response 0x${type.toString(16)}`);
    });

    const transactionId = crypto.randomBytes(12);
    const packet = Buffer.alloc(20);
    packet.writeUInt16BE(0x0001, 0);
    packet.writeUInt16BE(0, 2);
    packet.writeUInt32BE(0x2112a442, 4);
    transactionId.copy(packet, 8);
    socket.send(packet, port, host, (error) => {
      if (error) done(false, error.code ?? error.message);
    });
  });
}

console.log(`检查 TURN ${host}:${port}（${timeoutMs}ms 超时）…`);
const [tcp, udp] = await Promise.all([probeTcp(), probeUdp()]);

console.log(`${tcp.ok ? "✓" : "✗"} TCP  ${tcp.detail}（${tcp.ms}ms）`);
console.log(`${udp.ok ? "✓" : "✗"} UDP  ${udp.detail}（${udp.ms}ms）`);

if (tcp.ok || udp.ok) {
  console.log("\n✓ 至少一条 TURN 传输路径可达。若通话仍失败，再看 TURN 凭证 / 用户名和 relay 端口段。");
  process.exit(0);
}

console.error(
  [
    "\n✗ TCP 和 UDP 都不通，客户端拿不到 relay 候选；需要 TURN 的网络下通话必然一直「正在接通」。",
    "排查顺序：",
    "  1. 服务器本机：sudo ss -lunpt | grep 3478  → 确认 coturn 在监听",
    "  2. 服务器本机：sudo iptables -L ufw-user-input -n -v | grep 3478  → 看 UFW 计数是否在涨",
    "  3. 若 coturn/UFW 都正常、这里仍然超时：云厂商控制台的「安全组 / 防火墙」没放行。",
    "     腾讯云轻量：控制台 → 轻量应用服务器 → 实例 → 防火墙 → 添加规则：",
    "       TCP:3478、UDP:3478、UDP:49160-49200（源 0.0.0.0/0）",
    "  4. 不方便开入站端口：改用 Cloudflare TURN（只需服务器出站），见 TURN_SETUP.md 方案一。",
  ].join("\n"),
);
process.exitCode = 1;
