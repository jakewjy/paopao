/**
 * 视频通话共享屏幕端到端测试：
 *
 *   1:1 视频通话 → 开始共享 → 对方看到屏幕画面/横幅 → 摄像头发送轨被替换 →
 *   停止共享 → 摄像头恢复 → 模拟浏览器「停止共享」按钮 → 自动恢复 →
 *   手机上仍能看到共享横幅与按钮；
 *   群视频通话 → 一人共享 → 后加入成员也能看到 → 其他人不能同时共享 →
 *   换人共享 → 停止共享 → 共享者退出时状态清理。
 *
 * 浏览器用假摄像头/麦克风 + Chromium 的「整屏自动选择」参数，
 * getDisplayMedia 真的抓一块屏幕，因此本机就能跑完整链路。
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-screen-share.mjs
 *   BASE_URL=http://127.0.0.1:8902 node scripts/test-screen-share.mjs
 *
 * 建议用独立端口和独立数据库跑：
 *   PORT=8902 DB_PATH="$PWD/.data/screen-share-test.db" node server/src/index.ts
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
    // 让 getDisplayMedia 跳过选择框，直接抓整屏。
    "--auto-select-desktop-capture-source=Entire screen",
    "--allow-http-screen-capture",
  ],
});

/** 拦一层 RTCPeerConnection，测试里才能读到发送轨和 track 设置。 */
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
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  // 桌面布局下 .connection 是 display:none，只要求挂载，别等 visible。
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
  if (!direct) throw new Error("当前账号和对方没有单聊，无法测试通话");
  await openChat(page, direct.peer.name);
  return direct.peer.name;
}

async function waitDirectActive(page, label) {
  try {
    await page.waitForSelector(".call-overlay.active", { timeout: 25_000 });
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

async function waitGroupConnected(page, label, count = 1) {
  try {
    await page.waitForSelector('[data-testid="group-call"]', { timeout: 25_000 });
    await page.waitForFunction(
      (wanted) =>
        document.querySelectorAll('.group-call-tile[data-peer-state="connected"]').length >=
        wanted,
      count,
      { timeout: 25_000 },
    );
    return true;
  } catch {
    const text = await page
      .locator('[data-testid="group-call"]')
      .innerText()
      .catch(() => "(没有群通话界面)");
    note(`${label} 群通话未就绪`, text.replace(/\s+/g, " ").slice(0, 160));
    return false;
  }
}

/** 最近一条 PeerConnection 的视频发送轨。 */
async function videoSender(page) {
  return page.evaluate(() => {
    const list = window.__pcs ?? [];
    const pc = list[list.length - 1];
    if (!pc || pc.signalingState === "closed") return null;
    const sender = pc.getSenders().find((item) => item.track?.kind === "video");
    const track = sender?.track;
    if (!track) return null;
    const settings = track.getSettings?.() ?? {};
    return {
      label: track.label,
      displaySurface: settings.displaySurface ?? null,
      width: settings.width ?? null,
      height: settings.height ?? null,
      enabled: track.enabled,
      readyState: track.readyState,
    };
  });
}

async function waitVideoSender(page, predicate, timeout = 12_000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    last = await videoSender(page);
    if (predicate(last)) return last;
    await page.waitForTimeout(120);
  }
  return last;
}

async function rememberVideoTrack(page) {
  await page.evaluate(() => {
    const list = window.__pcs ?? [];
    const pc = list[list.length - 1];
    window.__lastVideoTrack =
      pc?.getSenders().find((item) => item.track?.kind === "video")?.track ?? null;
  });
}

async function lastVideoTrackState(page) {
  return page.evaluate(() => {
    const track = window.__lastVideoTrack;
    return track ? { readyState: track.readyState, label: track.label } : null;
  });
}

async function remoteVideoSize(page, selector) {
  return page.evaluate((sel) => {
    const video = document.querySelector(sel);
    return video
      ? { width: video.videoWidth, height: video.videoHeight }
      : null;
  }, selector);
}

async function waitOverlayGone(page, selector, timeout = 6_000) {
  try {
    await page.waitForFunction(
      (sel) => !document.querySelector(sel),
      selector,
      { timeout },
    );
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
let groupThird;
try {
  const contextA = await browser.newContext(videoContextArgs);
  const contextB = await browser.newContext(videoContextArgs);
  const contextC = await browser.newContext(videoContextArgs);
  await instrument(contextA);
  await instrument(contextB);
  await instrument(contextC);

  caller = await login(contextA, "林一", "林一");
  callee = await login(contextB, "苏晚", "苏晚");
  groupThird = await login(contextC, "陈默", "陈默");

  const callerData = await readBootstrap(caller);
  const callerName = callerData.me.name;
  const callerId = callerData.me.id;
  const calleeData = await readBootstrap(callee);
  const calleeId = calleeData.me.id;
  const calleeName = calleeData.me.name;

  // ---------- 1. 1:1 视频通话：开始共享 ----------
  await openChatWith(caller, calleeId);
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();
  await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
  await callee.getByRole("button", { name: "接听" }).click();
  const callerActive = await waitDirectActive(caller, "呼叫方");
  const calleeActive = await waitDirectActive(callee, "被叫方");
  check("1:1 视频通话接通", callerActive && calleeActive);

  if (callerActive && calleeActive) {
    await callee.waitForFunction(
      () => {
        const video = document.querySelector("video.call-remote.visible");
        return Boolean(video && video.videoWidth > 0 && video.readyState >= 2);
      },
      null,
      { timeout: 10_000 },
    );

    const cameraBefore = await waitVideoSender(
      caller,
      (sender) => Boolean(sender && sender.readyState === "live"),
    );
    check(
      "共享前发送的是摄像头",
      Boolean(cameraBefore && cameraBefore.displaySurface !== "monitor"),
      JSON.stringify(cameraBefore),
    );

    await caller.getByRole("button", { name: "共享屏幕" }).click();
    const screenSender = await waitVideoSender(
      caller,
      (sender) => sender?.displaySurface === "monitor",
    );
    check(
      "共享后视频发送轨切换为屏幕",
      screenSender?.displaySurface === "monitor",
      JSON.stringify(screenSender),
    );
    await rememberVideoTrack(caller);

    await caller.waitForSelector("video.call-local.sharing", { timeout: 5_000 });
    const callerBadge = (await caller
      .locator('[data-testid="screen-share-badge"]')
      .innerText())
      .replace(/\s+/g, " ")
      .trim();
    check(
      "共享方显示横幅和「停止共享」按钮",
      callerBadge.includes("你正在共享屏幕") &&
        (await caller.getByRole("button", { name: "停止共享屏幕" }).count()) === 1,
      callerBadge,
    );
    check(
      "共享时摄像头按钮被禁用（避免误解）",
      await caller.getByRole("button", { name: "关闭摄像头" }).isDisabled(),
    );

    await callee.waitForSelector('[data-testid="screen-share-badge"]', {
      timeout: 8_000,
    });
    const calleeBadge = (await callee
      .locator('[data-testid="screen-share-badge"]')
      .innerText())
      .replace(/\s+/g, " ")
      .trim();
    check(
      "对方看到「正在共享屏幕」横幅",
      calleeBadge.includes(callerName) && calleeBadge.includes("正在共享屏幕"),
      calleeBadge,
    );
    check(
      "对方远端画面切换为完整屏幕模式",
      (await callee.locator("video.call-remote.screen").count()) === 1,
    );
    check(
      "对方共享时本端共享按钮禁用（同一时间只允许一人共享）",
      await callee.getByRole("button", { name: "共享屏幕" }).isDisabled(),
    );

    await callee.waitForFunction(
      () => {
        const video = document.querySelector("video.call-remote.screen");
        return Boolean(video && video.videoWidth > 0 && video.readyState >= 2);
      },
      null,
      { timeout: 10_000 },
    );
    const sharedPicture = await remoteVideoSize(callee, "video.call-remote.screen");
    check(
      "对方解码到屏幕画面帧",
      Boolean(sharedPicture && sharedPicture.width >= 320 && sharedPicture.height >= 180),
      JSON.stringify(sharedPicture),
    );
    note(
      "屏幕画布尺寸",
      `${sharedPicture?.width}x${sharedPicture?.height}（发送端 ${screenSender?.width}x${screenSender?.height}；WebRTC 会按带宽自动降分辨率）`,
    );

    // 等「开始共享屏幕」toast 淡出，截图里不挡通话控制栏。
    await caller.waitForTimeout(3_400);
    await caller.screenshot({ path: "shots/screen-share-01-sharing.png" });
    await callee.screenshot({ path: "shots/screen-share-02-peer-view.png" });

    // ---------- 2. 停止共享：摄像头自动恢复 ----------
    await caller.getByRole("button", { name: "停止共享屏幕" }).click();
    await caller.waitForSelector("video.call-local.sharing", { state: "detached" });
    const cameraAfter = await waitVideoSender(
      caller,
      (sender) => sender?.displaySurface !== "monitor" && sender?.readyState === "live",
    );
    check(
      "停止共享后发送轨恢复为摄像头",
      Boolean(cameraAfter && cameraAfter.displaySurface !== "monitor"),
      JSON.stringify(cameraAfter),
    );
    const endedTrack = await lastVideoTrackState(caller);
    check(
      "屏幕 track 已停止",
      endedTrack?.readyState === "ended",
      JSON.stringify(endedTrack),
    );
    check(
      "双方共享横幅消失",
      (await waitOverlayGone(caller, '[data-testid="screen-share-badge"]')) &&
        (await waitOverlayGone(callee, '[data-testid="screen-share-badge"]')),
    );
    check(
      "对方停止共享后本端共享按钮恢复可用",
      !(await callee.getByRole("button", { name: "共享屏幕" }).isDisabled()),
    );
    check(
      "对方恢复普通视频画面",
      (await callee.locator("video.call-remote.screen").count()) === 0 &&
        (await remoteVideoSize(callee, "video.call-remote.visible"))?.width > 0,
    );
    await callee.screenshot({ path: "shots/screen-share-03-restored.png" });

    // ---------- 3. 浏览器自带「停止共享」按钮也会恢复 ----------
    await caller.getByRole("button", { name: "共享屏幕" }).click();
    await caller.waitForSelector("video.call-local.sharing", { timeout: 15_000 });
    await callee.waitForSelector('[data-testid="screen-share-badge"]', {
      timeout: 8_000,
    });
    await rememberVideoTrack(caller);

    // 手机布局：共享中仍然能看到横幅和按钮。
    await caller.setViewportSize({ width: 390, height: 844 });
    await caller.waitForTimeout(3_400);
    const mobileBadgeVisible = await caller
      .locator('[data-testid="screen-share-badge"]')
      .isVisible();
    const mobileShareButtonVisible = await caller
      .getByRole("button", { name: "停止共享屏幕" })
      .isVisible();
    check(
      "手机布局下共享横幅与按钮可见",
      mobileBadgeVisible && mobileShareButtonVisible,
    );
    await caller.screenshot({ path: "shots/screen-share-04-mobile.png" });
    await caller.setViewportSize({ width: 1280, height: 860 });

    // 模拟浏览器地址栏的「停止共享」：它会结束屏幕轨并触发 ended。
    // （MediaStreamTrack.stop() 本身不会触发 ended，所以这里手动派发事件。）
    await caller.evaluate(() => {
      const track = window.__lastVideoTrack;
      if (!track) return;
      track.dispatchEvent(new Event("ended"));
      track.stop();
    });
    const browserStopRestored = await waitVideoSender(
      caller,
      (sender) =>
        sender?.displaySurface === null && sender?.readyState === "live",
    );
    check(
      "浏览器停止共享后自动恢复摄像头",
      Boolean(
        browserStopRestored &&
          browserStopRestored.displaySurface === null &&
          browserStopRestored.readyState === "live",
      ),
      JSON.stringify(browserStopRestored),
    );
    check(
      "浏览器停止共享后双方横幅消失",
      (await waitOverlayGone(caller, '[data-testid="screen-share-badge"]')) &&
        (await waitOverlayGone(callee, '[data-testid="screen-share-badge"]')),
    );

    // ---------- 4. 语音通话不显示共享入口 ----------
    await caller.getByRole("button", { name: "挂断" }).click();
    check(
      "视频通话挂断后界面关闭",
      (await waitOverlayGone(caller, ".call-overlay")) &&
        (await waitOverlayGone(callee, ".call-overlay")),
    );

    await openChatWith(caller, calleeId);
    await caller.getByRole("button", { name: "语音通话", exact: true }).click();
    await callee.waitForSelector(".call-overlay", { timeout: 10_000 });
    await callee.getByRole("button", { name: "接听" }).click();
    const audioActive =
      (await waitDirectActive(caller, "语音呼叫方")) &&
      (await waitDirectActive(callee, "语音被叫方"));
    check("语音通话接通", audioActive);
    if (audioActive) {
      check(
        "语音通话没有共享屏幕按钮",
        (await caller.locator(".call-control.share").count()) === 0 &&
          (await caller.getByRole("button", { name: "共享屏幕" }).count()) === 0,
      );
      await caller.getByRole("button", { name: "挂断" }).click();
      check(
        "语音通话挂断后界面关闭",
        (await waitOverlayGone(caller, ".call-overlay")) &&
          (await waitOverlayGone(callee, ".call-overlay")),
      );
    }
  }

  // ---------- 5. 群视频通话：共享、后加入、互斥、换人 ----------
  await caller.locator(".conversation", { hasText: "周末小分队" }).first().click();
  await caller.waitForFunction(
    () => document.querySelector(".chat-name")?.textContent?.includes("周末小分队"),
    null,
    { timeout: 10_000 },
  );
  await caller.getByRole("button", { name: "视频通话", exact: true }).click();

  await callee.waitForSelector(".call-overlay.group-call-incoming", { timeout: 10_000 });
  await groupThird.waitForSelector(".call-overlay.group-call-incoming", {
    timeout: 10_000,
  });
  await callee.getByRole("button", { name: "接听" }).click();
  const groupReady = await waitGroupConnected(caller, "群发起人", 2);
  check("群视频通话接通（发起人 + 苏晚）", groupReady);

  if (groupReady) {
    await caller.getByRole("button", { name: "共享屏幕" }).click();
    await caller.waitForSelector(".group-call-tile.self video.group-call-video.screen", {
      timeout: 15_000,
    });
    await caller.waitForSelector('[data-testid="screen-share-badge"]', {
      timeout: 8_000,
    });
    const groupBadge = (await caller
      .locator('[data-testid="screen-share-badge"]')
      .innerText())
      .replace(/\s+/g, " ")
      .trim();
    check("群通话共享方显示横幅", groupBadge.includes("你正在共享屏幕"), groupBadge);

    await callee.waitForSelector(".group-call-tile.sharing", { timeout: 10_000 });
    const calleeTile = callee.locator(
      `.group-call-tile[data-peer-id="${callerId}"]`,
    );
    check(
      "群成员看到共享者的屏幕画面",
      (await calleeTile.locator("video.group-call-video.screen").count()) === 1 &&
        (await calleeTile.locator(".group-call-screen-tag").count()) === 1,
    );
    const groupBadgeB = (await callee
      .locator('[data-testid="screen-share-badge"]')
      .innerText())
      .replace(/\s+/g, " ")
      .trim();
    check(
      "群成员看到共享者名字",
      groupBadgeB.includes(callerName) && groupBadgeB.includes("正在共享屏幕"),
      groupBadgeB,
    );
    await callee.waitForTimeout(3_400);
    await callee.screenshot({ path: "shots/screen-share-05-group-peer.png" });

    // 后加入的成员：接听时服务端已带上 screenSharer。
    await groupThird.getByRole("button", { name: "接听" }).click();
    const thirdReady = await waitGroupConnected(groupThird, "后加入成员", 2);
    check("共享开始后仍能接听群通话", thirdReady);
    if (thirdReady) {
      await groupThird.waitForSelector('[data-testid="screen-share-badge"]', {
        timeout: 10_000,
      });
      await groupThird.waitForSelector(
        `.group-call-tile[data-peer-id="${callerId}"].sharing`,
        { timeout: 10_000 },
      );
      const lateBadge = (await groupThird
        .locator('[data-testid="screen-share-badge"]')
        .innerText())
        .replace(/\s+/g, " ")
        .trim();
      check(
        "后加入成员直接看到共享画面和横幅",
        lateBadge.includes(callerName) && lateBadge.includes("正在共享屏幕"),
        lateBadge,
      );
      await groupThird.screenshot({ path: "shots/screen-share-06-group-late-join.png" });
    }

    // 同一时间只允许一个共享者：其他人的按钮禁用并给出原因。
    const blocked = callee.getByRole("button", { name: "共享屏幕" });
    check(
      "其他人不能同时共享（按钮禁用并显示原因）",
      (await blocked.isDisabled()) &&
        (await blocked.getAttribute("title"))?.includes(callerName),
      String(await blocked.getAttribute("title")),
    );

    await caller.getByRole("button", { name: "停止共享屏幕" }).click();
    check(
      "发起人停止后群成员横幅消失",
      (await waitOverlayGone(callee, '[data-testid="screen-share-badge"]')) &&
        (await waitOverlayGone(groupThird, '[data-testid="screen-share-badge"]')),
    );
    check(
      "共享者的屏幕样式恢复为摄像头",
      (await callee.locator(".group-call-tile.sharing").count()) === 0,
    );

    // 换一个人共享。
    await callee.getByRole("button", { name: "共享屏幕" }).click();
    await callee.waitForSelector(".group-call-tile.self video.group-call-video.screen", {
      timeout: 15_000,
    });
    await caller.waitForSelector(
      `.group-call-tile[data-peer-id="${calleeId}"].sharing`,
      { timeout: 10_000 },
    );
    const switchedBadge = (await caller
      .locator('[data-testid="screen-share-badge"]')
      .innerText())
      .replace(/\s+/g, " ")
      .trim();
    check(
      "换人共享后其他成员看到新的共享者",
      switchedBadge.includes(calleeName) && switchedBadge.includes("正在共享屏幕"),
      switchedBadge,
    );
    await caller.waitForTimeout(3_400);
    await caller.screenshot({ path: "shots/screen-share-07-group-other-sharer.png" });

    await callee.getByRole("button", { name: "停止共享屏幕" }).click();
    check(
      "第二个共享者停止后状态清空",
      (await waitOverlayGone(caller, '[data-testid="screen-share-badge"]')) &&
        (await waitOverlayGone(groupThird, '[data-testid="screen-share-badge"]')),
    );

    await caller.getByRole("button", { name: "挂断" }).click();
    check(
      "发起人挂断后群通话界面关闭",
      (await waitOverlayGone(caller, '[data-testid="group-call"]', 8_000)) &&
        (await waitOverlayGone(callee, '[data-testid="group-call"]', 8_000)) &&
        (await waitOverlayGone(groupThird, '[data-testid="group-call"]', 8_000)),
    );
  }

  if (browserErrors.length) {
    note("浏览器错误", browserErrors.slice(0, 5).join(" | "));
  } else {
    note("浏览器错误", "无");
  }
} finally {
  await browser.close();
}

const failed = results.filter((item) => !item.ok);
const passed = results.length - failed.length;
console.log(`\n${passed}/${results.length} checks passed`);
if (browserErrors.length) {
  console.log(`browser errors: ${browserErrors.length}`);
}
process.exitCode = failed.length > 0 ? 1 : 0;
