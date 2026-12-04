/**
 * 通话链路自检：看服务端下发的 ICE 配置里有没有可用的 TURN 中继，
 * 并用无头浏览器真实收集一次 relay 候选，确认「跨网络通话」到底能不能通。
 *
 * 为什么需要：只配 STUN 时，同一 Wi-Fi 内可以直连，但手机流量 / 对称 NAT /
 * 公司网络下 P2P 打洞会失败，表现就是一直「正在接通」、30 秒后通话失败。
 *
 * Usage:
 *   node scripts/check-rtc.mjs                       # 检查本机 8787 上的线上配置
 *   BASE_URL=http://127.0.0.1:18995 node scripts/check-rtc.mjs
 *   BASE_URL=https://paopao0515.com TOKEN=... node scripts/check-rtc.mjs
 *   PHONE=13800000001 CODE=123456 node scripts/check-rtc.mjs
 *
 * 退出码：0 = 配置了可达的 TURN（或只要求看配置时正常）；1 = 没有 TURN / TURN 不可达。
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const phone = process.env.PHONE ?? "13800000001";
const code = process.env.CODE ?? "123456";

async function getToken() {
  if (process.env.TOKEN) return process.env.TOKEN.trim();
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code }),
  });
  if (!response.ok) {
    throw new Error(
      `登录演示账号失败（${response.status}）：可以设 TOKEN=... 或 PHONE/CODE 环境变量`,
    );
  }
  const data = await response.json();
  if (!data?.token) throw new Error("登录接口没有返回 token");
  return data.token;
}

async function main() {
  const token = await getToken();
  const config = await (
    await fetch(`${base}/api/rtc-config`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();

  const servers = Array.isArray(config.iceServers) ? config.iceServers : [];
  const turnServers = servers.filter((server) =>
    (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) =>
      /^turns?:/i.test(String(url)),
    ),
  );
  console.log(`服务端 ICE 配置：relay=${config.relay} source=${config.source}`);
  console.log(
    `STUN：${servers
      .flatMap((server) => server.urls ?? [])
      .filter((url) => /^stuns?:/i.test(url))
      .join(", ") || "（无）"}`,
  );
  console.log(
    `TURN：${
      turnServers.length
        ? turnServers
            .map((server) =>
              (server.urls ?? [])
                .map((url) => `${url}（user=${server.username ?? "?"}）`)
                .join(", "),
            )
            .join(", ")
        : "（无）"
    }`,
  );

  if (!turnServers.length) {
    console.log("\n✗ 没有配置 TURN：同一 Wi-Fi 内可以通话；手机流量 / 对称 NAT / 跨网络会一直停在「正在接通」然后失败。");
    console.log("  配置方法见 TURN_SETUP.md：在 Cloudflare Dashboard → Realtime → TURN 建一个 TURN Key，");
    console.log('  把 keyId / apiToken 填进项目根目录 rtc.config.json 的 "cloudflareTurn"，不用重启服务。');
    process.exitCode = 1;
    return;
  }

  // 用真实浏览器收集一次 relay 候选（iceTransportPolicy=relay 强制走中继）。
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto("about:blank");
    const result = await page.evaluate(
      async ({ iceServers }) => {
        const candidates = [];
        const pc = new RTCPeerConnection({ iceServers, iceTransportPolicy: "relay" });
        pc.onicecandidate = (event) => {
          if (event.candidate) candidates.push(event.candidate.candidate);
        };
        pc.createDataChannel("probe");
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const startedAt = Date.now();
        while (Date.now() - startedAt < 12_000) {
          if (candidates.some((line) => line.includes("typ relay"))) break;
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        pc.close();
        return {
          relay: candidates.filter((line) => line.includes("typ relay")),
          all: candidates.length,
        };
      },
      { iceServers: servers },
    );
    if (result.relay.length) {
      console.log(`\n✓ TURN 可用：12 秒内收集到 ${result.relay.length} 个 relay 候选`);
      for (const line of result.relay.slice(0, 3)) console.log(`  ${line}`);
    } else {
      console.log(
        `\n✗ TURN 配置存在但收不到 relay 候选（共 ${result.all} 个候选）：检查 URL / 用户名 / 凭证是否有效、端口是否被网络拦截。`,
      );
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
