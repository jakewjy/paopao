/**
 * 通话端到端回归测试（对应当前登录 UI）：
 *
 *   视频呼叫 → 对方来电 → 接听 → 双向音视频真正连通（WebRTC stats）→
 *   静音 / 关摄像头 → 挂断 → 语音呼叫 → 拒接 → 响铃中取消 → 对方离线时保持等待、
 *   被叫重新打开页面后接听补送来电 → 接通 → 挂断并留通话记录
 *
 * 浏览器用假摄像头/麦克风，因此本机就能验证媒体链路；真实设备请打开界面手测。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-call.mjs
 *   BASE_URL=http://127.0.0.1:8899 node scripts/test-call.mjs
 *
 * 建议用独立端口和独立数据库跑：
 *   PORT=8899 DB_PATH="$PWD/.data/call-test.db" node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const results = [];
const browserErrors = [];

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function note(name, detail) {
  results.push({ name, ok: true, detail, note: true });
  console.log(`INFO  ${name}${detail ? ` — ${detail}` : ""}`);
}

await mkdir("shots", { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});

/** 拦一层 RTCPeerConnection，测试里才能读到连接状态、收发字节和 track 开关。 */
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

async function openPage(context, label) {
  const page = await context.newPage();
  page.on("pageerror", (error) => browserErrors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(`[${label}] console: ${message.text()}`);
  });
  return page;
}

async function login(context, label, name) {
  const page = await openPage(context, label);
  await page.goto(base, { waitUntil: "networkidle" });
  // 演示账号一键进入：按钮里带姓名。
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  // 连接状态在桌面布局里 display:none（只保留 DOM），用 attached 判断已连上。
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 15_000 });
  await page.waitForTimeout(400);
  return page;
}

async function openChat(page, peerName) {
  await page.locator(".conversation", { hasText: peerName }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    peerName,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(300);
}

/** 从 bootstrap 找当前账号和被叫方的单聊，避免依赖演示库里可能被改过的昵称。 */
async function readBootstrap(page) {
  return page.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/bootstrap", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`bootstrap ${response.status}`);
    return response.json();
  });
}

async function openChatWith(page, peerId) {
  const data = await readBootstrap(page);
  const direct = data.conversations.find(
    (conversation) => conversation.kind === "direct" && conversation.peer.id === peerId,
  );
  if (!direct) throw new Error("当前账号和被叫方没有单聊，无法测试通话");
  await openChat(page, direct.peer.name);
  return direct.peer.name;
}

/** 最近一次通话的 PeerConnection 统计。 */
async function peerStats(page) {
  return page.evaluate(async () => {
    const list = window.__pcs ?? [];
    const pc = list[list.length - 1];
    if (!pc) return null;
    if (pc.signalingState === "closed") {
      return { state: "closed", senders: [] };
    }
    const report = await pc.getStats();
    const stats = {
      state: pc.connectionState,
      ice: pc.iceConnectionState,
      inbound: { audio: 0, video: 0 },
      outbound: { audio: 0, video: 0 },
      framesDecoded: 0,
      senders: [],
    };
    report.forEach((item) => {
      if (item.type === "inbound-rtp") {
        stats.inbound[item.kind] = (stats.inbound[item.kind] ?? 0) + (item.bytesReceived ?? 0);
        if (item.kind === "video") stats.framesDecoded += item.framesDecoded ?? 0;
      }
      if (item.type === "outbound-rtp") {
        stats.outbound[item.kind] = (stats.outbound[item.kind] ?? 0) + (item.bytesSent ?? 0);
      }
    });
    stats.senders = pc
      .getSenders()
      .filter((sender) => sender.track)
      .map((sender) => ({
        kind: sender.track.kind,
        enabled: sender.track.enabled,
        readyState: sender.track.readyState,
      }));
    return stats;
  });
}

/** 采样远端画面亮度，用来观察“关摄像头后对方是否变黑”。 */
async function sampleBrightness(page, selector) {
  return page.evaluate((sel) => {
    const video = document.querySelector(sel);
    if (!video || !video.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let sum = 0;
    for (let index = 0; index < data.length; index += 4) {
      sum += (data[index] + data[index + 1] + data[index + 2]) / 3;
    }
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      currentTime: video.currentTime,
      brightness: sum / (data.length / 4),
    };
  }, selector);
}

async function waitActive(page, label, timeout = 25_000) {
  try {
    await page.waitForSelector(".call-overlay.active", { timeout });
    return true;
  } catch {
    const text = await page
      .locator(".call-overlay")
      .innerText()
      .catch(() => "(没有 overlay)");
    note(`${label} 未接通时的界面`, text.replace(/\s+/g, " ").slice(0, 160));
    return false;
  }
}

/** 读取聊天里最新一条通话记录卡片。 */
async function lastCallRecord(page) {
  const record = page.locator('[data-testid="call-record"]').last();
  await record.waitFor({ state: "visible", timeout: 6_000 });
  return {
    text: (await record.innerText()).replace(/\s+/g, " ").trim(),
    time: (await record.locator("time").innerText()).trim(),
  };
}

async function waitOverlayGone(page, timeout = 6_000) {
  try {
    await page.waitForFunction(() => !document.querySelector(".call-overlay"), null, {
      timeout,
    });
    return true;
  } catch {
    return false;
  }
}

const videoContextArgs = {
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  permissions: ["camera", "microphone"],
};

let caller;
let callee;
try {
  const contextA = await browser.newContext(videoContextArgs);
  const contextB = await browser.newContext(videoContextArgs);
  await instrument(contextA);
  await instrument(contextB);

  caller = await login(contextA, "林一", "林一");
  callee = await login(contextB, "苏晚", "苏晚");
  const callerData = await readBootstrap(caller);
  const callerName = callerData.me.name;
  const callerId = callerData.me.id;
  const calleeId = (await readBootstrap(callee)).me.id;

  // ---------- 1. 视频通话：来电 / 接听 / 媒体连通 ----------
  await openChatWith(caller, calleeId);
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  await caller.waitForSelector(".call-overlay", { timeout: 5_000 });

  const outgoingTitle = await caller.locator(".call-stage h2").innerText();
  check("呼叫方进入「正在呼叫」", outgoingTitle.includes("正在呼叫"), outgoingTitle);

  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  const incomingTitle = await callee.locator(".call-stage h2").innerText();
  const incomingSubtitle = await callee.locator(".call-stage p").innerText();
  check("被叫方收到「来电」", incomingTitle.includes("来电"), incomingTitle);
  check(
    "来电文案标明视频通话与呼叫方",
    incomingSubtitle.includes("邀请你视频通话") &&
      (await callee.locator(".call-peer b").innerText()) === callerName,
    `${incomingSubtitle} / ${await callee.locator(".call-peer b").innerText()}`,
  );
  await callee.screenshot({ path: "shots/call-check-01-incoming.png" });

  await callee.getByRole("button", { name: "接听" }).click();
  const callerActive = await waitActive(caller, "呼叫方");
  const calleeActive = await waitActive(callee, "被叫方");
  check("双方都进入「通话中」", callerActive && calleeActive);

  if (callerActive && calleeActive) {
    await callee.waitForFunction(
      () => {
        const video = document.querySelector("video.call-remote.visible");
        return Boolean(video && video.videoWidth > 0 && video.readyState >= 2);
      },
      null,
      { timeout: 10_000 },
    );
    await caller.waitForTimeout(1_200);

    const localPicture = await caller.evaluate(() => {
      const video = document.querySelector("video.call-local");
      return video ? { width: video.videoWidth, height: video.videoHeight } : null;
    });
    check(
      "呼叫方本地预览有画面",
      Boolean(localPicture && localPicture.width > 0),
      JSON.stringify(localPicture),
    );

    const callerStats = await peerStats(caller);
    const calleeStats = await peerStats(callee);
    note(
      "呼叫方连接",
      `state=${callerStats.state} 收/发字节 audio=${callerStats.inbound.audio}/${callerStats.outbound.audio} video=${callerStats.inbound.video}/${callerStats.outbound.video}`,
    );
    note(
      "被叫方连接",
      `state=${calleeStats.state} 收/发字节 audio=${calleeStats.inbound.audio}/${calleeStats.outbound.audio} video=${calleeStats.inbound.video}/${calleeStats.outbound.video}`,
    );
    check(
      "视频通话双向收到媒体数据",
      callerStats.inbound.audio > 0 &&
        callerStats.inbound.video > 0 &&
        calleeStats.inbound.audio > 0 &&
        calleeStats.inbound.video > 0,
      "双方 inbound-rtp audio/video bytes > 0",
    );
    check(
      "被叫方解码到远端视频帧",
      calleeStats.framesDecoded > 0,
      `framesDecoded=${calleeStats.framesDecoded}`,
    );

    const timeSelector = ".call-peer > div > span";
    const timeA = await caller.locator(timeSelector).innerText();
    await caller.waitForTimeout(2_200);
    const timeB = await caller.locator(timeSelector).innerText();
    check("通话计时在走", /^\d{2}:\d{2}$/.test(timeA) && timeA !== timeB, `${timeA} → ${timeB}`);

    await caller.screenshot({ path: "shots/call-check-02-active-caller.png" });
    await callee.screenshot({ path: "shots/call-check-03-active-callee.png" });

    // ---------- 2. 静音 / 关摄像头真的作用到发送 track ----------
    await caller.getByRole("button", { name: "静音" }).click();
    await caller.waitForTimeout(300);
    const mutedStats = await peerStats(caller);
    const mutedAudio = mutedStats.senders.find((sender) => sender.kind === "audio");
    const mutedLabel = await caller.getByRole("button", { name: "取消静音" }).count();
    check("静音后音频 track 关闭", mutedAudio?.enabled === false, JSON.stringify(mutedAudio));
    check("静音按钮切换为「取消静音」", mutedLabel === 1);

    await caller.getByRole("button", { name: "取消静音" }).click();
    await caller.waitForTimeout(300);
    const unmutedAudio = (await peerStats(caller)).senders.find((sender) => sender.kind === "audio");
    check("取消静音后音频 track 恢复", unmutedAudio?.enabled === true, JSON.stringify(unmutedAudio));

    const beforeOff = await sampleBrightness(callee, "video.call-remote.visible");
    await caller.getByRole("button", { name: "关闭摄像头" }).click();
    await caller.waitForTimeout(1_200);
    const cameraStats = await peerStats(caller);
    const videoSender = cameraStats.senders.find((sender) => sender.kind === "video");
    const afterOff = await sampleBrightness(callee, "video.call-remote.visible");
    check("关摄像头后视频 track 关闭", videoSender?.enabled === false, JSON.stringify(videoSender));
    note(
      "对方看到的画面亮度变化",
      `${beforeOff ? Math.round(beforeOff.brightness) : "?"} → ${afterOff ? Math.round(afterOff.brightness) : "?"}`,
    );
    await callee.screenshot({ path: "shots/call-check-04-camera-off.png" });

    await caller.getByRole("button", { name: "打开摄像头" }).click();
    await caller.waitForTimeout(300);
    const reopened = (await peerStats(caller)).senders.find((sender) => sender.kind === "video");
    check("重新打开摄像头后 track 恢复", reopened?.enabled === true, JSON.stringify(reopened));

    // ---------- 3. 被叫方挂断，双方 overlay 收起 ----------
    await callee.getByRole("button", { name: "挂断" }).click();
    const callerClosed = await waitOverlayGone(caller);
    const calleeClosed = await waitOverlayGone(callee);
    check("挂断后双方通话界面关闭", callerClosed && calleeClosed);

    // 挂断后聊天里要留下带时长的通话记录，双方都能看到。
    const videoRecord = await lastCallRecord(caller);
    check(
      "视频结束后显示通话记录和时长",
      videoRecord.text.includes("视频通话") && /通话时长 \d{2}:\d{2}/.test(videoRecord.text),
      videoRecord.text,
    );
    check("通话记录带发生时间", /^\d{2}:\d{2}$/.test(videoRecord.time), videoRecord.time);
    check("通话记录标明是自己发起", videoRecord.text.includes("你发起"), videoRecord.text);

    await openChatWith(callee, callerId);
    const calleeVideoRecord = await lastCallRecord(callee);
    check(
      "被叫方也能看到同一条通话记录",
      calleeVideoRecord.text.includes("视频通话") &&
        calleeVideoRecord.text.includes("对方发起"),
      calleeVideoRecord.text,
    );
  }

  // ---------- 4. 语音通话 ----------
  await openChatWith(caller, calleeId);
  await caller.getByRole("button", { name: "语音通话", exact: true }).click();
  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  const audioInvite = await callee.locator(".call-stage p").innerText();
  check("语音来电文案正确", audioInvite.includes("邀请你语音通话"), audioInvite);
  await callee.getByRole("button", { name: "接听" }).click();
  const audioActive = (await waitActive(caller, "语音呼叫方")) && (await waitActive(callee, "语音被叫方"));
  check("语音通话接通", audioActive);

  if (audioActive) {
    await caller.waitForTimeout(1_500);
    const callerAudio = await peerStats(caller);
    const calleeAudio = await peerStats(callee);
    note(
      "语音通话连接",
      `caller state=${callerAudio.state} audio in/out=${callerAudio.inbound.audio}/${callerAudio.outbound.audio}; callee state=${calleeAudio.state} audio in/out=${calleeAudio.inbound.audio}/${calleeAudio.outbound.audio}`,
    );
    check(
      "语音通话双向收到音频",
      callerAudio.inbound.audio > 0 && calleeAudio.inbound.audio > 0,
      "双方 inbound-rtp audio bytes > 0",
    );
    check(
      "语音通话不是视频界面",
      (await callee.locator(".call-stage.audio").count()) === 1 &&
        (await callee.locator("video.call-local").count()) === 0,
    );
    await caller.screenshot({ path: "shots/call-check-05-audio.png" });

    await caller.getByRole("button", { name: "挂断" }).click();
    check(
      "语音通话挂断后双方关闭",
      (await waitOverlayGone(caller)) && (await waitOverlayGone(callee)),
    );
    const audioRecord = await lastCallRecord(caller);
    check(
      "语音结束后显示通话记录和时长",
      audioRecord.text.includes("语音通话") && /通话时长 \d{2}:\d{2}/.test(audioRecord.text),
      audioRecord.text,
    );
  }

  // ---------- 5. 拒接 ----------
  await openChatWith(caller, calleeId);
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  await callee.getByRole("button", { name: "拒绝" }).click();
  await caller.waitForSelector(".call-finished", { timeout: 5_000 });
  const rejectedText = await caller.locator(".call-finished p").innerText();
  check("拒接后呼叫方看到原因", rejectedText.includes("拒绝"), rejectedText);
  await caller.screenshot({ path: "shots/call-check-06-rejected.png" });
  const rejectedRecord = await lastCallRecord(caller);
  check("拒接也会留下通话记录", rejectedRecord.text.includes("已拒绝"), rejectedRecord.text);
  check(
    "拒接后双方界面关闭",
    (await waitOverlayGone(caller)) && (await waitOverlayGone(callee)),
  );

  // ---------- 5.5 双方同时互打：两边都要明确显示「对方忙」 ----------
  await openChatWith(caller, calleeId);
  await openChatWith(callee, callerId);
  // 两个页面同时按下呼叫，并在各自页面里阻塞事件循环 150ms：
  // 保证两边的 call:invite 都已经发到服务端，不会被对方先到的来电界面
  // 抢先盖住按钮（真实用户「同时按下」时的竞态）。
  const pressCallTogether = () =>
    Promise.all([
      caller.evaluate(() => {
        document.querySelector('button[aria-label="视频通话"]')?.click();
        const end = performance.now() + 150;
        while (performance.now() < end) {
          /* 让两边的呼叫都先发出去 */
        }
      }),
      callee.evaluate(() => {
        document.querySelector('button[aria-label="视频通话"]')?.click();
        const end = performance.now() + 150;
        while (performance.now() < end) {
          /* 让两边的呼叫都先发出去 */
        }
      }),
    ]);
  await pressCallTogether();
  await caller.waitForSelector(".call-finished p", { timeout: 5_000 });
  await callee.waitForSelector(".call-finished p", { timeout: 5_000 });
  const busyCaller = await caller.locator(".call-finished p").innerText();
  const busyCallee = await callee.locator(".call-finished p").innerText();
  check("同时互打时呼叫方看到「对方忙」", busyCaller.includes("对方忙"), busyCaller);
  check("同时互打时另一方也看到「对方忙」", busyCallee.includes("对方忙"), busyCallee);
  await caller.screenshot({ path: "shots/call-check-08-busy-caller.png" });
  await callee.screenshot({ path: "shots/call-check-08-busy-callee.png" });
  check(
    "忙线失败后双方通话界面关闭",
    (await waitOverlayGone(caller)) && (await waitOverlayGone(callee)),
  );
  const busyRecordCaller = await lastCallRecord(caller);
  const busyRecordCallee = await lastCallRecord(callee);
  const busyRecords = [busyRecordCaller.text, busyRecordCallee.text];
  check(
    "忙线留下的通话记录：发起方显示对方忙线未接",
    busyRecords.some((text) => text.includes("对方忙线未接")),
    busyRecords.join(" ｜ "),
  );
  check(
    "忙线留下的通话记录：另一方显示自己忙线未接，而不是已拒绝",
    busyRecords.some(
      (text) => text.includes("未接来电") && !text.includes("已拒绝"),
    ),
    busyRecords.join(" ｜ "),
  );

  // ---------- 6. 响铃中取消（此时可能还没有 callId） ----------
  await openChatWith(caller, calleeId);
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  await caller.getByRole("button", { name: "挂断" }).click();
  check(
    "响铃中取消后双方界面关闭",
    (await waitOverlayGone(caller)) && (await waitOverlayGone(callee)),
  );
  const cancelledRecord = await lastCallRecord(caller);
  check("响铃中取消也会留下通话记录", cancelledRecord.text.includes("已取消"), cancelledRecord.text);

  // ---------- 7. 对方离线：新语义（来电保留，被叫上线后能接听） ----------
  // 只关闭页面、保留同一个 context 的 localStorage，模拟「苏晚关掉页面后重新打开 App」。
  const calleeContext = callee.context();
  await callee.close();
  await caller.waitForTimeout(2_000);

  await caller.getByRole("button", { name: "语音通话", exact: true }).click();
  await caller.waitForSelector(".call-overlay", { timeout: 8_000 });
  // 旧实现收到 409 后约 1.6s 自动关掉界面；新语义必须一直保持到响铃截止。
  await caller.waitForTimeout(2_500);
  const offlineStillRinging =
    (await caller.locator(".call-overlay").count()) === 1 &&
    (await caller.locator(".call-finished").count()) === 0;
  const offlineSubtitle = await caller.locator(".call-stage p").innerText().catch(() => "");
  const offlineHint = await caller
    .locator('[data-testid="call-offline-hint"]')
    .innerText()
    .catch(() => "");
  check("对方离线时通话界面保持等待、不报错", offlineStillRinging, offlineSubtitle);
  check(
    "对方离线时提示「不在线 / 已发送来电提醒」",
    offlineSubtitle.includes("对方不在线") &&
      offlineSubtitle.includes("来电提醒") &&
      offlineHint.includes("自动响铃") &&
      offlineHint.includes("接听"),
    `${offlineSubtitle} / ${offlineHint.replace(/\s+/g, " ")}`,
  );
  await caller.screenshot({ path: "shots/call-check-07-offline-waiting.png" });

  // 苏晚在同一个 context 重新打开页面（自动登录）→ 收到上线补送的来电 → 接听。
  const calleeAgain = await openPage(calleeContext, "苏晚-重新打开");
  await calleeAgain.goto(base, { waitUntil: "domcontentloaded" });
  await calleeAgain.waitForSelector(".app-shell", { timeout: 25_000 });
  await calleeAgain.waitForSelector(".connection.ok", { state: "attached", timeout: 20_000 });
  await calleeAgain.waitForSelector(".call-overlay", { timeout: 20_000 });
  const offlineIncomingTitle = await calleeAgain.locator(".call-stage h2").innerText();
  check("被叫上线后收到补送来的来电", offlineIncomingTitle.includes("来电"), offlineIncomingTitle);
  await calleeAgain.screenshot({ path: "shots/call-check-08-offline-incoming.png" });

  await calleeAgain.getByRole("button", { name: "接听" }).click();
  const offlineCallerActive = await waitActive(caller, "离线呼叫方");
  const offlineCalleeActive = await waitActive(calleeAgain, "离线被叫方");
  check("离线补送的来电接通", offlineCallerActive && offlineCalleeActive);

  if (offlineCallerActive && offlineCalleeActive) {
    await caller.waitForTimeout(1_500);
    const callerAudio = await peerStats(caller);
    note(
      "离线补送呼叫连接",
      `state=${callerAudio.state} audio in/out=${callerAudio.inbound.audio}/${callerAudio.outbound.audio}`,
    );
    check(
      "离线补送接通后双向收到音频",
      callerAudio.inbound.audio > 0 && callerAudio.outbound.audio > 0,
      "inbound/outbound audio bytes > 0",
    );

    await caller.getByRole("button", { name: "挂断" }).click();
    check(
      "离线补送通话挂断后双方关闭",
      (await waitOverlayGone(caller)) && (await waitOverlayGone(calleeAgain)),
    );
    const offlineRecord = await lastCallRecord(caller);
    check(
      "离线补送通话留下通话记录和时长",
      offlineRecord.text.includes("语音通话") &&
        /通话时长 \d{2}:\d{2}/.test(offlineRecord.text),
      offlineRecord.text,
    );
    await caller.screenshot({ path: "shots/call-check-09-offline-record.png" });
  }
} catch (error) {
  check("测试脚本执行完成", false, error instanceof Error ? error.message : String(error));
  console.error(error);
} finally {
  await browser.close();
}

const failed = results.filter((item) => !item.ok);
const pageErrors = browserErrors.filter(
  (line) => !/favicon|Failed to load resource: the server responded with a status of 404/i.test(line),
);
if (pageErrors.length) {
  console.log("\n浏览器日志（error 级）：");
  for (const line of pageErrors.slice(0, 20)) console.log(`  ${line}`);
}

console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  process.exitCode = 1;
}
