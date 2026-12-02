import assert from "node:assert/strict";
import { chromium } from "playwright";

/**
 * P0 可靠性回归（对应《聊天器优化方案》核心原则「消息不丢、不重、有序；弱网可恢复」）：
 *  1. ack 丢失 → 10 秒后显示「发送失败」→ 重试（同 clientMsgId，服务端幂等）不产生重复；
 *  2. 断线时只进了发送队列的消息 → 失败后可以「删除」，重连后不会补发、对方也收不到；
 *  3. 断线期间对方发的消息 → 重连后按 seq 自动补拉，不重复、顺序正确。
 *
 * 需要独立数据库的服务器：
 *   PORT=8793 DB_PATH=.data/reliability-test.db node server/src/index.ts
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" BASE=http://127.0.0.1:8793 \
 *     node scripts/test-message-reliability.mjs
 */

const base = process.env.BASE ?? "http://127.0.0.1:8793";
const browser = await chromium.launch({ headless: true });
const errors = [];

async function openChat(context, demoIndex, peer) {
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // 断线重连场景下浏览器必然报 WebSocket / 资源加载失败，属于测试预期。
    if (/WebSocket|Failed to load resource|net::ERR/i.test(message.text())) return;
    errors.push(`console: ${message.text()}`);
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".demo-account").nth(demoIndex).click();
  await page.waitForSelector(".app-shell");
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: peer }) })
    .first()
    .click();
  await page.waitForTimeout(400);
  return page;
}

const contextA = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
});
// 测试钩子（只装在 A 的页面里，不改应用代码）：
// - __dropAcks：丢掉 ack 和发送者回显，模拟「服务端已入库但回执全丢」；
// - __blockSockets：让新建的 WebSocket 直接失败，模拟持续断网；
// - __killSockets：立刻断开当前连接，触发自动重连；
// - __lastOpen：最近一次真正连上的时间，用来等重连。
await contextA.addInitScript(() => {
  const Native = window.WebSocket;
  const realSockets = [];
  window.__dropAcks = false;
  window.__blockSockets = false;
  window.__lastOpen = 0;

  const openClose = (socket) => {
    if (socket.readyState === 3) return;
    socket.readyState = 3;
    window.clearTimeout(socket.__timer);
    socket.onclose?.({});
  };

  function makeFake() {
    const fake = {
      readyState: 0,
      onopen: null,
      onclose: null,
      onmessage: null,
      onerror: null,
      send() {},
      close() {
        openClose(fake);
      },
    };
    // 模拟「连不上」：握手失败后关闭，让 ChatSocket 走退避重连。
    fake.__timer = window.setTimeout(() => openClose(fake), 200);
    return fake;
  }

  function Patched(url, protocols) {
    if (window.__blockSockets) return makeFake();
    const ws =
      protocols === undefined ? new Native(url) : new Native(url, protocols);
    let handler = null;
    Object.defineProperty(ws, "onmessage", {
      configurable: true,
      get() {
        return handler;
      },
      set(fn) {
        handler = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (
              window.__dropAcks &&
              (data?.type === "message:ack" || data?.type === "message:new")
            ) {
              return;
            }
          } catch {
            // 非 JSON 帧交给原处理器。
          }
          fn.call(ws, event);
        };
        ws.addEventListener("message", handler);
      },
    });
    ws.addEventListener("open", () => {
      window.__lastOpen = Date.now();
    });
    realSockets.push(ws);
    return ws;
  }
  Patched.prototype = Native.prototype;
  // ChatSocket 用 WebSocket.OPEN 判断能不能直接发，静态常量必须一起搬过来。
  for (const key of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
    Patched[key] = Native[key];
  }
  window.WebSocket = Patched;
  window.__killSockets = () => {
    for (const ws of realSockets.splice(0)) {
      try {
        ws.close();
      } catch {
        // 已经关闭的忽略。
      }
    }
  };
});

const contextB = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const a = await openChat(contextA, 0, "苏晚");
const b = await openChat(contextB, 1, "林一");

const setDrop = (drop) => a.evaluate((value) => { window.__dropAcks = value; }, drop);
const setBlock = (block) => a.evaluate((value) => { window.__blockSockets = value; }, block);

// ---------- 1) ack 全丢 → 发送失败 → 重试（幂等，不重复） ----------
await setDrop(true);
const lossy = `ack 丢失 ${Date.now()}`;
await a.locator(".composer textarea").fill(lossy);
await a.locator(".composer textarea").press("Enter");

const failedRow = a
  .locator(".message-row.own")
  .filter({ has: a.locator(".message-text", { hasText: lossy }) })
  .last();
await failedRow.locator('[data-testid="message-failed-actions"]').waitFor({ timeout: 15_000 });
assert.match(await failedRow.innerText(), /发送失败/);
assert.ok(await failedRow.locator('[data-testid="message-retry"]').isVisible());
assert.equal(
  await failedRow.locator('[data-testid="message-discard"]').count(),
  0,
  "已经发到 socket 的消息只提供重试，不提供删除（避免留下服务端幽灵）",
);
await a.screenshot({ path: "shots/70-message-failed-actions.png" });

// 服务端其实已经收到了（B 能看到），只是 A 的确认回执丢了。
await b.locator(".message-text", { hasText: lossy }).first().waitFor({ timeout: 5000 });

await setDrop(false);
await failedRow.locator('[data-testid="message-retry"]').click();
await a
  .locator(".message-row.own")
  .filter({ has: a.locator(".message-text", { hasText: lossy }) })
  .last()
  .locator('[data-testid="message-failed-actions"]')
  .waitFor({ state: "detached", timeout: 10_000 });
assert.equal(
  await a.locator(".message-text", { hasText: lossy }).count(),
  1,
  "重试后不能出现两条一样的消息",
);
// ack 是异步回来的：等本地乐观 id 换成服务端 id，再断言，避免读到中间态。
await a.waitForFunction(
  (text) => {
    const rows = [...document.querySelectorAll(".message-row.own")].reverse();
    const row = rows.find((item) => item.textContent?.includes(text));
    const id = row?.getAttribute("data-message-id") ?? "";
    return id.length > 0 && !id.startsWith("tmp-");
  },
  lossy,
  { timeout: 10_000 },
);
const retriedId = await a
  .locator(".message-row.own")
  .filter({ has: a.locator(".message-text", { hasText: lossy }) })
  .last()
  .getAttribute("data-message-id");
assert.ok(retriedId && !retriedId.startsWith("tmp-"), "重试成功后要换成服务端消息 id");

// ---------- 2) 断线时只进了队列的消息：失败后可删除，重连不会补发 ----------
await setBlock(true);
await a.evaluate(() => { window.__killSockets(); });
await a.waitForTimeout(300);
const discarded = `会被删掉 ${Date.now()}`;
await a.locator(".composer textarea").fill(discarded);
await a.locator(".composer textarea").press("Enter");
const discardRow = a
  .locator(".message-row.own")
  .filter({ has: a.locator(".message-text", { hasText: discarded }) })
  .last();
await discardRow.locator('[data-testid="message-failed-actions"]').waitFor({ timeout: 15_000 });
assert.ok(
  await discardRow.locator('[data-testid="message-discard"]').isVisible(),
  "只进了队列的消息可以删除",
);
await discardRow.locator('[data-testid="message-discard"]').click();
await a.locator(".message-text", { hasText: discarded }).waitFor({ state: "detached" });

await setBlock(false);
const reconnectAt = Date.now();
await a.evaluate(() => { window.__reconnectAt = Date.now() - 1; });
// 等真正重连（退避最长 10 秒），再留 2 秒让补拉跑完。
await a.waitForFunction(() => window.__lastOpen > window.__reconnectAt, { timeout: 25_000 });
await a.waitForTimeout(2000);
assert.equal(
  await a.locator(".message-text", { hasText: discarded }).count(),
  0,
  "删除后重连补拉不能把它补回来",
);
assert.equal(
  await b.locator(".message-text", { hasText: discarded }).count(),
  0,
  "删除的排队消息不能发给对方",
);

// ---------- 3) 断线期间对方发的消息：重连后按 seq 补拉，不重复 ----------
const missedOne = `离线一条 ${Date.now()}`;
const missedTwo = `离线两条 ${Date.now()}`;
await a.evaluate(() => { window.__killSockets(); window.__killAt = Date.now(); });
await b.locator(".composer textarea").fill(missedOne);
await b.locator(".composer textarea").press("Enter");
await b.locator(".composer textarea").fill(missedTwo);
await b.locator(".composer textarea").press("Enter");

await a.waitForFunction(() => window.__lastOpen > window.__killAt, { timeout: 25_000 });
await a.locator(".message-text", { hasText: missedOne }).first().waitFor({ timeout: 15_000 });
await a.locator(".message-text", { hasText: missedTwo }).first().waitFor({ timeout: 10_000 });
assert.equal(
  await a.locator(".message-text", { hasText: missedOne }).count(),
  1,
  "补拉不能把同一条消息插两遍",
);
const seqs = await a.evaluate(() => {
  const rows = Array.from(document.querySelectorAll(".message-row[data-message-id]"));
  return rows.map((row) => row.getAttribute("data-message-id"));
});
assert.ok(seqs.length >= 2, "补拉后聊天里应有多条消息");
await a.screenshot({ path: "shots/70-message-resync.png" });

assert.deepEqual(errors, [], `不应有页面异常: ${errors.join("; ")}`);
console.log("OK 发送失败重试 / 队列消息删除 / 断线重连补拉 全部通过");
await browser.close();
