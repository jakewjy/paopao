/**
 * 群语音 / 群视频端到端测试：3 个账号、3 路合成摄像头、WebRTC mesh。
 *
 * 覆盖：
 *   群视频呼叫 → 两名成员收到来电 → 接听 → 3 人互看（按颜色确认不是自己）→
 *   6 条 PeerConnection 都有音视频 → 静音/关摄像头 → 成员离开、发起人挂断 →
 *   群视频记录（人数 + 时长）→ 群语音 3 人 → 群语音记录
 *
 * Usage:
 *   PORT=8899 DB_PATH="$PWD/.data/gcall-test.db" node server/src/index.ts
 *   BASE_URL=http://127.0.0.1:8899 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-group-call.mjs
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8899";
const feedDir = path.resolve(".data/gcall-feeds");
mkdirSync(feedDir, { recursive: true });
mkdirSync("shots", { recursive: true });

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** 生成 320×240 的纯色 Y4M，带一个移动白块；用来区分 A/B/C 三路画面。 */
function writeFeed(file, y, u, v) {
  const width = 320;
  const height = 240;
  const fps = 5;
  const frames = 24;
  const parts = [
    Buffer.from(`YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420jpeg\n`),
  ];
  for (let frame = 0; frame < frames; frame += 1) {
    const luma = Buffer.alloc(width * height, y);
    const left = 16 + Math.floor((frame / (frames - 1)) * (width - 96));
    const top = height - 100;
    for (let py = top; py < top + 48; py += 1) {
      for (let px = left; px < left + 48; px += 1) {
        luma[py * width + px] = 235;
      }
    }
    parts.push(
      Buffer.from("FRAME\n"),
      luma,
      Buffer.alloc((width * height) / 4, u),
      Buffer.alloc((width * height) / 4, v),
    );
  }
  writeFileSync(file, Buffer.concat(parts));
}

const feeds = {
  a: path.join(feedDir, "a.y4m"),
  b: path.join(feedDir, "b.y4m"),
  c: path.join(feedDir, "c.y4m"),
};
writeFeed(feeds.a, 60, 180, 110); // 蓝
writeFeed(feeds.b, 120, 90, 190); // 橙
writeFeed(feeds.c, 100, 80, 80); // 绿

function launch(feed) {
  return chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-video-capture=${feed}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
}

async function makePage(browser, label, name) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
    permissions: ["camera", "microphone"],
  });
  await context.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    const pcs = [];
    Object.defineProperty(window, "__pcs", { value: pcs, configurable: true });
    window.RTCPeerConnection = class extends Native {
      constructor(...args) {
        super(...args);
        pcs.push(this);
      }
    };
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log("PAGEERROR", label, error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.log("CONSOLE", label, message.text());
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  // 桌面宽度下连接状态被 CSS 收起来了（display:none），只等它挂上 DOM。
  await page.waitForSelector(".connection.ok", { state: "attached", timeout: 15_000 });
  await page.waitForTimeout(400);
  return page;
}

async function openGroup(page) {
  await page.locator(".conversation", { hasText: "周末小分队" }).first().click();
  await page.waitForTimeout(400);
}

async function waitTiles(page, count) {
  await page.waitForFunction(
    (n) => document.querySelectorAll(".group-call-tile").length === n,
    count,
    { timeout: 20_000 },
  );
}

async function waitPeerVideo(page, peerId) {
  await page.waitForFunction(
    (id) => {
      const video = document.querySelector(`[data-peer-id="${id}"] video`);
      return Boolean(video && video.videoWidth > 0 && video.readyState >= 2);
    },
    peerId,
    { timeout: 20_000 },
  );
}

async function tileColor(page, peerId) {
  return page.evaluate((id) => {
    const video = document.querySelector(`[data-peer-id="${id}"] video`);
    if (!video || !video.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 36;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(video, 0, 0, 48, 36);
    const data = context.getImageData(0, 0, 48, 36).data;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let index = 0; index < data.length; index += 4) {
      r += data[index];
      g += data[index + 1];
      b += data[index + 2];
    }
    const count = data.length / 4;
    return { r: r / count, g: g / count, b: b / count };
  }, peerId);
}

function tone(sample) {
  if (!sample) return "none";
  if (sample.b > sample.r + 25 && sample.b > sample.g + 25) return "blue";
  if (sample.r > sample.b + 40) return "orange";
  if (sample.g > sample.r + 25 && sample.g > sample.b + 25) return "green";
  return "other";
}

async function peerStats(page) {
  return page.evaluate(async () => {
    const out = [];
    for (const pc of window.__pcs ?? []) {
      if (pc.signalingState === "closed") continue;
      const report = await pc.getStats();
      const item = {
        state: pc.connectionState,
        videoBytes: 0,
        audioBytes: 0,
        frames: 0,
        senders: [],
      };
      report.forEach((entry) => {
        if (entry.type === "inbound-rtp" && entry.kind === "video") {
          item.videoBytes += entry.bytesReceived ?? 0;
          item.frames += entry.framesDecoded ?? 0;
        }
        if (entry.type === "inbound-rtp" && entry.kind === "audio") {
          item.audioBytes += entry.bytesReceived ?? 0;
        }
      });
      item.senders = pc
        .getSenders()
        .filter((sender) => sender.track)
        .map((sender) => ({ kind: sender.track.kind, enabled: sender.track.enabled }));
      out.push(item);
    }
    return out;
  });
}

async function lastRecord(page) {
  const record = page.locator('[data-testid="call-record"]').last();
  await record.waitFor({ state: "visible", timeout: 8_000 });
  return (await record.innerText()).replace(/\s+/g, " ").trim();
}

const browserA = await launch(feeds.a);
const browserB = await launch(feeds.b);
const browserC = await launch(feeds.c);
try {
  const a = await makePage(browserA, "A", "林一");
  const b = await makePage(browserB, "B", "苏晚");
  const c = await makePage(browserC, "C", "陈默");

  // ---------- 群视频 ----------
  await openGroup(a);
  await a.getByRole("button", { name: "视频通话", exact: true }).click();
  check("发起群视频后进入通话界面", (await a.locator(".group-call-overlay").count()) === 1);

  await b.waitForSelector(".group-call-incoming", { timeout: 10_000 });
  await c.waitForSelector(".group-call-incoming", { timeout: 10_000 });
  const incoming = (await b.locator(".group-call-incoming").innerText()).replace(/\s+/g, " ");
  check(
    "在线群成员收到群视频来电",
    incoming.includes("群视频通话") && incoming.includes("林一 邀请你加入"),
    incoming,
  );

  await b.getByRole("button", { name: "接听" }).click();
  await waitTiles(a, 2);
  await waitTiles(b, 2);
  await waitPeerVideo(a, "u_su");
  await waitPeerVideo(b, "u_lin");
  await c.getByRole("button", { name: "接听" }).click();
  await waitTiles(a, 3);
  await waitTiles(b, 3);
  await waitTiles(c, 3);
  for (const [page, peerId] of [
    [a, "u_su"], [a, "u_chen"],
    [b, "u_lin"], [b, "u_chen"],
    [c, "u_lin"], [c, "u_su"],
  ]) {
    await waitPeerVideo(page, peerId);
  }

  const tones = {
    aSeesB: tone(await tileColor(a, "u_su")),
    aSeesC: tone(await tileColor(a, "u_chen")),
    bSeesA: tone(await tileColor(b, "u_lin")),
    bSeesC: tone(await tileColor(b, "u_chen")),
    cSeesA: tone(await tileColor(c, "u_lin")),
    cSeesB: tone(await tileColor(c, "u_su")),
  };
  check(
    "三端都看到另外两人（不是自己）",
    tones.aSeesB === "orange" && tones.aSeesC === "green" &&
      tones.bSeesA === "blue" && tones.bSeesC === "green" &&
      tones.cSeesA === "blue" && tones.cSeesB === "orange",
    JSON.stringify(tones),
  );

  const stats = { a: await peerStats(a), b: await peerStats(b), c: await peerStats(c) };
  check(
    "mesh 的 6 条连接都收到音视频",
    [...stats.a, ...stats.b, ...stats.c].every(
      (pc) => pc.state === "connected" && pc.videoBytes > 0 && pc.audioBytes > 0,
    ),
    `A:${stats.a.length} B:${stats.b.length} C:${stats.c.length}`,
  );
  const header = (await a.locator(".group-call-title > div > span").innerText()).trim();
  check("群通话显示人数和计时", /\d{2}:\d{2}/.test(header) && header.includes("3 人"), header);
  await a.screenshot({ path: "shots/gcall-02-three-way-a.png" });

  await a.getByRole("button", { name: "静音" }).click();
  await a.waitForTimeout(300);
  check(
    "静音同步作用到每条连接",
    (await peerStats(a)).every((pc) =>
      pc.senders.filter((sender) => sender.kind === "audio").every((sender) => !sender.enabled),
    ),
  );
  await a.getByRole("button", { name: "取消静音" }).click();

  const beforeOff = await tileColor(b, "u_lin");
  await a.getByRole("button", { name: "关闭摄像头" }).click();
  await a.waitForTimeout(1_200);
  const afterOff = await tileColor(b, "u_lin");
  check(
    "关摄像头后对方画面变黑",
    beforeOff && afterOff && beforeOff.r + beforeOff.g + beforeOff.b > 60 &&
      afterOff.r + afterOff.g + afterOff.b < 20,
    `${beforeOff ? Math.round(beforeOff.r + beforeOff.g + beforeOff.b) : "?"} → ${afterOff ? Math.round(afterOff.r + afterOff.g + afterOff.b) : "?"}`,
  );
  await a.getByRole("button", { name: "打开摄像头" }).click();

  await b.getByRole("button", { name: "挂断" }).click();
  await waitTiles(a, 2);
  await waitTiles(c, 2);
  check("成员离开后其他人还剩两个画面", true);

  // 发起人挂断 = 结束整通群通话，剩余成员也会回到聊天页。
  await a.getByRole("button", { name: "挂断" }).click();
  const aClosed = await a
    .waitForFunction(() => !document.querySelector(".group-call-overlay"), null, {
      timeout: 6_000,
    })
    .then(() => true)
    .catch(() => false);
  const cClosed = await c
    .waitForFunction(() => !document.querySelector(".group-call-overlay"), null, {
      timeout: 6_000,
    })
    .then(() => true)
    .catch(() => false);
  check("发起人挂断后整通群通话结束", aClosed && cClosed);

  await openGroup(a);
  const videoRecord = await lastRecord(a);
  check(
    "群视频结束后有群通话记录（人数 + 时长）",
    videoRecord.includes("群视频通话") &&
      /通话时长 \d{2}:\d{2} · 3 人/.test(videoRecord),
    videoRecord,
  );
  await a.screenshot({ path: "shots/gcall-06-record.png" });

  // ---------- 群语音 ----------
  await a.getByRole("button", { name: "语音通话", exact: true }).click();
  await b.waitForSelector(".group-call-incoming", { timeout: 10_000 });
  await c.waitForSelector(".group-call-incoming", { timeout: 10_000 });
  await b.getByRole("button", { name: "接听" }).click();
  await c.getByRole("button", { name: "接听" }).click();
  await waitTiles(a, 3);
  await waitTiles(b, 3);
  await waitTiles(c, 3);
  await a.waitForTimeout(1_500);
  const audioStats = await peerStats(a);
  check(
    "群语音三方都收到音频且没有视频",
    audioStats.length === 2 &&
      audioStats.every((pc) => pc.state === "connected" && pc.audioBytes > 0) &&
      (await a.locator(".group-call-tile video").count()) === 0,
    `A 的连接数 ${audioStats.length}`,
  );
  await a.screenshot({ path: "shots/gcall-07-audio.png" });

  await a.getByRole("button", { name: "挂断" }).click();
  await c.waitForTimeout(2_200);
  const audioRecord = await lastRecord(a);
  check(
    "群语音结束后也有群通话记录",
    audioRecord.includes("群语音通话") &&
      /通话时长 \d{2}:\d{2} · 3 人/.test(audioRecord),
    audioRecord,
  );

  const failed = checks.filter((item) => !item.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} 项通过`);
  if (failed.length) process.exitCode = 1;
} catch (error) {
  console.error("群通话测试中断", error);
  process.exitCode = 1;
} finally {
  await browserA.close();
  await browserB.close();
  await browserC.close();
  rmSync(feedDir, { recursive: true, force: true });
}
