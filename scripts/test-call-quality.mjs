/**
 * 通话视频质量 / 移动端回归。
 *
 * 重点防两类别处看不出来的退化：
 * 1. 被叫侧重复 transceiver：createPeer 提前 addTransceiver 时，Chromium 在
 *    setRemoteDescription 后会再建一对（2 条变 4 条），videoSenderOf 会优先
 *    选中没协商的 sender，屏幕共享/码率参数全写到废轨上；
 * 2. 手机端没有编码策略：sender 不设 maxBitrate/帧率，默认按桌面带宽跑，
 *    手机上行拥塞后画面掉到 320×180；同时通话浮层还在视频上做 backdrop-filter。
 *
 * 本脚本只验证「协商出来的媒体配置」，不依赖 ICE 一定连通（无 TURN 的机器也能跑）。
 *
 * Usage:
 *   PORT=8899 DB_PATH="$PWD/.data/call-quality-test.db" \
 *     STATIC_DIR="$PWD/.cache/call-quality-dist" \
 *     node --experimental-strip-types server/src/index.ts &
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8899 node scripts/test-call-quality.mjs
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8899";
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

async function instrument(context) {
  await context.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    if (!Native) return;
    const pcs = [];
    Object.defineProperty(window, "__pcs", { value: pcs, configurable: true });
    window.RTCPeerConnection = class extends Native {
      constructor(...args) {
        super(...args);
        pcs.push(this);
      }
    };
  });
}

async function login(context, name) {
  await instrument(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 15_000 });
  await page.waitForTimeout(500);
  return { page, errors };
}

const ctxA = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
});
const ctxB = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
});
const a = await login(ctxA, "林一");
const b = await login(ctxB, "苏晚");

await a.page.locator(".conversation", { hasText: "苏晚" }).first().click();
await a.page.waitForTimeout(300);
await a.page.getByRole("button", { name: "视频通话" }).first().click();
await b.page.waitForSelector(".call-overlay", { timeout: 15_000 });
await b.page.getByRole("button", { name: "接听" }).click();

// 等两端都完成 SDP 协商（不要求 ICE connected）。
await b.page.waitForFunction(
  () => {
    const pcs = window.__pcs ?? [];
    const pc = pcs[pcs.length - 1];
    return Boolean(pc?.remoteDescription) && pc.getTransceivers().length > 0;
  },
  { timeout: 20_000 },
);
await a.page.waitForFunction(
  () => {
    const pcs = window.__pcs ?? [];
    const pc = pcs[pcs.length - 1];
    return Boolean(pc?.localDescription) && Boolean(pc?.remoteDescription);
  },
  { timeout: 20_000 },
);
await a.page.waitForTimeout(800);

async function mediaState(page) {
  return page.evaluate(() => {
    const pcs = window.__pcs ?? [];
    const pc = pcs[pcs.length - 1];
    const videoSenders = pc.getSenders().filter((sender) => sender.track?.kind === "video");
    const videoSender = videoSenders[0];
    const parameters = videoSender?.getParameters();
    const audioSender = pc.getSenders().find((sender) => sender.track?.kind === "audio");
    const audioParameters = audioSender?.getParameters();
    const audioReceiver = pc.getReceivers().find((receiver) => receiver.track?.kind === "audio");
    const control = document.querySelector(".call-control");
    const remoteVideo = document.querySelector(".call-remote");
    return {
      call: document.documentElement.dataset.call ?? null,
      transceivers: pc.getTransceivers().map((transceiver) => ({
        mid: transceiver.mid,
        direction: transceiver.direction,
        currentDirection: transceiver.currentDirection,
        sender: transceiver.sender.track?.kind ?? null,
        receiver: transceiver.receiver.track?.kind ?? null,
      })),
      videoSenderCount: videoSenders.length,
      sender: videoSender
        ? {
            hint: videoSender.track.contentHint,
            settings: videoSender.track.getSettings?.() ?? {},
            maxBitrate: parameters?.encodings?.[0]?.maxBitrate ?? null,
            maxFramerate: parameters?.encodings?.[0]?.maxFramerate ?? null,
            degradationPreference: parameters?.degradationPreference ?? null,
          }
        : null,
      audio: audioSender
        ? {
            maxBitrate: audioParameters?.encodings?.[0]?.maxBitrate ?? null,
            priority: audioParameters?.encodings?.[0]?.priority ?? null,
            networkPriority: audioParameters?.encodings?.[0]?.networkPriority ?? null,
          }
        : null,
      playoutDelay: audioReceiver?.playoutDelayHint ?? null,
      jitterBufferTarget: audioReceiver?.jitterBufferTarget ?? null,
      controlBackdrop: control ? getComputedStyle(control).backdropFilter : null,
      remoteFit: remoteVideo ? getComputedStyle(remoteVideo).objectFit : null,
    };
  });
}

const stateA = await mediaState(a.page);
const stateB = await mediaState(b.page);

for (const [label, state] of [["A(主叫)", stateA], ["B(被叫)", stateB]]) {
  check(
    `${label} 只有 2 条 transceiver（audio + video），没有重复`,
    state.transceivers.length === 2,
    JSON.stringify(state.transceivers),
  );
  check(
    `${label} 每条 transceiver 都有 mid（都真正参与协商）`,
    state.transceivers.every((item) => typeof item.mid === "string" && item.mid.length > 0),
    JSON.stringify(state.transceivers.map((item) => item.mid)),
  );
  check(
    `${label} 只有 1 个视频 sender（屏幕共享 replaceTrack 不会写错轨）`,
    state.videoSenderCount === 1,
    `count=${state.videoSenderCount}`,
  );
  check(
    `${label} 视频 sender 有 1080p 档码率上限（移动端 4 Mbps）`,
    state.sender?.maxBitrate === 4_000_000,
    `maxBitrate=${state.sender?.maxBitrate}`,
  );
  check(
    `${label} 视频 sender 有 1080p 帧率上限（30fps）`,
    state.sender?.maxFramerate === 30,
    `maxFramerate=${state.sender?.maxFramerate}`,
  );
  check(
    `${label} 音频 Opus 码率上限 64k + 高优先级`,
    state.audio?.maxBitrate === 64_000 &&
      state.audio?.priority === "high" &&
      state.audio?.networkPriority === "high",
    JSON.stringify(state.audio),
  );
  check(
    `${label} 接收端低延迟播放（playoutDelayHint=0）`,
    state.playoutDelay === 0,
    `playoutDelayHint=${state.playoutDelay}`,
  );
  check(
    `${label} 1:1 优先保分辨率（弱网掉帧而不是掉到 320×180）`,
    state.sender?.degradationPreference === "maintain-resolution",
    `degradationPreference=${state.sender?.degradationPreference}`,
  );
  check(
    `${label} 相机轨标记为 motion（编码器按运动画面优化）`,
    state.sender?.hint === "motion",
    `contentHint=${state.sender?.hint}`,
  );
  const settings = state.sender?.settings ?? {};
  const landscape1080 = (settings.width ?? 0) <= 1920 && (settings.height ?? 0) <= 1080;
  const portrait1080 = (settings.width ?? 0) <= 1080 && (settings.height ?? 0) <= 1920;
  check(
    `${label} 采集不超过 1080p/30fps（横屏或竖屏都算）`,
    (landscape1080 || portrait1080) && (settings.frameRate ?? 0) <= 30,
    `settings=${JSON.stringify(settings)}`,
  );
  check(
    `${label} 通话中给 <html> 打了 data-call=video`,
    state.call === "video",
    `data-call=${state.call}`,
  );
  check(
    `${label} 手机端通话控件关闭 backdrop-filter（不每帧模糊视频）`,
    state.controlBackdrop === "none",
    `backdropFilter=${state.controlBackdrop}`,
  );
}

check(
  "远端画面使用 object-fit: cover（手机竖屏铺满，不拉成 4:3）",
  stateA.remoteFit === "cover" && stateB.remoteFit === "cover",
  `A=${stateA.remoteFit} B=${stateB.remoteFit}`,
);

// 收尾：主动挂断，避免把响铃/通话留在服务端内存里影响下一轮。
for (const page of [a.page, b.page]) {
  const hangup = page.getByRole("button", { name: "挂断" });
  if (await hangup.count()) {
    await hangup.first().click().catch(() => undefined);
  }
}
await browser.close();

const failed = results.filter((item) => !item.ok);
const pageErrors = [...a.errors, ...b.errors];
check("浏览器无 pageerror / console error", pageErrors.length === 0, pageErrors.join(" | "));

console.log(`\n${results.filter((item) => item.ok).length}/${results.length} 通过`);
if (failed.length || pageErrors.length) process.exitCode = 1;
