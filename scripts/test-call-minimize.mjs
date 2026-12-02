/**
 * 通话最小化 / 浮窗端到端回归：
 *
 *   视频呼叫 → 呼叫中就最小化 → 对方接听 → 小窗里画面/计时继续 →
 *   拖动浮窗 → 小窗里静音、继续聊天 → 还原全屏 → 小窗挂断 →
 *   语音通话小窗 → 手机尺寸小窗 → 群视频小窗
 *
 * 用假摄像头/麦克风，独立端口 + 独立数据库，避免影响正式数据：
 *   PORT=8910 DB_PATH="$PWD/.data/call-minimize-test.db" node server/src/index.ts
 *   BASE_URL=http://127.0.0.1:8910 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-call-minimize.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8910";
const results = [];
const browserErrors = [];

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function note(name, detail) {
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
  page.on("pageerror", (error) => {
    if (/call|webrtc/i.test(error.message)) browserErrors.push(`[${label}] ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && /call|webrtc/i.test(message.text())) {
      browserErrors.push(`[${label}] console: ${message.text()}`);
    }
  });
  return page;
}

async function login(context, label, name) {
  const page = await openPage(context, label);
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  // 桌面宽度下连接状态被 CSS 收起来了（display:none），只等它挂上 DOM。
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 15_000 });
  await page.waitForTimeout(400);
  return page;
}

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

async function openChatWith(page, peerName) {
  await page.locator(".conversation", { hasText: peerName }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    peerName,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(300);
}

async function waitActive(page, timeout = 25_000) {
  try {
    await page.waitForSelector(".call-overlay.active", { timeout });
    return true;
  } catch {
    const text = await page
      .locator(".call-overlay")
      .innerText()
      .catch(() => "(没有 overlay)");
    note("未接通时的界面", text.replace(/\s+/g, " ").slice(0, 160));
    return false;
  }
}

async function box(page, selector) {
  return page.locator(selector).boundingBox();
}

async function waitOverlayGone(page, timeout = 8_000) {
  try {
    await page.waitForFunction(() => !document.querySelector(".call-overlay"), null, {
      timeout,
    });
    return true;
  } catch {
    return false;
  }
}

async function peerBytes(page) {
  return page.evaluate(async () => {
    const list = window.__pcs ?? [];
    const pc = list[list.length - 1];
    if (!pc || pc.signalingState === "closed") return null;
    const report = await pc.getStats();
    const inbound = { audio: 0, video: 0 };
    report.forEach((item) => {
      if (item.type === "inbound-rtp") {
        inbound[item.kind] = (inbound[item.kind] ?? 0) + (item.bytesReceived ?? 0);
      }
    });
    return inbound;
  });
}

let caller;
let callee;
try {
  const contextA = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    permissions: ["camera", "microphone"],
  });
  const contextB = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    permissions: ["camera", "microphone"],
  });
  await instrument(contextA);
  await instrument(contextB);

  caller = await login(contextA, "林一", "林一");
  callee = await login(contextB, "苏晚", "苏晚");
  const calleeId = (await readBootstrap(callee)).me.id;
  await openChatWith(caller, "苏晚");
  await openChatWith(callee, "林一");

  // ---------- 1. 视频通话：呼叫中就最小化 ----------
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  await caller.waitForSelector(".call-overlay", { timeout: 5_000 });
  check(
    "全屏通话页有「最小化」按钮",
    (await caller.getByRole("button", { name: "最小化通话窗口" }).count()) === 1,
  );

  await caller.getByRole("button", { name: "最小化通话窗口" }).click();
  await caller.waitForSelector(".call-overlay.minimized", { timeout: 3_000 });
  await caller.waitForTimeout(450);
  const callingBox = await box(caller, ".call-overlay.minimized");
  check(
    "呼叫中即可缩成小窗",
    Boolean(callingBox) && callingBox.width <= 300 && callingBox.height <= 180,
    JSON.stringify(callingBox),
  );
  check(
    "小窗显示「正在呼叫…」",
    (await caller.locator(".call-overlay.minimized .call-peer > div > span").innerText()).includes(
      "正在呼叫",
    ),
  );

  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  check(
    "来电界面不提供最小化（避免误藏来电）",
    (await callee.getByRole("button", { name: "最小化通话窗口" }).count()) === 0,
  );
  await callee.screenshot({ path: "shots/call-minimize-01-incoming.png" });
  await callee.getByRole("button", { name: "接听" }).click();

  check("呼叫方小窗保持", await waitActive(caller));
  check("被叫方全屏接通", await waitActive(callee));
  await caller.waitForSelector(".call-overlay.minimized.active", { timeout: 10_000 });

  await caller.waitForFunction(
    () => {
      const video = document.querySelector("video.call-remote");
      return Boolean(video && video.classList.contains("visible") && video.videoWidth > 0);
    },
    null,
    { timeout: 15_000 },
  );
  const miniBox = await box(caller, ".call-overlay.minimized");
  const miniVideo = await box(caller, "video.call-remote");
  check(
    "小窗内远端画面保持播放",
    Boolean(miniVideo) && miniVideo.width <= miniBox.width + 2 && miniVideo.height <= miniBox.height + 2,
    `card=${JSON.stringify(miniBox)} video=${JSON.stringify(miniVideo)}`,
  );
  const timeText = await caller
    .locator(".call-overlay.minimized .call-peer > div > span")
    .innerText();
  check("小窗里通话计时继续", /^\d{2}:\d{2}$/.test(timeText.trim()), timeText);

  const defaultMini = await box(caller, ".call-overlay.minimized");
  const composerBox = await box(caller, ".composer");
  check(
    "默认小窗不遮挡聊天输入框",
    Boolean(defaultMini && composerBox) &&
      (defaultMini.y + defaultMini.height <= composerBox.y ||
        defaultMini.x >= composerBox.x + composerBox.width),
    `mini=${JSON.stringify(defaultMini)} composer=${JSON.stringify(composerBox)}`,
  );

  const bytesBefore = await peerBytes(caller);
  await caller.waitForTimeout(1_500);
  const bytesAfter = await peerBytes(caller);
  check(
    "最小化后媒体仍在收发",
    Boolean(
      bytesBefore &&
        bytesAfter &&
        bytesAfter.audio >= bytesBefore.audio &&
        bytesAfter.video > bytesBefore.video,
    ),
    `before=${JSON.stringify(bytesBefore)} after=${JSON.stringify(bytesAfter)}`,
  );
  await caller.screenshot({ path: "shots/call-minimize-02-video-mini.png" });

  // ---------- 2. 拖动浮窗 ----------
  const beforeDrag = await box(caller, ".call-overlay.minimized");
  await caller.mouse.move(beforeDrag.x + beforeDrag.width / 2, beforeDrag.y + 26);
  await caller.mouse.down();
  await caller.mouse.move(beforeDrag.x + beforeDrag.width / 2 - 260, beforeDrag.y - 160, {
    steps: 10,
  });
  await caller.mouse.up();
  const afterDrag = await box(caller, ".call-overlay.minimized");
  check(
    "浮窗可拖动到别处",
    afterDrag.x < beforeDrag.x - 120 &&
      afterDrag.y < beforeDrag.y - 80 &&
      afterDrag.x >= 0 &&
      afterDrag.y >= 0,
    `before=${beforeDrag.x},${beforeDrag.y} after=${afterDrag.x},${afterDrag.y}`,
  );
  const selection = await caller.evaluate(() => window.getSelection()?.toString() ?? "");
  check("拖动不会选中页面文字", selection.trim() === "", selection.slice(0, 40));
  await caller.screenshot({ path: "shots/call-minimize-03-dragged.png" });

  // ---------- 3. 小窗里静音 + 继续聊天 ----------
  await caller.getByRole("button", { name: "静音" }).click();
  check(
    "小窗内可以静音",
    (await caller.getByRole("button", { name: "取消静音" }).count()) === 1,
  );

  const composer = caller.locator(".composer textarea");
  await composer.click({ timeout: 5_000 });
  await composer.fill("小窗也能继续聊天");
  await caller.keyboard.press("Enter");
  await caller
    .locator(".message-text", { hasText: "小窗也能继续聊天" })
    .last()
    .waitFor({ state: "visible", timeout: 8_000 });
  check("最小化后聊天输入框可点、可发送", true);
  await caller.screenshot({ path: "shots/call-minimize-04-chatting.png" });

  // ---------- 4. 还原全屏 / 小窗挂断 ----------
  await caller.getByRole("button", { name: "还原通话窗口" }).click();
  await caller.waitForSelector(".call-overlay.active:not(.minimized)", { timeout: 3_000 });
  const fullBox = await box(caller, ".call-overlay");
  check(
    "还原后回到全屏通话",
    fullBox.width === 1280 && fullBox.height === 860,
    JSON.stringify(fullBox),
  );
  check(
    "还原后的小窗残留已清除",
    (await caller.locator(".call-overlay.minimized").count()) === 0,
  );

  await caller.getByRole("button", { name: "最小化通话窗口" }).click();
  await caller.waitForSelector(".call-overlay.minimized", { timeout: 3_000 });
  await caller.waitForTimeout(450);
  await caller.locator(".call-overlay.minimized").dblclick({ position: { x: 140, y: 80 } });
  await caller.waitForSelector(".call-overlay.active:not(.minimized)", { timeout: 3_000 });
  check("双击浮窗也能还原", true);

  await caller.getByRole("button", { name: "最小化通话窗口" }).click();
  await caller.waitForSelector(".call-overlay.minimized", { timeout: 3_000 });
  await caller.getByRole("button", { name: "挂断" }).click();
  check("小窗里可以直接挂断", await waitOverlayGone(caller));
  await callee.waitForFunction(() => !document.querySelector(".call-overlay"), null, {
    timeout: 8_000,
  }).catch(() => undefined);

  const record = caller.locator('[data-testid="call-record"]').last();
  await record.waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
  check(
    "挂断后聊天里留下通话记录",
    (await record.count()) > 0 && (await record.innerText()).includes("视频通话"),
    (await record.innerText().catch(() => "")).replace(/\s+/g, " ").trim(),
  );

  // ---------- 5. 语音通话小窗 ----------
  await caller.getByRole("button", { name: "语音通话", exact: true }).click();
  await caller.waitForSelector(".call-overlay", { timeout: 5_000 });
  await caller.getByRole("button", { name: "最小化通话窗口" }).click();
  await caller.waitForSelector(".call-overlay.minimized.audio", { timeout: 3_000 });
  await caller.waitForTimeout(450);
  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  await callee.getByRole("button", { name: "接听" }).click();
  check("语音通话小窗接通", await waitActive(caller));
  await caller.waitForSelector(".call-overlay.minimized.active.audio", { timeout: 10_000 });
  const audioBox = await box(caller, ".call-overlay.minimized.audio");
  check(
    "语音小窗更矮、不显示通话舞台",
    audioBox.height <= 120 &&
      !(await caller.locator(".call-overlay.minimized .call-stage").isVisible()),
    JSON.stringify(audioBox),
  );
  await caller.screenshot({ path: "shots/call-minimize-05-audio-mini.png" });
  await caller.getByRole("button", { name: "挂断" }).click();
  await waitOverlayGone(caller);

  // ---------- 6. 手机尺寸 ----------
  await callee.waitForFunction(() => !document.querySelector(".call-overlay"), null, {
    timeout: 8_000,
  }).catch(() => undefined);
  await callee.setViewportSize({ width: 390, height: 844 });
  await callee.waitForTimeout(400);
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  await callee.getByRole("button", { name: "接听" }).click();
  check("手机尺寸下接通", await waitActive(callee));
  await callee.getByRole("button", { name: "最小化通话窗口" }).click();
  await callee.waitForSelector(".call-overlay.minimized", { timeout: 3_000 });
  await callee.waitForTimeout(450);
  const mobileBox = await box(callee, ".call-overlay.minimized");
  check(
    "手机端小窗不超出屏幕",
    Boolean(mobileBox) &&
      mobileBox.x >= 0 &&
      mobileBox.x + mobileBox.width <= 390.5 &&
      mobileBox.y >= 0 &&
      mobileBox.y + mobileBox.height <= 844.5,
    JSON.stringify(mobileBox),
  );
  check(
    "手机端最小化后聊天输入框仍可见",
    await callee.locator(".composer textarea").isVisible(),
  );
  await callee.screenshot({ path: "shots/call-minimize-06-mobile.png" });
  await callee.getByRole("button", { name: "挂断" }).click();
  await callee.waitForFunction(() => !document.querySelector(".call-overlay"), null, {
    timeout: 8_000,
  }).catch(() => undefined);
  await callee.setViewportSize({ width: 1280, height: 860 });
  await callee.waitForTimeout(400);

  // ---------- 7. 群视频小窗 ----------
  await caller.waitForFunction(() => !document.querySelector(".call-overlay"), null, {
    timeout: 8_000,
  }).catch(() => undefined);
  await caller.locator(".conversation", { hasText: "周末小分队" }).first().click();
  await caller.waitForTimeout(500);
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  const groupOpened = await caller
    .waitForSelector(".group-call-overlay", { timeout: 6_000 })
    .then(() => true)
    .catch(() => false);
  check("群视频通话界面打开", groupOpened);

  if (groupOpened) {
    await callee.waitForSelector(".group-call-incoming", { timeout: 10_000 });
    await callee.getByRole("button", { name: "接听" }).click();
    await caller.waitForFunction(
      () => document.querySelectorAll(".group-call-tile").length >= 2,
      null,
      { timeout: 15_000 },
    );
    await caller.waitForSelector(".group-call-overlay .call-minimize", {
      timeout: 5_000,
    });
    await caller.getByRole("button", { name: "最小化通话窗口" }).click();
    await caller.waitForSelector(".group-call-overlay.minimized", { timeout: 3_000 });
    await caller.waitForTimeout(450);
    const groupBox = await box(caller, ".group-call-overlay.minimized");
    const peekCount = await caller.locator(".group-call-peek-avatar").count();
    check(
      "群视频通话可缩成小窗并显示参会人",
      Boolean(groupBox) && groupBox.width <= 300 && peekCount >= 2,
      `box=${JSON.stringify(groupBox)} peek=${peekCount}`,
    );
    check(
      "群通话小窗里保留控制按钮",
      (await caller.locator(".group-call-overlay.minimized .call-control").count()) >= 2,
    );
    await caller.screenshot({ path: "shots/call-minimize-07-group.png" });
    await caller.getByRole("button", { name: "还原通话窗口" }).click();
    await caller.waitForSelector(".group-call-overlay:not(.minimized)", { timeout: 3_000 });
    await caller.waitForFunction(
      () => document.querySelectorAll(".group-call-tile").length >= 2,
      null,
      { timeout: 10_000 },
    );
    check("群通话可还原全屏", true);

    await caller.setViewportSize({ width: 390, height: 844 });
    await caller.waitForTimeout(500);
    const mobileMinimize = await box(caller, ".group-call-overlay .call-minimize");
    check(
      "手机端全屏群通话也能看到最小化按钮",
      Boolean(mobileMinimize) &&
        mobileMinimize.x >= 0 &&
        mobileMinimize.x + mobileMinimize.width <= 390.5,
      JSON.stringify(mobileMinimize),
    );
    await caller.screenshot({ path: "shots/call-minimize-08-group-mobile.png" });
    await caller.setViewportSize({ width: 1280, height: 860 });
    await caller.waitForTimeout(400);

    await caller.getByRole("button", { name: "挂断" }).click();
    await caller.waitForFunction(() => !document.querySelector(".group-call-overlay"), null, {
      timeout: 8_000,
    }).catch(() => undefined);
  }
} finally {
  await browser.close();
}

check(
  "通话相关页面无报错",
  browserErrors.length === 0,
  browserErrors.slice(0, 4).join(" | "),
);

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length} / ${results.length} 通过`);
if (failed.length > 0) {
  console.log("失败项：");
  for (const item of failed) console.log(` - ${item.name} ${item.detail}`);
  process.exitCode = 1;
}
